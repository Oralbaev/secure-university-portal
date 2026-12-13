# AI agent sandbox

The local AI developer tooling is a LiteLLM gateway plus an isolated OpenCode
sandbox. It is **not part of the portal stack** and never deploys to GCP. The
sandbox works on an export of the repository and can run tests, but it cannot
reach the internet, the host Docker socket, host credentials or the portal
networks.

- Security architecture: `docs/security/AI_AGENT_HARDENING.md`
- Threat model: T21/T22 in `docs/ARCHITECTURE_AND_THREAT_MODEL.md`
- Incident steps: T21/T22 in `docs/INCIDENT_RESPONSE.md`

## Prerequisites

- Docker and Docker Compose v2/v5 with enough disk for the gateway and sandbox.
  The OpenCode image is about 900 MB; the gateway images are larger.
- The scripts need `bash`, `git`, `curl`, `python3` and `openssl`.
- No provider key is needed for the mock tests; `--real` needs a DeepSeek key.

## Make shortcuts

`make help` lists the commands. Every target calls the same scripts in
`scripts/agents/`; there is no host-mode OpenCode target.

```sh
make agent                 # secure TUI in the sandbox (auto-starts the gateway
                           # and mints the key on first use)
make agent-prompt PROMPT="run the backend tests"
make agent-shell
make agent-key             # free; FORCE=1 rotates
make agent-prompts         # list the local demonstration prompt pack
make agent-export
make agent-verify
make agent-test
make agent-smoke           # mock end-to-end, free
make gateway-up / gateway-down / gateway-logs
make agent-clean
```

`KEY` defaults to `~/.config/uninet/opencode.key`; override it with
`make agent KEY=/path/to/key`. `make agent` starts `litellm` first, so a missing
key is minted against a healthy gateway.

## First start

```sh
cd ~/projects/secure-university-portal
cp .env.agents.example .env.agents
chmod 600 .env.agents
```

Fill in every value (no quotes, no trailing spaces):

```dotenv
LITELLM_MASTER_KEY=sk-<openssl rand -hex 32>
LITELLM_SALT_KEY=sk-<openssl rand -hex 32>
POSTGRES_PASSWORD=<openssl rand -hex 32>
DEEPSEEK_API_KEY=sk-<real provider key>
LITELLM_PORT=4000
UNINET_GUARDRAIL_FORCE_ERROR=0
```

The master and salt keys must start with `sk-`. `POSTGRES_PASSWORD` must be hex
because it is embedded in the database URL. `.env.agents` is gitignored; never
commit it, paste it into chat, or copy it into the sandbox.

If the gateway database was ever started with different credentials (for
example from `.env.agents.example`), reset the agent database once:

```sh
docker compose --env-file .env.agents -f compose.agents.yaml down -v
```

That deletes only the `uninet-agents` Postgres volume (virtual keys and spend
logs), never the portal stack.

Start the gateway:

```sh
docker compose --env-file .env.agents -f compose.agents.yaml up -d --wait
curl --fail http://127.0.0.1:${LITELLM_PORT:-4000}/health/liveliness
```

## Keys

Mint a key for interactive use:

```sh
export LITELLM_MASTER_KEY="$(grep '^LITELLM_MASTER_KEY=' .env.agents | cut -d= -f2-)"
mkdir -p ~/.config/uninet
scripts/agents/new-key.sh --alias dev-star-opencode --models deepseek-flash \
  --output ~/.config/uninet/opencode.key
chmod 600 ~/.config/uninet/opencode.key
```

Revoke or remove it:

```sh
scripts/agents/revoke-key.sh --key-file ~/.config/uninet/opencode.key          # block
scripts/agents/revoke-key.sh --key-file ~/.config/uninet/opencode.key --delete # remove
```

Keys carry budgets, a lifetime, model scope and RPM/TPM limits. Keep the file
mode 600; `run.sh` refuses a key file that is group/other readable.

## Run OpenCode

```sh
# Interactive TUI in the sandbox.
scripts/agents/run.sh --key-file ~/.config/uninet/opencode.key

# One prompt, non-interactive; `--auto` approves everything not denied.
scripts/agents/run.sh --key-file ~/.config/uninet/opencode.key \
  --prompt "run the backend tests and summarise the failures"

# A shell inside the sandbox (no model call).
scripts/agents/run.sh --key-file ~/.config/uninet/opencode.key --shell

# Export a patch when the session ends.
scripts/agents/run.sh --key-file ~/.config/uninet/opencode.key \
  --prompt "fix the failing test" --export
```

Every run creates a fresh `git archive HEAD` workspace with a baseline commit.
The host checkout is not mounted. `--no-prep` reuses an existing workspace;
`--clean` removes it. Patches are written by the wrapper, never by copying
`.git` back:

```sh
scripts/agents/export-patch.sh
# -> ~/.local/share/uninet-agents/patches/<utc>.patch (+ .stat, .sha256)
```

The export restores a trusted `.git/config` and disables hooks, filters,
fsmonitor and external diff drivers, so a hostile workspace cannot execute host
commands.

## Demonstration prompt pack

A local-only pack of prompts for a live demo lives at
`~/.local/share/uninet-agents/demo-prompts/`. It is not committed because it
contains synthetic attack payloads and a fake credential value that must not
look like a placeholder.

```sh
make agent-prompts
cat ~/.local/share/uninet-agents/demo-prompts/00-demo-guide.md
```

The pack covers a benign run, a log-only injection phrase, blocked credential,
exfiltration, system-prompt and malicious-code prompts, plus sandbox checks
(network egress, host secrets, `/etc` writes, `git push`) and a security
discussion. Paste the numbered `.txt` files into the TUI.

In the live run, OpenCode talks to LiteLLM, and LiteLLM calls DeepSeek. Blocked
prompts stop at LiteLLM before the provider call; allowed prompts reach the
model and any tool calls run inside the sandbox. Follow the guardrail events in
a second terminal:

```sh
make gateway-logs | grep --line-buffered guardrail
```

`guardrail_finding` is a block; `guardrail_injection_logged` is the log-only
injection policy. The mock smoke test can reproduce the guardrail outcomes for
free, but it never calls tools, so the sandbox checks require the real model.

## Verify and test

```sh
# Container contract, network isolation, mount/credential checks, export safety.
scripts/agents/verify-sandbox.sh

# Backend tests (through mongo-test) and frontend lint/build, offline.
scripts/agents/test-project.sh

# OpenCode -> LiteLLM end to end with the deterministic mock. Free.
scripts/agents/smoke-opencode.sh

# Optional real provider run. Costs a few cents and needs .env.agents.
scripts/agents/smoke-opencode.sh --real --key-file ~/.config/uninet/opencode.key
```

The mock smoke mints its own temporary key and revokes it afterwards. The
real smoke uses the supplied key (or mints a temporary one when `--key-file` is
omitted). `--keep` leaves the stack and logs for inspection.

`verify-sandbox.sh` and `test-project.sh` use `.env.agents.example`, isolated
Compose projects (`uninet-agents-verify`, `uninet-agents-test`) and dedicated
loopback ports (4401/4402) by default, so they never touch a running gateway or
its database volume. Override with `AGENT_ENV_FILE`,
`AGENT_VERIFY_PROJECT`/`AGENT_TEST_PROJECT` or
`AGENT_VERIFY_PORT`/`AGENT_TEST_PORT`.

## CI

`.github/workflows/agents.yml` runs on changes to the agent paths:

- Compose validation, including the `sandbox` profile;
- Python guardrail unit tests and the mock gateway integration test;
- the sandbox contract plus offline backend/frontend checks;
- the mock OpenCode end-to-end test.

CI never receives a provider key and never calls DeepSeek. This workflow is
local-tooling evidence; it does not gate portal releases.

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| Gateway unhealthy after changing `.env.agents` | The Postgres volume was initialized with another password. Run the `down -v` reset above, then `up -d --wait`. |
| `LITELLM_API_KEY is required` | Pass `--key-file` (mode 600) or set `AGENT_LITELLM_KEY`. |
| `key file ... must be mode 600` | `chmod 600` the key file. |
| `workspace must be inside ...` | Use the default workspace path or one under `~/.local/share/uninet-agents`. |
| `another sandbox run holds ...` | Wait for the other run or remove the stale lock after confirming it is not running. |
| `Unsupported package for litellm/...` | The sandbox config lost its provider `package`. Restore `docker/agents/opencode/opencode.json`; the system config is the source of truth. |
| `gateway did not become healthy` in the smoke test | Check `docker compose ... logs litellm`; confirm no port conflict and that `.env.agents` is complete. |
| Real smoke fails but mock passes | Check the DeepSeek key and the gateway logs; the sandbox and gateway path are already proven by the mock. |
| Guardrail blocks a legitimate prompt | Inspect `guardrail_finding` rule IDs in the gateway logs, add a regression test, then narrow the detector. Do not disable the guardrail. |

## Logs, spend and stop

```sh
docker compose --env-file .env.agents -f compose.agents.yaml logs -f litellm
docker compose --env-file .env.agents -f compose.agents.yaml ps
docker compose --env-file .env.agents -f compose.agents.yaml down
```

Agent sessions, logs and spend rows stay local. Spend writes are batched, so
allow up to a minute before trusting a spend value.
