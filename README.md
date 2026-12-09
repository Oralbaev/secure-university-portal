# secure-university-portal

Secure university management system with DevSecOps practices.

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

## Run with Docker (container baseline)

```bash
cp .env.example .env          # optional; local defaults are safe for dev
docker compose up -d --build  # wait until all services are healthy
docker compose run --rm \
  -e NODE_ENV=development -e SEED_ALLOW_REMOTE=1 \
  api npm run seed:demo
```

Open <https://localhost> and sign in as `demo-admin` / `DemoPass123!`.

The WAF generates a self-signed certificate on first start, so the browser
shows a certificate warning; accept it for local development. `curl -k` works
too. To use a real certificate, see `docker/waf/README.md`.

Only the edge (`waf`) container publishes host ports (80 and 443). The API and
MongoDB are reachable only on internal Docker networks. Every service runs as a
non-root user with a read-only root filesystem, all Linux capabilities dropped,
`no-new-privileges`, resource/pid limits and log rotation.

The edge runs OWASP CRS at paranoia level 1 with anomaly scoring. Its audit log
is JSON on stdout and omits request/response headers and bodies, so credentials
and uploaded content are not logged. Targeted CRS exclusions for JWTs,
multipart filenames and password JSON fields are documented in
`docker/waf/README.md`.

Stop the stack with `docker compose down` (add `-v` to delete the database and
upload volumes). A normal stop without `-v` keeps the WAF's generated config
and certificate volumes; see `docker/waf/README.md` when upgrading the WAF
image.

## Application folders

- `back/` — Express API and MongoDB models.
- `front/` — React, TypeScript, and Vite web client.

See the Developer Guide for local setup and the current verification status.
