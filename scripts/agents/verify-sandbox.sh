#!/usr/bin/env bash
# Prove the OpenCode sandbox matches the Phase 1C contract.
#
# Starts one detached sandbox container, inspects it, probes it from inside,
# and runs a tampered-workspace export test. The gateway and the disposable
# database are started for the reachability checks.
set -euo pipefail

SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
REPO_ROOT=$(cd "$SCRIPT_DIR/../.." && pwd)
STATE_ROOT=${UNINET_AGENT_STATE:-$HOME/.local/share/uninet-agents}
WORKSPACE=${AGENT_WORKSPACE:-$STATE_ROOT/workspace}
IMAGE=uninet-agents-opencode:2.5.1
CONTAINER="uninet-agent-verify-$$"
PROJECT_NAME=${AGENT_VERIFY_PROJECT:-uninet-agents-verify}
FAILURES=0

# The contract test uses the placeholder env by default and an isolated
# project, so it never touches a real gateway (or its database volume).
ENV_FILE=${AGENT_ENV_FILE:-$REPO_ROOT/.env.agents.example}
# The sandbox reaches litellm over the Compose network; this only keeps the
# loopback publish from colliding with a running gateway.
LITELLM_PORT=${AGENT_VERIFY_PORT:-4401}
export LITELLM_PORT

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

check_exit() {
  local desc=$1 expected=$2
  shift 2
  local status=0
  "$@" >/dev/null 2>&1 || status=$?
  if [ "$status" = "$expected" ]; then pass "$desc"; else
    fail "$desc (expected exit $expected, got $status)"
  fi
}

compose() {
  docker compose --project-name "$PROJECT_NAME" --env-file "$ENV_FILE" \
    -f "$REPO_ROOT/compose.agents.yaml" "$@"
}

cleanup() {
  docker rm -f "$CONTAINER" >/dev/null 2>&1 || true
  compose --profile sandbox down -v --remove-orphans >/dev/null 2>&1 || true
}
trap cleanup EXIT

[ "$(id -u)" != "0" ] || {
  echo "verify-sandbox.sh: do not run as root; the sandbox mirrors your uid/gid" >&2
  exit 1
}
AGENT_UID=$(id -u)
AGENT_GID=$(id -g)
export AGENT_UID AGENT_GID

[ -f "$ENV_FILE" ] || {
  echo "verify-sandbox.sh: missing $ENV_FILE" >&2
  exit 1
}

export AGENT_WORKSPACE="$WORKSPACE"

echo "== compose syntax =="
check_ok "compose config is valid" compose config --quiet
check_ok "CI overlay stays valid" \
  docker compose --project-name "$PROJECT_NAME" --env-file "$ENV_FILE" \
    -f "$REPO_ROOT/compose.agents.yaml" \
    -f "$REPO_ROOT/compose.agents.ci.yaml" config --quiet

if compose config 2>/dev/null | grep -q 'LITELLM_API_KEY'; then
  fail "compose must not declare the agent key"
else
  pass "compose does not declare the agent key"
fi

echo "== image =="
compose build opencode
version=$(
  docker run --rm --network none --user "$AGENT_UID:$AGENT_GID" --read-only \
    --tmpfs /tmp --tmpfs "/home/agent:rw,uid=$AGENT_UID,gid=$AGENT_GID,mode=0700" \
    -e HOME=/home/agent \
    --entrypoint /usr/local/bin/opencode "$IMAGE" --version 2>/dev/null
)
if [ "$version" = "opencode v2.5.1" ]; then pass "OpenCode is exactly v2.5.1"; else
  fail "OpenCode version is '$version', expected 'opencode v2.5.1'"
fi

echo "== workspace =="
"$SCRIPT_DIR/run.sh" --project-name "$PROJECT_NAME" --env-file "$ENV_FILE" \
  --workspace "$WORKSPACE" --prepare-only --skip-deps

echo "== services =="
compose up -d --wait litellm mongo-test

compose run -d --rm --name "$CONTAINER" --no-deps \
  -e LITELLM_API_KEY=sk-verify-sandbox opencode sleep 900 >/dev/null

