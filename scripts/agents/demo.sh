#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "$(dirname "$0")/../.."
root="$HOME/.config/uninet/defense"
mkdir -p "$root"
action=$1
active="$root/active"
if [ "$action" = logs ]; then
  mode=$(cat "$active")
  if [ "$mode" != demo ] && [ "$mode" != gemini ]; then
    exit 1
  fi
  echo "Following $mode guardrail findings and failures. Allowed requests may be silent." >&2
  docker logs --tail 100 -f "uninet-agents-defense-$mode-litellm-1" 2>&1 |
    grep --line-buffered -oE 'guardrail_(finding|injection_logged|error)|guardrail failed closed|"(action|category|rule_id)"[ :\\"]+[a-zA-Z0-9_.-]+'
  exit
fi

exec 8>"$root/demo.lock"
flock -n 8 || { echo "Exit OpenCode before stopping or restarting the demo." >&2; exit 1; }
if [ "$action" = stop ]; then
  [ -f "$active" ] || exit 0
  mode=$(cat "$active")
else
  [ ! -f "$active" ] || { echo "Run make agent-stop first." >&2; exit 1; }
  mode=$action
fi

unset AGENT_LITELLM_KEY AGENT_WORKSPACE DEEPSEEK_API_KEY GEMINI_API_KEY LITELLM_MASTER_KEY \
  LITELLM_SALT_KEY POSTGRES_PASSWORD LITELLM_PORT UNINET_GUARDRAIL_FORCE_ERROR
export UNINET_AGENT_STATE="$root/$mode" UNINET_SYNTHETIC_DEMO=1
# Base Compose interpolates this before applying either demo overlay.
export DEEPSEEK_API_KEY=placeholder
case "$mode" in
  demo)
    env_file="$root/mock.env"
    overlay=compose.agents.ci.yaml
    model=deepseek-flash
    ;;
  gemini)
    env_file="$root/.env.agents"
    overlay=compose.agents.gemini.yaml
    model=gemini-3.1-flash-lite
    ;;
  *) exit 2 ;;
esac
[ "$(stat -c %a "$env_file")" = 600 ] || { echo "Expected mode 600 on $env_file" >&2; exit 1; }
state=$UNINET_AGENT_STATE
mkdir -p "$state"
key="$state/session.key"
project="uninet-agents-defense-$mode"
dc=(docker compose -p "$project" --env-file "$env_file" -f compose.agents.yaml -f "$overlay")
admin() {
  local endpoint
  endpoint=$("${dc[@]}" port litellm 4000)
  [[ "$endpoint" =~ ^127\.0\.0\.1:[0-9]+$ ]] || return 1
  LITELLM_BASE_URL="http://$endpoint" LITELLM_MASTER_KEY="$(sed -n 's/^LITELLM_MASTER_KEY=//p' "$env_file")" \
    AGENT_TEAM_ALIAS="defense-$mode" "$@"
}
revoke_session() {
  if [ -s "$key" ]; then
    admin scripts/agents/revoke-key.sh --key-file "$key" --delete || return 1
    rm -f -- "$key"
  fi
}
if [ "$action" = stop ]; then
  revoke_session
  "${dc[@]}" --profile sandbox down
  scripts/agents/run.sh --clean
  rm -f -- "$active"
  exit
fi

if [ "$mode" = gemini ]; then
  grep -Eq '^GEMINI_API_KEY=[A-Za-z0-9_.-]{20,}$' "$env_file" ||
    { echo "Set GEMINI_API_KEY in $env_file (Free Tier project only)." >&2; exit 1; }
  # Derive both configs from the protected defaults, retaining all policies.
  sed -e "s|deepseek/deepseek-flash|gemini/$model|" -e "s/deepseek-flash/$model/g" \
    -e 's/DEEPSEEK_API_KEY/GEMINI_API_KEY/g' -e 's/num_retries: 2/num_retries: 0/' \
    docker/agents/litellm/config.yaml >"$state/gateway.yaml"
  sed -e "s/deepseek-flash/$model/g" -e 's/DeepSeek Flash/Gemini 3.1 Flash-Lite/' \
    docker/agents/opencode/opencode.json >"$state/opencode.json"
  chmod 644 "$state/gateway.yaml" "$state/opencode.json"
fi
export AGENT_MODEL="$model"
[ ! -s "$key" ] || { echo "Unresolved demo key. Revoke it before restarting." >&2; exit 1; }
printf '%s\n' "$mode" >"$active"
"${dc[@]}" up -d --wait litellm
trap 'revoke_session || { echo "Revocation failed. Retry make agent-stop." >&2; exit 1; }' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
admin scripts/agents/new-key.sh --alias "defense-$(openssl rand -hex 5)" --models "$model" \
  --duration 1h --output "$key"
args=(--project-name "$project" --env-file "$env_file" --compose-file "$overlay" --skip-deps --key-file "$key")
if [ -n "${PROMPT:-}" ]; then
  args+=(--prompt "$PROMPT")
fi
scripts/agents/run.sh "${args[@]}"
