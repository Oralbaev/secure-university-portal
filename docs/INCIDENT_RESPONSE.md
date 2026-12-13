# Incident Response Plan

This plan describes how the UNINET team detects, triages, contains, recovers
from and reviews security incidents. It applies to the application, the
container stack, the edge WAF, the local and GCP monitoring tiers and the local AI
developer-tooling stack (gateway, sandbox and agent).

The plan uses synthetic development data only. Never copy real student records,
passwords, tokens or secret values into incident notes, tickets, screenshots or
chat. When evidence is required, preserve it privately and record only
sanitized summaries.

## 1. Objectives

- Protect student records, credentials, tokens and the host/container runtime.
- Restore normal service with a known, verified state.
- Preserve enough evidence to understand what happened without spreading
  sensitive data.
- Turn every incident into a concrete control or detection improvement.

## 2. Severity matrix

Severity is set from the highest credible impact on confidentiality, integrity
or availability. When unsure, start one level higher and downgrade after triage.

| Severity | Definition | Examples | Initial response | Update cadence |
|---|---|---|---|---|
| **SEV1 Critical** | Confirmed or imminent compromise of credentials, signing secrets, the host runtime or a large set of student records; or a full outage. | JWT secret leaked, host/container breakout, AI agent container escape, administrator account takeover, database exposed, WAF bypass leading to data access. | Start immediately. Assign an incident commander, isolate affected systems and preserve evidence. | Every 30 minutes until contained. |
| **SEV2 High** | Confirmed unauthorized access to a limited data set, a working exploit against a privileged route, or sustained degradation. | One student's grades exposed, token replay, container image compromise, monitoring compromise with secret exposure, stolen AI gateway or provider key, confirmed guardrail bypass with exfiltration. | Start within 1 hour. Contain the path and validate scope. | Every 2 hours until contained. |
| **SEV3 Medium** | Suspicious activity or a limited control gap without confirmed sensitive-data impact. | Repeated failed logins, WAF alert spike, log-injection attempt, TLS misconfiguration without evidence of interception, repeated blocked agent prompts or an unusual local AI spend pattern. | Triage the same business day. | Daily until resolved. |
| **SEV4 Low** | Policy deviation, low-impact finding or a failed attempt that was blocked. | Single blocked SQLi probe, expired local certificate warning, benign scanner traffic. | Triage within two business days. | At resolution. |

Open critical incidents are counted by `uninet_incidents_open{severity="sev1"}`
and raise the `UninetOpenCriticalIncidents` alert.

## 3. Roles

A small team may hold several roles at once, but each role must be explicitly
assigned at the start of a SEV1 or SEV2.

| Role | Responsibility |
|---|---|
| **Incident commander (IC)** | Owns the response, sets severity, assigns tasks, approves containment actions and decides when to close. |
| **Security lead** | Investigates the attack path, scopes affected data, recommends containment and coordinates secret rotation. |
| **Operations/engineering** | Applies infrastructure and application fixes, restores service and verifies health. |
| **Communications lead** | Prepares internal updates and any approved external notice; never includes secrets or real student data. |
| **Scribe/evidence handler** | Keeps the timeline, records decisions, preserves sanitized evidence and starts the postmortem. |

## 4. Detection sources

| Source | Signal | Where to look |
|---|---|---|
| Prometheus rules | API down, 5xx ratio, Mongo down, auth-failure spike, container restart, disk/memory pressure, open SEV1 | Prometheus **Alerts**, Alertmanager (local or SSH-forwarded port 9093), Telegram notification |
| Grafana dashboards | API latency/errors, containers, Mongo state, auth failures, security incidents | `uninet-api`, `uninet-containers`, `uninet-mongo`, `uninet-auth`, `uninet-security` |
| Loki | Filtered API and WAF logs | Grafana Explore or authorized internal Loki access |
| Audit log | Sign-ins, account/role changes, grade/enrollment changes, incident changes | Admin **Audit log** page or `/api/audit` |
| WAF audit log | Response status, request ID, method and matched rule IDs | Filtered WAF events in Loki |
| DAST and fuzzing | New High/Medium findings, server errors, transport failures | `security-reports/` (local), committed sanitized evidence |
| AI gateway spend and guardrail logs | Blocked credential, exfiltration or malicious-code requests; spend spikes; budget or rate-limit events | `docker compose --env-file .env.agents -f compose.agents.yaml logs litellm`; LiteLLM spend logs and `/key/info` (local, once the AI stack is enabled) |
| AI agent container | Agent commands, sandbox events and workspace changes; prompt content is not logged by design | `docker compose --env-file .env.agents -f compose.agents.yaml logs opencode`; exported patch and container metadata under the local agent workspace (once the AI stack is enabled) |
| User or staff report | Unexpected account activity, missing data, browser warnings | Direct report to the security lead |

