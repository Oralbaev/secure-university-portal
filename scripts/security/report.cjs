const fs = require('node:fs');
const path = require('node:path');

const scans = [
  { id: 'sast', scanner: 'SAST', component: 'Repository', label: 'Semgrep' },
  { id: 'sca-backend', scanner: 'SCA', component: 'Backend', label: 'npm audit · Backend' },
  { id: 'sca-frontend', scanner: 'SCA', component: 'Frontend', label: 'npm audit · Frontend' },
  { id: 'sca-developer-hub', scanner: 'SCA', component: 'Developer Hub', label: 'npm audit · Developer Hub' },
];
const severities = ['Critical', 'High', 'Medium', 'Low', 'Info', 'Unknown'];
const npmSeverities = ['info', 'low', 'moderate', 'high', 'critical'];
const severityNames = new Map([
  ['critical', 'Critical'], ['high', 'High'], ['error', 'High'],
  ['moderate', 'Medium'], ['medium', 'Medium'], ['warning', 'Medium'],
  ['low', 'Low'], ['info', 'Info'],
]);

const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const string = (value) => typeof value === 'string' ? value : '';
const line = (value) => Number.isInteger(value) && value > 0;
const severity = (value) => severityNames.get(string(value).toLowerCase()) ?? 'Unknown';

function readJson(file) {
  try {
    return { data: JSON.parse(fs.readFileSync(file, 'utf8')) };
  } catch (error) {
    return { issue: error.code === 'ENOENT' ? 'Missing report' : 'Malformed or unreadable report' };
  }
}

function writeJson(file, data) {
  fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
}

function safeUrl(value) {
  try {
    const url = new URL(string(value));
    if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password) return url.href;
  } catch {
    // Some rule references are identifiers rather than URLs.
  }
  return '';
}

function cleanSemgrepDiagnostic(error) {
  const type = Array.isArray(error?.type) ? error.type[0] : error?.type;
  const file = string(error?.path);
  const start = error?.line ?? error?.spans?.[0]?.start?.line;
  const repositoryPath = /^[\w.-]+(?:\/[\w.-]+)*$/.test(file) &&
    !file.split('/').some((part) => part === '.' || part === '..');
  return {
    type: typeof type === 'string' && /^[A-Za-z][A-Za-z ]{0,63}$/.test(type) ? type : 'Scanner diagnostic',
    path: repositoryPath ? file : undefined,
    line: line(start) ? start : undefined,
  };
}

function cleanSemgrep(data) {
  if (!object(data) || !Array.isArray(data.errors) || !Array.isArray(data.results) ||
      !data.results.every((result) => object(result) && string(result.check_id) &&
        string(result.path) && line(result.start?.line) && object(result.extra) && string(result.extra.severity))) return null;

  return {
    version: string(data.version),
    // Keep diagnostic locations and finding metadata, without snippets or matched values.
    errors: data.errors.map(cleanSemgrepDiagnostic),
    results: data.results.map(({ check_id, path: file, start, extra }) => ({
      check_id, path: file, start: { line: start.line },
      extra: {
        severity: extra.severity,
        message: string(extra.message),
        fixAvailable: extra.fixAvailable === true || Boolean(string(extra.fix)),
        metadata: {
          remediation: string(extra.metadata?.remediation) || string(extra.metadata?.recommendation),
          references: [
            ...(Array.isArray(extra.metadata?.references) ? extra.metadata.references : []),
            extra.metadata?.shortlink,
          ].map(safeUrl).filter(Boolean),
        },
      },
    })),
  };
}

function isSemgrepSuppressed(result) {
  const { suppressions } = result;
  return Array.isArray(suppressions) && suppressions.length === 1 && object(suppressions[0]) &&
    suppressions[0].kind === 'inSource' && Object.keys(suppressions[0]).length === 1;
}

