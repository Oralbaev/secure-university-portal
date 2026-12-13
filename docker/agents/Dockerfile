# syntax=docker/dockerfile:1.7
# Isolated coding-agent sandboxes for the local UNINET AI tooling.
#
# Targets:
#   opencode  - the gateway-covered OpenCode TUI (default)
#   claude    - Claude Code with native subscription login
#   codex     - Codex CLI with native ChatGPT login
#
# The Claude and Codex targets talk directly to their provider through the
# per-tool egress proxy. They do not use LiteLLM and receive no provider key.
#
# The image is deliberately small: Node (for the repository tests and the
# CLIs), git and curl. There is no package manager reachability at runtime.

ARG NODE_IMAGE=node:22-bookworm-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070

FROM ${NODE_IMAGE} AS base

ARG AGENT_UID=1000
ARG AGENT_GID=1000

ENV NODE_ENV=development \
    NPM_CONFIG_AUDIT=false \
    NPM_CONFIG_FUND=false \
    NPM_CONFIG_UPDATE_NOTIFIER=false

# ca-certificates is used by TLS clients inside the sandbox, but the sandbox
# network has no route off its internal networks; the egress proxy is the only
# path for the Claude/Codex images. git is needed for the disposable baseline
# and for the agent's own diffs. curl gives the demo a realistic egress attempt.
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl git bash \
    && rm -rf /var/lib/apt/lists/*

COPY entrypoint.sh /usr/local/bin/agent-entrypoint.sh

# Never run as root. The uid/gid matches the host owner of the workspace. The
# node base image already has uid 1000; use it when it matches so the build
# does not try to create a duplicate account.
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

WORKDIR /workspace

# End the shared base stage non-root so a scanner that is not multi-stage aware
# still sees a non-root USER before the entrypoint. The tool stages switch back
# to root only for the global npm install and then end non-root again.
USER ${AGENT_UID}:${AGENT_GID}

ENTRYPOINT ["/usr/local/bin/agent-entrypoint.sh"]

# ---------------------------------------------------------------------------
# OpenCode: the LiteLLM-gateway-covered path.
# ---------------------------------------------------------------------------
FROM base AS opencode

ARG AGENT_UID=1000
ARG AGENT_GID=1000
ARG OPENCODE_VERSION=2.5.1

# The base stage ends non-root; install the global CLI as root, then drop back.
USER root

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

USER ${AGENT_UID}:${AGENT_GID}

# `docker compose run opencode` opens the TUI; scripts pass `opencode run ...`.
CMD ["opencode", "--standalone"]

# ---------------------------------------------------------------------------
# Claude Code: native subscription login, direct provider egress.
# ---------------------------------------------------------------------------
FROM base AS claude

ARG AGENT_UID=1000
ARG AGENT_GID=1000
ARG CLAUDE_VERSION=2.1.346

USER root

RUN npm_config_cache=/tmp/npm-cache \
    npm install --global --no-fund --no-audit "@anthropic-ai/claude-code@${CLAUDE_VERSION}" \
    && claude --version | grep -F "${CLAUDE_VERSION}" \
    && rm -rf /tmp/npm-cache

# Keep the CLI from trying to update or phone home. The egress allowlist also
# blocks these hosts, but disabling them avoids noisy failures.
ENV CLAUDE_CONFIG_DIR=/home/agent/.claude \
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1 \
    CLAUDE_CODE_SKIP_PROMPT_HISTORY=1 \
    DISABLE_AUTOUPDATER=1 \
    DISABLE_TELEMETRY=1 \
    DISABLE_ERROR_REPORTING=1

USER ${AGENT_UID}:${AGENT_GID}

CMD ["claude"]

# ---------------------------------------------------------------------------
# Codex CLI: native ChatGPT login, direct provider egress.
# ---------------------------------------------------------------------------
FROM base AS codex

ARG AGENT_UID=1000
ARG AGENT_GID=1000
ARG CODEX_VERSION=0.177.4

USER root

RUN npm_config_cache=/tmp/npm-cache \
    npm install --global --no-fund --no-audit "@openai/codex@${CODEX_VERSION}" \
    && codex --version | grep -F "${CODEX_VERSION}" \
    && rm -rf /tmp/npm-cache

ENV CODEX_HOME=/home/agent/.codex

USER ${AGENT_UID}:${AGENT_GID}

CMD ["codex"]

# Keep `docker build` without an explicit target on the OpenCode image.
FROM opencode AS default
