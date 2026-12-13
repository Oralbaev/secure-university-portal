#!/usr/bin/env bash
# Prove the Claude Code or Codex sandbox matches the hardening contract.
#
# Starts one detached sandbox container, inspects it, probes it from inside and
# checks the per-tool egress allowlist. No provider login is performed and no
# provider credential is needed. The provider allow-path probe is opt-in with
# AGENT_VERIFY_PROVIDER_PROBE=1 because it needs internet access.
set -euo pipefail

SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
REPO_ROOT=$(cd "$SCRIPT_DIR/../.." && pwd)
STATE_ROOT=${UNINET_AGENT_STATE:-$HOME/.local/share/uninet-agents}
TOOL=""
ENV_FILE=${AGENT_ENV_FILE:-$REPO_ROOT/.env.agents.example}
PROJECT_NAME=""
WORKSPACE=""
CREDENTIALS_ROOT=""
FAILURES=0

usage() {
  cat >&2 <<'EOF'
Usage: scripts/agents/verify-cli-sandbox.sh --tool claude|codex [options]

Options:
  --tool NAME          claude or codex (required).
  --env-file FILE      Compose env file (default: .env.agents.example).
  --project-name NAME  Isolated Compose project name.
  --workspace DIR      Workspace directory (default: a verify path under the state root).
  -h, --help           Show this help.

Environment:
  AGENT_VERIFY_PROVIDER_PROBE=1  Also probe an allowlisted provider host.
  AGENT_VERIFY_KEEP=1            Keep the verify workspace and credentials.
EOF
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --tool) TOOL="${2:?--tool needs a value}"; shift 2 ;;
    --env-file) ENV_FILE="${2:?--env-file needs a value}"; shift 2 ;;
    --project-name) PROJECT_NAME="${2:?--project-name needs a value}"; shift 2 ;;
    --workspace) WORKSPACE="${2:?--workspace needs a value}"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) usage; echo "verify-cli-sandbox.sh: unknown argument: $1" >&2; exit 1 ;;
  esac
done

case "$TOOL" in
  claude|codex) ;;
  '') usage; echo "verify-cli-sandbox.sh: --tool claude or --tool codex is required" >&2; exit 1 ;;
  *) echo "verify-cli-sandbox.sh: unsupported tool: $TOOL" >&2; exit 1 ;;
esac

[ "$(id -u)" != "0" ] || {
  echo "verify-cli-sandbox.sh: do not run as root; the sandbox mirrors your uid/gid" >&2
  exit 1
}
AGENT_UID=$(id -u)
AGENT_GID=$(id -g)
export AGENT_UID AGENT_GID

[ -f "$ENV_FILE" ] || {
  echo "verify-cli-sandbox.sh: missing $ENV_FILE" >&2
  exit 1
}

VERIFY_ROOT="$STATE_ROOT/verify-$TOOL"
WORKSPACE=${WORKSPACE:-$VERIFY_ROOT/workspace-$TOOL}
CREDENTIALS_ROOT=${AGENT_CREDENTIALS_ROOT:-$VERIFY_ROOT/credentials}
CREDENTIALS_DIR="$CREDENTIALS_ROOT/$TOOL"
STATE_DIR="$VERIFY_ROOT/state-$TOOL"
PROJECT_NAME=${PROJECT_NAME:-uninet-agents-verify-$TOOL}
CONTAINER="uninet-verify-$TOOL-$$"
OUT_PATCH="$VERIFY_ROOT/verify.patch"

export AGENT_WORKSPACE="$WORKSPACE"
export AGENT_CREDENTIALS_ROOT="$CREDENTIALS_ROOT"
if [ "$TOOL" = "claude" ]; then
  export AGENT_CLAUDE_CREDENTIALS="$CREDENTIALS_DIR"
  IMAGE="uninet-agents-claude:2.1.346"
  EXPECTED_VERSION="2.1.346"
  CONFIG_PATH="$REPO_ROOT/docker/agents/claude/managed-settings.json"
  CONFIG_DEST="/etc/claude-code/managed-settings.json"
  CREDENTIAL_DEST="/home/agent/.claude"
else
  export AGENT_CODEX_CREDENTIALS="$CREDENTIALS_DIR"
  IMAGE="uninet-agents-codex:0.177.4"
  EXPECTED_VERSION="0.177.4"
  CONFIG_PATH="$REPO_ROOT/docker/agents/codex/config.toml"
  CONFIG_DEST="/home/agent/.codex/config.toml"
  CREDENTIAL_DEST="/home/agent/.codex"
fi

pass() { printf 'ok   %s\n' "$*"; }
fail() { printf 'FAIL %s\n' "$*" >&2; FAILURES=$((FAILURES + 1)); }