function cleanSarif(data) {
  if (data?.version !== '2.1.0' || !Array.isArray(data.runs) || !data.runs.length ||
      !data.runs.every((run) => string(run?.tool?.driver?.name) && Array.isArray(run.results) &&
        run.results.every((result) => string(result?.ruleId) && typeof result.message?.text === 'string' &&
          Array.isArray(result.locations) && result.locations.length > 0 && result.locations.every((location) =>
            string(location?.physicalLocation?.artifactLocation?.uri) &&
            line(location.physicalLocation.region?.startLine))))) return null;

  return {
    version: data.version,
    runs: data.runs.map(({ tool, results }) => ({
      tool: { driver: { name: tool.driver.name, version: string(tool.driver.version) || undefined } },
      results: results.map(({ ruleId, level, message, locations, suppressions }) => ({
        ruleId,
        level: ['none', 'note', 'warning', 'error'].includes(level) ? level : undefined,
        // Semgrep omits existing in-source suppressions from JSON but lists them in SARIF.
        suppressions: isSemgrepSuppressed({ suppressions }) ? [{ kind: 'inSource' }] : undefined,
        message: { text: message.text },
        locations: locations.map(({ physicalLocation }) => ({
          physicalLocation: {
            artifactLocation: { uri: physicalLocation.artifactLocation.uri },
            region: { startLine: physicalLocation.region.startLine },
          },
        })),
      })),
    })),
  };
}

function cleanAudit(data) {
  if (object(data?.error)) return { error: { code: string(data.error.code) || 'AUDIT_ERROR' } };
  const counts = data?.metadata?.vulnerabilities;
  if (data?.auditReportVersion !== 2 || !object(data.vulnerabilities) || !object(counts)) return null;

  const entries = Object.entries(data.vulnerabilities);
  if (!entries.every(([name, item]) => name && object(item) && npmSeverities.includes(item.severity) &&
      string(item.range) && Array.isArray(item.via) &&
      item.via.every((via) => typeof via === 'string' || object(via)))) return null;
  if (counts.total !== entries.length || !npmSeverities.every((value) =>
    counts[value] === entries.filter(([, item]) => item.severity === value).length)) return null;

  return {
    auditReportVersion: 2,
    vulnerabilities: Object.fromEntries(entries.map(([name, item]) => [name, {
      severity: item.severity,
      range: item.range,
      via: item.via.map((via) => typeof via === 'string' ? via : {
        title: string(via.title),
        url: safeUrl(via.url),
        severity: string(via.severity),
        range: string(via.range),
      }),
      fixAvailable: object(item.fixAvailable) ? {
        name: string(item.fixAvailable.name),
        version: string(item.fixAvailable.version),
        isSemVerMajor: item.fixAvailable.isSemVerMajor === true,
      } : typeof item.fixAvailable === 'boolean' ? item.fixAvailable : undefined,
    }])),
    metadata: { vulnerabilities: { ...Object.fromEntries(npmSeverities.map((value) => [value, counts[value]])), total: counts.total } },
  };
}

const formats = (id) => id === 'sast' ? [['sast.json', cleanSemgrep], ['sast.sarif', cleanSarif]] :
  [[id + '.json', cleanAudit]];

function prepare(id, rawDir, outputDir) {
  if (!scans.some((scan) => scan.id === id)) throw new Error('Unknown scanner report ID.');
  fs.mkdirSync(outputDir, { recursive: true });
  const issues = [];
  for (const [name, clean] of formats(id)) {
    const input = readJson(path.join(rawDir, name));
    const data = input.issue ? null : clean(input.data);
    if (data) writeJson(path.join(outputDir, name), data);
    else issues.push((input.issue ?? 'Malformed report') + ': ' + name);
  }
  if (issues.length) writeJson(path.join(outputDir, id + '.issues.json'), issues);
}

function sastFindings(data) {
  return data.results.map(({ check_id, path: file, start, extra }) => ({
    title: check_id, severity: severity(extra.severity), location: file + ':' + start.line,
    description: extra.message,
    remediation: extra.metadata.remediation ||
      (extra.fixAvailable ? 'Semgrep provided an autofix. Review the rule guidance before applying it.' : ''),
    links: extra.metadata.references.map((url) => ({ title: 'Rule reference', url })),
  }));
}

