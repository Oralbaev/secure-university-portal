#!/usr/bin/env bash
# CI-only adapter for the existing local, disposable UNINET regression tests.
set -euo pipefail
umask 077
cd "$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

[[ ${GITHUB_ACTIONS:-} == true && ${GITHUB_SHA:-} =~ ^[a-f0-9]{40}$ &&
   ${GITHUB_RUN_ID:-} =~ ^[0-9]+$ && ${GITHUB_RUN_ATTEMPT:-} =~ ^[0-9]+$ &&
   -n ${RUNNER_TEMP:-} ]] || { echo 'CI runner context required' >&2; exit 66; }
[[ ${DAST_PROJECT_NAME:-} == "uninet-dast-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT" ]] || exit 66

export COMPOSE_PROJECT_NAME="$DAST_PROJECT_NAME"
export COMPOSE_FILE="$PWD/compose.yaml:$PWD/infrastructure/dast/compose.ci.yaml"
export COMPOSE_DISABLE_ENV_FILE=1
unset COMPOSE_ENV_FILES COMPOSE_PROFILES
export DAST_BACKEND_IMAGE="uninet-backend:$GITHUB_SHA"
export DAST_FRONTEND_IMAGE="uninet-frontend:$GITHUB_SHA"
export WAF_BIND_ADDRESS=127.0.0.1 HTTP_PORT=80 HTTPS_PORT=443 SERVER_NAME=localhost
export ZAP_RAW_DIR="$RUNNER_TEMP/zap/raw" ZAP_EVIDENCE_DIR="$RUNNER_TEMP/zap/evidence"

case ${1:-} in
  cleanup)
    # The workflow runs this in a separate step; derive coordinates again.
    docker compose --profile security down --volumes --remove-orphans
    exit
    ;;
  scan) [[ ${2:-} == "$RUNNER_TEMP/zap" ]] || exit 66 ;;
  *) echo 'Expected scan or cleanup' >&2; exit 66 ;;
esac

output=$2
[[ ${DAST_BACKEND_IMAGE_ID:-} =~ ^sha256:[a-f0-9]{64}$ &&
   ${DAST_FRONTEND_IMAGE_ID:-} =~ ^sha256:[a-f0-9]{64}$ ]] || exit 66
# Never use evidence from another invocation.
[[ ! -e "$ZAP_RAW_DIR" && ! -e "$ZAP_EVIDENCE_DIR" &&
   ! -e "$output/readiness.json" && ! -e "$output/phase-status.json" ]] || exit 66
mkdir -p "$output" "$ZAP_EVIDENCE_DIR"
# The non-root ZAP user needs write access only to this disposable directory.
install -d -m 0777 "$ZAP_RAW_DIR"

export SECRET_KEY SEED_DEMO_PASSWORD
SECRET_KEY=$(node -p 'require("node:crypto").randomBytes(32).toString("hex")')
SEED_DEMO_PASSWORD=$(node -p 'require("node:crypto").randomBytes(24).toString("hex")')
export ZAP_AUTH_USERNAME=demo-student01 FUZZ_USERNAME=demo-student01
export ZAP_AUTH_PASSWORD="$SEED_DEMO_PASSWORD" FUZZ_PASSWORD="$SEED_DEMO_PASSWORD"
export ZAP_TARGET=https://waf:8443 ZAP_EDGE_URL=https://localhost

verify_images() {
  local api web
  api=$(docker compose ps -q api)
  web=$(docker compose ps -q web)
  [[ -n "$api" && -n "$web" ]] || return 1
  [[ $(docker inspect --format '{{.Image}}' "$api") == "$DAST_BACKEND_IMAGE_ID" &&
     $(docker inspect --format '{{.Image}}' "$web") == "$DAST_FRONTEND_IMAGE_ID" ]]
}

# Start only the application and its WAF, not the monitoring or production Vault stack.
docker compose config --quiet
docker compose --profile security pull mongo waf zap
docker compose up -d --no-build --pull never --wait --wait-timeout 120 waf
verify_images
# npm was intentionally removed from the production runtime.
docker compose exec -T -e NODE_ENV=development -e SEED_ALLOW_REMOTE=1 \
  -e SEED_DEMO_PASSWORD api node scripts/seed-demo.js

baseline=0; auth=0; fuzz=0
bash scripts/dast/zap-baseline.sh || baseline=$?
bash scripts/dast/zap-auth-scan.sh || auth=$?
node scripts/fuzz/fuzz-api.mjs --base-url https://localhost --require-auth \
  --evidence "$ZAP_EVIDENCE_DIR/fuzz-summary.json" || fuzz=$?

node - "$output/phase-status.json" "$baseline" "$auth" "$fuzz" <<'NODE'
const fs = require('node:fs');
const [file, baseline, auth, fuzz] = process.argv.slice(2);
fs.writeFileSync(file, JSON.stringify({ baseline: +baseline, auth: +auth, fuzz: +fuzz }));
NODE

verify_images
node - "$output/readiness.json" <<'NODE'
const fs = require('node:fs');
fs.writeFileSync(process.argv[2], JSON.stringify({
  ready: true, backend: process.env.DAST_BACKEND_IMAGE_ID,
  frontend: process.env.DAST_FRONTEND_IMAGE_ID,
}));
NODE
[[ "$baseline" == 0 && "$auth" == 0 && "$fuzz" == 0 ]]
