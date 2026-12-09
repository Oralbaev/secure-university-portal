#!/bin/sh
set -eu

ready=/run/vault/ready
rm -f "$ready" /run/vault/backend.json
vault agent -config=/etc/vault/agent.hcl &
agent=$!

cleanup() {
  rm -f "$ready"
  kill "$agent" 2>/dev/null || true
  wait "$agent" 2>/dev/null || true
}
trap cleanup EXIT
trap 'exit 0' TERM INT

while kill -0 "$agent" 2>/dev/null; do
  if timeout 3 vault status >/dev/null 2>&1 && test -s /run/vault/backend.json; then
    touch "$ready"
  else
    rm -f "$ready"
  fi
  sleep 2
done
wait "$agent"