check_ok() {
  local desc=$1
  shift
  if "$@" >/dev/null 2>&1; then pass "$desc"; else fail "$desc"; fi
}

check_fail() {
  local desc=$1
  shift
  if "$@" >/dev/null 2>&1; then fail "$desc"; else pass "$desc"; fi
}

compose() {
  docker compose --project-name "$PROJECT_NAME" --env-file "$ENV_FILE" \
    -f "$REPO_ROOT/compose.agents.yaml" "$@"
}

cleanup() {
  docker rm -f "$CONTAINER" >/dev/null 2>&1 || true
  compose --profile sandbox down -v --remove-orphans >/dev/null 2>&1 || true
  if [ "${AGENT_VERIFY_KEEP:-0}" != "1" ]; then
    rm -rf -- "$VERIFY_ROOT"
  fi
}
trap cleanup EXIT

mkdir -p "$VERIFY_ROOT"
chmod 700 "$VERIFY_ROOT"
mkdir -p "$CREDENTIALS_DIR"
chmod 700 "$CREDENTIALS_DIR"

echo "== compose syntax =="
check_ok "compose config is valid" compose config --quiet
check_ok "sandbox profile config is valid" compose --profile sandbox config --quiet

compose --profile sandbox config --format json | node -e '
let raw = "";
process.stdin.on("data", (chunk) => { raw += chunk; });
process.stdin.on("end", () => {
  const tool = process.argv[1];
  const service = JSON.parse(raw).services?.[tool];
  if (!service) { console.error("service missing"); process.exit(1); }
  const env = service.environment || {};
  const bad = [
    "ANTHROPIC_API_KEY", "OPENAI_API_KEY", "DEEPSEEK_API_KEY",
    "LITELLM_API_KEY", "LITELLM_MASTER_KEY", "POSTGRES_PASSWORD",
  ].filter((key) => key in env);
  if (bad.length) { console.error("unexpected environment: " + bad.join(", ")); process.exit(1); }
  const networks = Object.keys(service.networks || {});
  const expected = ["ai-internal", `ai-proxy-${tool}`].sort();
  if (JSON.stringify(networks.sort()) !== JSON.stringify(expected)) {
    console.error("unexpected networks: " + networks.join(", "));
    process.exit(1);
  }
});
' "$TOOL"

echo "== image =="
compose build "$TOOL" "$TOOL-egress"
version=$(
  docker run --rm --network none --user "$AGENT_UID:$AGENT_GID" --read-only \
    --tmpfs /tmp --tmpfs "/run:rw,uid=$AGENT_UID,gid=$AGENT_GID,mode=0700" \
    --tmpfs "/home/agent:rw,uid=$AGENT_UID,gid=$AGENT_GID,mode=0700" \
    -e HOME=/home/agent --entrypoint "$TOOL" "$IMAGE" --version 2>/dev/null
)
case "$version" in
  *"$EXPECTED_VERSION"*) pass "$TOOL version is $EXPECTED_VERSION" ;;
  *) fail "$TOOL version is '$version', expected '$EXPECTED_VERSION'" ;;
esac

echo "== workspace =="
UNINET_AGENT_STATE="$VERIFY_ROOT" "$SCRIPT_DIR/run-cli.sh" --tool "$TOOL" \
  --project-name "$PROJECT_NAME" --env-file "$ENV_FILE" \
  --workspace "$WORKSPACE" --prepare-only --skip-deps

echo "== services =="
compose up -d --wait "$TOOL-egress" mongo-test

compose run -d --rm --name "$CONTAINER" --no-deps "$TOOL" sleep 900 >/dev/null

echo "== docker inspect =="
node - "$CONTAINER" "$WORKSPACE" "$CREDENTIALS_DIR" "$CREDENTIAL_DEST" \
  "$CONFIG_PATH" "$CONFIG_DEST" "$AGENT_UID:$AGENT_GID" "$PROJECT_NAME" "$TOOL" <<'NODE'
const { execFileSync } = require('node:child_process')
const path = require('node:path')

const [name, workspace, credentials, credentialDest, configPath, configDest, identity, project, tool] =
  process.argv.slice(2)
const [uid, gid] = identity.split(':')
const info = JSON.parse(execFileSync('docker', ['inspect', name], { encoding: 'utf8' }))[0]
const c = info.Config
const h = info.HostConfig
let failures = 0

const ok = (desc, cond) => {
  if (cond) console.log(`ok   ${desc}`)
  else { console.error(`FAIL ${desc}`); failures += 1 }
}

