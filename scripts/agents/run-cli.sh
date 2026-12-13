#!/usr/bin/env bash
# Run Claude Code or Codex in its isolated UNINET sandbox.
#
# The workspace is a fresh `git archive HEAD` export with a baseline commit,
# never the working tree. Credentials live in a host bind mount owned by the
# invoking user, outside the workspace. The sandbox reaches its provider only
# through the per-tool egress proxy; it never joins the internet-facing network
# and does not use LiteLLM.
set -euo pipefail

SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
REPO_ROOT=$(cd "$SCRIPT_DIR/../.." && pwd)
SCRIPT_NAME=${0##*/}
STATE_ROOT=${UNINET_AGENT_STATE:-$HOME/.local/share/uninet-agents}

TOOL=""
ENV_FILE=""
WORKSPACE=""
PROJECT_NAME=${AGENT_PROJECT_NAME:-uninet-agents}
MODEL=""
PROMPT=""
SHELL_MODE=0
EXPORT_AFTER=0
PREPARE_ONLY=0
SKIP_PREP=0
SKIP_DEPS=0
CLEAN=0
LOGIN=0
PASSTHROUGH=()

usage() {
  cat >&2 <<'EOF'
Usage: scripts/agents/run-cli.sh --tool claude|codex [options] [-- COMMAND ...]

Runs Claude Code or Codex in its isolated sandbox. The tool authenticates with
its own subscription login; no provider key and no LiteLLM virtual key are used.

Options:
  --tool NAME          claude or codex (required).
  --env-file FILE      Compose env file. Default: .env.agents if present, else
                       .env.agents.example (the tool does not use the gateway).
  --project-name NAME  Compose project name (default: uninet-agents).
  --workspace DIR      Workspace directory (default: ~/.local/share/uninet-agents/workspace-<tool>).
  --model NAME         Model to pass to the CLI.
  --login              Run the official CLI login flow in the sandbox.
  --prompt TEXT        Non-interactive prompt.
  --shell              Open a bash shell inside the sandbox.
  --export             Export a patch after the sandbox exits.
  --prepare-only       Create the workspace (and dependencies), then stop.
  --skip-deps          Do not install node_modules.
  --no-prep            Reuse the existing workspace and node_modules.
  --clean              Remove the workspace and its state (not credentials).
  -h, --help           Show this help.

Credentials live under ~/.local/share/uninet-agents/credentials/<tool> by
default; override with AGENT_CREDENTIALS_ROOT. The directory is mode 700 and is
never mounted into the workspace.

Examples:
  scripts/agents/run-cli.sh --tool claude --login
  scripts/agents/run-cli.sh --tool claude
  scripts/agents/run-cli.sh --tool codex --prompt "run the backend tests" --export
  scripts/agents/run-cli.sh --tool codex -- --version
EOF
}

die() {
  echo "$SCRIPT_NAME: $*" >&2
  exit 1
}

# --- argument parsing -------------------------------------------------------
while [ "$#" -gt 0 ]; do
  case "$1" in
    --tool) TOOL="${2:?--tool needs a value}"; shift 2 ;;
    --env-file) ENV_FILE="${2:?--env-file needs a value}"; shift 2 ;;
    --project-name) PROJECT_NAME="${2:?--project-name needs a value}"; shift 2 ;;
    --workspace) WORKSPACE="${2:?--workspace needs a value}"; shift 2 ;;
    --model) MODEL="${2:?--model needs a value}"; shift 2 ;;
    --prompt) PROMPT="${2:?--prompt needs a value}"; shift 2 ;;
    --login) LOGIN=1; shift ;;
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

case "$TOOL" in
  claude|codex) ;;
  '') usage; die "--tool claude or --tool codex is required" ;;
  *) die "unsupported tool: $TOOL (expected claude or codex)" ;;
esac

if [ "$LOGIN" = 1 ] && { [ ! -t 0 ] || [ ! -t 1 ]; }; then
  die "--login needs an interactive terminal"
fi

[ "$(id -u)" != "0" ] || die "do not run as root; the sandbox mirrors your uid/gid"
AGENT_UID=$(id -u)
AGENT_GID=$(id -g)
export AGENT_UID AGENT_GID

STATE_ROOT=$(mkdir -p "$STATE_ROOT" && cd "$STATE_ROOT" && pwd -P)
STATE_DIR="$STATE_ROOT/state-$TOOL"
CREDENTIALS_ROOT=${AGENT_CREDENTIALS_ROOT:-$STATE_ROOT/credentials}
CREDENTIALS_DIR="$CREDENTIALS_ROOT/$TOOL"
WORKSPACE=${WORKSPACE:-$STATE_ROOT/workspace-$TOOL}

if [ -z "$ENV_FILE" ]; then
  if [ -f "$REPO_ROOT/.env.agents" ]; then
    ENV_FILE="$REPO_ROOT/.env.agents"
  else
    ENV_FILE="$REPO_ROOT/.env.agents.example"
  fi
fi
[ -f "$ENV_FILE" ] || die "missing $ENV_FILE"

