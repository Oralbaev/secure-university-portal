# UNINET defense walkthrough

Use [release evidence](RUNTIME_SECURITY_EVIDENCE.md) as the starting point. Keep terminal output, screenshots and browser tabs free of personal records, tokens and administrator secrets. The demonstration uses synthetic data.

## Five to seven minutes

1. **Architecture.** Trace the [private connection](NETWORK_ARCHITECTURE.md) from the operator's IAP tunnel to the WAF, web proxy, API and authenticated MongoDB. Point out the read-only handoff from Vault Agent and the [component owners](APPLICATION_REGISTRY.md).
2. **Identity and records.** Use the [local identity demo](IDENTITY_DEMO.md) to explain scrypt, token expiry and revocation. Show [student and teacher record scope](ACADEMIC_RECORDS_DEMO.md) with synthetic accounts. Explain why the API checks role and record ownership even when the UI hides an action.
3. **Delivery.** Follow the [pipeline](../developer-hub/pipeline.md#software-delivery) from review and automated checks to the scanned archives, GHCR references and release manifest. Show the successful manual GCP run and identify the separate Pages deployment. Distinguish the approval requirement from evidence of a particular review.
4. **Runtime.** Show the recorded operator results for UNINET, Grafana, Prometheus, Alertmanager and Telegram. Explain the difference between isolated DAST and the two anonymous HTTPS checks after deployment. Use the [operator instructions](../developer-hub/infrastructure.md#windows-demonstration-access) for authorized access. Mention the Windows Schannel limitation.
5. **Incident handling.** Trace the open SEV1 metric to Prometheus, Alertmanager and Telegram. Use the [incident plan](INCIDENT_RESPONSE.md) to explain ownership, evidence preservation and recovery. Avoid creating a new production incident during the presentation.
6. **AI and remaining risks.** Show the [local AI diagram](NETWORK_ARCHITECTURE.md#local-ai-agents), distinguish OpenCode gateway protection from native CLI proxies and explain T21/T22. Close with the [residual priorities](ARCHITECTURE_AND_THREAT_MODEL.md#residual-risk-priorities) and the [implemented controls](SECURITY_POLICIES.md).

## Local fallback on Windows

Follow the [Developer Guide](DEVELOPER_GUIDE.md#2-local-setup) to start MongoDB, the API and Vite. Use an isolated development database, the default `student001` seed and a unique development password. Check the database URL and Vite origin if login fails. See [troubleshooting](../developer-hub/troubleshooting.md).

The first request should return 401. The second logs in as the synthetic student and checks that the admin endpoint returns 403. Run these in a private PowerShell session. Keep credentials and the token off screen.

```powershell
curl.exe -i http://localhost:5001/api/users/me

$api = 'http://localhost:5001/api'
$studentPassword = [System.Net.NetworkCredential]::new('', (Read-Host 'Development student password' -AsSecureString)).Password
$login = Invoke-RestMethod -Method Post -Uri "$api/users/login" `
  -ContentType 'application/json' `
  -Body (@{ username = 'student001'; password = $studentPassword } | ConvertTo-Json)
$token = $login.token
try {
  Invoke-RestMethod -Uri "$api/users/admin/users" `
    -Headers @{ Authorization = "Bearer $token" }
} catch {
  [int]$_.Exception.Response.StatusCode
}
```

These are expected local responses. The current release record only claims the checks listed there.
