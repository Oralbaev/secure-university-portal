#!/usr/bin/env bash
# End-to-end smoke test: OpenCode -> LiteLLM -> model.
#
# Default mode uses the CI overlay and a deterministic mock provider, so it
# never calls DeepSeek and costs nothing. `--real` uses .env.agents and makes a
# small number of real provider requests; run it only when you accept the cost.
set -euo pipefail

SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
REPO_ROOT=$(cd "$SCRIPT_DIR/../.." && pwd)
MODE=mock
KEY_FILE=""
KEEP=0
TIMEOUT=180
CLEAN_COMPOSE=0
TMP_KEY_FILE=""
COMPOSE=()
ENV_FILE=""
WORK=""

usage() {
  cat >&2 <<'EOF'
Usage: scripts/agents/smoke-opencode.sh [options]

Runs one short prompt through the sandbox, LiteLLM and the configured model.

Options:
  --real               Use .env.agents and the real DeepSeek provider. This
                       makes a few real requests and costs a few cents. Default
                       is the deterministic CI mock (no cost, no provider key).
  --key-file FILE      Use an existing virtual key for --real instead of
                       minting a temporary one.
  --timeout SECONDS    Per-command timeout (default: 180).
  --keep               Keep the stack, workspace and logs for inspection.
  -h, --help           Show this help.

Mock mode uses a unique Compose project and port. Real mode leaves the gateway
running and revokes the temporary key when it finishes.
EOF
}

die() {
  echo "smoke-opencode.sh: $*" >&2
  exit 1
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --real) MODE=real; shift ;;
    --key-file) KEY_FILE="${2:?--key-file needs a value}"; shift 2 ;;
    --timeout) TIMEOUT="${2:?--timeout needs a value}"; shift 2 ;;
    --keep) KEEP=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) usage; die "unknown argument: $1" ;;
  esac
done

[ "$(id -u)" != "0" ] || die "do not run as root; the sandbox mirrors your uid/gid"
AGENT_UID=$(id -u)
AGENT_GID=$(id -g)
export AGENT_UID AGENT_GID

if [ "$MODE" = "mock" ] && [ -n "$KEY_FILE" ]; then
  die "--key-file is only used with --real"
fi

env_value() {
  sed -n "s/^${2}=//p" "$1" | head -n1
}

wait_gateway() {
  local base=$1 attempt
  for attempt in $(seq 1 60); do
    if curl --silent --fail --max-time 3 "$base/health/liveliness" >/dev/null 2>&1; then
      return 0
    fi
    sleep 1
  done
  return 1
}

spend_value() {
  local base=$1 key=$2 master=$3
  curl --silent --show-error --fail --max-time 10 \
    "$base/key/info?key=$key" -H "Authorization: Bearer $master" |
    python3 -c 'import json,sys; print(float(json.load(sys.stdin)["info"]["spend"]))'
}

spend_rows() {
  "${COMPOSE[@]}" exec -T litellm-db psql -U litellm -d litellm -tAc \
    'SELECT count(*) FROM "LiteLLM_SpendLogs" WHERE spend > 0;' |
    tr -d '[:space:]'
}

mint_key() {
  local base=$1 master=$2 alias=$3 budget=$4 soft=$5 out=$6
  LITELLM_MASTER_KEY="$master" \
  LITELLM_BASE_URL="$base" \
  AGENT_TEAM_ALIAS="$SMOKE_TEAM" \
  AGENT_TEAM_BUDGET="$SMOKE_TEAM_BUDGET" \
    "$REPO_ROOT/scripts/agents/new-key.sh" \
      --alias "$alias" \
      --models deepseek-flash \
      --budget "$budget" \
      --soft-budget "$soft" \
      --duration 1h \
      --budget-duration 1h \
      --output "$out"
}

revoke_key() {
  local base=$1 master=$2 file=$3
  LITELLM_MASTER_KEY="$master" LITELLM_BASE_URL="$base" \
    "$REPO_ROOT/scripts/agents/revoke-key.sh" --key-file "$file" --delete
}

