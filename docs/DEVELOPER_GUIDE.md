# UNINET Developer Guide

Use the [network diagrams](NETWORK_ARCHITECTURE.md) and [application registry](APPLICATION_REGISTRY.md) to identify affected services and owners. Review the [security policies](SECURITY_POLICIES.md) and [risk register](ARCHITECTURE_AND_THREAT_MODEL.md#5-risk-register) before changing a trust boundary. The [runtime evidence](RUNTIME_SECURITY_EVIDENCE.md) records the deployed baseline.

## 1. Tooling

- Git and GitHub for version control and pull requests.
- Node.js 22.13 or later in the 22.x line for the shared development environment.
- npm, using the committed `package-lock.json` files and `npm ci`.
- MongoDB reachable from the backend. The example configuration uses a local MongoDB database at `mongodb://127.0.0.1:27017/uninet`.
- An editor with TypeScript/JavaScript support. Do not put credentials or production data in editor settings, prompts, or checked-in files.

## 2. Local setup

### Backend

1. Open a terminal in `back/`.
2. If `.env` does not exist, copy `.env.example` to `.env`; keep an existing local `.env` intact.
3. Keep `NODE_ENV=development` for local work. Set `MONGO_DB_URL` to the local MongoDB instance and generate a unique local `SECRET_KEY`.
4. Install dependencies and start the API:

   ```powershell
   npm ci
   npm run dev
   ```

The API listens on `127.0.0.1:5001` in development so it is reachable only from this computer. In production it binds to `0.0.0.0` for the deployment network. The frontend's default API URL is `http://localhost:5001/api`.

To create a development student, run `npm run seed:student` from `back/`. This seed is limited to development. Set `SEED_STUDENT_PASSWORD` in your environment or local `back/.env` before running the seed. Choose a synthetic password of 10 to 128 characters.

After the student seed, run `npm run seed:academics` from `back/` to create the demo courses and grades used by the transcript page. The academic seed is idempotent, is limited to development, and can attach an existing teacher with `SEED_TEACHER_USERNAME`.

The admin bootstrap script is `npm run seed:admin`. It generates a temporary password if `ADMIN_PASSWORD` is not set and prints that password once. Store it in an approved password manager and change it at first login. Do not paste it into chat, an issue, a pull request, or source code.

### Frontend

1. Open a second terminal in `front/`.
2. Install dependencies and start Vite:

   ```powershell
   npm ci
   npm run dev
   ```

Vite normally serves the application at `http://localhost:5173`. Set `VITE_API_URL` only when the API is at a different URL. Every `VITE_*` value is bundled into browser-visible code, so it must never contain a secret.

### Local checks

The frontend scripts are:

- `npm run lint`
- `npm run build`

Run them from `front/` before opening a pull request. The backend uses Node's built-in test runner; run `npm run lint` and `npm test` from `back/`. Tests cover password hashing, verification, generated temporary passwords, the password length policy, Admin route authorization, grade-scale calculations, student/teacher/admin grade-access rules, the shared record-access policy, rate limiting, security headers, and upload type checks. `test/api.integration.test.js` runs the HTTP API against MongoDB when `TEST_MONGO_URL` points at a disposable server; CI provides one through a MongoDB service container.

### AI-assisted development

Use the [local agent guide](../developer-hub/ai-agents.md) for Linux or WSL2. OpenCode uses LiteLLM with the deterministic mock for regression, Gemini for the approved synthetic demo or DeepSeek as an alternative. Claude Code and Codex use separate subscription sandboxes and allowlisted proxies. Review exported patches and disclose AI assistance in the PR. Keep production data and credentials out of agent workspaces.

## 3. Secrets and local data

- Never commit `.env`, passwords, JWT signing keys, cloud credentials, database credentials, or real student records.
- Keep secrets in ignored local `.env` files or an approved secret manager. `.env.example` may contain variable names and safe local-only values, never working credentials.
- The sample `SECRET_KEY=change-me` is for local development only. Production configuration requires a signing secret of at least 32 bytes. Generate a unique value; do not reuse the sample.
- In GCP, Vault Agent renders backend secrets and the API reads the file at startup. WAF TLS material, the initial Grafana password and Alertmanager credentials use separate mounted files. See [Secrets Management](../developer-hub/secrets-management.md).
- Use synthetic student data in development and demonstrations.
- If a secret is committed, treat it as exposed: revoke or rotate it, then remove it from repository history according to the team's incident process. Deleting the visible line alone is not enough.

## 4. Branch and pull-request process

1. Start from the latest `main` and create a branch named `feature/<short-description>`, `fix/<short-description>`, or `docs/<short-description>`.
2. Keep a pull request focused on one change. Explain the user or security impact and list the checks run.
3. Do not commit directly to `main`. Require at least one teammate to review each pull request; authors do not approve their own changes.
4. Resolve review comments and make sure the final commit includes the fixes. Keep generated lockfile changes only when dependencies change.
5. Merge only after required automated checks pass and an authorized teammate approves.
6. Configure GitHub branch protection for `main` to require pull requests, at least one approval, and passing CI checks. This setting must be enabled in repository settings; a workflow file alone does not enforce it.
7. For [protected changes](../scripts/security/agent-policy.cjs), obtain human approval on the latest commit and the `security-reviewed` label. Check **Agent change policy** on the PR.

## 5. Review checklist

Reviewers should check:

- The change matches its description and does not expose another student's data.
- New routes authenticate users and enforce the correct role and record ownership on the server.
- Inputs are validated on the server; frontend validation is not treated as a security control.
- Passwords and tokens are never logged or returned unnecessarily.
- Errors do not reveal stack traces, database details, or secrets to clients.
- No credentials or real student information were added to source, fixtures, screenshots, or logs.
- Relevant build, lint, and automated security checks pass. Any ignored finding has a written reason and an owner.
- Documentation and `.env.example` are updated when setup or configuration changes.

## 6. Current automation status

Follow the [software delivery diagram](../developer-hub/pipeline.md#software-delivery) to distinguish PR checks, the same-commit GHCR gate and deployment. Quality, security, Hub build and container delivery cover PRs to main and main pushes. The AI gateway and Production contract workflows have their own triggers.

On a protected main push with publication enabled, validated images go to GHCR and `container-release` records the immutable references. GCP deployment verifies the current main release, uses the `gcp-production` environment and authenticates through OIDC/WIF for IAP SSH. Require independent approval for both automatic and manual runs. Follow the [operator runbook](../developer-hub/infrastructure.md#deploy-verify-and-roll-back) for readiness, smoke checks and recovery.

## 7. Static analysis with SonarJS

Both ESLint configs include the recommended `eslint-plugin-sonarjs` rules. The **Backend tests** and **Frontend lint and build** jobs run them through their existing lint steps. The frontend loads its TypeScript project for rules that use types.

From the repository root, after installing each application's dependencies:

```sh
npm --prefix back run lint
npm --prefix front run lint
```

Use the reported `sonarjs/` rule ID and source location to review and fix findings. The analysis requires no service credentials.

## 8. Security checks

Use Semgrep **1.179.0** to match CI. Run from the repository root:

```sh
semgrep scan --config auto --error
gitleaks git --redact .
npm --prefix back audit --audit-level=high
npm --prefix front audit --audit-level=high
npm --prefix developer-hub audit --audit-level=high
```

The backend ESLint rule `no-restricted-properties` requires modules to use `back/config/index.js` instead of reading `process.env` directly. The backend test suite exercises both accepted and rejected code.

## 9. Developer Hub and GitHub Pages

Start with the [Developer Hub quick start](../developer-hub/quick-start.md). Run `npm ci` and `npm run docs:dev` in `developer-hub/`, or use `npm run docs:build` and `npm run docs:preview` for a production preview.

The [Hub workflow](../.github/workflows/developer-hub.yml) builds PRs with read-only repository access. On a main push it uploads the Pages artifact and deploys through `github-pages`. The [published site](https://oralbaev.github.io/secure-university-portal/) uses the repository base path. [Run 49120491631](https://github.com/Oralbaev/secure-university-portal/actions/runs/49120491631) completed both jobs.

Keep Pages configured for GitHub Actions. The Hub build participates in the release gate. The Pages deployment is independent of GCP and has its own environment.

## 10. Ownership

- Student 1 leads backend, identity management, and application security.
- Student 2 leads DevSecOps, repository workflow, automation, and this guide.
- Student 3 leads frontend, architecture diagram, and threat model.

All team members review changes that affect their area and help maintain the shared project documentation.