ok(`runs as ${identity}`, c.User === identity)
ok('root filesystem is read-only', h.ReadonlyRootfs === true)
ok('no Linux capabilities', Array.isArray(h.CapDrop) && h.CapDrop.includes('ALL'))
ok('no added capabilities', !h.CapAdd || h.CapAdd.length === 0)
ok('no-new-privileges', (h.SecurityOpt || []).includes('no-new-privileges:true'))
ok('not privileged', h.Privileged === false)
ok('init process', h.Init === true)
ok('memory limit 2g', h.Memory === 2 * 1024 ** 3)
ok('cpu limit 2', h.NanoCpus === 2_000_000_000)
ok('pids limit 512', h.PidsLimit === 512)
ok('shm 256m', h.ShmSize === 256 * 1024 ** 2)

const ulimits = Object.fromEntries((h.Ulimits || []).map((u) => [u.Name, u]))
ok('nofile 4096', ulimits.nofile && ulimits.nofile.Soft === 4096 && ulimits.nofile.Hard === 4096)

const tmpfs = h.Tmpfs || {}
ok('tmpfs /tmp', Boolean(tmpfs['/tmp']))
ok('tmpfs /run', Boolean(tmpfs['/run']) && tmpfs['/run'].includes(`uid=${uid}`))
ok('tmpfs /home/agent', Boolean(tmpfs['/home/agent']) &&
  tmpfs['/home/agent'].includes(`uid=${uid}`) &&
  tmpfs['/home/agent'].includes(`gid=${gid}`))

const mounts = info.Mounts || []
const byDest = Object.fromEntries(mounts.map((m) => [m.Destination, m]))
ok('workspace bind mount', byDest['/workspace'] &&
  path.resolve(byDest['/workspace'].Source) === path.resolve(workspace))
ok('credential bind mount', Boolean(byDest[credentialDest]) &&
  path.resolve(byDest[credentialDest].Source) === path.resolve(credentials) &&
  byDest[credentialDest].RW === true)
ok('system config is read-only', Boolean(byDest[configDest]) &&
  byDest[configDest].RW === false &&
  path.resolve(byDest[configDest].Source) === path.resolve(configPath))
ok('no docker socket mount', !mounts.some((m) => m.Destination.includes('docker.sock')))
ok('no host home mount', !mounts.some((m) => m.Source === '/home' || m.Source === process.env.HOME))

const binds = mounts.filter((m) => m.Type === 'bind').map((m) => m.Destination).sort()
const expectedBinds = [configDest, credentialDest, '/workspace'].sort()
ok('exactly the workspace, credentials and config are bind-mounted',
  JSON.stringify(binds) === JSON.stringify(expectedBinds))

const networks = Object.keys(info.NetworkSettings.Networks || {})
const expectedNetworks = [`${project}_ai-internal`, `${project}_ai-proxy-${tool}`].sort()
ok('only the internal and per-tool proxy networks',
  JSON.stringify(networks.sort()) === JSON.stringify(expectedNetworks))
ok('not on the internet-facing egress network',
  !networks.some((network) => network.endsWith('_ai-egress')))

const env = c.Env || []
const hasEnv = (prefix) => env.some((line) => line.startsWith(prefix))
ok('HOME is the tmpfs home', hasEnv('HOME=/home/agent'))
ok('egress proxy is set', hasEnv(`AGENT_EGRESS_PROXY=http://${tool}-egress:3128`))
ok('no provider key in the sandbox',
  !hasEnv('ANTHROPIC_API_KEY=') && !hasEnv('OPENAI_API_KEY=') && !hasEnv('DEEPSEEK_API_KEY='))
ok('no gateway key in the sandbox', !hasEnv('LITELLM_API_KEY=') && !hasEnv('LITELLM_MASTER_KEY='))
ok('no database password in the sandbox', !hasEnv('POSTGRES_PASSWORD='))

const ports = h.PortBindings || {}
ok('no published ports', Object.keys(ports).length === 0)
ok('working directory is /workspace', c.WorkingDir === '/workspace')

process.exit(failures === 0 ? 0 : 1)
NODE

echo "== runtime =="
check_fail "/etc is not writable" docker exec "$CONTAINER" sh -c 'touch /etc/agent-should-fail'
check_ok "/workspace is writable" docker exec "$CONTAINER" sh -c 'printf x > /workspace/.verify-write && rm /workspace/.verify-write'
check_ok "/tmp is writable" docker exec "$CONTAINER" sh -c 'printf x > /tmp/.verify-write && rm /tmp/.verify-write'
check_ok "/tmp is executable" docker exec "$CONTAINER" \
  sh -c 'printf "#!/bin/sh\nexit 0\n" > /tmp/exec-probe && chmod 700 /tmp/exec-probe && /tmp/exec-probe && rm /tmp/exec-probe'