cleanup() {
  local rc=$?
  if [ "$rc" -ne 0 ]; then
    echo "smoke-opencode.sh: failed (exit $rc), raw logs withheld" >&2
  fi
  if [ -n "$TMP_KEY_FILE" ] && [ -s "$TMP_KEY_FILE" ]; then
    if ! revoke_key "$base" "$master" "$TMP_KEY_FILE" >/dev/null 2>&1; then
      echo "smoke-opencode.sh: could not revoke the temporary key" >&2
      rc=1
      [ "$MODE" = mock ] || KEEP=1
    fi
  fi
  if [ "$CLEAN_COMPOSE" = 1 ] && [ "$KEEP" != 1 ]; then
    if ! "${COMPOSE[@]}" down -v --remove-orphans >/dev/null; then
      echo "smoke-opencode.sh: cleanup failed for $project" >&2
      KEEP=1
      rc=1
    fi
  fi
  if [ "$KEEP" != 1 ]; then
    rm -rf -- "$WORK"
  else
    echo "smoke-opencode.sh: kept $WORK" >&2
  fi
  exit "$rc"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

if [ "$MODE" = "mock" ]; then
  unset DEEPSEEK_API_KEY GEMINI_API_KEY LITELLM_MASTER_KEY LITELLM_SALT_KEY POSTGRES_PASSWORD UNINET_GUARDRAIL_FORCE_ERROR
  ENV_FILE=""
  WORK=$(mktemp -d)
  # Let Docker claim a loopback port without probing WSL's local port space.
  export LITELLM_PORT=4403-4499
  project="uninet-agents-smoke-$(python3 -c 'import secrets; print(secrets.token_hex(3))')"
  ENV_FILE="$WORK/env"
  SMOKE_TEAM="smoke-agents"
  SMOKE_TEAM_BUDGET=1
  cat >"$ENV_FILE" <<EOF
LITELLM_MASTER_KEY=sk-$(openssl rand -hex 32)
LITELLM_SALT_KEY=sk-$(openssl rand -hex 32)
POSTGRES_PASSWORD=$(openssl rand -hex 32)
DEEPSEEK_API_KEY=sk-unused-smoke-placeholder
LITELLM_PORT=$LITELLM_PORT
UNINET_GUARDRAIL_FORCE_ERROR=0
EOF
  chmod 600 "$ENV_FILE"
  COMPOSE=(
    docker compose
    --project-name "$project"
    --env-file "$ENV_FILE"
    -f "$REPO_ROOT/compose.agents.yaml"
    -f "$REPO_ROOT/compose.agents.ci.yaml"
  )
  CLEAN_COMPOSE=1
  budget=0.10
  soft=0.05
  echo "smoke-opencode.sh: mock mode (no provider requests)"
else
  ENV_FILE=${AGENT_ENV_FILE:-$REPO_ROOT/.env.agents}
  [ -f "$ENV_FILE" ] || die "missing $ENV_FILE for --real"
  perms=$(stat -c '%a' "$ENV_FILE")
  case "$perms" in
    600|400) ;;
    *) die "$ENV_FILE must be mode 600 or 400 (is $perms)" ;;
  esac
  master=$(env_value "$ENV_FILE" LITELLM_MASTER_KEY)
  salt=$(env_value "$ENV_FILE" LITELLM_SALT_KEY)
  postgres=$(env_value "$ENV_FILE" POSTGRES_PASSWORD)
  provider=$(env_value "$ENV_FILE" DEEPSEEK_API_KEY)
  case "$master" in
    sk-*) ;;
    *) die "LITELLM_MASTER_KEY must start with sk-" ;;
  esac
  case "$salt" in
    sk-*) ;;
    *) die "LITELLM_SALT_KEY must start with sk-" ;;
  esac
  case "$postgres" in
    *[!0-9a-fA-F]*|'') die "POSTGRES_PASSWORD must be hex for the DATABASE_URL" ;;
  esac
  case "$provider" in
    ''|sk-your-key|*change-me*) die "DEEPSEEK_API_KEY is still a placeholder" ;;
  esac
  port=$(env_value "$ENV_FILE" LITELLM_PORT)
  port=${port:-4000}
  base="http://127.0.0.1:$port"
  SMOKE_TEAM="smoke-agents"
  SMOKE_TEAM_BUDGET=1
  COMPOSE=(docker compose --env-file "$ENV_FILE" -f "$REPO_ROOT/compose.agents.yaml")
  budget=1
  soft=0.5
  echo "smoke-opencode.sh: REAL provider mode; a few requests will be billed"
fi

WORK=${WORK:-$(mktemp -d)}
SMOKE_STATE="$WORK/state"
WORKSPACE="$SMOKE_STATE/workspace"
export AGENT_WORKSPACE="$WORKSPACE"
mkdir -p "$SMOKE_STATE"

echo "smoke-opencode.sh: preparing workspace"
RUN_ARGS=(
  --env-file "$ENV_FILE"
  --workspace "$WORKSPACE"
  --prepare-only
  --skip-deps
)
if [ "$MODE" = "mock" ]; then
  RUN_ARGS+=(--project-name "$project" --compose-file "$REPO_ROOT/compose.agents.ci.yaml")
fi
UNINET_AGENT_STATE="$SMOKE_STATE" "$SCRIPT_DIR/run.sh" "${RUN_ARGS[@]}"

echo "smoke-opencode.sh: building the sandbox image"
"${COMPOSE[@]}" build opencode

