<script setup>
import OnboardingChecklist from './.vitepress/components/OnboardingChecklist.vue';
</script>

# Quick Start

Install Git, Node.js **22.13+** in the 22.x line, npm and MongoDB. Open the repository in an editor. Start a local MongoDB server and use a development database with synthetic records.

## Start the API

From the repository root in Windows PowerShell:

```powershell
Set-Location back
if (!(Test-Path .env)) { Copy-Item .env.example .env }
npm ci
```

On macOS or Linux:

```sh
cd back
[ -e .env ] || cp .env.example .env
npm ci
```

In `back/.env`, set `NODE_ENV` to `development`, `PORT` to `5001`, `MONGO_DB_URL` to your local MongoDB URI, and `SECRET_KEY` to a unique, randomly generated local signing key. Keep `CORS_ORIGIN` aligned with the browser origin (normally `http://localhost:5173`). The optional settings are listed in `back/.env.example`.

Before running the seed, set `SEED_STUDENT_PASSWORD` in your environment or local `back/.env`. Choose a synthetic password of 10 to 128 characters. You can also set `SEED_STUDENT_USERNAME`.

Run these commands from `back/`:

```sh
npm run seed:student
npm run seed:academics
npm run dev
```

The seeds create a local student, courses and grades. Use the synthetic student to sign in and open Transcript. For an administrator demo, see the [developer guide](https://github.com/Oralbaev/secure-university-portal/blob/main/docs/DEVELOPER_GUIDE.md).

## Start the frontend

From the repository root in another terminal:

```sh
cd front
npm ci
npm run dev
```

Open the URL printed by Vite. Its default backend URL is `http://localhost:5001/api`. If the API is elsewhere, set the public `VITE_API_URL` in `front/.env.local`.

## Confirm your setup

<OnboardingChecklist />

Continue with the [development workflow](./workflow.md) or check [troubleshooting](./troubleshooting.md).
