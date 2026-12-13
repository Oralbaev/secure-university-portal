# Local AI gateway and sandbox

Phase 1B runs LiteLLM and Postgres in a separate Compose project. Phase 1C adds
an isolated OpenCode sandbox on the internal network. It is local developer
tooling, not part of the portal production stack.

## Layout

- `compose.agents.yaml` — LiteLLM, Postgres, the private networks and the
  `sandbox` profile (`opencode`, `claude`, `codex`, the two egress proxies,
  `deps`, `mongo-test`).
- `compose.agents.ci.yaml` — CI overlay with a deterministic mock provider.
- `litellm/config.yaml` — DeepSeek model, virtual-key defaults and guardrail.
- `litellm/config.ci.yaml` — mock model with fixed per-token pricing.
- `litellm/guardrails/` — pure detectors, policy and LiteLLM adapter.
- `litellm/mock_openai.py` — CI-only OpenAI-compatible mock.
- `Dockerfile` + `entrypoint.sh` — Node 22 base with `opencode`, `claude` and
  `codex` targets; non-root images.
- `opencode/opencode.json` — system config, mounted read-only at
  `/etc/opencode/opencode.json`.
- `claude/managed-settings.json` — Claude Code managed policy, mounted read-only
  at `/etc/claude-code/managed-settings.json`.
- `codex/config.toml` — Codex native-login policy, mounted read-only inside
  `CODEX_HOME`.
- `egress/` — pinned Squid images and the per-tool CONNECT allowlists.

## First start

```sh
cp .env.agents.example .env.agents
chmod 600 .env.agents
# Replace every placeholder. Use openssl rand -hex 32 for the three secrets.
docker compose --env-file .env.agents -f compose.agents.yaml up -d --wait
```

The gateway binds only to `127.0.0.1:${LITELLM_PORT:-4000}`. There is no Admin
UI in this read-only deployment; keys are managed through the scripts below.
Provider keys, the master key and the Postgres password are only in the
gateway/database containers.

## Create and revoke a key

```sh
export LITELLM_MASTER_KEY="$(... from .env.agents ...)"
scripts/agents/new-key.sh --alias dev-star-opencode --models deepseek-flash
scripts/agents/new-key.sh --alias ci-guardrail --models deepseek-flash \
  --budget 5 --duration 1h --output /tmp/ci-guardrail.key
scripts/agents/revoke-key.sh --key-file /tmp/ci-guardrail.key
```

The first command reuses or creates the `uninet-agents` team with
`metadata.guardrails.modify_guardrails=false`, then creates a key limited to
the `llm_api_routes` and the requested model. Store the key with mode `0600`.
Never commit it or paste it into a ticket.

## Guardrail policy

The guardrail is `pre_call` and `default_on`:

- **block:** high-confidence credentials (all roles, including system content),
  system-prompt extraction, exfiltration and malicious-code patterns;
- **log only:** broad prompt-injection phrases;
- **fail closed:** detector, input, or logging errors return a block, not an
  allow.

The adapter logs rule IDs and request metadata only. It never logs the matched
secret or prompt content. Tool/assistant content is scanned for credentials
everywhere, but other block categories apply only to system/developer/user
content so a security document or fuzz payload in a tool result does not block
the session.

`UNINET_GUARDRAIL_FORCE_ERROR=1` is a CI-only switch used to prove fail-closed
behavior. Leave it at `0` locally.

## OpenCode sandbox

The sandbox is a fresh `git archive HEAD` export with its own baseline commit.
It runs as the invoking host user (1000 locally, 1001 on GitHub runners) with a
read-only root, dropped capabilities, tmpfs `/tmp`, `/run` and `/home/agent`,
and only the internal `ai-internal` network. LiteLLM is its only model
endpoint; dependencies are installed once by the `deps` service before the
agent starts.