### Local investigation rehearsal

The administrator records severity and category. [Incident service](../back/modules/incidents/incidents.service.js) counts non-deleted open, investigating and contained records. [Prometheus](../docker/observability/prometheus/alerts.yml) evaluates `uninet_incidents_open{severity="sev1"} > 0` with `for: 0m` as `UninetOpenCriticalIncidents`. Alertmanager routes to Telegram with resolved notifications enabled. Evaluation, grouping and delivery still take time. An alert identifies an aggregate, not a particular incident.

1. Use the operator's existing sanitized SEV1 notification and UTC window. Open Prometheus **Alerts** and Alertmanager. Do not create a production record.
2. Open Grafana → **Explore** → **Loki**, choose the relevant time range, and use the queries below. [Alloy](../docker/observability/alloy/config.alloy) selects project `uninet`, supplies `job`, `service`, `container` and filters API logs for `uninet-safe-v1`. Other fields are parsed from JSON at query time.
3. Select a lifecycle result and append `| incident_id="<observed ID>"` after JSON parsing. Match `request_id` to the parsed access field `req_id` in a separate query. Compare UTC time, method, route and response with the restricted audit timeline. A 403 alone establishes neither a cause nor a link to a SEV1.
4. In the synthetic integration test a non-admin request is denied by the admin route. Confirm the expected policy, document the disposition, then show the separate investigation, containment, resolution and closure sequence. Resolved records leave the active count. The alert clears only when the last active SEV1 leaves it.

```logql
{job="docker",service="api"} | json | event=~"incident.create|incident.update"
{job="docker",service="api"} | json | res_statusCode="403"
```

Local integration produced eight lifecycle and three denied-request rows through Grafana's Loki datasource using filtered synthetic test logs sent directly to a disposable Loki. This checks the queries and datasource. The operator confirmed Loki log access after [automatic deployment](RUNTIME_SECURITY_EVIDENCE.md#release-artifacts). The local results do not establish end-to-end Alloy delivery of these particular production lifecycle events. The new [API events](../back/modules/incidents/incidents.routes.js) cover successful creates and updates after audit recording. They omit titles, notes, descriptions and users. Retain privileged details only in the restricted audit system.

For a repeatable **local-only** timeline, use WSL at the repository root with Docker Desktop, unused loopback ports 13000 and 13100, and the dedicated rehearsal project. Start before screen sharing. Use a unique local password and reuse it for that local Grafana volume. Stop on startup or readiness errors. The five generated rows demonstrate the query only. No application records, alerts or 403 rows are generated by this fixture.

```bash
lab=(docker compose --env-file .env.example -p uninet-log-rehearsal -f compose.yaml)
read -rsp "Local Grafana password: " GRAFANA_ADMIN_PASSWORD
export GRAFANA_ADMIN_PASSWORD
"${lab[@]}" run --rm --no-deps --use-aliases -d --name uninet-rehearsal-loki -p 127.0.0.1:13100:3100 loki
"${lab[@]}" run --rm --no-deps -d --name uninet-rehearsal-grafana -p 127.0.0.1:13000:3000 grafana
unset GRAFANA_ADMIN_PASSWORD
curl --noproxy '*' --retry 30 --retry-all-errors --retry-delay 2 -fsS http://127.0.0.1:13100/ready
python3 - <<'PY'
import json, time, uuid
from urllib.request import ProxyHandler, build_opener, Request
now = time.time_ns()
incident = uuid.uuid4().hex[:24]
values = []
for i, status in enumerate(['open', 'investigating', 'contained', 'resolved', 'closed']):
    entry = dict(log_schema='uninet-safe-v1', incident_id=incident, severity='sev1',
                 event='incident.update' if i else 'incident.create', status=status,
                 request_id=str(uuid.uuid4()))
    values.append([str(now - (5-i)*10**9), json.dumps(entry, separators=(',', ':'))])
stream = dict(job='docker', service='api', container='synthetic-api')
data = json.dumps(dict(streams=[dict(stream=stream, values=values)])).encode()
request = Request('http://127.0.0.1:13100/loki/api/v1/push', data, {'Content-Type':'application/json'})
print(build_opener(ProxyHandler({})).open(request, timeout=5).status)
PY
```

Expect HTTP 204. Open `http://127.0.0.1:13000/explore` as the local admin and run the first query for the last 15 minutes. Select the newest incident ID if multiple rehearsals exist. Afterward run `docker stop uninet-rehearsal-grafana uninet-rehearsal-loki`. Local rehearsal volumes persist.

## 5. Lifecycle

1. **Detect and report.** Record the time, source, affected service and initial
   observation. Open an incident record with a severity and category.