function auditFindings(data) {
  return Object.entries(data.vulnerabilities).map(([title, item]) => {
    const advisory = item.via.filter(object);
    const dependencies = item.via.filter((via) => typeof via === 'string');
    const fix = item.fixAvailable;
    let remediation = '';
    if (fix === false) remediation = 'npm reports no available fix.';
    if (fix === true) remediation = 'npm reports a fix is available through npm audit fix.';
    if (object(fix)) {
      remediation = 'npm proposes ' + fix.name + '@' + fix.version + '.';
      if (fix.isSemVerMajor) remediation += ' This is a major version change.';
    }
    return {
      title, severity: severity(item.severity), location: 'Affected range: ' + item.range, remediation,
      description: dependencies.length ? 'Reported through: ' + dependencies.join(', ') : '',
      links: advisory.map(({ title, url, severity: level, range }) => ({ title, url, severity: level, range })),
    };
  });
}

function readScan(scan, inputDir, outputDir) {
  const status = readJson(path.join(inputDir, scan.id + '.status.json')).data;
  const exitCode = status?.exitCode;
  const finishedAt = string(status?.finishedAt);
  const recordedIssues = readJson(path.join(inputDir, scan.id + '.issues.json')).data;
  const issues = Array.isArray(recordedIssues) ? recordedIssues.filter((item) => typeof item === 'string') : [];
  const reports = formats(scan.id).map(([name, clean]) => {
    const input = readJson(path.join(inputDir, name));
    const data = input.issue ? null : clean(input.data);
    if (!data && (!input.issue || !issues.some((issue) => issue.endsWith(': ' + name)))) {
      issues.push((input.issue ?? 'Malformed report') + ': ' + name);
    }
    if (data && outputDir) writeJson(path.join(outputDir, name), data);
    return data;
  });

  const [json, sarif] = reports;
  const isSast = scan.scanner === 'SAST';
  const findings = !json || json.error ? [] : (isSast ? sastFindings(json) : auditFindings(json));
  const shouldBlock = isSast ? findings.length > 0 : findings.some(({ severity }) => ['Critical', 'High'].includes(severity));
  if (isSast && json) {
    for (const diagnostic of json.errors) {
      const location = diagnostic.path ? ' at ' + diagnostic.path + (diagnostic.line ? ':' + diagnostic.line : '') : '';
      issues.push('Semgrep diagnostic: ' + diagnostic.type + location);
    }
  }
  if (isSast && json && sarif && sarif.runs.flatMap((run) => run.results)
    .filter((result) => !isSemgrepSuppressed(result)).length !== findings.length) {
    issues.push('Semgrep JSON and SARIF finding counts differ.');
  }
  if (!Number.isInteger(exitCode) || exitCode < 0 || exitCode > 255 || !Number.isFinite(Date.parse(finishedAt))) {
    issues.push('Missing or invalid scanner status.');
  }

  let state = findings.length ? 'Findings' : 'Clean';
  let gate = shouldBlock ? 'Failed' : 'Passed';
  if (json?.error || (Number.isInteger(exitCode) && exitCode > 1)) {
    state = 'Execution error';
    gate = 'Failed';
    issues.push(json?.error ? 'npm audit returned an error.' : 'Scanner failed with exit code ' + exitCode + '.');
  } else if (issues.length) {
    state = issues.every((issue) => issue.startsWith('Missing ')) ? 'Missing report' : 'Incomplete report';
    gate = exitCode === 1 ? 'Failed' : 'Incomplete';
  } else if (exitCode !== (shouldBlock ? 1 : 0)) {
    state = 'Execution error';
    gate = 'Failed';
    issues.push('Scanner exit code disagrees with the report.');
  }

  if (outputDir && Number.isInteger(exitCode) && exitCode >= 0 && exitCode <= 255 &&
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(finishedAt)) {
    writeJson(path.join(outputDir, scan.id + '.status.json'), { exitCode, finishedAt });
  }
  return { ...scan, findings, state, gate, issues, finishedAt, exitCode };
}

const count = (findings, level) => findings.filter((item) => item.severity === level).length;

const collectScans = (inputDir, outputDir) => scans.map((scan) => readScan(scan, inputDir, outputDir));

