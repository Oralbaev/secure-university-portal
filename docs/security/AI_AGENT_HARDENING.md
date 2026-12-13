# AI agent hardening

This document describes the local AI developer-tooling stack: a LiteLLM
gateway, an isolated OpenCode sandbox and the controls around them. It is
developer tooling, separate from the portal production stack, and it is not
deployed to GCP.

- Threat-model entries: **T21** (key/spend exposure) and **T22** (agent action
  and sandbox boundary) in
  [ARCHITECTURE_AND_THREAT_MODEL.md](../ARCHITECTURE_AND_THREAT_MODEL.md).
- Incident runbooks: **T21–T22** in
  [INCIDENT_RESPONSE.md](../INCIDENT_RESPONSE.md).
- Operator guide: `developer-hub/ai-agents.md`.

## Architecture

```text
opencode sandbox (uid/gid of the host user, read-only root)
  |  ai-internal only (internal: true)
  v
litellm :4000  ---- ai-egress ----> DeepSeek
  |                   (only the gateway joins this network)
  v
litellm-db (Postgres: keys, budgets, spend logs)

deps (one-shot npm ci) -- ai-prep (egress) --> npm registry
mongo-test (tmpfs, no auth) -- ai-internal --> backend integration tests

claude sandbox (native login, host bind-mount credentials)
  |  ai-proxy-claude only (internal: true)
  v
claude-egress (CONNECT allowlist) -- ai-egress --> Anthropic

codex sandbox (native login, host bind-mount credentials)
  |  ai-proxy-codex only (internal: true)
  v
codex-egress (CONNECT allowlist) -- ai-egress --> ChatGPT / OpenAI auth
```

The Compose project is `uninet-agents`, defined in `compose.agents.yaml`. The
sandbox services are behind the `sandbox` profile, so a plain `docker compose
up -d` starts only the gateway and its database. The CI overlay
(`compose.agents.ci.yaml`) replaces DeepSeek with a deterministic mock provider
and adds no new privileges.

## Trust boundaries

| Boundary | Control |
| --- | --- |
| Host → gateway | Loopback-only port `127.0.0.1:${LITELLM_PORT:-4000}`; the gateway is the only container with provider egress (`ai-egress`). |
| Gateway → database | Private `ai-data` network; only LiteLLM and Postgres join it. |
| Sandbox → gateway | Private `ai-internal` network. The sandbox joins no other network and publishes no ports. |
| Sandbox → host | Read-only root, dropped capabilities, `no-new-privileges`, default seccomp, no Docker socket, no host home or credential mounts. |
| Sandbox → internet | `ai-internal` is `internal: true`; external HTTP, HTTPS and DNS fail. LiteLLM is the only model path. |
| Dependency install | `deps` runs once with egress on `ai-prep`, as the same non-root uid, read-only, without the workspace's agent process. |
| Workspace → host repository | The workspace is a disposable export; the host checkout is never mounted or modified. |
| Claude/Codex sandbox → provider | Only the per-tool egress proxy (`ai-proxy-<tool>`, `internal: true`); the proxy allows CONNECT to the observed provider hosts only. The sandbox never joins `ai-egress`, so bypassing the proxy still has no route. |
| Subscription credential → sandbox | Native CLI login inside a one-off login container writes to a mode-700 host bind mount under `~/.local/share/uninet-agents/credentials/<tool>`. The host's real `~/.claude` / `~/.codex` is never mounted or copied; no LiteLLM key is involved. |
| Credential volume → workspace | The credential bind mount is outside `/workspace`, is the only persistent writable path besides the workspace, and is never included in the patch. |

The sandbox runs as the invoking host user (1000 locally, 1001 on GitHub
runners) so the bind-mounted workspace is writable without host `chown`. The
Dockerfile creates that user, compose passes `AGENT_UID`/`AGENT_GID` through
the build args, mounts and env, and the entrypoint refuses any other identity.

## Gateway controls

- LiteLLM v1.113.4 with a Postgres database for virtual keys, budgets, rate
  limits and spend logs.
- Provider, master and database secrets exist only in `.env.agents` and the
  gateway/database containers. They are never given to the sandbox.
- Virtual keys are scoped to the gateway routes and the `deepseek-flash` model,
  and carry budgets, a lifetime and RPM/TPM limits. Keys are minted with
  `scripts/agents/new-key.sh` and revoked with `scripts/agents/revoke-key.sh`.
- No Admin UI: configuration is reviewed in git and keys are managed by
  scripts.
- Prompt and response bodies are not stored in spend logs
  (`store_prompts_in_spend_logs: false`), message logging is off and API-key
  information is redacted.
- The guardrail is `pre_call` and `default_on`:
  - **block** high-confidence credentials (including system/developer content),
    system-prompt extraction, exfiltration and malicious-code patterns;
  - **log only** broad prompt-injection phrases;
  - **fail closed** on detector, input or logging errors. The adapter logs rule
    IDs and request metadata, never the matched secret or prompt.

## Sandbox controls

`compose.agents.yaml` sets, for `opencode`:

