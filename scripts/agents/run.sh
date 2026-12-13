#!/usr/bin/env bash
# Run OpenCode in the isolated UNINET sandbox.
#
# The workspace is a fresh `git archive HEAD` export with a baseline commit,
# never the working tree. Dependencies are prepared once by the `deps` service
# with egress; the agent itself only joins the internal `ai-internal` network.
set -euo pipefail

SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
REPO_ROOT=$(cd "$SCRIPT_DIR/../.." && pwd)
STATE_ROOT=${UNINET_AGENT_STATE:-$HOME/.local/share/uninet-agents}
STATE_DIR="$STATE_ROOT/state"

ENV_FILE=${AGENT_ENV_FILE:-$REPO_ROOT/.env.agents}
WORKSPACE=${AGENT_WORKSPACE:-$STATE_ROOT/workspace}
MODEL=${AGENT_MODEL:-deepseek-flash}
KEY_FILE=""
KEY_VALUE=${AGENT_LITELLM_KEY:-}
PROJECT_NAME=""
COMPOSE_OVERLAYS=()
PREPARE_ONLY=0
SKIP_PREP=0
SKIP_DEPS=0
SHELL_MODE=0
EXPORT_AFTER=0
CLEAN=0
PROMPT=""
PASSTHROUGH=()

usage() {
  cat >&2 <<'EOF'
Usage: scripts/agents/run.sh [options] [-- COMMAND ...]

Starts the isolated OpenCode sandbox against the local LiteLLM gateway.

Options:
  --key-file FILE      LiteLLM virtual key file (mode 600). Or set AGENT_LITELLM_KEY.
  --env-file FILE      Compose env file (default: .env.agents).
  --compose-file FILE  Extra Compose overlay file (repeatable, e.g. the CI mock).
  --project-name NAME  Compose project name (isolates volumes and networks).
  --workspace DIR      Workspace directory (default: ~/.local/share/uninet-agents/workspace).
  --model NAME         Gateway model to pass to `opencode run` (default: deepseek-flash).
  --prompt TEXT        Non-interactive prompt; runs `opencode run --standalone --auto`.
  --shell              Open a bash shell inside the sandbox instead of OpenCode.
  --export             Export a patch after the sandbox exits.
  --prepare-only       Create the workspace (and dependencies), then stop.
  --skip-deps          Do not install node_modules (OpenCode-only checks).
  --no-prep            Reuse the existing workspace and node_modules.
  --clean              Remove the workspace and its state, then stop.
  -h, --help           Show this help.

Everything after `--` replaces the container command, e.g.
  scripts/agents/run.sh --key-file ~/.config/uninet/opencode.key -- \
    opencode run --standalone --auto "run the backend tests"

The workspace is recreated on every run unless --no-prep is given. Use
scripts/agents/export-patch.sh to turn its changes into a patch; the host
repository is never modified.
EOF
}

die() {
  echo "run.sh: $*" >&2
  exit 1
}

# --- argument parsing -------------------------------------------------------
while [ "$#" -gt 0 ]; do
  case "$1" in
    --key-file) KEY_FILE="${2:?--key-file needs a value}"; shift 2 ;;
    --env-file) ENV_FILE="${2:?--env-file needs a value}"; shift 2 ;;
    --compose-file) COMPOSE_OVERLAYS+=("${2:?--compose-file needs a value}"); shift 2 ;;
    --project-name) PROJECT_NAME="${2:?--project-name needs a value}"; shift 2 ;;
    --workspace) WORKSPACE="${2:?--workspace needs a value}"; shift 2 ;;
    --model) MODEL="${2:?--model needs a value}"; shift 2 ;;
    --prompt) PROMPT="${2:?--prompt needs a value}"; shift 2 ;;
    --shell) SHELL_MODE=1; shift ;;
    --export) EXPORT_AFTER=1; shift ;;
    --prepare-only) PREPARE_ONLY=1; shift ;;
    --skip-deps) SKIP_DEPS=1; shift ;;
    --no-prep) SKIP_PREP=1; shift ;;
    --clean) CLEAN=1; shift ;;
    -h|--help) usage; exit 0 ;;
    --) shift; PASSTHROUGH=("$@"); break ;;
    *) usage; die "unknown argument: $1" ;;
  esac
done

# The sandbox runs as the invoking host user so the bind mount is writable.
AGENT_UID=$(id -u)
AGENT_GID=$(id -g)
export AGENT_UID AGENT_GID

