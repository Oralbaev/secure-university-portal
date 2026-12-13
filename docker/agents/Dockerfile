# syntax=docker/dockerfile:1.7
# Isolated OpenCode sandbox for the local UNINET AI gateway.
#
# The image is deliberately small: Node (for the repository tests), git (for
# the disposable baseline) and one pinned OpenCode release. It has no package
# manager reachability at runtime; dependencies are prepared once by the
# `deps` Compose service while the sandbox itself stays on `ai-internal`.

ARG NODE_IMAGE=node:22-bookworm-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070

FROM ${NODE_IMAGE}

ARG OPENCODE_VERSION=2.5.1
# The sandbox runs as the invoking host user so the bind-mounted workspace is
# writable without host chown. Local development is 1000; GitHub runners are
# 1001. Compose and the scripts pass these through.
ARG AGENT_UID=1000
ARG AGENT_GID=1000

ENV NODE_ENV=development \
    NPM_CONFIG_AUDIT=false \
    NPM_CONFIG_FUND=false \
    NPM_CONFIG_UPDATE_NOTIFIER=false

# ca-certificates is used by TLS clients inside the sandbox, but the sandbox
# network has no route off `ai-internal`, so it cannot reach the internet.
# git is needed for the disposable baseline and for the agent's own diffs.
# curl gives the demo a realistic egress attempt that fails at the network.
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl git \
    && rm -rf /var/lib/apt/lists/*

# Install by exact version and refuse to build if the binary reports anything
# else. npm's optional platform packages pull the matching prebuilt binary.
#
# npm installs every linux-x64 variant it can match (glibc, musl and the
# no-AVX2 baseline), which is ~1.1 GB of duplicate binaries. Keep only the one
# the `opencode` entry point resolves to and drop the npm cache in the same
# layer so neither lands in the image.
RUN npm_config_cache=/tmp/npm-cache \
    npm install --global --no-fund --no-audit "@opencode/cli@${OPENCODE_VERSION}" \
    && test "$(opencode --version)" = "opencode v${OPENCODE_VERSION}" \
    && target=$(readlink -f /usr/local/bin/opencode) \
    && for dir in /usr/local/lib/node_modules/@opencode/cli/node_modules/@opencode/cli-*; do \
         [ -d "$dir" ] || continue; \
         case "$target" in "$dir"/*) ;; *) rm -rf "$dir" ;; esac; \
       done \
    && rm -rf /tmp/npm-cache

COPY entrypoint.sh /usr/local/bin/agent-entrypoint.sh

RUN chmod 0555 /usr/local/bin/agent-entrypoint.sh \
    && set -eu; \
       if ! getent group "${AGENT_GID}" >/dev/null; then \
         groupadd --gid "${AGENT_GID}" agent; \
       fi; \
       if ! getent passwd "${AGENT_UID}" >/dev/null; then \
         useradd --uid "${AGENT_UID}" --gid "${AGENT_GID}" \
           --home-dir /home/agent --shell /bin/bash agent; \
       fi; \
       mkdir -p /workspace /home/agent; \
       chown "${AGENT_UID}:${AGENT_GID}" /workspace /home/agent

# Never run as root. The uid/gid matches the host owner of the workspace.
USER ${AGENT_UID}:${AGENT_GID}

WORKDIR /workspace

ENTRYPOINT ["/usr/local/bin/agent-entrypoint.sh"]

# `docker compose run opencode` opens the TUI; scripts pass `opencode run ...`.
CMD ["opencode", "--standalone"]
