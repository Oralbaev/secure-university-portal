# MIDTERM completion — Student 2

The instructor requires full code analysis and developer-friendly documentation. Keep the existing Express/CommonJS backend, React/TypeScript frontend, GitHub Actions, and team evidence in `docs/`. Use the current feature branch and preserve application behavior and tests. Developer Hub hosting is in scope. ENDTERM and university application deployment are outside this scope.

## 1. Code quality

- [x] Verify backend tests and ESLint on Node 22, including the module restriction on direct `process.env` access.
- [x] Verify frontend ESLint and build. Preserve the existing job names and tests.

## 2. SonarQube Cloud

- [x] Verify that one project indexes backend and frontend sources and separates backend tests. Use the official scanner, full Git history and a blocking Quality Gate on trusted PRs and pushes to `main`.
- [ ] **Pending hosted verification.** Configure `SONAR_PROJECT_KEY`, `SONAR_ORGANIZATION` and `SONAR_TOKEN` through GitHub Actions, then verify full analysis on `main`, new-code analysis for a trusted PR and the actual Quality Gate result. Review any existing coverage condition with the project owner or instructor if it blocks analysis acceptance. Preserve the assigned gate and its thresholds.

## 3. Security checks

- [x] Preserve standard Semgrep SAST, npm audit at the high threshold, Gitleaks and Dependabot. Audit the backend, frontend and Hub. Keep scan failures blocking.
- [ ] **Pending GitHub Actions.** Confirm the standard Semgrep registry scan on the current PR.

## 4. Developer Hub

- [x] Keep the English VitePress Hub with onboarding, architecture, review, secure coding, pipeline and troubleshooting. Preserve the three interactive components, local search, dark mode and code copying. Verify the Hub build and internal links.
- [ ] **Pending hosted verification.** Configure GitHub Pages with GitHub Actions. Deploy from trusted `main` only and add the verified site URL to the README after deployment.

## 5. Verification and handoff

- [x] Record actual local results and remaining hosted checks in `docs/MIDTERM_CHECKLIST.md`. Check the final diff for obsolete references and generated files.
- [x] Save the simplification in one focused local commit. Keep existing Git history. Do not push or merge.
- [ ] **Pending remote acceptance.** Verify required GitHub Actions checks, the actual Sonar Quality Gate, the hosted Hub and teammate review. Follow the setup steps in `docs/DEVELOPER_GUIDE.md`.