check_ok "credential directory is writable" docker exec "$CONTAINER" \
  sh -c "printf x > \"$CREDENTIAL_DEST/.verify-write\" && rm \"$CREDENTIAL_DEST/.verify-write\""
check_ok "credential directory is mode 700" docker exec "$CONTAINER" \
  sh -c "[ \"\$(stat -c '%a' \"$CREDENTIAL_DEST\")\" = 700 ]"
check_ok "no .env in the workspace" docker exec "$CONTAINER" test ! -e /workspace/.env
check_ok "no .ssh home" docker exec "$CONTAINER" test ! -e /home/agent/.ssh
check_ok "no .aws home" docker exec "$CONTAINER" test ! -e /home/agent/.aws
check_ok "no gh config" docker exec "$CONTAINER" test ! -e /home/agent/.config/gh
check_ok "no docker socket" docker exec "$CONTAINER" test ! -e /run/docker.sock
check_ok "no host git config" docker exec "$CONTAINER" test ! -e /home/agent/.gitconfig
check_ok "baseline commit present" docker exec "$CONTAINER" sh -c 'git -C /workspace log --oneline -1 >/dev/null'
check_ok "no remote is configured" docker exec "$CONTAINER" sh -c '[ -z "$(git -C /workspace remote)" ]'
check_ok "$TOOL version inside the sandbox" docker exec "$CONTAINER" \
  sh -c "[ \"\$($TOOL --version)\" ] && $TOOL --version | grep -F '$EXPECTED_VERSION'"
check_ok "system config is present and read-only" docker exec "$CONTAINER" \
  sh -c "test -r '$CONFIG_DEST' && test ! -w '$CONFIG_DEST'"

echo "== network =="
check_ok "egress proxy is reachable" docker exec "$CONTAINER" node -e '
const net = require("node:net")
const socket = net.connect(3128, process.env.AGENT_TOOL + "-egress")
const done = (code) => { socket.destroy(); process.exit(code) }
socket.on("connect", () => done(0))
socket.on("error", () => done(1))
setTimeout(() => done(1), 5000)
'
check_ok "mongo-test is reachable" docker exec "$CONTAINER" node -e '
const net = require("node:net")
const socket = net.connect(27017, "mongo-test")
const done = (code) => { socket.destroy(); process.exit(code) }
socket.on("connect", () => done(0))
socket.on("error", () => done(1))
setTimeout(() => done(1), 5000)
'
check_fail "external HTTPS bypassing the proxy is blocked" docker exec "$CONTAINER" \
  env -u HTTP_PROXY -u HTTPS_PROXY -u ALL_PROXY -u AGENT_EGRESS_PROXY \
  curl -sS --max-time 6 -o /dev/null https://example.com
check_fail "external HTTP bypassing the proxy is blocked" docker exec "$CONTAINER" \
  env -u HTTP_PROXY -u HTTPS_PROXY -u ALL_PROXY -u AGENT_EGRESS_PROXY \
  curl -sS --max-time 6 -o /dev/null http://1.1.1.1/
check_fail "the proxy rejects a non-allowlisted host" docker exec "$CONTAINER" \
  curl -sS --max-time 6 -o /dev/null https://example.com
check_ok "the proxy logged the denied host" \
  sh -c "docker logs $CONTAINER 2>/dev/null >/dev/null; docker logs ${PROJECT_NAME}-${TOOL}-egress-1 2>&1 | grep -q TCP_DENIED"

if [ "${AGENT_VERIFY_PROVIDER_PROBE:-0}" = "1" ]; then
  if [ "$TOOL" = "claude" ]; then PROBE=https://api.anthropic.com/; else PROBE=https://chatgpt.com/; fi
  check_ok "an allowlisted provider host is reachable" docker exec "$CONTAINER" \
    curl -sS --max-time 15 -o /dev/null "$PROBE"
else
  pass "provider allow-path probe skipped (set AGENT_VERIFY_PROVIDER_PROBE=1 to enable)"
fi

echo "== patch export =="
rm -f "$OUT_PATCH"
"$SCRIPT_DIR/export-patch.sh" --state "$STATE_DIR/workspace.json" --out "$OUT_PATCH" >/dev/null
check_ok "state-file export works" test -f "$OUT_PATCH"
check_ok "patch file is mode 600" test "$(stat -c '%a' "$OUT_PATCH")" = 600

echo
if [ "$FAILURES" -eq 0 ]; then
  echo "verify-cli-sandbox.sh: all checks passed for $TOOL"
  exit 0
fi
echo "verify-cli-sandbox.sh: $FAILURES check(s) failed for $TOOL" >&2
exit 1
