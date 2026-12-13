#!/usr/bin/env bash
set -euo pipefail
umask 077

usage() {
  cat >&2 <<'EOF'
Usage: scripts/agents/revoke-key.sh [--key KEY | --key-file FILE] [--delete]

Blocks a virtual key by default. Use --delete to remove it from LiteLLM.

Environment:
  LITELLM_MASTER_KEY   Required admin key
  LITELLM_BASE_URL     Default: http://127.0.0.1:4000
  LITELLM_API_KEY      Fallback key source
EOF
}

key=""
mode="block"
base_url="${LITELLM_BASE_URL:-http://127.0.0.1:4000}"

while [ "$#" -gt 0 ]; do
  case "$1" in
    --key) key="${2:?}"; shift 2 ;;
    --key-file) key="$(cat "${2:?}")"; shift 2 ;;
    --delete) mode="delete"; shift ;;
    --block) mode="block"; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown argument: $1" >&2; usage; exit 2 ;;
  esac
done

if [ -z "$key" ]; then
  key="${LITELLM_API_KEY:-}"
fi
if [ -z "$key" ]; then
  echo "Provide --key, --key-file, or LITELLM_API_KEY" >&2
  exit 2
fi
if [ -z "${LITELLM_MASTER_KEY:-}" ]; then
  echo "LITELLM_MASTER_KEY is required" >&2
  exit 2
fi

if [ "$mode" = "delete" ]; then
  payload="$(python3 - "$key" <<'PY'
import json, sys
print(json.dumps({"keys": [sys.argv[1]]}))
PY
)"
  path="/key/delete"
else
  payload="$(python3 - "$key" <<'PY'
import json, sys
print(json.dumps({"key": sys.argv[1]}))
PY
)"
  path="/key/block"
fi

curl --silent --show-error --fail-with-body --max-time 30 \
  -X POST "$base_url$path" \
  -H "Authorization: Bearer $LITELLM_MASTER_KEY" \
  -H "Content-Type: application/json" \
  --data "$payload" >/dev/null

echo "Virtual key $mode request accepted."