2. **Triage.** Confirm whether the signal is real, identify affected assets and
   set or adjust severity. Preserve logs before restarting anything.
3. **Contain.** Stop the attack path with the least disruptive action: revoke
   tokens, disable a route, block a source at the WAF, stop a compromised
   container, or isolate the host. Do not destroy evidence.
4. **Eradicate.** Remove the cause: patch the application, rotate the secret,
   rebuild the image, fix the WAF rule, or correct the configuration.
5. **Recover.** Restore service, verify health and metrics, confirm the attack
   path is closed and monitor for recurrence.
6. **Close and review.** Record the final status, complete the postmortem and
   create tracked actions with owners and dates.

Every status, severity and owner change is recorded in the incident timeline
and the audit log.

## 6. Evidence handling

- Capture timestamps, container names, request IDs and sanitized log excerpts.
- Copy evidence before restarting or removing a container. Keep it in a private
  location outside the repository.
- Redact passwords, bearer tokens, cookies, signing keys, connection strings and
  real student data before sharing.
- Never run `docker compose down -v` during an incident; it deletes the database
  and uploads. Use targeted `docker compose stop`/`rm` only after evidence is
  preserved.
- Record who collected each artifact, when, and where it is stored.
- AI agent prompts, tool output and workspace files can contain source code or
  secrets. Keep them private, preserve only what is needed, and never paste them
  into a ticket or chat.
- Delete evidence when the retention period ends, unless a legal or policy
  requirement says otherwise.

## 7. Runbooks by threat

These map to the T1–T20 application threats in
[ARCHITECTURE_AND_THREAT_MODEL.md](ARCHITECTURE_AND_THREAT_MODEL.md), plus
T21–T22 for the local AI developer-tooling stack. Use the specific steps that
match the observed behavior.

| ID | Scenario | First actions | Containment and recovery |
|---|---|---|---|
| T1 | Stolen or guessed credentials | Review `auth.login` failures/successes, source IPs and the affected account's actions. | Disable or reset the account, revoke tokens, block the source, notify the owner and add MFA/lockout follow-up. |
| T2 | Stolen or replayed JWT | Identify the token's user and recent routes; check for impossible travel or unusual access. | Increment token version or force logout, shorten expiry, review browser-storage exposure and add a regression test. |
| T3 | Student reads another student's grades | Preserve the audit trail and the exact request. Identify the records returned. | Fix the ownership check, add allowed/denied tests, notify the privacy owner and assess notification duties. |
| T4 | Student or teacher performs admin actions | Review role, status, grade and enrollment changes in the audit log. | Remove the role or disable the account, revert unauthorized changes, revoke tokens and review administrator routes. |
| T5 | Unauthorized access to products or private data | Determine whether the route is public or the filter is too broad. | Restrict the route, correct the filter, review exposure and add an authorization test. |
| T6 | Malformed input corrupts data | Capture a sanitized payload and the affected records. | Disable the write path if needed, fix validation, repair data from a known-good source and add boundary tests. |
| T7 | Secret exposed through source control or a build | Identify the secret and its reachable history or bundle. | Rotate the secret, redeploy, coordinate history cleanup, run a full secret scan and verify the existing Gitleaks gate. |
| T8 | Sensitive data in logs or error responses | Locate the log stream and confirm whether it left the host (for example Telegram). | Stop the export, rotate any exposed credential, purge affected logs, fix redaction and review log access. |
| T9 | Denial of service or resource exhaustion | Check API latency, 5xx, CPU/memory, connection counts and request patterns. | Apply WAF/source blocks, tighten rate limits, restart the affected service and verify recovery before closing. |
| T10 | Traffic intercepted or modified | Check TLS termination, certificate validity, redirect behavior and proxy headers. | Enforce HTTPS, replace the certificate, rotate credentials/tokens if exposure is possible and review HSTS. |
| T11 | Dependency or package compromise | Identify the package version and when it entered the build. | Pin or revert the dependency, rebuild from clean inputs, rotate secrets, scan the image and publish an advisory if needed. |
| T12 | Container escape | Isolate the host from the network, preserve container and host evidence, and do not reuse the host. | Kill the container, rebuild the host, rotate every secret it could reach, review capabilities/mounts and add runtime detection. |
| T13 | Image supply-chain compromise | Stop pulls of the affected image and identify running containers. | Pin a known-good digest, rebuild from a clean base, rotate secrets, review image provenance and repeat the applicable image checks. |
| T14 | Docker socket exposure | Confirm which container can reach the socket proxy and what it queried. | Remove or restrict socket access, rotate secrets visible through inspection, review container inventory and use a read-only proxy only. |
| T15 | WAF bypass | Capture the request, the matched rule and the application response. | Add a narrow WAF regression test or exclusion fix, patch the application control, review CRS tuning and rescan. |
| T16 | Metrics or log leakage | Identify the exposed endpoint and whether secrets or records were present. | Restore production port isolation, rotate exposed secrets, preserve restricted evidence, fix redaction and review retention/access. |
| T17 | Log injection | Preserve the raw log and identify the injected field. | Sanitize rendering and queries, add field allowlisting/encoding, fix the input path and verify Loki output. |
| T18 | Monitoring compromise | Isolate Grafana, Prometheus, Alertmanager, Loki, Alloy and cAdvisor; preserve their logs. | Rotate the Grafana admin password, Telegram bot token and any app secrets visible to the monitoring tier, rebuild containers and review dashboards/datasources. |
| T19 | TLS misconfiguration | Check the certificate chain, hostname, expiry, redirect and cipher policy. | Replace the certificate, enforce redirect/HSTS, verify with an external TLS check and rotate credentials if interception is plausible. |
| T20 | Secrets exposed at runtime | Review Vault audit events, AppRole access, the rendered file, host secret mounts and Docker inspection permissions. | Revoke affected credentials, rotate secrets through their existing provider, restart consumers and verify readiness. Restrict inspection to trusted operators. |
| T21 | AI gateway virtual key leaked or spend spike | Identify the key alias, owner, model, spend, source IP and request IDs. Preserve spend rows and sanitized gateway logs before changing anything. | Block the key with `scripts/agents/revoke-key.sh` (add `--delete` to remove it), lower the budget, rotate provider or master keys if exposure is possible, review guardrail events, notify the owner and add a rule or test. Treat a stolen provider key as SEV2. For a Claude/Codex subscription token, sign out at the provider, remove the credential bind mount with `scripts/agents/remove-credentials.sh --tool <tool> --force`, and review the per-tool egress proxy logs. |
| T22 | AI agent malicious action, guardrail bypass or sandbox escape attempt | Stop the sandbox with `docker compose --env-file .env.agents -f compose.agents.yaml stop opencode` (or `claude`/`codex`); do not delete it yet. Export the workspace with `scripts/agents/export-patch.sh` if it still exists. Preserve gateway, egress proxy and sandbox logs, check mounts, capabilities, networks and blocked guardrail events, and escalate to T12 immediately if host escape is credible. | Remove and recreate the sandbox from a clean image, rotate any exposed key with `scripts/agents/revoke-key.sh`, confirm the boundaries with `scripts/agents/verify-sandbox.sh` or `scripts/agents/verify-cli-sandbox.sh --tool claude` / `--tool codex`, add a regression test, and update the guardrail, allowlist or protected-path policy. |