- user `AGENT_UID:AGENT_GID`, `read_only: true`, `init: true`;
- tmpfs `/tmp` (512m), `/run` (16m) and `/home/agent` (512m), owned by the
  sandbox uid;
- `cap_drop: ALL`, `no-new-privileges`, default seccomp, `mem_limit 2g`,
  `cpus 2.0`, `pids_limit 512`, `nofile 4096`, `shm_size 256mb`;
- only the `ai-internal` network, no published ports, no Docker socket, no host
  credential mounts.

The image is Node 22 bookworm-slim (digest-pinned) with git, curl and OpenCode
**2.5.1 exactly**. The build fails if `opencode --version` differs. It contains
only the resolved platform binary; the other linux-x64 variants and the npm
cache are removed in the same layer.

OpenCode reads a **system** config from `/etc/opencode/opencode.json`, mounted
read-only. System config outranks project config, so a workspace
`opencode.json` cannot add providers or loosen permissions. The config:

- points the only provider at `{env:LITELLM_BASE_URL}` with the virtual key from
  `LITELLM_API_KEY`, and hard-denies every other provider with `policies`;
- denies `external_directory`, `webfetch` and `websearch`, and denies reads of
  `.env` files (examples stay readable);
- denies `git push` and `git remote`;
- disables updates and sharing.

The entrypoint fails closed on a wrong uid/gid, a Docker socket, a missing
gateway key or URL (OpenCode), a missing credential directory or egress proxy
(Claude/Codex), an unwritable workspace/home, or an unreachable model path. It
waits for `/health/liveliness` before starting OpenCode and for the per-tool
proxy before starting Claude Code or Codex.

## Claude Code and Codex sandboxes

These two tools are deliberately outside the LiteLLM gateway. They use their
own subscription login, talk directly to their provider through a per-tool
allowlisting proxy, and need no API credits. The trade-off is explicit: no
gateway prompt guardrail, spend log or virtual-key budget applies to them.

### Controls

- Separate hardened services `claude` and `codex` under the `sandbox` profile,
  built from the same base as OpenCode. Each runs as the host uid/gid with a
  read-only root, dropped capabilities, `no-new-privileges`, tmpfs `/tmp`,
  `/run` and `/home/agent`, resource limits, no Docker socket and no host home.
- Credentials: native login only, written to a mode-700 host bind mount outside
  the repository. The bind mount is the one persistent writable path besides the
  disposable workspace. The host's existing CLI login is never copied. History
  and transcripts are disabled (Claude `CLAUDE_CODE_SKIP_PROMPT_HISTORY`,
  Codex `history.persistence = "none"`) so the credential volume does not
  become a transcript store.
- Claude Code reads a read-only `managed-settings.json` from
  `/etc/claude-code/managed-settings.json`: `allowedProviders: ["anthropic"]`,
  no bypass mode, and deny rules for `.env`, the credential directories, web
  fetch/search and `git push`/`git remote`.
- Codex reads a read-only `config.toml` in `CODEX_HOME`: ChatGPT login only,
  file credential store, web search disabled, history off, analytics/OTel off.
  The container is the sandbox, so Codex's own nested sandbox and approval
  prompts are disabled; never run that configuration outside the sandbox.
- Egress: each sandbox joins only `ai-internal` (mongo-test) and its
  `ai-proxy-<tool>` network. The proxy joins `ai-proxy-<tool>` and `ai-egress`
  and permits CONNECT only to allowlisted hosts; it terminates no TLS, stores no
  responses and never sees the OAuth token. The starting allowlists are
  `.anthropic.com` + `claude.ai`, and `chatgpt.com` + `auth.openai.com`. Narrow
  or extend them only from observed traffic and record the reason.

### Login and refresh

`make agent-login-claude` / `make agent-login-codex` run the official CLI login
flow in a one-off container with the credential bind mount. Codex uses
`codex login --device-auth`; no callback port is published. The CLI refreshes
its own token; no custom OAuth helper is used. Revoke locally with
`make agent-remove-claude` / `make agent-remove-codex` and sign out at the
provider.

### Verification

`scripts/agents/verify-cli-sandbox.sh --tool claude|codex` checks the inspect
contract, the bind mounts, the internal/per-tool networks, no direct egress,
the proxy deny path and a state-file patch export. Set
`AGENT_VERIFY_PROVIDER_PROBE=1` to also prove an allowlisted provider host is
reachable. The provider allow-path probe and the real login are manual and are
not part of CI.

## Workspace and patch lifecycle

```text
git archive HEAD -> fresh workspace -> git init + baseline commit
   -> deps installs back/node_modules and front/node_modules (egress)
   -> opencode works offline
   -> export-patch.sh writes a patch; workspace is discarded
```

- The workspace lives under `~/.local/share/uninet-agents/`, never in the
  repository. It contains `AGENTS.md` (when present on the host) and a
  generated `SANDBOX.md`; it never contains `RUNBOOK.local.md`, `.env` files,
  SSH/cloud config or the host Git config.
- The baseline commit SHA and a trusted copy of `.git/config` are stored
  outside the workspace.
