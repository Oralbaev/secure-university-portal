#!/usr/bin/env bash
set -euo pipefail

if [[ ${1:-} == --plan && $# -eq 1 ]]; then
  echo 'PLAN ONLY: validate release.json, pull approved GHCR digests, verify Compose and HTTPS, then record the release.'
  echo 'The existing Compose project and MongoDB/Raft volumes are reused. --rollback selects the previous verified receipt.'
  exit 0
fi
[[ $EUID -eq 0 && ( $# -eq 0 || ( $# -eq 1 && $1 == --rollback ) ) ]] || {
  echo 'Usage: deploy.sh --plan, or run the installed wrapper as root with a verified manifest on stdin.' >&2
  exit 2
}

export PATH=/usr/sbin:/usr/bin:/sbin:/bin HOME=/root DOCKER_CONFIG=/root/.docker
unset DOCKER_HOST DOCKER_CONTEXT COMPOSE_FILE COMPOSE_PROJECT_NAME COMPOSE_ENV_FILES COMPOSE_PROFILES
export COMPOSE_DISABLE_ENV_FILE=1
umask 077
root=/opt/uninet
state="$root/state"
site=/etc/uninet/deployment.json
validator=/usr/local/lib/uninet/deployment.py
compose=(docker compose --project-name uninet --project-directory "$root" -f "$root/compose.yml" -f "$root/docker-compose.vault.yml")

for required in "$root/compose.yml" "$root/docker-compose.vault.yml" "$site" "$validator"; do
  if [[ ! -f $required || -L $required || $(stat -c %u "$required") != 0 ]] ||
     ! mode=$(stat -c %a "$required") ||
     [[ ! $mode =~ ^[0-7]{1,4}$ || $((0$mode & 022)) -ne 0 ]]; then
    echo 'BLOCKED: trusted Compose, Vault or deployment files are missing or writable by non-root users.' >&2
    exit 2
  fi
done
[[ -d $state && ! -L $state && $(stat -c %a:%u "$state") == 750:0 ]] || {
  echo 'BLOCKED: protected deployment state directory is missing.' >&2
  exit 2
}
exec 9>"$state/lock"
flock -n 9 || { echo 'A deployment is already running.' >&2; exit 1; }
work=$(mktemp -d "$state/.deploy.XXXXXX")
trap 'rm -f -- "$work/manifest.json" "$work/images.env" "$work/volumes.json" "$work/receipt.json"; rmdir -- "$work"' EXIT

endpoint=$(python3 "$validator" settings "$site")
hostname=${endpoint%%$'\n'*}
health_path=${endpoint#*$'\n'}

verify_ready() {
  local code ref container expected actual name
  code=$(curl --disable --proto '=https' --noproxy '*' --silent --fail --max-time 15 --resolve "$hostname:443:127.0.0.1" \
    --output /dev/null --write-out '%{http_code}' "https://$hostname$health_path") || return 1
  [[ $code == 2[0-9][0-9] ]] || return 1
  for name in backend frontend; do
    ref=$(sed -n "s/^${name^^}_IMAGE=//p" "$work/images.env")
    container=$("${compose[@]}" --env-file "$work/images.env" ps -q "$name") || return 1
    [[ -n $container ]] || return 1
    expected=$(docker image inspect --format '{{.Id}}' "$ref") || return 1
    actual=$(docker inspect --format '{{.Image}} {{.Config.Image}} {{.State.Running}}' "$container") || return 1
    [[ $actual == "$expected $ref true" ]] || return 1
  done
}

attempted=0
apply_release() {
  local ref
  python3 "$validator" env "$work/manifest.json" > "$work/images.env" || return 1
  "${compose[@]}" --env-file "$work/images.env" config --no-env-resolution --format json 2>/dev/null |
    python3 "$validator" inspect-compose "$work/manifest.json" > "$work/volumes.json" || return 1
  if [[ -f $state/current.json ]]; then
    python3 -c 'import json,sys
from pathlib import Path
before, after = (json.loads(Path(p).read_text()) for p in sys.argv[1:])
sys.exit(0 if before.get("persistent_volumes") == after else "Persistent volume identities changed.")' \
      "$state/current.json" "$work/volumes.json" || return 1
  fi
  while IFS='=' read -r _ ref; do
    docker pull "$ref" >/dev/null 2>&1 || { echo 'An immutable application image could not be pulled.' >&2; return 1; }
  done < "$work/images.env"
  attempted=1
  "${compose[@]}" --env-file "$work/images.env" up -d --wait --wait-timeout 120 --no-build --pull never \
    >/dev/null 2>&1 || { echo 'Compose readiness failed. Check Vault unseal, Agent and operator logs.' >&2; return 1; }
  verify_ready || { echo 'Verified HTTPS readiness or running image identity failed.' >&2; return 1; }
}

if [[ ${1:-} == --rollback ]]; then
  [[ -f $state/previous.json ]] || { echo 'BLOCKED: no previously verified release receipt.' >&2; exit 2; }
  python3 "$validator" release "$site" < "$state/previous.json" > "$work/manifest.json"
else
  python3 "$validator" release "$site" > "$work/manifest.json"
fi

if ! apply_release; then
  if [[ $attempted -eq 1 && -f $state/current.json ]]; then
    python3 "$validator" release "$site" < "$state/current.json" > "$work/manifest.json"
    if apply_release; then echo 'Restored the last verified release.' >&2
    else echo 'Automatic recovery failed. Operator action is required.' >&2; fi
  fi
  exit 1
fi

python3 -c 'import json,sys
from pathlib import Path
release, volumes = (json.loads(Path(p).read_text()) for p in sys.argv[1:])
release["persistent_volumes"] = volumes
print(json.dumps(release))' "$work/manifest.json" "$work/volumes.json" > "$work/receipt.json"
if [[ -f $state/current.json ]]; then
  cp -- "$state/current.json" "$state/previous.json"
fi
mv -- "$work/receipt.json" "$state/current.json"
echo 'Verified release is active over local HTTPS.'
