#!/usr/bin/env bash
#
# Authenticated passive ZAP scan through the WAF edge.
#
# The Automation Framework logs in with the synthetic demo student (JSON
# login), installs a Bearer header via session management, requests the main
# authenticated API endpoints, spiders, waits for passive scanning, and writes
# HTML+JSON reports. No active scanning is performed.
#
# Usage:
#   scripts/dast/zap-auth-scan.sh
#
# Environment:
#   ZAP_TARGET          target inside the zap container (default https://waf:8443)
#   ZAP_EDGE_URL        host URL used for the readiness check (default https://localhost)
#   ZAP_AUTH_USERNAME   demo username (default from compose: demo-student01)
#   ZAP_AUTH_PASSWORD   demo password (default from compose: DemoPass123!)
#
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT_DIR"

RAW_DIR="${ZAP_RAW_DIR:-security-reports/dast}"
EVIDENCE_DIR="${ZAP_EVIDENCE_DIR:-docs/security/evidence/dast}"
TARGET="${ZAP_TARGET:-https://waf:8443}"
EDGE_URL="${ZAP_EDGE_URL:-https://localhost}"

for command in docker curl node; do
  if ! command -v "$command" >/dev/null 2>&1; then
    echo "Missing required command: $command" >&2
    exit 1
  fi
done

node - "$TARGET" <<'NODE'
const target = process.argv[2]
let url
try {
  url = new URL(target)
} catch {
  console.error(`Invalid ZAP target: ${target}`)
  process.exit(1)
}

const allowedHosts = new Set(['waf', 'localhost', '127.0.0.1', '::1', '[::1]'])
if (!['https:', 'http:'].includes(url.protocol) || !allowedHosts.has(url.hostname)) {
  console.error(
    `Refusing to scan ${url.href}: only the local WAF/loopback targets are allowed.`
  )
  process.exit(1)
}
if (url.username || url.password) {
  console.error('Refusing to scan a target URL containing credentials.')
  process.exit(1)
}
NODE

if ! curl -skf --max-time 5 "$EDGE_URL/healthz" >/dev/null; then
  cat >&2 <<EOF
The stack is not reachable at $EDGE_URL/healthz.
Start it first:

  docker compose up -d --wait
  docker compose run --rm \\
    -e NODE_ENV=development -e SEED_ALLOW_REMOTE=1 \\
    api node scripts/seed-demo.js
EOF
  exit 1
fi

mkdir -p "$RAW_DIR" "$EVIDENCE_DIR"

RAW_HTML="$RAW_DIR/zap-auth.html"
RAW_JSON="$RAW_DIR/zap-auth.json"
rm -f "$RAW_HTML" "$RAW_JSON"

echo "Running authenticated passive ZAP scan against $TARGET through the WAF edge..."
set +e
docker compose --profile security run --rm zap \
  zap.sh -cmd -autorun /zap/plans/zap-auth-plan.yaml
status=$?
set -e

if [[ ! -s "$RAW_HTML" || ! -s "$RAW_JSON" ]]; then
  echo "ZAP did not produce both reports (exit code $status)." >&2
  exit 1
fi

node scripts/dast/sanitize-report.mjs \
  "$RAW_HTML" "$EVIDENCE_DIR/zap-auth.html"
node scripts/dast/sanitize-report.mjs \
  "$RAW_JSON" "$EVIDENCE_DIR/zap-auth.json"
node scripts/dast/check-zap-triage.mjs \
  "$EVIDENCE_DIR/zap-auth.json"

echo
echo "Raw reports:        $RAW_DIR"
echo "Sanitized evidence: $EVIDENCE_DIR"

if [[ "$status" -ne 0 ]]; then
  echo "ZAP exited with code $status; inspect the reports before committing." >&2
  exit "$status"
fi