- `scripts/agents/export-patch.sh` validates that `.git` is a real directory
  and that the workspace is inside the sandbox state directory, restores the
  trusted config, and runs git with system/global config, hooks, filters,
  fsmonitor, external diff drivers and textconv disabled. Nothing from the
  workspace executes on the host.
- Patches, stat and SHA-256 land in `~/.local/share/uninet-agents/patches/`
  with mode 600. `.git` is never copied back.

## Verification

Run locally:

```sh
scripts/agents/verify-sandbox.sh        # 58-check contract + export safety
scripts/agents/test-project.sh          # backend tests + frontend lint/build offline
scripts/agents/smoke-opencode.sh        # OpenCode -> LiteLLM, mock provider, no cost
bash scripts/agents/test-guardrails.sh  # guardrails, fail-closed, spend, revocation
scripts/agents/verify-cli-sandbox.sh --tool claude   # Claude sandbox contract
scripts/agents/verify-cli-sandbox.sh --tool codex    # Codex sandbox contract
```

Current evidence (2026-12-13, local Docker):

- `verify-sandbox.sh`: 58/58 checks, including read-only `/etc`, writable
  `/workspace`, no credentials/socket/host Git config, only `ai-internal`,
  external HTTP/HTTPS/DNS failure, gateway and `mongo-test` reachability,
  accepted OpenCode config, tampered-workspace export safety and symlinked
  `.git` rejection.
- `test-project.sh`: backend **108/108** tests (including Mongo integration
  through `mongo-test`) and frontend lint/build, fully offline in the sandbox.
- `smoke-opencode.sh` (mock): OpenCode returned the mock completion, the key
  spend delta was `0.00002000`, a spend-log row appeared, the prompt canary and
  virtual key were absent from logs/spend content, and the guardrail did not
  block OpenCode's own system prompt.
- `test-guardrails.sh`: 13/13 detector tests and the integration checks for
  blocked credential/exfiltration/extraction/malicious-code prompts, log-only
  injection, fail-closed behavior, deterministic spend and key revocation.
- `verify-cli-sandbox.sh --tool claude` and `--tool codex`: all checks passed,
  including read-only root, per-tool proxy networks, credential bind mounts, no
  direct egress, the proxy deny path and the state-file patch export. The real
  login and the provider allow-path probe are manual and are not exercised by
  CI.

The real DeepSeek path is verified only when an operator runs
`scripts/agents/smoke-opencode.sh --real` with `.env.agents`. That run costs a
small amount; it is not part of CI or the default verification.

GitHub Actions (`.github/workflows/agents.yml`) runs the Compose validation,
guardrail unit and integration tests, the sandbox contract plus offline project
tests, and the mock OpenCode smoke test. It is local-tooling evidence and is
not a portal release gate.

## Limitations and residual risk

- The sandbox reduces host impact but does not eliminate it. Rootful Docker and
  the host `docker` group remain root-equivalent; the shared kernel is not
  isolated by gVisor or a VM. High-assurance runs need one of those.
- Prompt injection is inherent to using a model. Guardrails are best-effort
  pattern detection plus network/filesystem isolation, not a proof.
- The gateway is loopback-only and has no SSO or per-user identity; a leaked
  virtual key is usable by any local process that can reach the port.
- Spend logs are batched (about 10 seconds plus jitter), so a sudden spend
  spike can lag. Alerts are not wired into Prometheus/Loki in this phase.
- Vault, GCP, TLS, IAP and production networking are out of scope for this
  stack and are not validated by these checks.
- Claude Code and Codex are outside the gateway. They get no prompt guardrail,
  spend log or virtual-key budget; the sandbox, the disposable workspace and the
  egress allowlist are the controls. A compromised request can still send
  attacker-controlled content to the provider.
- The egress proxy is security-critical. The allowlist is hostname-based, so a
  provider host change needs a reviewed config update. The sandbox never joins
  `ai-egress`, so bypassing the proxy still has no route, but a proxy compromise
  is an egress compromise.
- The credential bind mount holds a bearer token. The agent can read its own
  token, but cannot send it to a non-allowlisted host. History is disabled so
  transcripts do not accumulate in the volume. Codex's `config.toml` is a
  read-only file inside a writable credential volume, so the directory owner
  could replace it; the network and container boundaries remain authoritative.
  Claude's managed settings live in read-only `/etc` and cannot be replaced.
- Native login and refresh are manual and are not covered by CI. Record the
  observed credential paths, refresh hosts and token lifetime in the pull
  request before tightening the allowlist.
- Agent sessions and gateway logs are local only. Back up nothing from the
  sandbox; export patches instead.

## Change control

`compose.agents*.yaml`, `docker/agents/**`, `scripts/agents/**`,
`.env.agents*`, the root `Makefile`, `AGENTS.md`, agent/MCP configuration and
the security/incident docs are protected paths. A change needs the `security-reviewed` label and a human
approval on the latest commit via the `Agent change policy` job and CODEOWNERS.
Do not weaken a guardrail or permission without a regression test and a
threat-model update.
