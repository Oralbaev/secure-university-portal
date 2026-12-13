# AGENT CONTEXT — UNINET

This is the first file an AI coding agent should read. Keep the change scoped,
open linked files only when needed, and run the relevant checks before
reporting success.

## Project

UNINET is a university portal with role-based access, academic records, file
uploads, messaging and audit logging. Backend: Express + MongoDB. Frontend:
React + TypeScript + Vite. The deployed shape is a hardened Docker Compose stack
behind an OWASP ModSecurity CRS WAF, with optional Vault, observability and GCP
production overlays.

## Topology

```text
browser -> waf (nginx + ModSecurity CRS, TLS) -> web (SPA + /api proxy)
        -> api (Express, internal only) -> mongo (internal only)
```

Only the WAF publishes ports, and it defaults to loopback. The API and MongoDB
are internal-only. DAST traffic goes through the WAF, never directly to `api`.

## Repo map

| Area | Paths |
|---|---|
| Backend API, models, routes, tests | `back/` |
| Frontend SPA | `front/src/` |
| Compose and deployment overlays | `compose.yaml`, `compose.*.yaml`, `docker-compose.vault.yml` |
| Hardening, WAF, observability | `docker/`, `infrastructure/` |
| AI agent gateway and sandbox | `compose.agents*.yaml`, `docker/agents/`, `scripts/agents/` |
| CI/CD and DAST | `.github/workflows/`, `infrastructure/dast/`, `scripts/delivery/` |
| Docs | `README.md`, `docs/`, `developer-hub/` |

## Local commands

```bash
# Full local stack (WAF at https://localhost after TLS is ready)
docker compose up -d --build --wait

# Backend
cd back && npm run dev                  # http://127.0.0.1:5001
cd back && npm test                     # unit tests
TEST_MONGO_URL=mongodb://127.0.0.1:27017 npm test   # + integration tests

# Frontend
cd front && npm run dev                 # http://localhost:5173
cd front && npm run lint && npm run build

# Docs and compose validation
cd developer-hub && npm run docs:build
docker compose config --quiet
```

The hardened AI sandbox and Make targets need bash and Docker; on Windows use
WSL2 with Docker Desktop. Native `npm` commands work on Windows too.

## Security rules

- Never commit `.env`, `.env.agents`, provider keys, passwords, tokens, raw DAST
  reports or local runbooks.
- Do not overwrite `back/.env` with `.env.example`.
- Do not run active scans or the fuzzer against production. DAST goes through
  the WAF only.
- Keep the WAF loopback binding unless a TLS/network review approves exposure.
- Changes to workflows, the agent gateway/sandbox, CI policy, secret-scanning
  rules, protected docs or agent configuration need the `security-reviewed`
  label and a human approval on the latest commit.
- Disclose AI-assisted changes in the pull request template.

Protected paths are enforced by `scripts/security/agent-policy.cjs` and
`.github/CODEOWNERS`; the policy job runs trusted default-branch code.

## AI tooling

- **OpenCode + LiteLLM + DeepSeek** is the gateway-covered path for this
  repository: `make agent` (Linux/WSL). The sandbox has no host credentials or
  internet egress; LiteLLM is the only model path and holds the provider key.
  `.env.agents` and the virtual key are local-only. See
  `docs/security/AI_AGENT_HARDENING.md` and `developer-hub/ai-agents.md`.
- **Claude Code and Codex are sandbox-covered, not gateway-covered.** Each runs
  only in its own hardened Docker sandbox with native subscription login and a
  per-tool allowlisting egress proxy. No subscription credential is proxied
  through LiteLLM and no API credits are required. They do not get LiteLLM
  budgets, spend logs or prompt guardrails. Use `make agent-login-claude` /
  `make agent-claude` and `make agent-login-codex` / `make agent-codex`.
  Credentials live in a mode-700 host bind mount under
  `~/.local/share/uninet-agents/credentials/<tool>`, never in the repository or
  the workspace. Do not run these CLIs natively against this repository.
- The agent workspace is a disposable `git archive HEAD` export; changes come
  back as a reviewed patch. Never execute untrusted workspace code on the host.

## Before you commit

- Run the tests for the area you changed, plus lint/build for the frontend.
- Run `docker compose config --quiet` if you touched Compose.
- Run `git diff --check`; remove debug output, secrets and generated files.
- Update docs when behavior, commands or security properties change.

## For the AI agent

Read this file, then the task-specific code and docs. Do not invent commands,
results or security guarantees. Keep changes minimal and consistent with the
surrounding style. Do not weaken a guardrail, permission, WAF rule, test or
network boundary to make a check pass. If a change needs a protected path,
explain why and expect human review. Report what you verified and what you did
not.
