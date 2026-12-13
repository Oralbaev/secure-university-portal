#!/usr/bin/env bash
set -euo pipefail

if [[ ${1:-} == --plan && $# -eq 1 ]]; then
  echo 'PLAN ONLY: validate release.json, pull approved GHCR digests, verify Compose and HTTPS, then record the release.'
  echo 'The existing Compose project and MongoDB/Raft volumes are reused. --rollback selects the previous verified receipt.'
  exit 0
fi
[[ $EUID -eq 0 && ( $# -eq 0 || ( $# -eq 1 && ( $1 == --rollback || $1 == --check || $1 == --release ) ) ) ]] || {
  echo 'Usage: deploy.sh --plan, --check, --rollback, or --release with a verified manifest on stdin.' >&2
  exit 2
}

export PATH=/usr/sbin:/usr/bin:/sbin:/bin HOME=/root DOCKER_CONFIG=/root/.docker
unset DOCKER_HOST DOCKER_CONTEXT COMPOSE_FILE COMPOSE_PROJECT_NAME COMPOSE_ENV_FILES COMPOSE_PROFILES UNINET_SECRET_DIR
export COMPOSE_DISABLE_ENV_FILE=1
umask 077
root=/opt/uninet
state="$root/state"
site=/etc/uninet/deployment.json
validator=/usr/local/lib/uninet/deployment.py
assessment="${validator%/*}/post_deploy.py"
files=("$root/compose.yaml" "$root/docker-compose.vault.yml" "$root/compose.production.yaml" "$root/compose.delivery.yaml")
compose=(docker compose --project-name uninet --project-directory "$root")
for file in "${files[@]}"; do compose+=(-f "$file"); done

for required in "${files[@]}" "$site" "$validator" "$assessment"; do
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
trap 'rm -f -- "$work/pending.json" "$work/next.json" "$work/original.json" "$work/recovery.json" "$work/previous.json" "$work/report.json" "$work/manifest.json" "$work/images.env" "$work/volumes.json" "$work/receipt.json"; rmdir -- "$work"' EXIT

endpoint=$(python3 "$validator" settings "$site")
hostname=${endpoint%%$'\n'*}
health_path=${endpoint#*$'\n'}
docker_gid=$(stat -c %g /var/run/docker.sock)
[[ -S /var/run/docker.sock && -S /run/containerd/containerd.sock && $docker_gid =~ ^[1-9][0-9]*$ ]] || {
  echo 'BLOCKED: the Linux monitoring sockets or non-root Docker group are unavailable.' >&2
  exit 2
}
export SERVER_NAME="$hostname" CORS_ORIGIN="https://$hostname" DOCKER_GID="$docker_gid"

verify_ready() {
  local code ref container expected actual service pairs
  code=$(curl --disable --proto '=https' --noproxy '*' --silent --fail --max-time 15 --resolve "$hostname:443:127.0.0.1" \
    --output /dev/null --write-out '%{http_code}' "https://$hostname$health_path") || return 1
  [[ $code == 2[0-9][0-9] ]] || return 1
  "${compose[@]}" --env-file "$work/images.env" exec -T api node -e \
    "fetch('http://127.0.0.1:5001/readyz', {signal: AbortSignal.timeout(5000), redirect: 'error'}).then(r => process.exit(r.status === 200 ? 0 : 1)).catch(() => process.exit(1))" \
    >/dev/null 2>&1 || return 1
  pairs=$(python3 "$validator" runtime-images "$work/manifest.json") || return 1
  while read -r service ref; do
    container=$("${compose[@]}" --env-file "$work/images.env" ps -q "$service") || return 1
    [[ -n $container ]] || return 1
    # Resolve the pinned registry reference in this daemon's image store.
    expected=$(docker image inspect --format '{{.Id}}' "$ref") || return 1
    [[ $expected =~ ^sha256:[0-9a-f]{64}$ ]] || return 1
    actual=$(docker inspect --format '{{.Image}} {{.Config.Image}} {{.State.Running}}' "$container") || return 1
    [[ $actual == "$expected $ref true" ]] || return 1
  done <<< "$pairs"
}

attempted=0
rollback_receipt=
inspect_release() {
  python3 "$validator" env "$work/manifest.json" > "$work/images.env" || return 1
  "${compose[@]}" --env-file "$work/images.env" config --no-env-resolution --format json 2>/dev/null |
    python3 "$validator" inspect-compose "$work/manifest.json" > "$work/volumes.json" || return 1
  if [[ -f $state/current.json ]]; then
    python3 "$validator" check-volumes "$state/current.json" "$work/volumes.json" || return 1
  fi
  if [[ -n $rollback_receipt ]]; then
    python3 "$validator" check-volumes "$rollback_receipt" "$work/volumes.json" || return 1
  fi
}

# Stage on the same filesystem. Keep the source for read-back and recovery.
publish_state() {
  cp -- "$1" "$work/next.json" || return 1
  mv -fT -- "$work/next.json" "$2" || return 1
  cmp -s -- "$1" "$2"
}

apply_release() {
  local ref
  inspect_release || return 1
  while IFS='=' read -r _ ref; do
    docker pull "$ref" >/dev/null 2>&1 || { echo 'An immutable application image could not be pulled.' >&2; return 1; }
  done < "$work/images.env"
  python3 "$validator" write-pending "$operation" "$work/manifest.json" "$rollback_receipt" \
    > "$work/pending.json" || return 1
  publish_state "$work/pending.json" "$state/pending.json" || return 1
  attempted=1
  if ! "${compose[@]}" --env-file "$work/images.env" up -d --wait --wait-timeout 120 --no-build --pull never \
      >/dev/null 2>&1; then
    echo 'Compose readiness failed. Approved service states follow.' >&2
    "${compose[@]}" --env-file "$work/images.env" ps --all --format json 2>/dev/null |
      python3 "$validator" service-states >&2 || echo 'Service states unavailable.' >&2
    return 1
  fi
  verify_ready || { echo 'Verified HTTPS readiness or running image identity failed.' >&2; return 1; }
}

# Legacy receipts predate the smoke test. Recheck them on every restoration.
eligible() {
  local status
  [[ -f $1 ]] || return 1
  status=$(python3 "$validator" receipt-status "$1") || return 1
  [[ $status == pass || $status == legacy ]]
}

operation=deploy
pending=
pending_operation=
if [[ -e $state/pending.json || -L $state/pending.json ]]; then
  [[ -f $state/pending.json && ! -L $state/pending.json ]] || exit 2
  pending_operation=$(python3 "$validator" pending-operation "$state/pending.json") || exit 2
  pending=$(python3 "$validator" release "$site" < "$state/pending.json") || {
    echo 'BLOCKED: invalid pending release. Operator reconciliation required.' >&2
    exit 2
  }
  if [[ $pending_operation == recover || $pending_operation == rollback ]]; then
    # The durable snapshot survives receipt rotation and work directory cleanup.
    operation=$pending_operation
    rollback_receipt="$state/pending.json"
    eligible "$rollback_receipt" || { echo 'BLOCKED: invalid recovery receipt.' >&2; exit 2; }
  fi
fi

if [[ ${1:-} == --rollback && -n $rollback_receipt ]]; then
  printf '%s\n' "$pending" > "$work/manifest.json"
elif [[ ${1:-} == --rollback ]]; then
  operation=rollback
  rollback_receipt="$state/previous.json"
  # An interruption before rotation can leave the last good release in current.
  if [[ -n $pending ]] && eligible "$state/current.json"; then
    current_manifest=$(python3 "$validator" release "$site" < "$state/current.json")
    if [[ $current_manifest != "$pending" ]]; then
      rollback_receipt="$state/current.json"
    elif [[ $pending_operation == legacy ]]; then
      echo 'BLOCKED: ambiguous legacy marker. Reconcile the running release before rollback.' >&2
      exit 2
    fi
  fi
  eligible "$rollback_receipt" || { echo 'BLOCKED: no eligible rollback receipt.' >&2; exit 2; }
  python3 "$validator" release "$site" < "$rollback_receipt" > "$work/manifest.json"
else
  python3 "$validator" release "$site" > "$work/manifest.json"
  if [[ -n $pending && $pending != "$(<"$work/manifest.json")" ]]; then
    echo 'BLOCKED: retry the pending release or request an operator rollback.' >&2
    exit 2
  fi
fi

if [[ ${1:-} == --check ]]; then
  inspect_release
  echo 'Production Compose and volume identities verified.'
  exit 0
fi

recovery=
rotate=0
if [[ $operation != recover ]] && eligible "$state/current.json"; then
  cp -- "$state/current.json" "$work/recovery.json"
  recovery="$work/recovery.json"
  current_manifest=$(python3 "$validator" release "$site" < "$recovery")
  if [[ $current_manifest != "$(<"$work/manifest.json")" ]]; then
    rotate=1
  fi
elif [[ $operation != recover ]] && eligible "$state/previous.json"; then
  recovery="$state/previous.json"
fi

# Keep pending.json until the active release and its smoke result are recorded.
record_release() {
  local receipt_status=0 previous_manifest
  smoke_status=0
  timeout 25s python3 -B "$assessment" probe "$site" "$work/manifest.json" \
    > "$work/report.json" || smoke_status=$?
  python3 -B "$assessment" receipt "$work/manifest.json" "$work/volumes.json" \
    "$work/report.json" "$smoke_status" > "$work/receipt.json" || receipt_status=$?
  if [[ $receipt_status == 5 ]]; then
    smoke_status=5
  elif [[ $receipt_status != 0 ]]; then
    return 1
  fi
  # Save the recovery point outside the EXIT-cleaned workspace first.
  if [[ $rotate == 1 ]]; then
    if [[ -f $state/previous.json ]]; then
      cp -- "$state/previous.json" "$work/original.json" || return 1
    fi
    cp -- "$recovery" "$work/previous.json" || return 1
  elif [[ $smoke_status != 0 ]] && eligible "$state/previous.json"; then
    # A failed recheck supersedes any earlier pass for this same candidate.
    previous_manifest=$(python3 "$validator" release "$site" < "$state/previous.json") || return 1
    if [[ $previous_manifest == "$(<"$work/manifest.json")" ]]; then
      cp -- "$work/receipt.json" "$work/previous.json" || return 1
    fi
  fi
  if [[ -f $work/previous.json ]]; then
    publish_state "$work/previous.json" "$state/previous.json" || return 1
  fi
  if ! publish_state "$work/receipt.json" "$state/current.json"; then
    # Undo a redundant rotation only while the original is still intact.
    if [[ $rotate == 1 ]] && cmp -s -- "$recovery" "$state/current.json"; then
      if [[ -f $work/original.json ]]; then
        publish_state "$work/original.json" "$state/previous.json" || return 1
      else
        rm -f -- "$state/previous.json" || return 1
      fi
    fi
    return 1
  fi
  cmp -s -- "$work/pending.json" "$state/pending.json" || return 1
  if [[ -f $work/previous.json ]]; then
    cmp -s -- "$work/previous.json" "$state/previous.json" || return 1
  fi
  rm -f -- "$state/pending.json" || return 1
}

if ! apply_release || ! record_release; then
  if [[ $attempted -eq 1 && -n $recovery ]]; then
    operation=recover
    rollback_receipt="$recovery"
    rm -f -- "$work/previous.json"
    rotate=0
    if python3 "$validator" release "$site" < "$recovery" > "$work/manifest.json" &&
       apply_release && record_release && [[ $smoke_status == 0 ]]; then
      echo 'Restored the last verified release.' >&2
    else
      echo 'Automatic recovery failed. Operator action is required.' >&2
    fi
  elif [[ $attempted -eq 1 ]]; then
    echo 'No eligible recovery receipt. Operator action is required.' >&2
  fi
  exit 1
fi

cat "$work/report.json"
exit "$smoke_status"
