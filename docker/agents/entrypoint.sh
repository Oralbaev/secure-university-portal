#!/bin/sh
# Entrypoint for the isolated UNINET coding-agent sandboxes.
#
# Fails closed before the agent starts: wrong identity, a Docker socket, a
# missing gateway key (OpenCode), a missing credential directory (Claude/Codex),
# an unwritable home, or an unreachable model path all abort the container
# instead of degrading into an unguarded session.
#
# AGENT_TOOL is set by Compose. When it is unset the command name is used so a
# direct `docker run ... opencode|claude|codex` behaves the same way.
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

[ -d /workspace ] || die "/workspace is not mounted"
[ -w /workspace ] || die "/workspace is not writable"
[ -w "${HOME:-/home/agent}" ] || die "HOME is not writable"

case "${AGENT_TOOL:-}" in
  '') case "${1:-}" in
        opencode*) AGENT_TOOL=opencode ;;
        claude*) AGENT_TOOL=claude ;;
        codex*) AGENT_TOOL=codex ;;
        *) AGENT_TOOL=opencode ;;
      esac ;;
  opencode|claude|codex) ;;
  *) die "unsupported AGENT_TOOL: ${AGENT_TOOL}" ;;
esac
export AGENT_TOOL

wait_for_gateway() {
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
'
}

wait_for_egress_proxy() {
  node -e '
const net = require("node:net");
const url = new URL(process.env.AGENT_EGRESS_PROXY);
const host = url.hostname;
const port = Number(url.port || 3128);
const deadline = Date.now() + 60000;
const attempt = () => {
  const socket = net.connect({ host, port });
  let settled = false;
  const finish = (ok) => {
    if (settled) return;
    settled = true;
    socket.destroy();
    if (ok) process.exit(0);
    if (Date.now() > deadline) {
      console.error("agent-entrypoint: egress proxy unreachable at " + host + ":" + port);
      process.exit(70);
    }
    setTimeout(attempt, 1000);
  };
  socket.once("connect", () => finish(true));
  socket.once("error", () => finish(false));
  socket.setTimeout(2000, () => finish(false));
};
attempt();
'
}

case "$AGENT_TOOL" in
  opencode)
    case "${LITELLM_API_KEY:-}" in
      '') die "LITELLM_API_KEY is required (use scripts/agents/new-key.sh)" ;;
      *[![:print:]]*) die "LITELLM_API_KEY contains non-printable characters" ;;
    esac
    case "${LITELLM_BASE_URL:-}" in
      '') die "LITELLM_BASE_URL is required" ;;
    esac
    # CI and offline test commands skip the probe because they never call a model.
    if [ "${1:-}" = "opencode" ]; then
      wait_for_gateway || die "gateway readiness check failed"
    fi
    ;;
  claude)
    case "${CLAUDE_CONFIG_DIR:-}" in
      '') die "CLAUDE_CONFIG_DIR is required" ;;
    esac
    [ -d "$CLAUDE_CONFIG_DIR" ] || die "credential directory missing: $CLAUDE_CONFIG_DIR"
    [ -w "$CLAUDE_CONFIG_DIR" ] || die "credential directory is not writable: $CLAUDE_CONFIG_DIR"
    case "${AGENT_EGRESS_PROXY:-}" in
      '') die "AGENT_EGRESS_PROXY is required" ;;
    esac
    [ -z "${ANTHROPIC_API_KEY:-}" ] || die "ANTHROPIC_API_KEY must not be set; use native subscription login"
    # Only the actual CLI needs the proxy; `sh`/`sleep` are used by contract tests.
    case "${1:-}" in
      claude*) wait_for_egress_proxy || die "egress proxy readiness check failed" ;;
    esac
    ;;
  codex)
    case "${CODEX_HOME:-}" in
      '') die "CODEX_HOME is required" ;;
    esac
    [ -d "$CODEX_HOME" ] || die "credential directory missing: $CODEX_HOME"
    [ -w "$CODEX_HOME" ] || die "credential directory is not writable: $CODEX_HOME"
    case "${AGENT_EGRESS_PROXY:-}" in
      '') die "AGENT_EGRESS_PROXY is required" ;;
    esac
    [ -z "${OPENAI_API_KEY:-}" ] || die "OPENAI_API_KEY must not be set; use native ChatGPT login"
    case "${1:-}" in
      codex*) wait_for_egress_proxy || die "egress proxy readiness check failed" ;;
    esac
    ;;
esac

cd /workspace
exec "$@"
