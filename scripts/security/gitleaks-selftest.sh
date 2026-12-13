#!/usr/bin/env bash
set -euo pipefail

# Prove that the AI key rules in .gitleaks.toml detect synthetic credentials
# while ignoring documented placeholders. Synthetic values live only in a
# temporary directory and are never committed.

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
image="${GITLEAKS_SELFTEST_IMAGE:-ghcr.io/gitleaks/gitleaks:v8.30.1@sha256:c00b6bd0aeb3071cbcb79009cb16a60dd9e0a7c60e2be9ab65d25e6bc8abbb7f}"

if ! command -v docker >/dev/null 2>&1; then
  echo "gitleaks self-test requires Docker" >&2
  exit 1
fi

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/leak" "$work/clean"

# Build synthetic values at runtime so the committed self-test source does not
# contain a contiguous credential-shaped string.
fake_master="A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6"
fake_virtual="Z9y8X7w6V5u4T3s2R1q0P9o8N7m6L5k4"
fake_deepseek="a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6"
{
  printf 'LITELLM_MASTER_KEY=sk-%s\n' "$fake_master"
  printf 'LITELLM_API_KEY=sk-%s\n' "$fake_virtual"
  printf 'DEEPSEEK_API_KEY=sk-%s\n' "$fake_deepseek"
} >"$work/leak/example.env"

placeholder="change-me"
{
  printf 'LITELLM_MASTER_KEY=sk-%s-%s\n' "$placeholder" "$placeholder"
  printf 'LITELLM_API_KEY=sk-example-%s\n' "$placeholder"
  printf 'DEEPSEEK_API_KEY=sk-your-key\n'
  printf 'ANTHROPIC_API_KEY=sk-ant-%s-%s\n' "$placeholder" "$placeholder"
} >"$work/clean/example.env"

run_detect() {
  local source="$1"
  docker run --rm \
    --user "$(id -u):$(id -g)" \
    --cap-drop ALL \
    --security-opt no-new-privileges \
    --read-only \
    --tmpfs /tmp:size=64m \
    --env HOME=/tmp \
    --mount "type=bind,source=$repo_root,target=/repo,readonly" \
    --mount "type=bind,source=$source,target=/work,readonly" \
    "$image" detect \
    --no-git \
    --source /work \
    --config /repo/.gitleaks.toml \
    --exit-code 1 \
    --redact \
    --no-banner
}

set +e
run_detect "$work/leak" >/dev/null 2>&1
leak_status=$?
run_detect "$work/clean" >/dev/null 2>&1
clean_status=$?
set -e

if [ "$leak_status" -eq 0 ]; then
  echo "FAIL: synthetic AI credentials were not detected" >&2
  exit 1
fi
if [ "$clean_status" -ne 0 ]; then
  echo "FAIL: documented placeholders were flagged as credentials" >&2
  exit 1
fi

echo "gitleaks AI key rules: synthetic credentials detected, placeholders ignored."
