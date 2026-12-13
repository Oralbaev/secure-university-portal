#!/bin/sh
# Entrypoint for the isolated OpenCode sandbox.
#
# Fails closed before the agent starts: wrong identity, a Docker socket, a
# missing gateway key, an unwritable home, or an unreachable gateway all abort
# the container instead of degrading into an unguarded session.
set -eu

die() {
  echo "agent-entrypoint: $*" >&2
  exit 64
}

[ "$(id -u)" = "${AGENT_UID:-1000}" ] || die "must run as uid ${AGENT_UID:-1000}"
[ "$(id -g)" = "${AGENT_GID:-1000}" ] || die "must run as gid ${AGENT_GID:-1000}"

# The sandbox must never be able to talk to the host daemon.
if [ -S /var/run/docker.sock ] || [ -S /run/docker.sock ]; then
  die "Docker socket must not be present in the sandbox"
fi

case "${LITELLM_API_KEY:-}" in
  '') die "LITELLM_API_KEY is required (use scripts/agents/new-key.sh)" ;;
  *[![:print:]]*) die "LITELLM_API_KEY contains non-printable characters" ;;
esac

case "${LITELLM_BASE_URL:-}" in
  '') die "LITELLM_BASE_URL is required" ;;
esac

[ -d /workspace ] || die "/workspace is not mounted"
[ -w /workspace ] || die "/workspace is not writable"
[ -w "${HOME:-/home/agent}" ] || die "HOME is not writable"

cd /workspace

# Wait for the gateway before the TUI or `opencode run` starts. CI and offline
# test commands skip the probe because they never call a model.
if [ "${1:-}" = "opencode" ]; then
  node -e '
const base = process.env.LITELLM_BASE_URL.replace(/\/+$/, "");
const url = base + "/health/liveliness";
const deadline = Date.now() + 60000;
const attempt = async () => {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(3000) });
    if (res.ok) return;
    throw new Error("HTTP " + res.status);
  } catch (err) {
    if (Date.now() > deadline) {
      console.error("agent-entrypoint: gateway unreachable at " + url + ": " + err.message);
      process.exit(70);
    }
    await new Promise((r) => setTimeout(r, 1000));
    return attempt();
  }
};
attempt();
' || die "gateway readiness check failed"
fi

exec "$@"
