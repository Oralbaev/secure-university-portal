#!/usr/bin/env bash
set -euo pipefail
umask 077

usage() {
  cat >&2 <<'EOF'
Usage: scripts/agents/new-key.sh --alias <name> [options]

Creates or reuses the uninet-agents team and mints a scoped LiteLLM virtual key.

Required:
  --alias NAME              Lowercase kebab-case key alias, e.g. dev-star-opencode

Options:
  --models LIST             Comma-separated gateway models (default: deepseek-flash)
  --budget USD              Key budget (default: 25)
  --soft-budget USD         Alert-only budget (default: 20)
  --budget-duration PERIOD  Reset period (default: 1mo)
  --duration PERIOD         Key lifetime (default: 30d)
  --rpm N                   Requests per minute (default: 60)
  --tpm N                   Tokens per minute (default: 200000)
  --parallel N              Max parallel requests (default: 4)
  --allowed-ips LIST        Comma-separated CIDRs allowed to use the key
  --owner NAME              Owner metadata (default: $USER)
  --output FILE             Write the key to FILE with mode 0600 instead of stdout

Environment:
  LITELLM_MASTER_KEY        Required admin key
  LITELLM_BASE_URL          Default: http://127.0.0.1:4000
  AGENT_TEAM_ALIAS          Default: uninet-agents
  AGENT_TEAM_BUDGET         Default: 100

The key is shown only once. Never commit it or paste it into a ticket.
EOF
}

alias_name=""
models="deepseek-flash"
budget="25"
soft_budget="20"
budget_duration="1mo"
duration="30d"
rpm="60"
tpm="200000"
parallel="4"
allowed_ips=""
owner="${USER:-unknown}"
output=""
base_url="${LITELLM_BASE_URL:-http://127.0.0.1:4000}"
team_alias="${AGENT_TEAM_ALIAS:-uninet-agents}"
team_budget="${AGENT_TEAM_BUDGET:-100}"

while [ "$#" -gt 0 ]; do
  case "$1" in
    --alias) alias_name="${2:?}"; shift 2 ;;
    --models) models="${2:?}"; shift 2 ;;
    --budget) budget="${2:?}"; shift 2 ;;
    --soft-budget) soft_budget="${2:?}"; shift 2 ;;
    --budget-duration) budget_duration="${2:?}"; shift 2 ;;
    --duration) duration="${2:?}"; shift 2 ;;
    --rpm) rpm="${2:?}"; shift 2 ;;
    --tpm) tpm="${2:?}"; shift 2 ;;
    --parallel) parallel="${2:?}"; shift 2 ;;
    --allowed-ips) allowed_ips="${2:?}"; shift 2 ;;
    --owner) owner="${2:?}"; shift 2 ;;
    --output) output="${2:?}"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown argument: $1" >&2; usage; exit 2 ;;
  esac
done

if [ -z "$alias_name" ]; then
  usage
  exit 2
fi
if ! [[ "$alias_name" =~ ^[a-z0-9]+(-[a-z0-9]+)*$ ]]; then
  echo "Alias must be lowercase kebab-case: $alias_name" >&2
  exit 2
fi
if [ -z "${LITELLM_MASTER_KEY:-}" ]; then
  echo "LITELLM_MASTER_KEY is required" >&2
  exit 2
fi
if [ -z "$allowed_ips" ]; then
  allowed_ips=""
fi

api() {
  local method="$1" path="$2" body="${3:-}"
  if [ -n "$body" ]; then
    curl --silent --show-error --fail-with-body --max-time 30 \
      -X "$method" "$base_url$path" \
      -H "Authorization: Bearer $LITELLM_MASTER_KEY" \
      -H "Content-Type: application/json" \
      --data "$body"
  else
    curl --silent --show-error --fail-with-body --max-time 30 \
      -X "$method" "$base_url$path" \
      -H "Authorization: Bearer $LITELLM_MASTER_KEY"
  fi
}

team_list="$(api GET /team/list)"
team_id="$(printf '%s' "$team_list" | python3 -c '
import json, sys
alias = sys.argv[1]
data = json.load(sys.stdin)
teams = data.get("teams", data) if isinstance(data, dict) else data
for team in teams or []:
    if isinstance(team, dict) and team.get("team_alias") == alias:
        print(team.get("team_id", ""))
        break
' "$team_alias")"

if [ -z "$team_id" ]; then
  team_payload="$(python3 - "$team_alias" "$team_budget" "$models" <<'PY'
import json
import sys
alias, budget, models = sys.argv[1], float(sys.argv[2]), [m.strip() for m in sys.argv[3].split(",") if m.strip()]
print(json.dumps({
    "team_alias": alias,
    "max_budget": budget,
    "budget_duration": "1mo",
    "models": models,
    "metadata": {"guardrails": {"modify_guardrails": False}},
}))
PY
)"
  team_json="$(api POST /team/new "$team_payload")"
  team_id="$(printf '%s' "$team_json" | python3 -c '
import json, sys
data = json.load(sys.stdin)
print(data.get("team_id", ""))
')"
fi

if [ -z "$team_id" ]; then
  echo "Could not create or find team $team_alias" >&2
  exit 1
fi

key_payload="$(python3 - "$alias_name" "$team_id" "$models" "$budget" "$soft_budget" \
  "$budget_duration" "$duration" "$rpm" "$tpm" "$parallel" "$allowed_ips" "$owner" <<'PY'
import json
import sys

(alias, team_id, models, budget, soft_budget, budget_duration, duration,
 rpm, tpm, parallel, allowed_ips, owner) = sys.argv[1:]

payload = {
    "key_alias": alias,
    "team_id": team_id,
    "models": [m.strip() for m in models.split(",") if m.strip()],
    "max_budget": float(budget),
    "soft_budget": float(soft_budget),
    "budget_duration": budget_duration,
    "duration": duration,
    "rpm_limit": int(rpm),
    "tpm_limit": int(tpm),
    "max_parallel_requests": int(parallel),
    "allowed_routes": ["llm_api_routes"],
    "metadata": {
        "owner": owner,
        "client": "opencode",
        "purpose": "coding-agent",
        "guardrails": {"modify_guardrails": False},
    },
}
if allowed_ips.strip():
    payload["allowed_ips"] = [item.strip() for item in allowed_ips.split(",") if item.strip()]
print(json.dumps(payload))
PY
)"

response="$(api POST /key/generate "$key_payload")"
key="$(printf '%s' "$response" | python3 -c '
import json, sys
data = json.load(sys.stdin)
print(data.get("key", ""))
')"

if [ -z "$key" ]; then
  echo "Key generation did not return a key" >&2
  exit 1
fi

if [ -n "$output" ]; then
  if [ -e "$output" ]; then
    echo "Refusing to overwrite $output" >&2
    exit 1
  fi
  printf '%s\n' "$key" >"$output"
  chmod 600 "$output"
  echo "Virtual key written to $output (mode 0600)." >&2
else
  echo "New virtual key (shown once; store it with mode 0600):" >&2
  printf '%s\n' "$key"
fi
