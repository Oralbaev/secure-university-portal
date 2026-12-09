const assert = require('node:assert/strict');
const { test } = require('node:test');
const { evaluate } = require('./dast-evidence.cjs');

function fixture() {
  const backend = 'sha256:' + 'a'.repeat(64);
  const frontend = 'sha256:' + 'b'.repeat(64);
  const report = () => ({ site: [{ '@name': 'https://waf:8443', alerts: [] }] });
  return {
    exitCode: 0, ready: { ready: true, backend, frontend },
    images: { backend: { imageId: backend }, frontend: { imageId: frontend } },
    phases: { baseline: 0, auth: 0, fuzz: 0 }, baseline: report(), auth: report(), htmlPresent: true,
    fuzz: { baseUrl: 'https://localhost', auth: 'ok', total: 1, passed: 1,
      serverErrors: 0, networkErrors: 0, scenarios: [{ status: 400, outcome: 'pass' }] },
    triage: { findings: [] },
  };
}

test('both current WAF scans and authenticated fuzz evidence pass', () => {
  assert.equal(evaluate(fixture()).state, 'PASS');
});
test('missing evidence, incorrect image, wrong host and skipped auth fail closed', () => {
  for (const mutate of [
    (x) => delete x.auth, (x) => { x.ready.backend = x.ready.frontend; },
    (x) => { x.baseline.site[0]['@name'] = 'https://example.invalid'; },
    (x) => { x.phases.auth = 1; }, (x) => { x.fuzz.auth = 'skipped'; },
    (x) => { x.fuzz.total = 0; }, (x) => { x.htmlPresent = false; },
    (x) => { x.exitCode = 66; }, (x) => { x.exitCode = 124; },
  ]) {
    const data = fixture(); mutate(data);
    assert.notEqual(evaluate(data).state, 'PASS');
  }
});
test('Medium requires exact accepted triage; High never passes', () => {
  const data = fixture();
  const alert = { pluginid: '10055', alert: 'Test alert', riskcode: '2' };
  data.auth.site[0].alerts.push(alert);
  assert.equal(evaluate(data).state, 'FAIL');
  data.triage.findings.push({ pluginid: '10055', name: 'Test alert', decision: 'accepted', reason: 'Fixture only' });
  assert.equal(evaluate(data).state, 'PASS');
  alert.riskcode = '3';
  assert.equal(evaluate(data).state, 'FAIL');
});
test('fuzz failure and inconsistent counts cannot pass', () => {
  const data = fixture();
  data.fuzz.passed = 0; data.fuzz.serverErrors = 1;
  data.fuzz.scenarios[0] = { status: 500, outcome: 'server-error' };
  assert.equal(evaluate(data).state, 'FAIL');
  data.fuzz.passed = 1;
  assert.equal(evaluate(data).state, 'INCOMPLETE');
});