```sh
# Shortcut: starts the gateway, mints the key on first use, opens the TUI.
make agent

# Or drive the scripts directly:
# Mint a scoped key once (prints it; store it with mode 600).
export LITELLM_MASTER_KEY="$(... from .env.agents ...)"
scripts/agents/new-key.sh --alias dev-star-opencode --models deepseek-flash \
  --output ~/.config/uninet/opencode.key

# Interactive TUI in the sandbox.
scripts/agents/run.sh --key-file ~/.config/uninet/opencode.key

# Non-interactive prompt; exports a patch when it finishes.
scripts/agents/run.sh --key-file ~/.config/uninet/opencode.key \
  --prompt "run the backend tests and summarise failures" --export

# Patch export from an existing workspace (host never runs workspace code).
scripts/agents/export-patch.sh --workspace ~/.local/share/uninet-agents/workspace

# Offline project checks and the full sandbox contract.
scripts/agents/test-project.sh
scripts/agents/verify-sandbox.sh

# End-to-end OpenCode -> LiteLLM smoke test (mock provider, no cost).
scripts/agents/smoke-opencode.sh

# Optional: the same smoke test against the real DeepSeek provider.
scripts/agents/smoke-opencode.sh --real --key-file ~/.config/uninet/opencode.key
```

Patches land in `~/.local/share/uninet-agents/patches/` with mode 600. The
export restores the trusted `.git/config` captured at workspace creation and
disables hooks, filters, fsmonitor and external diff drivers, so the agent
cannot execute host commands through its repository. The workspace is
recreated on every run; pass `--no-prep` to keep one, or `--clean` to remove it.

The system OpenCode config is mounted read-only at `/etc/opencode/opencode.json`
and outranks any project config, so a workspace `opencode.json` cannot add
providers or loosen permissions. External DNS may still resolve through
Docker's embedded resolver; egress is the enforced boundary.

## Claude Code and Codex sandboxes

These two tools bypass LiteLLM on purpose. They use the official subscription
login and talk directly to their provider through a per-tool allowlisting
CONNECT proxy. No API credits are required, and no provider key or LiteLLM
virtual key is mounted into the sandbox.

```sh
# First time: native login inside a one-off sandbox container.
make agent-login-claude     # official claude auth login flow
make agent-login-codex      # device-code flow

make agent-claude
make agent-codex
make agent-verify-claude
make agent-verify-codex
make agent-remove-claude    # then sign out at the provider
make agent-remove-codex
```

Credentials live in `~/.local/share/uninet-agents/credentials/<tool>` (mode
700). That host bind mount is the only persistent writable path besides the
disposable workspace; the host's real `~/.claude` / `~/.codex` is never mounted
or copied. History is disabled so the volume does not collect transcripts.
Use the wrapper or Make targets: they create the mode-700 directory with the
host uid. A direct `docker compose run` can create a root-owned directory and
the entrypoint will refuse it.

Each sandbox joins only `ai-internal` (mongo-test) and `ai-proxy-<tool>`. The
egress proxy joins `ai-proxy-<tool>` and `ai-egress`, permits CONNECT only to
the allowlisted provider hosts, terminates no TLS and stores no responses. A
non-allowlisted host gets a 403; direct egress has no route. The starting
allowlists are `.anthropic.com` + `claude.ai` and `chatgpt.com` +
`auth.openai.com`; narrow them from observed traffic in the discovery run.

These tools do not get LiteLLM budgets, spend logs or prompt guardrails. That is
the documented sandbox-covered trade-off. Use `scripts/agents/verify-cli-sandbox.sh
--tool claude|codex` for the contract; the real login and provider allow-path are
manual. See `docs/security/AI_AGENT_HARDENING.md` and the T21/T22 runbooks.

## Tests

```sh
python3 -m unittest discover -s docker/agents/litellm/guardrails \
  -t docker/agents/litellm -p 'test_*.py'
bash scripts/agents/test-guardrails.sh
```

The integration test starts the CI overlay, creates a scoped key, and checks
blocked credentials/exfiltration, log-only injection, fail-closed behavior,
and deterministic nonzero spend. It uses the mock provider and never calls
DeepSeek.

## Logs and stop

```sh
docker compose --env-file .env.agents -f compose.agents.yaml logs -f litellm
docker compose --env-file .env.agents -f compose.agents.yaml down
```

Agent logs and spend logs stay local. They are not part of the portal Loki
stream. Use the incident runbooks T21/T22 in `docs/INCIDENT_RESPONSE.md`.
