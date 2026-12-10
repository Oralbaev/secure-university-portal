#!/bin/sh
set -eu
umask 077

if [ -w /var/log/nginx ]; then
  ln -sfn /dev/stdout /var/log/nginx/access.log
  ln -sfn /dev/stderr /var/log/nginx/error.log
fi

dir=$(mktemp -d /tmp/uninet-nginx-log.XXXXXX)
mkfifo "$dir/input"
awk -f /uninet/log-filter.awk <"$dir/input" &
exec /docker-entrypoint.sh "$@" >"$dir/input" 2>&1
