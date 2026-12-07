# Troubleshooting

| Symptom or check | Action |
| --- | --- |
| Node engine or PowerShell execution error | Use the current Node 22.x release. If PowerShell blocks the npm script shim, use `npm.cmd` with the same arguments. |
| API cannot connect to MongoDB | Start local MongoDB and check `MONGO_DB_URL`, database access and the API terminal. |
| Frontend requests fail | Confirm the API listens on the expected port, `VITE_API_URL` includes `/api` when set, and `CORS_ORIGIN` matches Vite's printed origin. |
| Backend tests | Run backend lint and tests in `back/`. Fix the first rule or assertion failure and rerun the focused suite. |
| Frontend lint and build | Run lint and build in `front/`. Resolve ESLint, TypeScript or Vite errors in the reported file. |
| npm audit | Check the affected package and dependency path in the failing directory. Apply a compatible upgrade, commit the lockfile and rerun checks. Avoid forced fixes. |
| Semgrep Community Edition | Review the rule ID and matched line. Use the [secure alternatives](./secure-coding.md) for project rules. If a rule test fails, inspect the fixture annotations and the changed pattern. |
| Secret scan | Inspect the Gitleaks result privately. Revoke or rotate real secrets and coordinate any history cleanup with maintainers. |
| SonarQube Cloud analysis and Quality Gate | Check workflow configuration, then inspect new-code findings, hotspots and coverage in Sonar. For a fork or Dependabot PR, ask a trusted maintainer to review and open a replacement PR from a branch in this repository. |
| Developer Hub build | Run the docs build in `developer-hub/`, fix broken relative links or Vue errors, then use `npm run docs:preview`. |
| Deploy Developer Hub | Verify **Settings → Pages → Source** is set to **GitHub Actions** and the `github-pages` environment permits deployment from `main`. |
