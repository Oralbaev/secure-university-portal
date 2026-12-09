const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { build, prepare } = require('./report.cjs');

const finish = '2026-12-08T10:11:12Z';
const auditIds = ['sca-backend', 'sca-frontend', 'sca-developer-hub'];
const advisories = (severity = 'high') => ({
  'example-lib': {
    severity, range: '<2.0.0',
    via: [{ title: 'Synthetic advisory', url: 'https://example.org/advisory', severity, range: '<2.0.0' }],
    fixAvailable: { name: 'example-lib', version: '2.0.0', isSemVerMajor: true },
  },
});
const semgrep = (message = 'Synthetic finding') => ({
  check_id: 'test.rule',
  path: 'src/example.js',
  start: { line: 14 },
  extra: { severity: 'ERROR', message, lines: 'source snippet omitted', fix: 'source fix omitted',
    metadata: { remediation: 'Synthetic guidance', references: ['javascript:alert(1)', 'https://example.org/rule'] } },
});

function fixture(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'security-report-test-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const [raw, input, output] = ['raw', 'input', 'output'].map((dir) => path.join(base, dir));
  fs.mkdirSync(raw);
  fs.mkdirSync(input);
  const write = (dir, name, value) => fs.writeFileSync(path.join(dir, name), JSON.stringify(value));
  const status = (id, exitCode) => write(input, id + '.status.json', { exitCode, finishedAt: finish });

  return {
    raw, input, output, status, write,
    sast(results = [], errors = [], exit = results.length ? 1 : 0) {
      write(raw, 'sast.json', { version: '1.179.0', results, errors });
      write(raw, 'sast.sarif', { version: '2.1.0', runs: [{
        tool: { driver: { name: 'Semgrep' } },
        results: results.map(({ check_id, path: uri, start, extra }) => ({
          ruleId: check_id, message: { text: extra.message }, locations: [{
            physicalLocation: { artifactLocation: { uri }, region: { startLine: start.line, snippet: { text: 'SARIF snippet omitted' } } },
          }],
        })),
      }] });
      status('sast', exit);
      prepare('sast', raw, input);
    },
    audit(id, vulnerabilities = {}, exit = 0) {
      const values = Object.values(vulnerabilities);
      const counts = Object.fromEntries(['info', 'low', 'moderate', 'high', 'critical']
        .map((severity) => [severity, values.filter((item) => item.severity === severity).length]));
      write(raw, id + '.json', { auditReportVersion: 2, vulnerabilities,
        metadata: { vulnerabilities: { ...counts, total: values.length } } });
      status(id, exit);
      prepare(id, raw, input);
    },
    build(env = {}) {
      const summaryFile = path.join(base, 'summary.md');
      const results = build(input, output, { GITHUB_SHA: 'f'.repeat(40), GITHUB_STEP_SUMMARY: summaryFile, ...env });
      return { ...results,
        html: fs.readFileSync(path.join(output, 'index.html'), 'utf8'),
        markdown: fs.readFileSync(summaryFile, 'utf8'),
      };
    },
  };
}

test('clean scans retain sanitized reports, exit statuses, HTML and Markdown', (t) => {
  const files = fixture(t);
  files.sast();
  for (const id of auditIds) files.audit(id);
  const report = files.build({ SECRET_JOB_RESULT: 'success' });
  assert.equal(report.gate, 'Passed');
  assert.equal(report.incomplete, false);
  assert.equal(report.finishedAt, finish);
  assert.ok(report.results.every(({ state, findings }) => state === 'Clean' && !findings.length));
  assert.deepEqual(fs.readdirSync(files.output).sort(),
    ['index.html', 'sast.json', 'sast.sarif', 'sast.status.json', 'sca-backend.json', 'sca-backend.status.json',
      'sca-developer-hub.json', 'sca-developer-hub.status.json', 'sca-frontend.json', 'sca-frontend.status.json', 'summary.md']);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(files.output, 'sast.status.json'), 'utf8')),
    { exitCode: 0, finishedAt: finish });
  assert.match(report.markdown, /Security gate: Passed/);
  assert.match(report.markdown, /security-reports/);
});

test('real gate semantics distinguish blocking and below-threshold findings', (t) => {
  const files = fixture(t);
  files.sast([semgrep()]);
  files.audit('sca-backend', advisories(), 1);
  files.audit('sca-frontend', advisories('moderate'));
  files.audit('sca-developer-hub');
  const report = files.build();
  assert.equal(report.gate, 'Failed');
  assert.equal(report.incomplete, false);
  assert.deepEqual(report.results.map(({ state, gate }) => [state, gate]),
    [['Findings', 'Failed'], ['Findings', 'Failed'], ['Findings', 'Passed'], ['Clean', 'Passed']]);
  const finding = report.results[1].findings[0];
  assert.match(finding.remediation, /example-lib@2\.0\.0.*major version/);
  assert.equal(finding.links[0].url, 'https://example.org/advisory');
  assert.match(report.markdown, /High · test.rule · src\/example.js:14/);
});

