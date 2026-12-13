#!/usr/bin/env bash
# Run the repository checks inside the sandbox, fully offline.
#
# Backend integration tests use the disposable `mongo-test` service; frontend
# lint/build must succeed with only the preinstalled node_modules.
set -euo pipefail

SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
REPO_ROOT=$(cd "$SCRIPT_DIR/../.." && pwd)
STATE_ROOT=${UNINET_AGENT_STATE:-$HOME/.local/share/uninet-agents}
WORKSPACE=${AGENT_WORKSPACE:-$STATE_ROOT/workspace}
NO_PREP=0
PROJECT_NAME=${AGENT_TEST_PROJECT:-uninet-agents-test}

# Contract/project tests use the placeholder env and an isolated project by
# default, so a real gateway (and its database volume) is never touched.
ENV_FILE=${AGENT_ENV_FILE:-$REPO_ROOT/.env.agents.example}
# The sandbox reaches litellm over the Compose network; this only keeps the
# loopback publish from colliding with a running gateway.
LITELLM_PORT=${AGENT_TEST_PORT:-4402}
export LITELLM_PORT

usage() {
  cat >&2 <<'EOF'
Usage: scripts/agents/test-project.sh [options]

Options:
  --env-file FILE   Compose env file (default: .env.agents.example).
  --workspace DIR   Workspace directory (default: ~/.local/share/uninet-agents/workspace).
  --no-prep         Reuse the existing workspace instead of recreating it.
  -h, --help        Show this help.
EOF
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --env-file) ENV_FILE="${2:?--env-file needs a value}"; shift 2 ;;
    --workspace) WORKSPACE="${2:?--workspace needs a value}"; shift 2 ;;
    --no-prep) NO_PREP=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) usage; exit 1 ;;
  esac
done

[ "$(id -u)" != "0" ] || {
  echo "test-project.sh: do not run as root; the sandbox mirrors your uid/gid" >&2
  exit 1
}
AGENT_UID=$(id -u)
AGENT_GID=$(id -g)
export AGENT_UID AGENT_GID
[ -f "$ENV_FILE" ] || {
  echo "test-project.sh: missing $ENV_FILE" >&2
  exit 1
}

export AGENT_WORKSPACE="$WORKSPACE"

compose() {
  docker compose --project-name "$PROJECT_NAME" --env-file "$ENV_FILE" \
    -f "$REPO_ROOT/compose.agents.yaml" "$@"
}

cleanup() {
  compose --profile sandbox down -v --remove-orphans >/dev/null 2>&1 || true
}
trap cleanup EXIT

if [ "$NO_PREP" = 0 ]; then
  "$SCRIPT_DIR/run.sh" --project-name "$PROJECT_NAME" --env-file "$ENV_FILE" \
    --workspace "$WORKSPACE" --prepare-only
fi

compose build opencode
compose up -d --wait litellm mongo-test

echo "== backend tests (offline, mongo-test) =="
compose run --rm --no-deps -T \
  -e LITELLM_API_KEY=sk-test-project \
  opencode sh -lc '
set -eu
cd /workspace/back
TEST_MONGO_URL=mongodb://mongo-test:27017 npm test
'

echo "== frontend lint and build (offline) =="
compose run --rm --no-deps -T \
  -e LITELLM_API_KEY=sk-test-project \
  opencode sh -lc '
set -eu
cd /workspace/front
npm run lint
npm run build
'

echo "test-project.sh: sandbox checks passed"
