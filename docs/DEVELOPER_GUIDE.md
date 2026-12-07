# Developer Guide (checkpoint draft)

This guide describes the current local development setup and the review process the team will use for the secure university portal. Keep this document aligned with the scripts and checks that exist in the repository.

## 1. Tooling

- Git and GitHub for version control and pull requests.
- Node.js 22.12 or later in the 22.x line. The frontend uses Vite 7, whose supported minimums are Node.js 20.19+ or 22.12+.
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

To create a development student, run `npm run seed:student` from `back/`. This seed is limited to development and uses a known demo password unless overridden with `SEED_STUDENT_PASSWORD`. Never use the demo account or its default password outside a local development database.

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

Run them from `front/` before opening a pull request. The backend uses Node's built-in test runner; run `npm run lint`, `npm test`, and `npm run coverage` from `back/`. Tests cover password hashing, verification, generated temporary passwords, the password length policy, Admin route authorization, grade-scale calculations, and student/teacher/admin grade-access rules. API and database integration tests remain future work.

## 3. Secrets and local data

- Never commit `.env`, passwords, JWT signing keys, cloud credentials, database credentials, or real student records.
- Keep secrets in ignored local `.env` files or an approved secret manager. `.env.example` may contain variable names and safe local-only values, never working credentials.
- The sample `SECRET_KEY=change-me` is for local development only. Production configuration requires a signing secret of at least 32 bytes. Generate a unique value; do not reuse the sample.
- Use synthetic student data in development and demonstrations.
- If a secret is committed, treat it as exposed: revoke or rotate it, then remove it from repository history according to the team's incident process. Deleting the visible line alone is not enough.

## 4. Branch and pull-request process

1. Start from the latest `main` and create a branch named `feature/<short-description>`, `fix/<short-description>`, or `docs/<short-description>`.
2. Keep a pull request focused on one change. Explain the user or security impact and list the checks run.
3. Do not commit directly to `main`. Require at least one teammate to review each pull request; authors do not approve their own changes.
4. Resolve review comments and make sure the final commit includes the fixes. Keep generated lockfile changes only when dependencies change.
5. Merge only after required automated checks pass and an authorized teammate approves.
6. Configure GitHub branch protection for `main` to require pull requests, at least one approval, and passing CI checks. This setting must be enabled in repository settings; a workflow file alone does not enforce it.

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

The repository now contains GitHub Actions workflows for backend tests, frontend lint/build, npm dependency audits, Semgrep SAST, and Gitleaks secret scanning. The workflow files are in `.github/workflows/`. On feature branches, checks run for pull requests; push-triggered checks run on `main`. This avoids running the same six jobs twice for every feature-branch push and PR update. The first GitHub run exposed fixable frontend advisories and Semgrep findings. After updating the lockfile, allowlisting module loading, adding Dependabot cooldowns, and documenting why cookie-based CSRF protection does not apply to the Bearer-token auth flow, local tests, lint/build, and dependency audits passed on 2026-10-22. All six PR checks passed on commit `469746e`; use the live PR link for the latest head and review state. Branch protection on `main` requires a pull request, one approval, an up-to-date branch, and all six jobs, and dismisses stale approvals.

## 7. SonarQube Cloud setup (pending)

