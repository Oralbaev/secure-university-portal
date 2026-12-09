const digest = /^sha256:[a-f0-9]{64}$/;
const risks = ['Info', 'Low', 'Medium', 'High'];

function validWafReport(report) {
  return Array.isArray(report?.site) && report.site.length > 0 && report.site.every((site) => {
    try {
      const url = new URL(site['@name']);
      return url.origin === 'https://waf:8443' && !url.username && !url.password &&
        Array.isArray(site.alerts) && site.alerts.every((alert) =>
          /^\d{1,8}$/.test(String(alert?.pluginid)) && /^[0-3]$/.test(String(alert?.riskcode)) &&
          typeof alert.alert === 'string' && alert.alert.length > 0);
    } catch {
      return false;
    }
  });
}

function validFuzz(fuzz) {
  return fuzz?.baseUrl === 'https://localhost' && fuzz.auth === 'ok' &&
    ['total', 'passed', 'serverErrors', 'networkErrors'].every((key) =>
      Number.isSafeInteger(fuzz[key]) && fuzz[key] >= 0 && fuzz[key] <= 10000) &&
    fuzz.total > 0 && fuzz.passed + fuzz.serverErrors + fuzz.networkErrors === fuzz.total &&
    Array.isArray(fuzz.scenarios) && fuzz.scenarios.length === fuzz.total &&
    fuzz.scenarios.every((item) => Number.isInteger(item?.status) &&
      ((item.outcome === 'pass' && item.status >= 100 && item.status < 500) ||
       (item.outcome === 'server-error' && item.status >= 500 && item.status <= 599) ||
       (item.outcome === 'network-error' && item.status === 0))) &&
    ['pass', 'server-error', 'network-error'].every((outcome, index) =>
      fuzz.scenarios.filter((item) => item.outcome === outcome).length ===
        fuzz[['passed', 'serverErrors', 'networkErrors'][index]]);
}

// Only these small, allowlisted summaries leave the runner. Never export raw HTTP data.
function evaluate({ exitCode, ready, images, phases, baseline, auth, htmlPresent, fuzz, triage }) {
  const reports = [['Baseline', baseline], ['Authenticated', auth]];
  const alerts = reports.flatMap(([name, report]) => validWafReport(report)
    ? report.site.flatMap((site) => site.alerts.map((alert) => ({ name, alert }))) : []);
  const findings = alerts.map(({ name, alert }) => ({
    severity: risks[Number(alert.riskcode)], title: 'ZAP rule ' + alert.pluginid,
    location: name, links: [],
  }));
  const issues = [];
  if (validFuzz(fuzz)) issues.push(`HTTP fuzzing: ${fuzz.passed}/${fuzz.total} passed; ${fuzz.serverErrors} server errors; ${fuzz.networkErrors} network errors.`);
  const result = (state, issue) => ({ state, issues: issue ? [...issues, issue] : issues, findings });
  if (exitCode === 66) return result('INCOMPLETE', 'BLOCKED: DAST adapter or validated images unavailable.');
  if (!Number.isInteger(exitCode) || exitCode < 0) return result('INCOMPLETE', 'Missing scan exit code.');
  if (exitCode !== 0) return result('FAIL', 'Dynamic checks failed or did not finish (exit ' + exitCode + ').');
  if (ready?.ready !== true || !['backend', 'frontend'].every((key) =>
    digest.test(images?.[key]?.imageId ?? '') && ready[key] === images[key].imageId) ||
    !['baseline', 'auth', 'fuzz'].every((key) => phases?.[key] === 0) ||
    !htmlPresent || !validWafReport(baseline) || !validWafReport(auth) || !validFuzz(fuzz)) {
    return result('INCOMPLETE', 'Missing current-run image identity, phase status, or valid dynamic evidence.');
  }
  if (alerts.some(({ alert }) => Number(alert.riskcode) === 3)) return result('FAIL', 'High-risk ZAP alerts block delivery.');
  if (alerts.some(({ alert }) => Number(alert.riskcode) === 2 &&
    !(Array.isArray(triage?.findings) && triage.findings.some((entry) =>
      String(entry.pluginid) === String(alert.pluginid) && entry.name === alert.alert &&
      entry.decision === 'accepted' && typeof entry.reason === 'string' && entry.reason.trim())))) {
    return result('FAIL', 'Unaccepted Medium-risk ZAP alert.');
  }
  if (fuzz.passed !== fuzz.total || fuzz.serverErrors || fuzz.networkErrors) return result('FAIL', 'HTTP fuzzing did not pass.');
  return result('PASS');
}

module.exports = { evaluate };