function build(inputDir, outputDir, env = process.env) {
  fs.mkdirSync(outputDir, { recursive: true });
  const results = collectScans(inputDir, outputDir);
  const secret = env.SECRET_JOB_RESULT;
  const ciJobs = [env.SAST_JOB_RESULT, env.SCA_JOB_RESULT, secret].filter(Boolean);
  const incomplete = results.some(({ issues }) => issues.length) || ciJobs.some((job) => job === 'cancelled' || job === 'skipped');
  const failed = results.some(({ gate }) => gate === 'Failed') || ciJobs.includes('failure');
  const data = {
    results, severities,
    gate: failed ? 'Failed' : incomplete ? 'Incomplete' : 'Passed',
    incomplete,
    commit: /^[0-9a-f]{40}$/i.test(env.GITHUB_SHA ?? '') ? env.GITHUB_SHA : 'Unavailable',
    finishedAt: results.map(({ finishedAt }) => finishedAt).filter((value) =>
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(value)).sort().at(-1) ?? 'Unavailable',
    secret: ['success', 'failure', 'skipped', 'cancelled'].includes(secret) ? secret : 'Unavailable',
  };
  renderReport(data, outputDir);
  const markdown = summary(data);
  fs.writeFileSync(path.join(outputDir, 'summary.md'), markdown);
  if (env.GITHUB_STEP_SUMMARY) fs.appendFileSync(env.GITHUB_STEP_SUMMARY, markdown);
  return data;
}

function renderReport(data, outputDir) {
  const encoded = JSON.stringify(data).replace(/[<>&\u2028\u2029]/g, (character) =>
    '\\u' + character.charCodeAt(0).toString(16).padStart(4, '0'));
  const template = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
  fs.writeFileSync(path.join(outputDir, 'index.html'), template.replace('__SECURITY_DATA__', () => encoded));
}

function summary(data) {
  const escape = (value) => string(value).replace(/\s+/g, ' ').slice(0, 110)
    .replace(/[^a-zA-Z0-9 _./:-]/g, (character) => '&#' + character.charCodeAt(0) + ';');
  const top = data.results.flatMap(({ findings }) => findings)
    .sort((a, b) => severities.indexOf(a.severity) - severities.indexOf(b.severity)).slice(0, 3);
  const diagnostics = data.results.find(({ id }) => id === 'sast')?.issues
    .filter((issue) => issue.startsWith('Semgrep diagnostic:')) ?? [];
  return [
    '## Security gate: ' + data.gate + (data.incomplete ? ' · incomplete data' : ''),
    '',
    '| Check | Result | Gate | ' + severities.join(' | ') + ' |',
    '| --- | --- | --- | ' + severities.map(() => '---:').join(' | ') + ' |',
    ...data.results.map(({ label, state, gate, findings }) =>
      '| ' + [label, state, gate, ...severities.map((level) => count(findings, level))].join(' | ') + ' |'),
    '',
    ...(data.secret ? ['Secret scan job: **' + data.secret + '**.'] : []),
    ...(diagnostics.length ? ['', '**Semgrep diagnostics (' + diagnostics.length + ')**',
      ...diagnostics.slice(0, 5).map((issue) => '- ' + escape(issue))] : []),
    ...(top.length ? ['', '**Prioritize**', ...top.map(({ severity, title, location }) =>
      '- ' + severity + ' · ' + escape(title) + ' · ' + escape(location))] : []),
    '',
    'Download **' + (data.artifact ?? 'security-reports') + '** from this run’s **Artifacts**, extract it, and open **index.html**.',
    '',
  ].join('\n');
}

if (require.main === module) {
  const [command, ...args] = process.argv.slice(2);
  if (command === 'prepare' && args.length === 3) {
    prepare(...args);
  } else if (command === 'build' && args.length === 2) {
    if (build(...args).incomplete) process.exitCode = 1;
  } else {
    console.error('Usage: node report.cjs prepare <scanner-id> <raw-dir> <input-dir> | build <input-dir> <output-dir>');
    process.exitCode = 2;
  }
}

module.exports = { build, collectScans, prepare, renderReport, summary };
