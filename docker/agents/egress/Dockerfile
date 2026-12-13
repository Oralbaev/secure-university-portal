# syntax=docker/dockerfile:1.7
# Per-tool allowlisting CONNECT proxy for the Claude Code and Codex sandboxes.
#
# The proxy terminates no TLS and stores no responses. It only decides which
# destination hostnames a sandbox may reach. The sandbox is on an internal
# network with this proxy; it never joins the internet-facing network.

ARG NODE_IMAGE=node:22-bookworm-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070

FROM ${NODE_IMAGE}

ARG EGRESS_CONFIG=claude.squid.conf

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates squid \
    && rm -rf /var/lib/apt/lists/* \
    && set -eu; \
       getent group proxy >/dev/null || groupadd --system --gid 13 proxy; \
       getent passwd proxy >/dev/null || useradd --system --uid 13 --gid 13 \
         --home-dir /var/spool/squid --shell /usr/sbin/nologin proxy; \
       mkdir -p /run/squid /var/log/squid /var/spool/squid; \
       chown -R proxy:proxy /run/squid /var/log/squid /var/spool/squid

COPY ${EGRESS_CONFIG} /etc/squid/squid.conf
RUN chmod 0444 /etc/squid/squid.conf

USER proxy

EXPOSE 3128

# -N keeps Squid in the foreground so Docker owns the process lifecycle.
CMD ["squid", "-N", "-f", "/etc/squid/squid.conf"]
