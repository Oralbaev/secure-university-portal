#!/usr/bin/env bash
# Remove the local Claude Code or Codex credential directory.
#
# This is the local half of revocation. Sign out at the provider as well so the
# server-side session or refresh token is invalidated.
set -euo pipefail

SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
STATE_ROOT=${UNINET_AGENT_STATE:-$HOME/.local/share/uninet-agents}
TOOL=""
FORCE=0

usage() {
  cat >&2 <<'EOF'
Usage: scripts/agents/remove-credentials.sh --tool claude|codex [--force]

Removes ~/.local/share/uninet-agents/credentials/<tool> (or
$AGENT_CREDENTIALS_ROOT/<tool>). The workspace and patches are untouched.

Also sign out at the provider to invalidate the server-side session or refresh
token. Without --force the command asks for confirmation.
EOF
}

die() {
  echo "remove-credentials.sh: $*" >&2
  exit 1
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --tool) TOOL="${2:?--tool needs a value}"; shift 2 ;;
    --force) FORCE=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) usage; die "unknown argument: $1" ;;
  esac
done

case "$TOOL" in
  claude|codex) ;;
  '') usage; die "--tool claude or --tool codex is required" ;;
  *) die "unsupported tool: $TOOL" ;;
esac

CREDENTIALS_ROOT=${AGENT_CREDENTIALS_ROOT:-$STATE_ROOT/credentials}
DIR="$CREDENTIALS_ROOT/$TOOL"

[ -L "$DIR" ] && die "refusing to follow a symlink: $DIR"

REAL=$(realpath -m "$DIR")
case "$REAL" in
  /|"$HOME"|"$(cd "$SCRIPT_DIR/../.." && pwd)") die "refusing to remove $REAL" ;;
esac
case "$REAL" in
  */"$TOOL") ;;
  *) die "unexpected credential path: $REAL" ;;
esac

if [ ! -e "$REAL" ]; then
  echo "remove-credentials.sh: nothing at $REAL" >&2
  exit 0
fi

if [ "$FORCE" != 1 ]; then
  printf 'Remove %s? [y/N] ' "$REAL" >&2
  read -r answer
  case "$answer" in
    y|Y|yes|YES) ;;
    *) echo "remove-credentials.sh: cancelled" >&2; exit 1 ;;
  esac
fi

rm -rf -- "$REAL"
echo "remove-credentials.sh: removed $REAL" >&2
echo "remove-credentials.sh: now sign out at the provider so the server-side token is invalidated" >&2
