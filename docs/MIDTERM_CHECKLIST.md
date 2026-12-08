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
| Backend | In `back/`, `npm test` passed all 26 tests, including the configuration rule test, and `npm run lint` with SonarJS reported three errors. The backend CI job blocks on those errors. |
| Frontend | In `front/`, `npm run lint` with SonarJS and `npm run build` passed. Vite reports a chunk above 500 kB. |
| Dependencies | `npm audit --audit-level=high` reported zero vulnerabilities in `back/`, `front/` and `developer-hub/`. |
| Registry SAST | GitHub Actions uses `semgrep scan --config auto --error`. The scan is pending in CI. The local approval review blocked a registry run with telemetry. |
| Workflows and secrets | Workflow validation passed locally. `gitleaks git --redact=100 --no-banner .` reported no leaks. |
| Developer Hub | In `developer-hub/`, `npm run docs:build` passed, including link validation. Browser checks passed for persisted onboarding, the pipeline diagram and secure coding examples. |

Pending hosted evidence includes passing GitHub checks, successful Pages deployment and teammate review. Follow the [GitHub Pages setup](DEVELOPER_GUIDE.md#9-developer-hub-and-github-pages).

## Backend handoff

The upload limit, development student seed, and legacy migration match the application behavior in `main`. The lint rules remain enabled and blocking.

| Area | Reported rule and follow-up |
| --- | --- |
| Upload limit | [`back/helpers/utils/s3.js`](../back/helpers/utils/s3.js), `sonarjs/content-length`. Review the 20 MiB per-file limit before enabling an upload route. The helper currently has no route. |
| Development credentials | [`back/scripts/seed-student.js`](../back/scripts/seed-student.js), `sonarjs/no-hardcoded-passwords`. The development-only seed uses and prints a shared fallback password when the override is unset. Replace the fallback in the backend security work. |
| Migration maintainability | [`back/scripts/migrate-users.js`](../back/scripts/migrate-users.js), `sonarjs/cognitive-complexity`. The function scores 18 against a limit of 15. Refactor with the backend owner while preserving migration behavior. |

## Scope note

The PDF separates midterm requirements from endterm requirements. The endterm list includes dynamic security analysis, a full security pipeline, AI-agent security, infrastructure security, monitoring/observability, and incident management. They are not marked as midterm blockers here, though early DevSecOps work can provide a foundation.