## 8. Communication

- Use a private channel for SEV1/SEV2; do not post secrets, tokens or real
  student data. When Telegram delivery is configured, Alertmanager sends only
  the alert name, severity, service and summary/description.
- Internal updates state severity, impact, current action and next update time.
- External or regulatory notification is a management decision. Draft language
  with the communications lead and have it reviewed before sending.
- If an incident affects real users, provide clear guidance such as password
  reset or session re-login, without describing exploitable details.

## 9. Post-incident review

Hold a blameless review within five business days for SEV1/SEV2 and within ten
days for SEV3. Record:

- timeline of detection, containment, recovery and closure;
- root cause and the control that failed or was missing;
- what detection did or did not catch;
- for AI tooling incidents, whether the sandbox boundary held, the guardrail
  detected or missed the request, and the spend/key audit trail was complete;
- data and systems affected, with sanitized scope;
- actions with an owner and due date;
- whether the severity was correct.

Postmortem template:

```markdown
# Incident postmortem: <short title>

- Incident ID:
- Severity:
- Date and duration:
- Incident commander:
- Systems and data affected:
- Current status:

## Summary

## Timeline

| Time (UTC) | Event |
|---|---|

## Root cause

## Detection and response

## What went well

## What needs improvement

## Actions

| Action | Owner | Due date | Status |
|---|---|---|---|
```

## 10. Testing and maintenance

- Rehearse a tabletop exercise each quarter using one SEV1 and one SEV2 scenario.
- Verify that the Prometheus alert rules load, Alertmanager is healthy, a test
  alert reaches the configured Telegram chat, and the security dashboard shows
  live data.
- After each incident, update this plan, the runbook row, or the alert rule that
  failed to catch the issue.
- Keep the threat model and this plan aligned; a new threat or control should
  add or change a runbook row.

## 11. Related documents

- [Architecture and threat model](ARCHITECTURE_AND_THREAT_MODEL.md)
- [DAST and fuzzing](security/DAST_AND_FUZZING.md)
- [Observability stack](../docker/observability/README.md)
- [Edge WAF](../docker/waf/README.md)
