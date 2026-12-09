# Incident response

The canonical plan is
[docs/INCIDENT_RESPONSE.md](https://github.com/Oralbaev/secure-university-portal/blob/main/docs/INCIDENT_RESPONSE.md).
It defines the severity matrix, roles, lifecycle, evidence handling, runbooks
for the T1–T20 threats, and the postmortem template.

## What developers need to know

- **Do not destroy evidence.** Preserve logs and container state before
  restarting or removing anything, and never run `docker compose down -v`
  during an incident.
- **No secrets or real student data** in incident notes, tickets, screenshots or
  chat. Record sanitized summaries only.
- **Open incidents in the admin UI.** The **Incidents** page records severity,
  status, category, owner and a timeline. Every change is written to the audit
  log, and the API exposes `uninet_security_events_total` and
  `uninet_incidents_open`.
- **Watch the alerts.** Prometheus loads
  `docker/observability/prometheus/alerts.yml`; the `uninet-security` Grafana
  dashboard shows active incidents, security events, auth failures and API 5xx.
- **After the fix, add a control.** Update the runbook row, alert rule or test
  that should have caught the issue.

## Local checks

```bash
docker compose config --quiet
docker compose up -d --wait
curl -s http://127.0.0.1:9090/api/v1/rules | jq '.data.groups[].name'
```

Alertmanager and Telegram delivery are not configured. Until they are, an
operator watches the Prometheus **Alerts** page and the security dashboard.
