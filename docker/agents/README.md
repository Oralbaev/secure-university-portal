# Local AI gateway

Phase 1B runs LiteLLM and Postgres in a separate Compose project. It is local
developer tooling, not part of the portal production stack. The agent sandbox
is added in Phase 1C; this phase establishes the virtual-key, budget, spend-log
and guardrail boundary.

## Layout

- `compose.agents.yaml` — LiteLLM, Postgres and the private networks.
- `compose.agents.ci.yaml` — CI overlay with a deterministic mock provider.
- `litellm/config.yaml` — DeepSeek model, virtual-key defaults and guardrail.
- `litellm/config.ci.yaml` — mock model with fixed per-token pricing.
- `litellm/guardrails/` — pure detectors, policy and LiteLLM adapter.
- `litellm/mock_openai.py` — CI-only OpenAI-compatible mock.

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
