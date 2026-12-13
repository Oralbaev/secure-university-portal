# Incident response

The canonical plan is
[docs/INCIDENT_RESPONSE.md](https://github.com/Oralbaev/secure-university-portal/blob/main/docs/INCIDENT_RESPONSE.md).
It defines the severity matrix, roles, lifecycle, evidence handling, runbooks
for the T1–T22 threats (including the local AI gateway and agent sandbox), and
the postmortem template.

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
- **AI agent incidents are local tooling incidents.** LiteLLM spend and
  guardrail logs and the agent container logs stay local; they are not part of
  the portal Loki stream. Preserve them with the workspace patch and follow
  T21/T22 in the canonical plan.
- **After the fix, add a control.** Update the runbook row, alert rule or test
  that should have caught the issue.

## Local checks

```bash
docker compose config --quiet
docker compose up -d --wait
curl -s http://127.0.0.1:9090/api/v1/rules | jq '.data.groups[].name'
```

## Telegram alert delivery

In **production**, Alertmanager reads mounted token and chat files. Its UI is available through the [operator tunnel](./infrastructure.md#windows-demonstration-access). The [release evidence](https://github.com/Oralbaev/secure-university-portal/blob/main/docs/RUNTIME_SECURITY_EVIDENCE.md#operator-confirmation) records the test notification. The operator also confirmed [Loki access for the defense release](https://github.com/Oralbaev/secure-university-portal/blob/main/docs/RUNTIME_SECURITY_EVIDENCE.md#operator-observations-for-the-defense). Use the [synthetic investigation](https://github.com/Oralbaev/secure-university-portal/blob/main/docs/INCIDENT_RESPONSE.md#local-investigation-rehearsal) to demonstrate event correlation without creating a production incident.

In **local Compose**, Alertmanager routes firing and resolved alerts to Telegram when the following
values are set in the gitignored `.env`:

```dotenv
TELEGRAM_BOT_TOKEN=<token from @BotFather>
TELEGRAM_CHAT_ID=<chat id, negative for a group>
```

Use a private chat and synthetic incident details. Without real values the stack still starts and alerts remain
visible in the Prometheus UI and the `uninet-security` dashboard.

```bash
docker compose up -d --force-recreate alertmanager
curl -s http://127.0.0.1:9093/-/healthy
```

Local Alertmanager is available at <http://127.0.0.1:9093>. Send a short-lived
test alert through its API to verify delivery; see
[docker/observability/README.md](https://github.com/Oralbaev/secure-university-portal/blob/main/docker/observability/README.md#telegram-delivery).
