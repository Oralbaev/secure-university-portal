#!/bin/sh
# Keep only the OpenCode platform binary the entry point resolves to.
#
# `npm install --global @opencode/cli` pulls every matching linux-x64 variant
# (glibc, musl and the no-AVX2 baseline), which is about 1.1 GB of duplicate
# binaries. This runs at image build time as root, before the final USER.
set -eu

target=$(readlink -f /usr/local/bin/opencode)
for dir in /usr/local/lib/node_modules/@opencode/cli/node_modules/@opencode/cli-*; do
  [ -d "$dir" ] || continue
  case "$target" in
    "$dir"/*) ;;
    *) rm -rf "$dir" ;;
  esac
done
