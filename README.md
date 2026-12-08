# secure-university-portal

Secure university management system with DevSecOps practices.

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
docker compose up -d --build
docker compose run --rm \
  -e NODE_ENV=development -e SEED_ALLOW_REMOTE=1 \
  api npm run seed:demo
```

Open <http://localhost> and sign in as `demo-admin` / `DemoPass123!`.

Only the edge (`waf`) container publishes a host port. The API and MongoDB are
reachable only on internal Docker networks. Every service runs as a non-root
user with a read-only root filesystem, all Linux capabilities dropped,
`no-new-privileges`, resource/pid limits and log rotation. TLS and WAF rules
(`ModSecurity/CRS`), plus the observability stack, are added in later phases.

Stop the stack with `docker compose down` (add `-v` to delete the database and
upload volumes).

## Application folders

- `back/` — Express API and MongoDB models.
- `front/` — React, TypeScript, and Vite web client.

See the Developer Guide for local setup and the current verification status.