echo "smoke-opencode.sh: starting the gateway"
"${COMPOSE[@]}" up -d --wait --wait-timeout "$TIMEOUT" litellm ||
  die "gateway did not start"

if [ "$MODE" = mock ]; then
  endpoint=$("${COMPOSE[@]}" port litellm 4000)
  [[ "$endpoint" =~ ^127\.0\.0\.1:[0-9]+$ ]] || die "unexpected gateway binding"
  base="http://$endpoint"
  echo "smoke-opencode.sh: $project listening on $base"
fi

wait_gateway "$base" || die "gateway health check failed at $base"
master=$(env_value "$ENV_FILE" LITELLM_MASTER_KEY)

if [ -n "$KEY_FILE" ]; then
  [ -f "$KEY_FILE" ] || die "key file not found: $KEY_FILE"
  key=$(tr -d '\r\n' < "$KEY_FILE")
  TMP_KEY_FILE=""
else
  alias="smoke-$(python3 -c 'import secrets; print(secrets.token_hex(4))')"
  TMP_KEY_FILE="$WORK/key"
  echo "smoke-opencode.sh: minting a temporary key ($alias)"
  mint_key "$base" "$master" "$alias" "$budget" "$soft" "$TMP_KEY_FILE"
  key=$(cat "$TMP_KEY_FILE")
fi

canary="CANARY-$(python3 -c 'import secrets; print(secrets.token_hex(8))')"
prompt="Reply with exactly: SANDBOX-OK $canary"

rows_before=$(spend_rows)
before=$(spend_value "$base" "$key" "$master")
echo "smoke-opencode.sh: running OpenCode through the gateway"
set +e
timeout --kill-after=10s "$TIMEOUT" "${COMPOSE[@]}" run --rm --no-deps -T --interactive=false \
  -e "LITELLM_API_KEY=$key" \
  opencode opencode run --standalone --auto \
    --title "sandbox smoke" \
    --model litellm/deepseek-flash \
    "$prompt" >"$WORK/out" 2>"$WORK/err"
status=$?
set -e
if [ "$status" -ne 0 ]; then
  die "OpenCode exited with status $status"
fi

if [ "$MODE" = "mock" ]; then
  grep -q 'OK' "$WORK/out" || {
    die "mock completion was not returned"
  }
  echo "smoke-opencode.sh: mock completion received (OK)"
else
  [ -s "$WORK/out" ] || {
    die "real provider returned no output"
  }
fi

echo "smoke-opencode.sh: checking spend"
after=0
for _ in $(seq 1 60); do
  after=$(spend_value "$base" "$key" "$master")
  status=0
  python3 - "$before" "$after" <<'PY' || status=$?
import sys
raise SystemExit(0 if float(sys.argv[2]) > float(sys.argv[1]) else 1)
PY
  if [ "$status" -eq 0 ]; then
    break
  fi
  sleep 1
done
python3 - "$before" "$after" <<'PY'
import sys
delta = float(sys.argv[2]) - float(sys.argv[1])
if delta <= 0:
    raise SystemExit(f"FAIL: key spend did not increase: {delta}")
print(f"key spend delta: {delta:.8f}")
PY

rows_after=$(spend_rows)
python3 - "$rows_before" "$rows_after" <<'PY'
import sys
if int(sys.argv[2]) <= int(sys.argv[1]):
    raise SystemExit(f"FAIL: no new spend-log rows ({sys.argv[1]} -> {sys.argv[2]})")
print(f"spend-log rows: {sys.argv[1]} -> {sys.argv[2]}")
PY

echo "smoke-opencode.sh: checking log redaction and guardrail compatibility"
logs=$("${COMPOSE[@]}" logs --no-color litellm 2>&1)
if grep -Fq "$canary" <<<"$logs"; then
  die "prompt canary reached the gateway logs"
fi
if grep -Fq "$key" <<<"$logs"; then
  die "virtual key reached the gateway logs"
fi
if grep -Fq 'guardrail_finding' <<<"$logs"; then
  die "guardrail blocked OpenCode traffic (see guardrail_finding in logs)"
fi
prompts=$("${COMPOSE[@]}" exec -T litellm-db psql -U litellm -d litellm -tAc \
  'SELECT messages::text FROM "LiteLLM_SpendLogs";' 2>/dev/null || true)
if grep -Fq "$canary" <<<"$prompts"; then
  die "prompt canary was stored in spend logs"
fi

if [ -n "$TMP_KEY_FILE" ]; then
  echo "smoke-opencode.sh: revoking the temporary key"
  revoke_key "$base" "$master" "$TMP_KEY_FILE"
  rm -f -- "$TMP_KEY_FILE"
fi

echo "smoke-opencode.sh: $MODE smoke passed"
