# UNINET · Secure University Portal

UNINET is a university portal with role-based access and academic record views. Start with the [Developer Hub quick start](developer-hub/quick-start.md).

## Local quick start

Use Node.js 22.13+ (22.x) and a local MongoDB. From the repository root in PowerShell, configure the API and start it:

```powershell
Set-Location back
if (!(Test-Path .env)) { Copy-Item .env.example .env }
# Set MONGO_DB_URL, a unique local SECRET_KEY, and SEED_STUDENT_PASSWORD in back/.env.
npm ci
npm run seed:student
npm run seed:academics
npm run dev
```

From the root in a second terminal, run `cd front`, `npm ci`, and `npm run dev`. Open the URL printed by Vite and sign in with the synthetic development student.

## Developer Hub

The [VitePress source](developer-hub/) includes setup, architecture, review, secure coding, pipeline, and troubleshooting guides. From the repository root:

```sh
cd developer-hub
npm ci
npm run docs:dev
```

Open the local URL printed by VitePress. For a production build, run `npm run docs:build` followed by `npm run docs:preview` in the same directory. The [Developer Hub](https://oralbaev.github.io/secure-university-portal/) publishes through GitHub Pages on main pushes. See the [publication workflow](docs/DEVELOPER_GUIDE.md#9-developer-hub-and-github-pages).

## Private GCP deployment

[PR #30](https://github.com/Oralbaev/secure-university-portal/pull/30) merged as [`0e2ef58`](https://github.com/Oralbaev/secure-university-portal/commit/0e2ef5891b2bdc4bfb0803d7950d9abff5a576fc). [Container delivery](https://github.com/Oralbaev/secure-university-portal/actions/runs/49153319839) published the validated images. Its completion triggered [automatic GCP deployment](https://github.com/Oralbaev/secure-university-portal/actions/runs/49154050347) through `workflow_run`. The production environment recorded approval and both deployment jobs passed.

See the [Final requirements matrix](docs/RUNTIME_SECURITY_EVIDENCE.md#final-requirements) and [deployment evidence](docs/RUNTIME_SECURITY_EVIDENCE.md#release-artifacts). The deployed HTTPS smoke passed. Separate passive DAST of this release remains **open**.

The private VM publishes only WAF HTTPS on loopback. Authorized operators use [IAP and SSH forwarding](developer-hub/infrastructure.md#windows-demonstration-access). Monitoring ports remain unpublished. Vault Agent supplies backend secrets.

## Project documentation

- [Defense walkthrough](docs/DEFENSE_GUIDE_RU.md) and [historical midterm checklist](docs/MIDTERM_CHECKLIST.md)
- [Network architecture and delivery diagrams](docs/NETWORK_ARCHITECTURE.md)
- [Application registry](docs/APPLICATION_REGISTRY.md)
- [Security policies and standards](docs/SECURITY_POLICIES.md)

- [Architecture and threat model](docs/ARCHITECTURE_AND_THREAT_MODEL.md)
- [Developer Guide](docs/DEVELOPER_GUIDE.md)
- [Development and review examples](docs/DEVELOPMENT_EXAMPLES.md)
- [Identity management demonstration](docs/IDENTITY_DEMO.md)
- [Academic records demonstration](docs/ACADEMIC_RECORDS_DEMO.md)
- [DAST and fuzzing](docs/security/DAST_AND_FUZZING.md)
- [AI agent hardening](docs/security/AI_AGENT_HARDENING.md)
- [Ten-minute defense and offline fallbacks](docs/DEFENSE_GUIDE_RU.md) · [WSL mock and Gemini demo](developer-hub/ai-agents.md#laptop-demonstration)
- [Incident response plan](docs/INCIDENT_RESPONSE.md)

## AI developer tooling (local only)

The repository includes an optional LiteLLM gateway and an isolated OpenCode
sandbox for local development. They run as a separate Compose project
(`compose.agents.yaml`) and are never part of the portal deployment.

```bash
cp .env.agents.example .env.agents && chmod 600 .env.agents   # fill in secrets
make agent                                                   # secure TUI in the sandbox
```

`make help` lists the other shortcuts (prompt, shell, key, verify, tests,
mock smoke, gateway logs). `make agent` starts the gateway, mints a virtual key
on first use, and never runs OpenCode on the host. A local-only demonstration
prompt pack is available with `make agent-prompts`; never commit it.

Claude Code and Codex use their own subscription login instead of the gateway.
They run only in hardened sandboxes with a per-tool egress allowlist, need no
API credits, and do not get LiteLLM budgets, spend logs or guardrails:

```bash
make agent-login-claude    # first time: native Claude subscription login
make agent-claude
make agent-login-codex     # first time: native ChatGPT login
make agent-codex
make agent-verify-claude   # sandbox contract, no login/provider call
make agent-verify-codex
```

Credentials live in `~/.local/share/uninet-agents/credentials/<tool>` (mode
700), never in the repository or workspace. See
[the operator guide](developer-hub/ai-agents.md#claude-code-and-codex).

Never commit `.env.agents` or paste provider keys anywhere else. See
[the operator guide](developer-hub/ai-agents.md) and
[the hardening notes](docs/security/AI_AGENT_HARDENING.md).

## Run with Docker (local baseline)

```bash
cp .env.example .env          # optional; local defaults are safe for dev
docker compose up -d --build  # wait until all services are healthy
docker compose run --rm \
  -e NODE_ENV=development -e SEED_ALLOW_REMOTE=1 \
  api node scripts/seed-demo.js
```

Open <https://localhost> and sign in as `demo-admin` / `DemoPass123!`.

The WAF generates a self-signed certificate on first start, so the browser
shows a certificate warning; accept it for local development. `curl -k` works
too. To use a real certificate, see `docker/waf/README.md`.

By default, the edge (`waf`) binds loopback ports 80 and 443. HTTP redirects to HTTPS. The API and MongoDB have no host ports. The [WAF guide](docker/waf/README.md) documents the CRS exclusions. The [log filter](docker/waf/log-filter.awk) emits selected metadata and rule IDs.

## Observability

Prometheus scrapes API and host/container metrics. Grafana queries Prometheus and Loki. Alertmanager routes incident alerts to Telegram when configured. The following addresses apply to local Compose.

```text
Grafana       http://127.0.0.1:3000
Prometheus    http://127.0.0.1:9090
Loki          http://127.0.0.1:3100
Alertmanager  http://127.0.0.1:9093
```

Alloy reads the Docker API through a read-only socket proxy; the proxy boundary,
retention settings and verification commands are documented in
`docker/observability/README.md`.

Stop the stack with `docker compose down` (add `-v` to delete the database and
upload volumes). A normal stop without `-v` keeps the WAF's generated config
and certificate volumes; see `docker/waf/README.md` when upgrading the WAF
image.

## Application folders

- `back/` — Express API and MongoDB models.
- `front/` — React, TypeScript, and Vite web client.
- `developer-hub/` — VitePress developer site.
- `.github/workflows/` — CI and Pages configuration.
