# Midterm checkpoint 1 requirements

This checklist tracks the requirements from `Final_project.pdf` against the repository. It is a working plan, not a claim that an item has been accepted by the instructor.

## Requirement status

| # | Midterm requirement | Current evidence | Status | Next work |
|---|---|---|---|---|
| 1 | Project concept and team roles | Project concept and role leads are recorded in [Architecture and Threat Model](ARCHITECTURE_AND_THREAT_MODEL.md). | Documented; roster names pending | Add team member names if required by the instructor. |
| 2 | Project architecture and threat model | Architecture, data flows, assets, trust boundaries, and STRIDE-style threats are documented. Grades/course protection is explicitly marked as future work because there is no corresponding API. | Drafted; team review needed | Student 3 and backend lead review accuracy and add project-specific decisions. |
| 3 | Developer local environment | Setup instructions, environment variables, synthetic seed accounts, and secret-handling rules are in [Developer Guide](DEVELOPER_GUIDE.md). On this workstation Node.js 22.13/npm 10.9 and both dependency trees are present. The local `uninet` MongoDB answered a ping; backend login/authorization checks passed; Vite served the UI. Development API now binds to loopback only. | Verified on this workstation; teammate setup still needs confirmation | Repeat the setup on a teammate machine and confirm MongoDB is restricted to localhost. |
| 4 | Basic developer-guide plan | Tooling, branch/PR conventions, review steps, and a security checklist are in [Developer Guide](DEVELOPER_GUIDE.md). GitHub Actions and `main` branch protection were verified. Feature branches use PR checks; push checks run on `main`. | Implemented; six required checks passed on `469746e`; live PR link contains the latest result | Keep required check names aligned with workflow job names. |
| 5 | Two passing development paths | [Development and Review Examples](DEVELOPMENT_EXAMPLES.md) documents PR #1, PR #2, and PR #3. PR #2 has an approval. PR #3 has review and six-check evidence; on 2026-10-22, `eskendir2006` approved head `469746e`. Branch protection dismisses stale approvals, so the live PR is the authority for the final head. | Two reviewed examples are documented; confirm the live PR head before presentation | Show both approvals and passing checks from the PR pages. |
| 6 | Fully working identity management deployed for the project | Backend implements username/password login, JWT authentication, Student/Teacher/Admin roles, admin user management, password change, and token-version revocation. [Identity Management Demonstration](IDENTITY_DEMO.md) records 16 API checks against an ephemeral MongoDB 8.2.6 instance plus a current local MongoDB-backed login/authorization run. The team chose to keep the demo local for now. | Local API and UI startup verified; production deployment not configured | Capture a redacted teacher-facing demo and review the local flow with the team. Teacher grade reading is implemented; teacher grade submission and other academic endpoints are not. |
| 7 | Cryptography used in the project | Passwords use salted scrypt hashes and timing-safe comparison; JWTs are signed with the configured secret. Unit tests and API scenarios cover password hashing/login, password change, and token revocation. | Implementation and both temporary/local database flows verified | Keep production keys unique and outside source control if a production deployment is added. |

## Team responsibilities

- **Student 1 - Backend and application security:** database/API, identity management, roles, password handling, and server-side authorization.
- **Student 2 - DevSecOps:** GitHub workflow, CI/security checks, local setup, and developer/review guide.
- **Student 3 - Frontend and threat modeling:** user-facing pages, architecture diagram, threat model, and authorization scenarios such as preventing access to another student's grades.

The team may share evidence and review each other's work; ownership above identifies the lead for each area.

## Proposed order

1. Confirm team member names and collect links to the two existing pull requests.
2. Review and refine the architecture and threat model with Students 1 and 3.
3. Verify local setup and agree on developer/review rules.
4. Confirm CI and security scanning on GitHub; configure required status checks on `main`. **Verified:** branch protection is enabled; after limiting push triggers to `main`, all six PR checks passed on head `4b14a33` on 2026-10-22. The final docs commit runs the checks again.
5. Demonstrate identity management and verify the cryptography implementation. **Temporary local runtime done:** 16 of 16 API checks passed against an in-memory MongoDB; the ordinary local MongoDB service is not present on this workstation yet. The team chose not to deploy publicly at this stage.
6. Capture two complete development/review/analyze examples and update this checklist with evidence. **PR #2 and PR #3 both have approval evidence.** PR #3's approval/check state is linked in [Development and Review Examples](DEVELOPMENT_EXAMPLES.md); check its live head before presenting because later commits dismiss old approvals.

## MIDTERM completion evidence

Use the [Developer Hub](../developer-hub/quick-start.md) for onboarding and the [Developer Guide](DEVELOPER_GUIDE.md) for hosted setup. The original checkpoint evidence above remains historical. PR #3 and PR #6 have GitHub approval records.

| Area | Local commands and observed result |
| --- | --- |
| Backend | In `back/`: `npm run lint`, `npm test`, `npm run coverage`. All passed. The 26 tests pass with and without coverage. LCOV paths resolve to 51 backend files. Line coverage is 11.53%, statement coverage 11.53%, branch coverage 57.40%, and function coverage 27.58%. |
| Frontend | In `front/`: `npm run lint` and `npm run build` passed. Vite still reports a chunk above 500 kB. There is no frontend test suite or coverage report. |
| Dependencies | `npm audit --audit-level=high` passed in `back/`, `front/` and `developer-hub/`. Compatible updates resolved blocking findings involving Mongoose, React Router and cross-spawn. Four moderate reports remain in the backend's coverage tooling through c8, test-exclude, glob and minimatch. Frontend and Hub report zero vulnerabilities. |
| Custom SAST | `semgrep scan --test --config security/semgrep.yml security/fixtures/semgrep.js` passed all three rule tests. `semgrep scan --config security/semgrep.yml --error back/modules` scanned 24 files with zero findings. The same blocking scan against the fixture alone reported five matches and exited 1 as expected. |
| Registry SAST | `semgrep scan --config auto --error --exclude 'security/fixtures/**'` remains pending. Auto mode requires scan metrics, and the local approval review blocked the registry run with telemetry. The CI check remains configured. |
| Workflows and secrets | `actionlint` passed. `gitleaks git --redact=100 --no-banner .` reported no leaks. |
| Developer Hub | In `developer-hub/`: `npm run docs:build` passed, including link validation. The production preview passed browser checks for all six sections, persistence, keyboard interactions, local search, dark mode, and mobile layout. VitePress is pinned to the official 2.0.0-alpha.21 release after the stable release failed the dependency audit. |

Pending hosted evidence includes a genuine SonarQube Cloud main analysis, review of its findings, a trusted PR Quality Gate, passing GitHub checks, successful Pages deployment and teammate review of this branch. Follow the [SonarQube Cloud and GitHub Pages setup](DEVELOPER_GUIDE.md#7-sonarqube-cloud-setup-pending).

## Scope note

The PDF separates midterm requirements from endterm requirements. The endterm list includes dynamic security analysis, a full security pipeline, AI-agent security, infrastructure security, monitoring/observability, and incident management. They are not marked as midterm blockers here, though early DevSecOps work can provide a foundation.
