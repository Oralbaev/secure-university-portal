#!/usr/bin/env bash
set -euo pipefail

root=$(cd "$(dirname "$0")/../.." && pwd)
[[ $(uname -s) == Linux && -S /var/run/docker.sock && -S /run/containerd/containerd.sock ]]
DOCKER_GID=$(stat -c %g /var/run/docker.sock)
[[ $DOCKER_GID =~ ^[1-9][0-9]*$ ]] || {
  echo 'The real Docker socket must belong to a non-root group.' >&2
  exit 2
}
unset COMPOSE_PROFILES COMPOSE_ENV_FILES
export DOCKER_GID COMPOSE_DISABLE_ENV_FILE=1
project="uninet-monitoring-check-$$"
compose=(docker compose --env-file /dev/null -p "$project" -f "$root/compose.yaml")
trap ' "${compose[@]}" down --timeout 10 ' EXIT

"${compose[@]}" pull docker-socket-proxy cadvisor
"${compose[@]}" up -d --no-build --pull never --wait --wait-timeout 120 docker-socket-proxy cadvisor
for service in docker-socket-proxy cadvisor; do
  container=$("${compose[@]}" ps -q "$service")
  [[ $(docker inspect --format '{{len .HostConfig.PortBindings}}' "$container") == 0 ]]
done
"${compose[@]}" exec -T cadvisor sh -ec '
  wget -qO- http://127.0.0.1:8080/metrics | grep "^cadvisor_version_info"
  wget -qO- http://docker-socket-proxy:2375/_ping | grep -qx OK
  response=$(wget -S -O /dev/null http://docker-socket-proxy:2375/images/json 2>&1) && exit 1
  printf "%s\n" "$response" | grep -q "403 Forbidden"
'
echo 'cAdvisor metrics and restricted access to the real Docker API verified.'
