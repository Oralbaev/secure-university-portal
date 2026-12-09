const fs = require('node:fs');
const path = require('node:path');
const { renderReport, summary } = require('../security/report.cjs');

const levels = ['Critical', 'High', 'Medium', 'Low', 'Info', 'Unknown'];
const componentNames = { backend: 'Backend', frontend: 'Frontend' };
const digest = /^sha256:[a-f0-9]{64}$/;
const read = (file) => {
  try {
    return fs.lstatSync(file).isFile() ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
  } catch {
    return null;
  }
};
const save = (directory, name, data) => {
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(directory, name), JSON.stringify(data, null, 2) + '\n');
};

function scanStatus(id, scanner, component, state, issues = [], findings = [], exitCode, imageId) {
  return {
    id, scanner, component, label: scanner + ' · ' + component, state, issues, findings, exitCode, imageId,
    gate: state === 'PASS' || (state === 'WARNING' && scanner === 'TRIVY') ? 'Passed' :
      state === 'INCOMPLETE' ? 'Incomplete' : 'Failed',
    finishedAt: new Date().toISOString().replace(/\.\d+Z$/, 'Z'),
  };
}

function trivyGate(data, id, name, exitCode, validReport, imageId) {
  const incomplete = (message) => scanStatus(id, 'TRIVY', name, 'INCOMPLETE', [message], [], exitCode, imageId);
  if (!Number.isInteger(exitCode) || exitCode < 0) return incomplete('Scanner exit status is missing.');
  if (exitCode) return scanStatus(id, 'TRIVY', name, 'ERROR', ['Trivy exited with code ' + exitCode + '.'], [], exitCode, imageId);
  if (!validReport || data?.SchemaVersion !== 2 || !Array.isArray(data.Results) ||
      !data.Results.some((target) => Array.isArray(target?.Packages) && target.Packages.length > 0) ||
      !data.Results.every((target) => target && typeof target.Target === 'string' &&
        (target.Vulnerabilities === undefined || Array.isArray(target.Vulnerabilities)))) {
    return incomplete('Missing or malformed Trivy evidence, target mismatch, or no package inventory.');
  }

  const findings = [];
  for (const target of data.Results) {
    for (const item of target.Vulnerabilities ?? []) {
      const level = levels.find((name) => name.toUpperCase() === item?.Severity);
      if (!level || typeof item.PkgName !== 'string' || !item.PkgName ||
          typeof item.VulnerabilityID !== 'string' || !item.VulnerabilityID ||
          typeof item.InstalledVersion !== 'string' || !item.InstalledVersion) {
        return incomplete('A Trivy finding lacks required vulnerability details.');
      }
      findings.push({
        title: item.VulnerabilityID + ' · ' + item.PkgName,
        severity: level,
        location: target.Target + ' · Installed: ' + item.InstalledVersion,
        description: typeof item.Title === 'string' ? item.Title : '',
        remediation: typeof item.FixedVersion === 'string' && item.FixedVersion
          ? 'Fixed version: ' + item.FixedVersion : 'Trivy reports no fixed version.',
        links: [...new Set([item.PrimaryURL, ...(Array.isArray(item.References) ? item.References : [])])]
          .filter((url) => typeof url === 'string' && /^https?:\/\//i.test(url))
          .slice(0, 5).map((url) => ({ url, title: 'Advisory' })),
      });
    }
  }

  const blocked = findings.some(({ severity }) => ['Critical', 'High'].includes(severity));
  return scanStatus(id, 'TRIVY', name, blocked ? 'FAIL' : findings.length ? 'WARNING' : 'PASS',
    blocked ? ['HIGH or CRITICAL vulnerabilities block delivery, including unfixed findings.'] : [],
    findings, exitCode, imageId);
}

function classifyTrivy(data, component, imageId, exitCode) {
  if (!Object.hasOwn(componentNames, component)) throw new Error('Invalid Trivy component.');
  const matches = digest.test(imageId) && data?.ArtifactType === 'container_image' && data.Metadata?.ImageID === imageId;
  return trivyGate(data, 'trivy-' + component, componentNames[component], exitCode, matches, imageId);
}

function frontendLock(raw, output, exit) {
  const data = read(raw);
  const matches = data?.ArtifactType === 'filesystem' && Array.isArray(data.Results) &&
    data.Results.some((target) => target?.Type === 'npm' && target.Target === 'package-lock.json' &&
      Array.isArray(target.Packages) && target.Packages.length > 0);
  const status = trivyGate(data, 'trivy-frontend-lock', 'Frontend dependencies', Number(exit), matches);
  if (matches) save(output, status.id + '.json', {
    SchemaVersion: data.SchemaVersion, ArtifactType: data.ArtifactType, Results: data.Results,
  });
  save(output, status.id + '.status.json', status);
  return status.gate === 'Passed';
}

function trivy(raw, output, component, imageId, exit) {
  const data = read(raw);
  const status = classifyTrivy(data, component, imageId, Number(exit));
  if (data?.SchemaVersion === 2 && Array.isArray(data.Results)) {
    // Docker image config can contain environment variables; avoid copying it into artifacts.
    const { Metadata, Results, SchemaVersion, ArtifactType } = data;
    save(output, 'trivy-' + component + '.json', {
      SchemaVersion, ArtifactType,
      Metadata: { ImageID: Metadata?.ImageID, OS: Metadata?.OS },
      Results,
    });
  }
  save(output, status.id + '.status.json', status);
  return status.gate === 'Passed';
}

const validTargets = (sites) => Array.isArray(sites) && sites.length > 0 && sites.every((site) => {
  try {
    const url = new URL(site['@name']);
    return ['http:', 'https:'].includes(url.protocol) && ['backend', 'frontend'].includes(url.hostname) &&
      !url.username && !url.password && Array.isArray(site.alerts) &&
      site.alerts.every((alert) => typeof alert?.alert === 'string' && /^[0-3]$/.test(String(alert.riskcode)));
  } catch {
    return false;
  }
});


function classifyDast(exitCode, ready, report, htmlPresent, images) {
  const incomplete = (issue) => scanStatus('dast', 'DAST', 'Application', 'INCOMPLETE', [issue], [], exitCode);
  if (exitCode === 66) return incomplete('BLOCKED: teammate DAST adapter or validated images are unavailable.');
  if (![0, 1, 2].includes(exitCode)) {
    return scanStatus('dast', 'DAST', 'Application', 'ERROR', ['DAST execution error (exit ' + exitCode + ').'], [], exitCode);
  }
  if (ready?.ready !== true || !['backend', 'frontend'].every((key) =>
    digest.test(images?.[key]?.imageId ?? '') && ready?.[key] === images[key].imageId) ||
      !htmlPresent || !validTargets(report?.site)) {
    return incomplete('Missing readiness and image identity evidence, or missing or malformed ZAP reports.');
  }
  const risks = ['Info', 'Low', 'Medium', 'High'];
  const findings = report.site.flatMap(({ alerts }) => alerts.map((alert) => ({
    severity: risks[Number(alert.riskcode)],
    title: alert.alert,
    location: 'Temporary application',
    description: 'See the ZAP reports for the scanner evidence and remediation.',
    links: [],
  })));
  if (exitCode === 0 && findings.some(({ severity }) => severity === 'High')) {
    return scanStatus('dast', 'DAST', 'Application', 'FAIL', ['High-risk ZAP alerts block delivery.'], findings, exitCode);
  }
  return scanStatus('dast', 'DAST', 'Application', ['PASS', 'FAIL', 'WARNING'][exitCode],
    exitCode ? ['Delivery requires a ZAP exit status of 0.'] : [], findings, exitCode);
}

function dast(directory, output, identityFile, exit) {
  const html = path.join(directory, 'zap.html');
  const report = read(path.join(directory, 'zap.json'));
  const htmlPresent = fs.existsSync(html) && fs.lstatSync(html).isFile() && fs.lstatSync(html).size > 0;
  const status = classifyDast(Number(exit), read(path.join(directory, 'readiness.json')), report, htmlPresent, read(identityFile));
  save(output, 'dast.status.json', status);
  if (validTargets(report?.site)) {
    save(output, 'zap.json', report);
    if (htmlPresent) fs.copyFileSync(html, path.join(output, 'zap.html'));
  }
  return status.gate === 'Passed';
}

function dashboard(input, output) {
  const results = ['backend', 'frontend'].map((name) =>
    read(path.join(input, 'trivy-' + name + '.status.json')) ??
    scanStatus('trivy-' + name, 'TRIVY', componentNames[name], 'INCOMPLETE',
      ['BLOCKED: no production image scan report. See the container build job.']));
  results.push(read(path.join(input, 'trivy-frontend-lock.status.json')) ??
    scanStatus('trivy-frontend-lock', 'TRIVY', 'Frontend dependencies', 'INCOMPLETE',
      ['BLOCKED: no frontend lockfile scan report.']));
  results.push(read(path.join(input, 'dast.status.json')) ??
    scanStatus('dast', 'DAST', 'Application', 'INCOMPLETE', ['BLOCKED: no DAST report.']));
  const jobResults = [process.env.IMAGE_JOB_RESULT, process.env.SMOKE_JOB_RESULT, process.env.DAST_JOB_RESULT];
  const incomplete = results.some((item) => item.state === 'INCOMPLETE' || item.state === 'ERROR') ||
    jobResults.some((item) => ['skipped', 'cancelled'].includes(item));
  const gate = (results.some((item) => item.gate === 'Failed') || jobResults.includes('failure')) ? 'Failed' : incomplete ? 'Incomplete' : 'Passed';
  const data = {
    results, gate, severities: levels, incomplete,
    commit: /^[0-9a-f]{40}$/.test(process.env.GITHUB_SHA ?? '') ? process.env.GITHUB_SHA : 'Unavailable',
    finishedAt: results.map(({ finishedAt }) => finishedAt).sort().at(-1),
    artifact: 'delivery-security-reports',
  };
  fs.mkdirSync(output, { recursive: true });
  const trivyFiles = Object.keys(componentNames).flatMap((component) => [
    'trivy-' + component + '.json', 'trivy-' + component + '.status.json', 'sbom-' + component + '.cdx.json',
  ]);
  for (const name of [...trivyFiles, 'trivy-frontend-lock.json', 'trivy-frontend-lock.status.json',
    'sbom-frontend-lock.cdx.json', 'zap.json', 'zap.html']) {
    const file = path.join(input, name);
    if (fs.existsSync(file)) fs.copyFileSync(file, path.join(output, name));
  }
  renderReport(data, output);
  if (process.env.GITHUB_STEP_SUMMARY) {
    const smoke = ['success', 'failure', 'skipped', 'cancelled'].find((value) => value === process.env.SMOKE_JOB_RESULT);
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary(data) +
      '\nScanned-image smoke test: ' + (smoke ?? 'unavailable') +
      '\n\nExisting quality and security checks are verified separately before publication.\n');
  }
  return data;
}

if (require.main === module) {
  const [command, ...args] = process.argv.slice(2);
  if (command === 'trivy') process.exitCode = trivy(...args) ? 0 : 1;
  else if (command === 'frontend-lock') process.exitCode = frontendLock(...args) ? 0 : 1;
  else if (command === 'dast') process.exitCode = dast(...args) ? 0 : 1;
  else if (command === 'dashboard') dashboard(...args);
  else throw new Error('Expected trivy, frontend-lock, dast or dashboard.');
}
module.exports = { classifyTrivy, classifyDast, dashboard, frontendLock, trivy };