1. In SonarQube Cloud (EU), connect the organization to GitHub using the SonarQube Cloud GitHub App and import this repository. Verify the project's main branch is `main` and select a plan that supports the required PR analysis.
2. In the Sonar project, open **Administration → Analysis Method** and turn off Automatic Analysis. In GitHub, open **Settings → Secrets and variables → Actions**. Add repository variables `SONAR_PROJECT_KEY` and `SONAR_ORGANIZATION` from Sonar's project setup, and an analysis token as the repository secret `SONAR_TOKEN`. Keep sending secrets to workflows from fork pull requests disabled.
3. Have an authorized maintainer run the workflow on `main` to establish its baseline. Inspect **Overall Code** for reliability, maintainability, duplication, security hotspots, and coverage. Then verify the **New Code** gate on a trusted PR to `main`. If the first PR needs a main-branch baseline, use a maintainer-approved rollout under the existing required checks, then verify Sonar on a follow-up trusted PR before requiring the new check. Missing configuration or a fork/Dependabot PR produces a pending-setup error. For a fork or Dependabot change, a trusted maintainer should review the entire change (including workflows, code, and dependencies), put the reviewed commits on a branch in this repository, and open a replacement PR to `main` for secret-backed analysis.
4. After genuine successful runs, add **SonarQube Cloud analysis and Quality Gate** to the required status checks for `main` in **Settings → Rules → Rulesets** or the existing branch protection rule. Keep existing checks and the selected Quality Gate thresholds.

Run `npm run coverage` in `back/` to generate `back/coverage/lcov.info` from the Node test suite. Sonar analyzes both applications and uses the LCOV report for backend coverage. The frontend currently has no automated test suite or coverage report. Remote analysis, findings and the Quality Gate are pending.

## 8. Project security rules

Run these commands from the repository root using Semgrep **1.179.0**, the same version as CI. Run the ESLint policy fixture with `npm --prefix back test -- test/config-policy.test.js`.

```sh
semgrep scan --test --config security/semgrep.yml security/fixtures/semgrep.js
semgrep scan --config security/semgrep.yml --error back/modules
semgrep scan --config auto --error --exclude 'security/fixtures/**'
```

| Rule | Matched pattern in backend modules | Fix |
| --- | --- | --- |
| `uninet-jwt-literal-key` | A string literal supplied as the second argument of `jwt.sign`. | Use `config.SECRET_KEY` from the shared backend config. |
| `uninet-sensitive-console-argument` | Direct credential arguments to common `console` methods, such as `token` or `user.passwordHash`. | Log a non-sensitive action and outcome. Review interpolated or nested values separately. |
| `uninet-raw-request-filter` | Direct use of `req.body`, `req.query` or `req.params` as a filter in listed MongoDB-style calls, including the service `filter` field. | Validate the request and explicitly select fields for the filter. |
| ESLint `no-restricted-properties` | Reading `process.env` from application modules. | Expose the setting through `back/config/index.js` and import it from there. |

Deliberately insecure synthetic examples live only under `security/fixtures/`. The auto scan excludes that directory, Sonar only indexes application folders, and the custom scan targets `back/modules`. Gitleaks still scans repository history. These rules cover the listed syntax patterns. Keep reviewing aliases, nested values, authorization and data flow.

## 9. Developer Hub and GitHub Pages

Start with the [Developer Hub quick start](../developer-hub/quick-start.md). Run `npm ci` and `npm run docs:dev` in `developer-hub/`, or use `npm run docs:build` and `npm run docs:preview` for a production preview.

1. In GitHub, choose **Settings → Pages → Build and deployment → Source → GitHub Actions**.
2. In **Settings → Environments → github-pages**, allow deployments from the protected `main` branch. Configure required environment reviewers if suitable for the repository.
3. After the workflow reaches `main` through an authorized reviewed PR, check **Actions → Developer Hub → Deploy Developer Hub**. Open the URL reported by the `github-pages` deployment, verify navigation and interactions, then add that URL to the README.
4. After a genuine successful PR run, require **Developer Hub build** and **npm audit (developer-hub)** in the existing `main` ruleset or branch protection. The Pages deployment job runs only on main pushes and is not a PR check.

Hosted deployment is pending. Pull requests build the Hub with read-only repository permissions.

## 10. Ownership

- Student 1 leads backend, identity management, and application security.
- Student 2 leads DevSecOps, repository workflow, automation, and this guide.
- Student 3 leads frontend, architecture diagram, and threat model.

All team members review changes that affect their area and help maintain the shared project documentation.