test('missing, malformed, and failed scanner outputs stay distinct', (t) => {
  const files = fixture(t);
  files.sast([semgrep()], [{ type: 'Parse error' }]);
  fs.writeFileSync(path.join(files.raw, 'sca-frontend.json'), '{invalid');
  files.status('sca-frontend', 0);
  prepare('sca-frontend', files.raw, files.input);
  files.write(files.raw, 'sca-developer-hub.json', { error: { code: 'E503', detail: 'private registry details' } });
  files.status('sca-developer-hub', 1);
  prepare('sca-developer-hub', files.raw, files.input);
  const report = files.build();
  assert.equal(report.gate, 'Failed');
  assert.equal(report.incomplete, true);
  assert.deepEqual(report.results.map(({ state }) => state),
    ['Incomplete report', 'Missing report', 'Incomplete report', 'Execution error']);
  assert.match(report.markdown, /incomplete data/);
  assert.equal(fs.existsSync(path.join(files.output, 'sca-frontend.json')), false);
  assert.doesNotMatch(fs.readFileSync(path.join(files.output, 'sca-developer-hub.json'), 'utf8'), /private registry/);
});

test('zero findings with partial parsing still report incomplete coverage', (t) => {
  const files = fixture(t);
  const span = { file: 'scripts/example.sh', start: { line: 12 }, end: { line: 15 } };
  files.sast([], [
    { type: ['PartialParsing', [span]], spans: [span], path: span.file, message: 'raw source omitted' },
    { type: 'Syntax error', path: '/private/path.sh', message: 'raw source omitted' },
  ]);
  for (const id of auditIds) files.audit(id);
  const report = files.build({ SAST_JOB_RESULT: 'success', SCA_JOB_RESULT: 'success', SECRET_JOB_RESULT: 'success' });
  assert.equal(report.gate, 'Incomplete');
  assert.equal(report.incomplete, true);
  assert.deepEqual(report.results[0].issues, [
    'Semgrep diagnostic: PartialParsing at scripts/example.sh:12',
    'Semgrep diagnostic: Syntax error',
  ]);
  assert.match(report.markdown, /PartialParsing at scripts\/example\.sh:12/);
  for (const name of ['index.html', 'summary.md', 'sast.json']) {
    assert.doesNotMatch(fs.readFileSync(path.join(files.output, name), 'utf8'), /raw source omitted|private\/path/);
  }
});

test('SARIF retains existing Semgrep suppressions and compares only active findings', (t) => {
  const files = fixture(t);
  files.sast([semgrep()]);
  for (const id of auditIds) files.audit(id);
  const sarif = JSON.parse(fs.readFileSync(path.join(files.raw, 'sast.sarif'), 'utf8'));
  const [result] = sarif.runs[0].results;
  files.write(files.raw, 'sast.json', { version: '1.179.0', results: [], errors: [] });
  files.status('sast', 0);

  result.suppressions = [{ kind: 'inSource' }];
  files.write(files.raw, 'sast.sarif', sarif);
  prepare('sast', files.raw, files.input);
  const report = files.build();
  assert.equal(report.gate, 'Passed');
  assert.equal(report.incomplete, false);
  const artifact = JSON.parse(fs.readFileSync(path.join(files.output, 'sast.sarif'), 'utf8'));
  assert.deepEqual(artifact.runs[0].results[0].suppressions, [{ kind: 'inSource' }]);

  result.suppressions[0].status = 'rejected';
  files.write(files.raw, 'sast.sarif', sarif);
  prepare('sast', files.raw, files.input);
  const mismatch = files.build();
  assert.equal(mismatch.incomplete, true);
  assert.match(mismatch.results[0].issues.join(), /Semgrep JSON and SARIF finding counts differ/);
});

test('mismatched gate status, absent SARIF and invalid audit totals cannot pass', (t) => {
  const files = fixture(t);
  files.sast([semgrep()], [], 0);
  files.audit('sca-backend', advisories(), 0);
  files.audit('sca-frontend');
  fs.rmSync(path.join(files.input, 'sast.sarif'));
  files.write(files.input, 'sca-developer-hub.json', {
    auditReportVersion: 2, vulnerabilities: {}, metadata: { vulnerabilities: { total: 1 } },
  });
  files.status('sca-developer-hub', 0);
  const report = files.build({ SECRET_JOB_RESULT: 'failure' });
  assert.equal(report.gate, 'Failed');
  assert.equal(report.incomplete, true);
  assert.match(report.results[0].issues.join(), /Missing report: sast.sarif/);
  assert.match(report.results[1].issues.join(), /exit code disagrees/);
  assert.equal(report.results[3].state, 'Incomplete report');
});

test('output escapes scanner text and strips snippets and unsafe links', (t) => {
  const files = fixture(t);
  const payload = '</script><img src=x onerror=alert(1)>&';
  files.sast([{ ...semgrep(payload), check_id: 'bad|[link](javascript:x)' }]);
  for (const id of auditIds) files.audit(id);
  const report = files.build();
  assert.doesNotMatch(report.html, /<img src=x|<\/script><img/);
  assert.match(report.html, /\\u003c\/script\\u003e/);
  assert.doesNotMatch(report.markdown, /bad\|\[link\]|javascript:x\)/);
  assert.deepEqual(report.results[0].findings[0].links, [{ title: 'Rule reference', url: 'https://example.org/rule' }]);
  for (const name of ['sast.json', 'sast.sarif']) {
    assert.doesNotMatch(fs.readFileSync(path.join(files.output, name), 'utf8'), /snippet omitted|source fix omitted/);
  }
});
