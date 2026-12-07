# secure-university-portal

UNINET is a university portal with role-based access and academic record views. Start with the [Developer Hub quick start](developer-hub/quick-start.md).

## Local quick start

Use Node.js 22.13+ (22.x) and a local MongoDB. From the repository root in PowerShell, configure the API and start it:

```powershell
Set-Location back
if (!(Test-Path .env)) { Copy-Item .env.example .env }
# Set MONGO_DB_URL and a unique local SECRET_KEY in back/.env.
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

## Защита проекта

- [Памятка для защиты и запуска (русский)](docs/DEFENSE_GUIDE_RU.md)
- [Чеклист checkpoint 1](docs/MIDTERM_CHECKLIST.md)

## Project documentation

- [Architecture and threat model](docs/ARCHITECTURE_AND_THREAT_MODEL.md)
- [Developer Guide](docs/DEVELOPER_GUIDE.md)
- [Development and review examples](docs/DEVELOPMENT_EXAMPLES.md)
- [Identity management demonstration](docs/IDENTITY_DEMO.md)
- [Academic records demonstration](docs/ACADEMIC_RECORDS_DEMO.md)

## Application folders

- `back/` — Express API and MongoDB models.
- `front/` — React, TypeScript, and Vite web client.

- `developer-hub/` — VitePress developer site.
- `security/` — Project Semgrep rules and synthetic rule fixtures.
- `.github/workflows/` — CI and Pages configuration.