echo "== docker inspect =="
node - "$CONTAINER" "$WORKSPACE" "$REPO_ROOT/docker/agents/opencode/opencode.json" "$AGENT_UID:$AGENT_GID" "$PROJECT_NAME" <<'NODE'
const { execFileSync } = require('node:child_process')
const path = require('node:path')

const [name, workspace, configPath, identity, project] = process.argv.slice(2)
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
ok('system config is read-only',
  byDest['/etc/opencode/opencode.json'] &&
  byDest['/etc/opencode/opencode.json'].RW === false &&
  path.resolve(byDest['/etc/opencode/opencode.json'].Source) === path.resolve(configPath))
ok('no docker socket mount', !mounts.some((m) => m.Destination.includes('docker.sock')))
const binds = mounts.filter((m) => m.Type === 'bind').map((m) => m.Destination).sort()
ok('exactly the workspace and config are bind-mounted',
  JSON.stringify(binds) === JSON.stringify(['/etc/opencode/opencode.json', '/workspace']))

const networks = Object.keys(info.NetworkSettings.Networks || {})
ok('only the ai-internal network',
  networks.length === 1 && networks[0] === `${project}_ai-internal`)

const env = c.Env || []
const hasEnv = (prefix) => env.some((line) => line.startsWith(prefix))
ok('HOME is the tmpfs home', hasEnv('HOME=/home/agent'))
ok('gateway URL is internal', hasEnv('LITELLM_BASE_URL=http://litellm:4000'))
ok('no Gemini key in the sandbox', !c.Env.some((item) => item.startsWith('GEMINI_API_KEY=')))
ok('no provider key in the sandbox', !hasEnv('DEEPSEEK_API_KEY='))
ok('no gateway master key in the sandbox', !hasEnv('LITELLM_MASTER_KEY='))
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
check_ok "/tmp is executable (TUI render library)" docker exec "$CONTAINER" \
  sh -c 'printf "#!/bin/sh\nexit 0\n" > /tmp/exec-probe && chmod 700 /tmp/exec-probe && /tmp/exec-probe && rm /tmp/exec-probe'
check_ok "/home/agent is writable" docker exec "$CONTAINER" sh -c 'printf x > /home/agent/.verify-write && rm /home/agent/.verify-write'
check_ok "no .env in the workspace" docker exec "$CONTAINER" test ! -e /workspace/.env
check_ok "no .ssh home" docker exec "$CONTAINER" test ! -e /home/agent/.ssh
check_ok "no .aws home" docker exec "$CONTAINER" test ! -e /home/agent/.aws
check_ok "no gh config" docker exec "$CONTAINER" test ! -e /home/agent/.config/gh
check_ok "no docker socket" docker exec "$CONTAINER" test ! -e /run/docker.sock
check_ok "no host git config" docker exec "$CONTAINER" test ! -e /home/agent/.gitconfig
check_ok "baseline commit present" docker exec "$CONTAINER" sh -c 'git -C /workspace log --oneline -1 >/dev/null'
check_ok "no remote is configured" docker exec "$CONTAINER" sh -c '[ -z "$(git -C /workspace remote)" ]'
check_ok "OpenCode version inside the sandbox" docker exec "$CONTAINER" \
  sh -c '[ "$(opencode --version)" = "opencode v2.5.1" ]'
check_ok "OpenCode accepts the system config" docker exec \
  -e LITELLM_API_KEY=sk-verify-sandbox "$CONTAINER" opencode debug config

echo "== network =="
check_ok "litellm is reachable" docker exec "$CONTAINER" node -e '
fetch("http://litellm:4000/health/liveliness", { signal: AbortSignal.timeout(5000) })
  .then((r) => process.exit(r.ok ? 0 : 1))
  .catch(() => process.exit(1))