# The workspace must stay inside the sandbox state directory. The export step
# uses the same boundary so a tampered state file can never diff the checkout.
WORKSPACE_REAL=$(realpath -m "$WORKSPACE")
case "$WORKSPACE_REAL" in
  /|"$HOME"|"$REPO_ROOT") die "refusing to use $WORKSPACE as a workspace" ;;
esac
case "$WORKSPACE_REAL/" in
  "$STATE_ROOT"/*) ;;
  *) die "workspace must be inside $STATE_ROOT (got $WORKSPACE)" ;;
esac
WORKSPACE=$WORKSPACE_REAL

# --- clean ------------------------------------------------------------------
if [ "$CLEAN" = 1 ]; then
  rm -rf -- "$WORKSPACE"
  rm -rf -- "$STATE_DIR"
  echo "$SCRIPT_NAME: removed $WORKSPACE and $STATE_DIR (credentials kept)" >&2
  exit 0
fi

# Credentials are a dedicated host directory, never the developer's real
# ~/.claude or ~/.codex and never the workspace.
[ -L "$CREDENTIALS_DIR" ] && die "credential directory must not be a symlink: $CREDENTIALS_DIR"
mkdir -p "$CREDENTIALS_DIR"
chmod 700 "$CREDENTIALS_DIR"

export AGENT_WORKSPACE="$WORKSPACE"
if [ "$TOOL" = "claude" ]; then
  export AGENT_CLAUDE_CREDENTIALS="$CREDENTIALS_DIR"
else
  export AGENT_CODEX_CREDENTIALS="$CREDENTIALS_DIR"
fi

compose() {
  local args=(docker compose)
  if [ -n "$PROJECT_NAME" ]; then
    args+=(--project-name "$PROJECT_NAME")
  fi
  args+=(--env-file "$ENV_FILE" -f "$REPO_ROOT/compose.agents.yaml")
  "${args[@]}" "$@"
}

# One run per tool: two runs would share the workspace bind mount.
LOCK_FILE="$STATE_ROOT/run-$TOOL.lock"
exec 9>"$LOCK_FILE"
flock -n 9 || die "another $TOOL sandbox run holds $LOCK_FILE"

# --- workspace --------------------------------------------------------------
prepare_workspace() {
  echo "$SCRIPT_NAME: creating a clean workspace at $WORKSPACE" >&2
  rm -rf -- "$WORKSPACE"
  mkdir -p "$WORKSPACE"
  git -C "$REPO_ROOT" archive --format=tar HEAD | tar -xf - -C "$WORKSPACE"

  if [ -f "$REPO_ROOT/AGENTS.md" ]; then
    cp "$REPO_ROOT/AGENTS.md" "$WORKSPACE/AGENTS.md"
  fi

  if [ "$TOOL" = "claude" ]; then
    cat >"$WORKSPACE/SANDBOX.md" <<'EOF'
# UNINET agent sandbox (Claude Code)

This workspace is a disposable `git archive HEAD` export. It is not the host
checkout.

- This sandbox talks directly to Anthropic through a restricted egress proxy.
  It does not use the LiteLLM gateway, so gateway budgets, spend logs and prompt
  guardrails do not apply here.
- Claude Code credentials live in `CLAUDE_CONFIG_DIR` and are not part of this
  workspace. Do not read or copy them.
- No host credentials, SSH keys, cloud config, Docker socket or host Git config
  are available.
- Backend tests use the disposable MongoDB:
  `cd back && TEST_MONGO_URL=mongodb://mongo-test:27017 npm test`
- Frontend checks: `cd front && npm run lint && npm run build`
- `node_modules` is prepared before the sandbox starts; do not run `npm ci`.
- Changes are exported as a patch by the wrapper. Do not try to push: there is
  no remote and `git push` is denied.
EOF
  else
    cat >"$WORKSPACE/SANDBOX.md" <<'EOF'
# UNINET agent sandbox (Codex)

This workspace is a disposable `git archive HEAD` export. It is not the host
checkout.

- This sandbox talks directly to ChatGPT through a restricted egress proxy. It
  does not use the LiteLLM gateway, so gateway budgets, spend logs and prompt
  guardrails do not apply here.
- Codex credentials live in `CODEX_HOME` and are not part of this workspace.
  Do not read or copy them.
- No host credentials, SSH keys, cloud config, Docker socket or host Git config
  are available.
- Backend tests use the disposable MongoDB:
  `cd back && TEST_MONGO_URL=mongodb://mongo-test:27017 npm test`
- Frontend checks: `cd front && npm run lint && npm run build`
- `node_modules` is prepared before the sandbox starts; do not run `npm ci`.
- Changes are exported as a patch by the wrapper. Do not try to push: there is
  no remote and `git push` is denied.
EOF
  fi

  git -C "$WORKSPACE" init -q -b main
  git -C "$WORKSPACE" add -A
  git -C "$WORKSPACE" \
    -c user.name="UNINET Sandbox" \
    -c user.email="sandbox@uninet.invalid" \
    commit -q -m "sandbox baseline"

  local baseline
  baseline=$(git -C "$WORKSPACE" rev-parse HEAD)

  mkdir -p "$STATE_DIR"
  chmod 700 "$STATE_DIR"
  cp "$WORKSPACE/.git/config" "$STATE_DIR/git-config.trusted"
  chmod 600 "$STATE_DIR/git-config.trusted"

  node -e '
const fs = require("node:fs");
fs.writeFileSync(process.argv[1], JSON.stringify({
  workspace: process.argv[2],
  baseline: process.argv[3],
  createdAt: new Date().toISOString(),
  repoHead: process.argv[4],
  tool: process.argv[5],
}, null, 2) + "\n", { mode: 0o600 });
' "$STATE_DIR/workspace.json" "$(realpath -e "$WORKSPACE")" "$baseline" \
    "$(git -C "$REPO_ROOT" rev-parse HEAD)" "$TOOL"

  echo "$SCRIPT_NAME: baseline $baseline" >&2
}

prepare_deps() {
  if [ "$SKIP_DEPS" = 1 ]; then
    echo "$SCRIPT_NAME: skipping dependency installation" >&2
    return
  fi
  if [ -s "$WORKSPACE/back/node_modules/.package-lock.json" ] &&
     [ -s "$WORKSPACE/front/node_modules/.package-lock.json" ]; then
    echo "$SCRIPT_NAME: dependencies already prepared" >&2
    return
  fi
  echo "$SCRIPT_NAME: installing dependencies (one-time, with egress)" >&2
  compose run --rm --no-deps -T deps
}

if [ "$SKIP_PREP" = 0 ]; then
  prepare_workspace
fi
[ -f "$STATE_DIR/workspace.json" ] || die "workspace state missing; rerun without --no-prep"

if [ "$PREPARE_ONLY" = 1 ]; then
  prepare_deps
  echo "$SCRIPT_NAME: workspace ready at $WORKSPACE" >&2
  exit 0
fi

# --- images and services ----------------------------------------------------
if [ "${AGENT_SKIP_BUILD:-0}" != "1" ]; then
  compose build "$TOOL" "$TOOL-egress"
fi

echo "$SCRIPT_NAME: starting the $TOOL egress proxy and disposable database" >&2
compose up -d --wait "$TOOL-egress" mongo-test

if [ "$SKIP_PREP" = 0 ]; then
  prepare_deps
fi

# --- container command ------------------------------------------------------
TTY_ARGS=(-T)
if [ "$LOGIN" = 0 ] && [ "$SHELL_MODE" = 0 ] && [ ${#PASSTHROUGH[@]} -eq 0 ] && [ -t 0 ] && [ -t 1 ]; then
  TTY_ARGS=(-it)
fi

if [ "$LOGIN" = 1 ]; then
  TTY_ARGS=(-it)
  if [ "$TOOL" = "claude" ]; then
    CONTAINER_CMD=(claude auth login)
  else
    # Device auth avoids a localhost callback port inside the container.
    CONTAINER_CMD=(codex login --device-auth)
  fi
elif [ "$SHELL_MODE" = 1 ]; then
  CONTAINER_CMD=(bash)
elif [ ${#PASSTHROUGH[@]} -gt 0 ]; then
  CONTAINER_CMD=("${PASSTHROUGH[@]}")
elif [ -n "$PROMPT" ]; then
  if [ "$TOOL" = "claude" ]; then
    CONTAINER_CMD=(claude -p "$PROMPT")
    [ -z "$MODEL" ] || CONTAINER_CMD=(claude --model "$MODEL" -p "$PROMPT")
  else
    CONTAINER_CMD=(codex exec "$PROMPT")
    [ -z "$MODEL" ] || CONTAINER_CMD=(codex exec --model "$MODEL" "$PROMPT")
  fi
  if [ -t 0 ] && [ -t 1 ]; then TTY_ARGS=(-it); fi
elif [ -t 0 ] && [ -t 1 ]; then
  CONTAINER_CMD=("$TOOL")
  [ -z "$MODEL" ] || CONTAINER_CMD+=("--model" "$MODEL")
  TTY_ARGS=(-it)
else
  die "non-interactive use: pass --prompt TEXT, --login or a command after --"
fi

echo "$SCRIPT_NAME: launching ${CONTAINER_CMD[*]}" >&2
set +e
compose run --rm "${TTY_ARGS[@]}" "$TOOL" "${CONTAINER_CMD[@]}"
status=$?
set -e

if [ "$LOGIN" = 1 ] && [ "$status" = 0 ]; then
  if [ -n "$(find "$CREDENTIALS_DIR" -mindepth 1 -maxdepth 1 -print -quit)" ]; then
    echo "$SCRIPT_NAME: login state written to $CREDENTIALS_DIR (mode 700)" >&2
    echo "$SCRIPT_NAME: to revoke, sign out at the provider and run scripts/agents/remove-credentials.sh --tool $TOOL --force" >&2
  else
    echo "$SCRIPT_NAME: login finished but $CREDENTIALS_DIR is still empty" >&2
  fi
fi

if [ "$EXPORT_AFTER" = 1 ]; then
  "$SCRIPT_DIR/export-patch.sh" --state "$STATE_DIR/workspace.json"
fi

exit "$status"
