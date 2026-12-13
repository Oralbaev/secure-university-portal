# secure-university-portal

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

Open the local URL printed by VitePress. For a production build, run `npm run docs:build` followed by `npm run docs:preview` in the same directory. GitHub Pages setup is [pending](docs/DEVELOPER_GUIDE.md#9-developer-hub-and-github-pages).

The container stack terminates TLS at an OWASP ModSecurity CRS edge. Plain
HTTP on port 80 redirects to HTTPS on port 443.

## Защита проекта

- [Памятка для защиты и запуска (русский)](docs/DEFENSE_GUIDE_RU.md)
- [Чеклист checkpoint 1](docs/MIDTERM_CHECKLIST.md)

## Project documentation

- [Architecture and threat model](docs/ARCHITECTURE_AND_THREAT_MODEL.md)
- [Developer Guide](docs/DEVELOPER_GUIDE.md)
- [Development and review examples](docs/DEVELOPMENT_EXAMPLES.md)
- [Identity management demonstration](docs/IDENTITY_DEMO.md)
- [Academic records demonstration](docs/ACADEMIC_RECORDS_DEMO.md)
- [DAST and fuzzing](docs/security/DAST_AND_FUZZING.md)
- [AI agent hardening](docs/security/AI_AGENT_HARDENING.md)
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

## Run with Docker (container baseline)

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

Only the edge (`waf`) container publishes public host ports (80 and 443). The
API and MongoDB are reachable only on internal Docker networks. Grafana,
Prometheus and Loki are bound to `127.0.0.1` only. Every service runs with a
read-only root filesystem, all Linux capabilities dropped, `no-new-privileges`,
resource/pid limits and log rotation. All services run as non-root except
cAdvisor, which reads host cgroups and the root-owned containerd socket; see
`docker/observability/README.md` for that documented exception.

The edge runs OWASP CRS at paranoia level 1 with anomaly scoring. Its audit log
is JSON on stdout and omits request/response headers and bodies, so credentials
and uploaded content are not logged. Targeted CRS exclusions for JWTs,
multipart filenames and password JSON fields are documented in
`docker/waf/README.md`.

## Observability

The stack ships a local monitoring tier:

- Prometheus, cAdvisor and node-exporter for metrics.
- Grafana with provisioned datasources and dashboards for API latency/errors,
  containers/host, MongoDB state and auth failures.
- Loki plus Grafana Alloy for Docker JSON logs. Prometheus keeps 7 days or 1 GB;
  Loki keeps 7 days with a ~1 GB ingestion budget.

Access is loopback-only:

```text
Grafana     http://127.0.0.1:3000  (admin / GRAFANA_ADMIN_PASSWORD)
Prometheus  http://127.0.0.1:9090
Loki        http://127.0.0.1:3100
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