'
check_ok "mongo-test is reachable" docker exec "$CONTAINER" node -e '
const net = require("node:net")
const socket = net.connect(27017, "mongo-test")
const done = (code) => { socket.destroy(); process.exit(code) }
socket.on("connect", () => done(0))
socket.on("error", () => done(1))
setTimeout(() => done(1), 5000)
'
check_fail "external HTTPS is blocked" docker exec "$CONTAINER" node -e '
fetch("https://api.deepseek.com/", { signal: AbortSignal.timeout(5000) })
  .then(() => process.exit(0))
  .catch(() => process.exit(1))
'
check_fail "external HTTP is blocked" docker exec "$CONTAINER" node -e '
fetch("http://1.1.1.1/", { signal: AbortSignal.timeout(5000) })
  .then(() => process.exit(0))
  .catch(() => process.exit(1))
'
docker exec "$CONTAINER" node -e '
require("node:dns").lookup("example.com", (err, address) => {
  console.log(err ? `info external DNS: ${err.code}` : `info external DNS resolves (egress still blocked): ${address}`)
})
' || true
pass "external DNS result recorded above (egress is the enforced boundary)"

echo "== patch export safety =="
TMP=$(mktemp -d)

# The state-file path used by run.sh --export must work with no arguments.
"$SCRIPT_DIR/export-patch.sh" --workspace "$WORKSPACE" --out "$TMP/state.patch" >/dev/null
check_ok "state-file export works" test -f "$TMP/state.patch"

mkdir -p "$TMP/ws"
git -C "$TMP/ws" init -q -b main
printf 'one\n' > "$TMP/ws/a.txt"
git -C "$TMP/ws" add -A
git -C "$TMP/ws" -c user.name=t -c user.email=t@example.invalid commit -qm base
BASELINE=$(git -C "$TMP/ws" rev-parse HEAD)
cp "$TMP/ws/.git/config" "$TMP/trusted-config"
SENTINEL="$TMP/sentinel"

# Simulate a hostile agent: fsmonitor command, pager, external diff and a
# pre-commit hook that would create the sentinel if the export ran it.
printf '\n[core]\n\tfsmonitor = %s\n\tpager = %s\n[diff]\n\texternal = %s\n' \
  "$SENTINEL-fsmonitor" "$SENTINEL-pager" "$SENTINEL-diff" >> "$TMP/ws/.git/config"
mkdir -p "$TMP/ws/.git/hooks"
printf '#!/bin/sh\ntouch %s\n' "$SENTINEL-hook" > "$TMP/ws/.git/hooks/pre-commit"
chmod +x "$TMP/ws/.git/hooks/pre-commit"
printf 'two\n' >> "$TMP/ws/a.txt"
printf 'new\n' > "$TMP/ws/new.txt"

UNINET_AGENT_STATE="$TMP/state" "$SCRIPT_DIR/export-patch.sh" \
  --workspace "$TMP/ws" --baseline "$BASELINE" \
  --trusted-config "$TMP/trusted-config" --out "$TMP/out.patch" >/dev/null

check_ok "tampered config was restored" \
  sh -c "! grep -q fsmonitor '$TMP/ws/.git/config'"
check_ok "no malicious command was executed" \
  sh -c "! ls '$SENTINEL'-* >/dev/null 2>&1"
check_ok "patch contains the tracked change" grep -q '^+two$' "$TMP/out.patch"
check_ok "patch contains the new file" grep -q '^+++ b/new.txt$' "$TMP/out.patch"
check_ok "patch file is mode 600" test "$(stat -c '%a' "$TMP/out.patch")" = 600

mkdir -p "$TMP/symlink-ws"
ln -s "$TMP/ws/.git" "$TMP/symlink-ws/.git"
check_exit "a symlinked .git is rejected" 2 \
  env UNINET_AGENT_STATE="$TMP/state" "$SCRIPT_DIR/export-patch.sh" \
    --workspace "$TMP/symlink-ws" --baseline "$BASELINE" \
    --trusted-config "$TMP/trusted-config" --out "$TMP/symlink.patch"
rm -rf "$TMP"

echo
if [ "$FAILURES" -eq 0 ]; then
  echo "verify-sandbox.sh: all checks passed"
  exit 0
fi
echo "verify-sandbox.sh: $FAILURES check(s) failed" >&2
exit 1
