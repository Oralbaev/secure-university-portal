#!/usr/bin/env bash
# Export the sandbox workspace changes as a patch without running anything
# from the workspace.
#
# The agent owns the workspace, including its .git directory. Before reading
# the diff we validate the layout and restore the trusted repository config
# captured at workspace creation, then run git with hooks, filters, fsmonitor,
# external diff drivers and system/global config disabled. Nothing from the
# workspace is executed on the host.
set -euo pipefail

SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
STATE_ROOT=${UNINET_AGENT_STATE:-$HOME/.local/share/uninet-agents}
STATE_FILE=""
WORKSPACE=""
OUT=""
BASELINE=""
TRUSTED_CONFIG=""
CLEAN=0

usage() {
  cat >&2 <<'EOF'
Usage: scripts/agents/export-patch.sh [options]

Options:
  --workspace DIR       Workspace to export (default: from state, else the
                        default workspace path).
  --state FILE          Workspace state JSON (default: <state>/workspace.json).
  --baseline SHA        Baseline commit (default: from state; required when
                        the state file is missing).
  --trusted-config FILE Trusted .git/config (default: from state).
  --out FILE            Patch path (default: <state>/patches/<utc>.patch).
  --clean               Remove the workspace after a successful export.
  -h, --help            Show this help.

Exit codes:
  0  patch written
  1  invalid arguments or usage
  2  workspace/state failed a safety check
  3  git could not produce the patch
EOF
}

die() {
  echo "export-patch.sh: $*" >&2
  exit "${2:-1}"
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --workspace) WORKSPACE="${2:?--workspace needs a value}"; shift 2 ;;
    --state) STATE_FILE="${2:?--state needs a value}"; shift 2 ;;
    --baseline) BASELINE="${2:?--baseline needs a value}"; shift 2 ;;
    --trusted-config) TRUSTED_CONFIG="${2:?--trusted-config needs a value}"; shift 2 ;;
    --out) OUT="${2:?--out needs a value}"; shift 2 ;;
    --clean) CLEAN=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) usage; die "unknown argument: $1" ;;
  esac
done

STATE_ROOT=$(mkdir -p "$STATE_ROOT" && cd "$STATE_ROOT" && pwd -P)
STATE_FILE=${STATE_FILE:-$STATE_ROOT/state/workspace.json}

# Explicit mode: the caller supplies the baseline and the trusted config (used
# by verify-sandbox.sh and tests). State mode: read the metadata the wrapper
# wrote and refuse to leave the sandbox state directory.
EXPLICIT=0
if [ -n "$BASELINE" ] && [ -n "$TRUSTED_CONFIG" ]; then
  EXPLICIT=1
  [ -n "$WORKSPACE" ] || die "--workspace is required with --baseline" 1
else
  [ -f "$STATE_FILE" ] || die "no state file; pass --baseline and --trusted-config" 2
  IFS=$'\t' read -r state_ws state_baseline state_config < <(
    node -e '
const fs = require("node:fs");
const path = require("node:path");
const s = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
if (!s || typeof s.workspace !== "string" || typeof s.baseline !== "string") {
  throw new Error("malformed state file");
}
process.stdout.write([
  s.workspace,
  s.baseline,
  path.join(path.dirname(process.argv[1]), "git-config.trusted"),
].join("\t") + "\n");
' "$STATE_FILE"
  ) || die "cannot read $STATE_FILE" 2

  if [ -n "$WORKSPACE" ] && [ "$(realpath -m "$WORKSPACE")" != "$(realpath -m "$state_ws")" ]; then
    echo "export-patch.sh: ignoring --workspace; using the recorded workspace" >&2
  fi
  WORKSPACE=$state_ws
  BASELINE=$state_baseline
  TRUSTED_CONFIG=$state_config
fi

WORKSPACE=$(realpath -e "$WORKSPACE" 2>/dev/null) || die "workspace not found" 2
[ -n "$BASELINE" ] || die "baseline commit is required" 1
[ -n "$TRUSTED_CONFIG" ] || die "trusted config is required" 1
[ -f "$TRUSTED_CONFIG" ] || die "trusted config not found: $TRUSTED_CONFIG" 2

# A state-derived workspace must sit under the sandbox state directory. This
# blocks a tampered state file from diffing the host checkout. Explicit mode is
# the test harness and may point at a scratch directory.
if [ "$EXPLICIT" = 0 ]; then
  case "$WORKSPACE/" in
    "$STATE_ROOT"/*) ;;
    *) die "workspace $WORKSPACE is outside $STATE_ROOT" 2 ;;
  esac
fi

[ -d "$WORKSPACE" ] || die "workspace is not a directory: $WORKSPACE" 2
[ -L "$WORKSPACE/.git" ] && die "workspace .git is a symlink" 2
[ -f "$WORKSPACE/.git" ] && die "workspace .git is a gitdir file" 2
[ -d "$WORKSPACE/.git" ] || die "workspace has no .git directory" 2

# Restore the config captured before the agent ran. Any fsmonitor, filter,
# hook path or alias the agent added is discarded.
cp -- "$TRUSTED_CONFIG" "$WORKSPACE/.git/config"
chmod 600 "$WORKSPACE/.git/config"

TMP_HOME=$(mktemp -d)
trap 'rm -rf -- "$TMP_HOME"' EXIT

git_safe() {
  HOME="$TMP_HOME" \
  GIT_CONFIG_NOSYSTEM=1 \
  GIT_CONFIG_GLOBAL=/dev/null \
  GIT_ATTR_NOSYSTEM=1 \
  GIT_OPTIONAL_LOCKS=0 \
  git \
    -c core.hooksPath=/dev/null \
    -c core.fsmonitor=false \
    -c core.untrackedCache=false \
    -c diff.external= \
    -c interactive.diffFilter= \
    -C "$WORKSPACE" "$@"
}

git_safe cat-file -e "$BASELINE^{commit}" 2>/dev/null ||
  die "baseline $BASELINE is not present in the workspace" 3

git_safe add -A -- . >/dev/null 2>&1 || die "git add failed" 3

if [ -z "$OUT" ]; then
  mkdir -p "$STATE_ROOT/patches"
  OUT="$STATE_ROOT/patches/$(date -u +%Y%m%dT%H%M%SZ).patch"
fi
mkdir -p "$(dirname "$OUT")"
OUT=$(realpath -m "$OUT")

case "$OUT" in
  *.patch) ;;
  *) die "--out must end in .patch" 1 ;;
esac

# A patch written into the workspace would be staged by the next export.
case "$OUT/" in
  "$WORKSPACE"/*) die "--out must be outside the workspace" 1 ;;
esac

umask 077
git_safe --no-pager diff --cached \
  --binary --no-ext-diff --no-textconv --full-index "$BASELINE" > "$OUT" ||
  die "git diff failed" 3

chmod 600 "$OUT"
sha256sum "$OUT" > "$OUT.sha256"
chmod 600 "$OUT.sha256"

git_safe --no-pager diff --cached --stat "$BASELINE" > "$OUT.stat" || true
chmod 600 "$OUT.stat"

if [ ! -s "$OUT" ]; then
  echo "export-patch.sh: no changes since $BASELINE" >&2
else
  echo "export-patch.sh: wrote $OUT" >&2
  cat "$OUT.stat" >&2
fi

if [ "$CLEAN" = 1 ]; then
  rm -rf -- "$WORKSPACE"
  rm -f -- "$STATE_FILE" "$(dirname "$STATE_FILE")/git-config.trusted"
  echo "export-patch.sh: removed $WORKSPACE" >&2
fi

echo "$OUT"
