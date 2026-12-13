# Midterm checkpoint 1 requirements

This is the historical midterm record. For the final release, see the [runtime evidence](RUNTIME_SECURITY_EVIDENCE.md) and [current risk register](ARCHITECTURE_AND_THREAT_MODEL.md#5-risk-register).

## Requirement status

| # | Midterm requirement | Checkpoint evidence | Checkpoint status | Follow-up at that time |
|---|---|---|---|---|
| 1 | Project concept and team roles | Project concept and role leads are recorded in [Architecture and Threat Model](ARCHITECTURE_AND_THREAT_MODEL.md). | Documented; roster names pending | Add team member names if required by the instructor. |
| 2 | Project architecture and threat model | Architecture, data flows, assets, trust boundaries, and STRIDE-style threats are documented. Grade and course authorization are covered by the [academic API demonstration](ACADEMIC_RECORDS_DEMO.md). | Drafted; team review needed | Student 3 and backend lead review accuracy and add project-specific decisions. |
| 3 | Developer local environment | Setup instructions, environment variables, synthetic seed accounts, and secret-handling rules are in [Developer Guide](DEVELOPER_GUIDE.md). On this workstation Node.js 22.13/npm 10.9 and both dependency trees are present. The local `uninet` MongoDB answered a ping; backend login/authorization checks passed; Vite served the UI. Development API now binds to loopback only. | Verified on this workstation; teammate setup still needs confirmation | Repeat the setup on a teammate machine and confirm MongoDB is restricted to localhost. |
| 4 | Basic developer-guide plan | Tooling, branch/PR conventions, review steps, and a security checklist are in [Developer Guide](DEVELOPER_GUIDE.md). GitHub Actions and `main` branch protection were verified. Feature branches use PR checks; push checks run on `main`. | Implemented; six required checks passed on `469746e`; live PR link contains the latest result | Keep required check names aligned with workflow job names. |
| 5 | Two passing development paths | [Development and Review Examples](DEVELOPMENT_EXAMPLES.md) documents PR #1, PR #2, and PR #3. PR #2 has an approval. PR #3 has review and six-check evidence; on 2026-10-22, `eskendir2006` approved head `469746e`. Branch protection dismisses stale approvals, so the live PR is the authority for the final head. | Two reviewed examples are documented; confirm the live PR head before presentation | Show both approvals and passing checks from the PR pages. |
| 6 | Fully working identity management deployed for the project | Backend implements username/password login, JWT authentication, Student/Teacher/Admin roles, admin user management, password change, and token-version revocation. [Identity Management Demonstration](IDENTITY_DEMO.md) records 16 API checks against an ephemeral MongoDB 8.2.6 instance plus a current local MongoDB-backed login/authorization run. The checkpoint used a local demo. | Local API and UI startup verified | Demonstrate teacher grade reads for assigned courses. Grade entry remains admin-only. |
| 7 | Cryptography used in the project | Passwords use salted scrypt hashes and timing-safe comparison; JWTs are signed with the configured secret. Unit tests and API scenarios cover password hashing/login, password change, and token revocation. | Implementation and both temporary/local database flows verified | Keep production keys unique and outside source control. |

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
| Backend | The MIDTERM integration ran 69 backend tests against MongoDB 7.0. See [Backend lint follow-up](#backend-lint-follow-up) for the upload and seed changes. |
| Frontend | In `front/`, `npm run lint` with SonarJS and `npm run build` passed. Vite reports a chunk above 500 kB. |
| Dependencies | `npm audit --audit-level=high` reported zero vulnerabilities in `back/`, `front/` and `developer-hub/`. |
| Registry SAST | GitHub Actions uses `semgrep scan --config auto --error`. The hosted scan was pending at this checkpoint. The local approval review blocked a registry run with telemetry. |
| Workflows and secrets | Workflow validation passed locally. `gitleaks git --redact=100 --no-banner .` reported no leaks. |
| Developer Hub | In `developer-hub/`, `npm run docs:build` passed, including link validation. Browser checks passed for persisted onboarding, the pipeline diagram and secure coding examples. |

For subsequent CI and Pages results, see the [release record](RUNTIME_SECURITY_EVIDENCE.md#github-actions).

## Backend lint follow-up

- The unused S3 multipart middleware was removed. `/api/files` still accepts one file per request with a default limit of 10 MiB.
- The development student seed requires `SEED_STUDENT_PASSWORD` and keeps it out of logs.
- The migration refactor preserves its database updates. SonarJS rules remain enabled.

## Scope note

The PDF separates midterm requirements from endterm requirements. The endterm list includes dynamic security analysis, a full security pipeline, AI-agent security, infrastructure security, monitoring/observability, and incident management. They are not marked as midterm blockers here, though early DevSecOps work can provide a foundation.