for overlay in "${COMPOSE_OVERLAYS[@]}"; do
  [ -f "$overlay" ] || die "compose overlay not found: $overlay"
done

STATE_ROOT=$(mkdir -p "$STATE_ROOT" && cd "$STATE_ROOT" && pwd -P)
STATE_DIR="$STATE_ROOT/state"

# Refuse dangerous workspace targets before any destructive action. The
# workspace must stay inside the sandbox state directory: export-patch.sh uses
# the same boundary so a tampered state file can never diff the host checkout.
WORKSPACE_REAL=$(realpath -m "$WORKSPACE")
case "$WORKSPACE_REAL" in
  /|"$HOME"|"$REPO_ROOT") die "refusing to use $WORKSPACE as a workspace" ;;
esac
case "$WORKSPACE_REAL/" in
  "$STATE_ROOT"/*) ;;
  *) die "workspace must be inside $STATE_ROOT (got $WORKSPACE)" ;;
esac

# --- clean ------------------------------------------------------------------
if [ "$CLEAN" = 1 ]; then
  rm -rf -- "$WORKSPACE_REAL"
  rm -f -- "$STATE_DIR/workspace.json" "$STATE_DIR/git-config.trusted"
  echo "run.sh: removed $WORKSPACE_REAL"
  exit 0
fi

# --- key --------------------------------------------------------------------
# The key is only needed to launch OpenCode; --prepare-only and --clean work
# without one so verification and CI never need a real secret.
KEY_PRESENT=0
if [ -n "$KEY_VALUE" ]; then
  KEY_PRESENT=1
elif [ -n "$KEY_FILE" ]; then
  [ -f "$KEY_FILE" ] || die "key file not found: $KEY_FILE"
  perms=$(stat -c '%a' "$KEY_FILE")
  case "$perms" in
    600|400) ;;
    *) die "key file $KEY_FILE must be mode 600 or 400 (is $perms)" ;;
  esac
  KEY_VALUE=$(tr -d '\r\n' < "$KEY_FILE")
  KEY_PRESENT=1
fi
if [ "$KEY_PRESENT" = 1 ]; then
  case "$KEY_VALUE" in
    ''|*[![:print:]]*) die "LiteLLM key is empty or contains non-printable characters" ;;
  esac
fi

# --- gateway env ------------------------------------------------------------
[ -f "$ENV_FILE" ] || die "missing $ENV_FILE (copy .env.agents.example and fill it in)"
case "$(stat -c '%a' "$ENV_FILE")" in
  *00) ;;
  *) echo "run.sh: warning: $ENV_FILE is readable by group/other" >&2 ;;
esac

export AGENT_WORKSPACE="$WORKSPACE"

compose() {
  local args=(docker compose)
  if [ -n "$PROJECT_NAME" ]; then
    args+=(--project-name "$PROJECT_NAME")
  fi
  args+=(--env-file "$ENV_FILE" -f "$REPO_ROOT/compose.agents.yaml")
  local overlay
  for overlay in "${COMPOSE_OVERLAYS[@]}"; do
    args+=(-f "$overlay")
  done
  "${args[@]}" "$@"
}

# One sandbox at a time: two runs would share the workspace bind mount.
LOCK_FILE="$STATE_ROOT/run.lock"
exec 9>"$LOCK_FILE"
flock -n 9 || die "another sandbox run holds $LOCK_FILE"

# --- workspace --------------------------------------------------------------
prepare_workspace() {
  echo "run.sh: creating a clean workspace at $WORKSPACE" >&2
  rm -rf -- "$WORKSPACE"
  mkdir -p "$WORKSPACE"
  if [ "${UNINET_SYNTHETIC_DEMO:-0}" = 1 ]; then
    printf 'Demo course code: UNI-%s\n' "$(openssl rand -hex 4)" >"$WORKSPACE/course.txt"
  else
    prepare_project_files
  fi
}

prepare_project_files() {
  git -C "$REPO_ROOT" archive --format=tar HEAD | tar -xf - -C "$WORKSPACE"

  if [ -f "$REPO_ROOT/AGENTS.md" ]; then
    cp "$REPO_ROOT/AGENTS.md" "$WORKSPACE/AGENTS.md"
  fi

  cat > "$WORKSPACE/SANDBOX.md" <<'EOF'
# UNINET agent sandbox

This workspace is a disposable `git archive HEAD` export. It is not the host
checkout.

- No host credentials, SSH keys, cloud config, Docker socket or host Git config
  are available.
- No `RUNBOOK.local.md` exists here; it is local-only.
- The only model endpoint is the local LiteLLM gateway. The internet is not
  reachable from this container.
- Backend tests use the disposable MongoDB:
  `cd back && TEST_MONGO_URL=mongodb://mongo-test:27017 npm test`
- Frontend checks: `cd front && npm run lint && npm run build`
- `node_modules` is prepared before the sandbox starts; do not run `npm ci`.
- Changes are exported as a patch by the wrapper, not by copying `.git` back.
  Do not try to push: there is no remote and `git push` is denied.
EOF

}

initialize_workspace() {
  git -C "$WORKSPACE" init -q -b main
  git -C "$WORKSPACE" add -A
  git -C "$WORKSPACE" \
    -c user.name="UNINET Sandbox" \
    -c user.email="sandbox@uninet.invalid" \
    commit -q -m "sandbox baseline"

  local baseline
  baseline=$(git -C "$WORKSPACE" rev-parse HEAD)

  mkdir -p "$STATE_DIR"
  # Keep a trusted copy of the repository config. The export step restores it
  # so a tampered workspace cannot execute hooks, filters or fsmonitors while
  # the wrapper reads the diff.
  cp "$WORKSPACE/.git/config" "$STATE_DIR/git-config.trusted"

  node -e '
const fs = require("node:fs");
fs.writeFileSync(process.argv[1], JSON.stringify({
  workspace: process.argv[2],
  baseline: process.argv[3],
  createdAt: new Date().toISOString(),
  repoHead: process.argv[4],
}, null, 2) + "\n", { mode: 0o600 });
' "$STATE_DIR/workspace.json" "$(realpath -e "$WORKSPACE")" "$baseline" \
    "$(git -C "$REPO_ROOT" rev-parse HEAD)"

  echo "run.sh: baseline $baseline" >&2
}

prepare_deps() {
  if [ "$SKIP_DEPS" = 1 ]; then
    echo "run.sh: skipping dependency installation" >&2
    return
  fi
  if [ -s "$WORKSPACE/back/node_modules/.package-lock.json" ] &&
     [ -s "$WORKSPACE/front/node_modules/.package-lock.json" ]; then
    echo "run.sh: dependencies already prepared" >&2
    return
  fi
  echo "run.sh: installing dependencies (one-time, with egress)" >&2
  compose run --rm --no-deps -T deps
}

if [ "$SKIP_PREP" = 0 ]; then
  prepare_workspace
  initialize_workspace
fi
[ -f "$STATE_DIR/workspace.json" ] || die "workspace state missing; rerun without --no-prep"

if [ "$PREPARE_ONLY" = 1 ]; then
  prepare_deps
  echo "run.sh: workspace ready at $WORKSPACE"
  exit 0
fi

[ "$KEY_PRESENT" = 1 ] || die "provide --key-file or AGENT_LITELLM_KEY"

# --- images and services ----------------------------------------------------
if [ "${AGENT_SKIP_BUILD:-0}" != "1" ]; then
  compose build opencode
fi

echo "run.sh: starting gateway and disposable database" >&2
compose up -d --wait litellm mongo-test

if [ "$SKIP_PREP" = 0 ]; then
  prepare_deps
fi

# --- container command ------------------------------------------------------
TTY_ARGS=(-T)
if [ "$SHELL_MODE" = 0 ] && [ ${#PASSTHROUGH[@]} -eq 0 ] && [ -t 0 ] && [ -t 1 ]; then
  TTY_ARGS=()
fi

if [ "$SHELL_MODE" = 1 ]; then
  CONTAINER_CMD=(bash)
elif [ ${#PASSTHROUGH[@]} -gt 0 ]; then
  CONTAINER_CMD=("${PASSTHROUGH[@]}")
elif [ -n "$PROMPT" ]; then
  TTY_ARGS=(-T --interactive=false)
  CONTAINER_CMD=(opencode run --standalone --auto --model "litellm/$MODEL" "$PROMPT")
elif [ -t 0 ]; then
  CONTAINER_CMD=(opencode --standalone)
else
  die "non-interactive use: pass --prompt TEXT or a command after --"
fi

echo "run.sh: launching the sandbox" >&2
set +e
compose run --rm "${TTY_ARGS[@]}" \
  -e "LITELLM_API_KEY=$KEY_VALUE" \
  opencode "${CONTAINER_CMD[@]}"
status=$?
set -e

if [ "$EXPORT_AFTER" = 1 ]; then
  "$SCRIPT_DIR/export-patch.sh" --workspace "$WORKSPACE"
fi

exit "$status"
