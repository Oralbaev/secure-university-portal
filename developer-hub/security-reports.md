# Security Reports

The **Security scans** workflow runs Semgrep (SAST) for source code patterns and npm audit (SCA) for known advisories in the backend, frontend, and Hub dependencies. The report includes the Gitleaks job status. Secret findings stay in the secret scan.

## Open a report

1. Open a run of the [Security scans workflow](https://github.com/Oralbaev/secure-university-portal/actions/workflows/security.yml). Read **Summary** for the gate result, severity counts, and priority findings.
2. Under **Artifacts**, download **security-reports** and extract the archive. Open `index.html` directly in your browser. The report works offline and includes the available scanner files for further review.
3. Confirm the commit and scan time. A missing or incomplete report needs investigation even when its finding count is zero. For a retry, use **Re-run all jobs** so the report can collect every scan from the same attempt.

Artifacts are retained for 30 days. Share detailed reports only with authorized reviewers.

## Triage findings

| Signal | What to do |
| --- | --- |
| Critical or high | Review first. For SAST, inspect the listed file, line, and rule. For SCA, follow the advisory and check the affected range and proposed upgrade. |
| Medium, low, or info | Review the affected code or dependency and record the decision. Semgrep findings still block the SAST check. npm audit blocks at high or critical. |
| Execution error or missing report | Open the scanner job log, fix the cause, and rerun. Keep the original gate in force. |

Use search and filters to narrow the HTML report by severity, scanner, or component. Expand a finding for rule guidance, advisory links, and available fixes. Review proposed fixes before applying them, then rerun the relevant tests and security check.

## Container delivery reports

Open a run of the [Container delivery workflow](https://github.com/Oralbaev/secure-university-portal/blob/main/.github/workflows/container-delivery.yml) and download **delivery-security-reports**. Its offline dashboard uses the same layout and filters for Trivy and DAST. Read the Trivy JSON for affected packages, installed versions, fixes and advisory references. Review the isolated DAST evidence with the [delivery gates](./pipeline.md#secure-container-delivery). Missing required evidence blocks release.

## Deployed release

Use the [runtime evidence index](https://github.com/Oralbaev/secure-university-portal/blob/main/docs/RUNTIME_SECURITY_EVIDENCE.md) to find the main commit, six runs, release manifest archive and deployment evidence archive. The deployment job checks anonymous HTTPS responses. The index lists manual operator checks separately.
