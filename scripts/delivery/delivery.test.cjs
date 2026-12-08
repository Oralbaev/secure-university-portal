const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');
const { classifyTrivy, classifyDast } = require('./report.cjs');
const { selectRun, jobsPass } = require('./required-checks.cjs');

const imageId = 'sha256:' + 'c'.repeat(64);

function trivy(vulnerabilities, id = imageId) {
  return { SchemaVersion: 2, ArtifactType: 'container_image', Metadata: { ImageID: id },
    Results: [{ Target: 'example image', Packages: [{ Name: 'example' }], Vulnerabilities: vulnerabilities }] };
}

const finding = (severity) => ({
  Severity: severity, PkgName: 'example-lib', VulnerabilityID: 'DEMO-ADVISORY',
  InstalledVersion: '1.0.0', FixedVersion: '',
});

test('Trivy blocks even unfixed HIGH and CRITICAL findings and retains lower severities', () => {
  for (const level of ['HIGH', 'CRITICAL']) {
    const result = classifyTrivy(trivy([finding('LOW'), finding(level)]), 'backend', imageId, 0);
    assert.equal(result.gate, 'Failed');
    assert.equal(result.findings.length, 2);
    assert.match(result.findings[1].remediation, /no fixed version/);
  }
  assert.equal(classifyTrivy(trivy([finding('MEDIUM')]), 'backend', imageId, 0).state, 'WARNING');
  assert.equal(classifyTrivy(trivy([]), 'frontend', imageId, 0).state, 'PASS');
});

test('scanner errors, incomplete reports, and wrong image identities fail closed', () => {
  assert.equal(classifyTrivy(null, 'backend', imageId, 0).state, 'INCOMPLETE');
  assert.equal(classifyTrivy(trivy([]), 'backend', imageId, 2).state, 'ERROR');
  assert.equal(classifyTrivy(trivy([], 'sha256:' + 'd'.repeat(64)), 'backend', imageId, 0).state, 'INCOMPLETE');
  assert.equal(classifyTrivy({ ...trivy([]), Results: [] }, 'backend', imageId, 0).gate, 'Incomplete');
});

test('DAST requires verified image readiness, internal targets, and a successful scanner exit', () => {
  const ready = { ready: true, backend: imageId, frontend: imageId };
  const images = { backend: { imageId }, frontend: { imageId } };
  const internal = { site: [{ '@name': 'http://frontend:8080', alerts: [] }] };
  assert.equal(classifyDast(0, ready, internal, true, images).gate, 'Passed');
  assert.equal(classifyDast(66, null, null, false, null).state, 'INCOMPLETE');
  assert.equal(classifyDast(2, ready, internal, true, images).gate, 'Failed');
  assert.equal(classifyDast(3, ready, internal, true, images).state, 'ERROR');
  assert.equal(classifyDast(0, { ...ready, backend: '' }, internal, true, images).state, 'INCOMPLETE');
  const external = { site: [{ '@name': 'https://production.invalid', alerts: [] }] };
  assert.equal(classifyDast(0, ready, external, true, images).state, 'INCOMPLETE');
  const high = { site: [{ '@name': 'http://backend:5001', alerts: [{ alert: 'Synthetic alert', riskcode: '3' }] }] };
  assert.equal(classifyDast(0, ready, high, true, images).gate, 'Failed');
});

test('release gates require the exact main SHA and a successful latest attempt of every required job', () => {
  const sha = 'a'.repeat(40);
  const base = { head_sha: sha, head_branch: 'main', event: 'push', status: 'completed',
    head_repository: { full_name: 'Org/App' }, conclusion: 'success', run_number: 1, run_attempt: 1 };
  const newer = { ...base, run_number: 2, run_attempt: 2, conclusion: 'failure' };
  assert.equal(selectRun([base, newer, { ...base, event: 'pull_request', run_number: 10 },
    { ...base, head_sha: 'b'.repeat(40), run_number: 11 }], sha, 'org/app'), newer);
  const job = { name: 'Backend tests', status: 'completed', conclusion: 'success' };
  assert.equal(jobsPass(base, [job], [job.name]), true);
  for (const conclusion of ['failure', 'cancelled', 'skipped', 'neutral']) {
    assert.equal(jobsPass(newer, [{ ...job, conclusion }], [job.name]), false);
  }
  assert.equal(jobsPass(newer, [], [job.name]), false);
  assert.equal(jobsPass(newer, [job, job], [job.name]), false);
});

test('build context contains only tracked allowed files and blocks a missing production Dockerfile', (t) => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'delivery-context-'));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  const run = (command, args, env = process.env) => spawnSync(command, args, { cwd: repo, env, encoding: 'utf8' });
  assert.equal(run('git', ['init', '-q']).status, 0);
  for (const directory of ['back', 'front']) fs.mkdirSync(path.join(repo, directory));
  fs.writeFileSync(path.join(repo, 'back', 'Dockerfile'), 'FROM scratch\n');
  fs.writeFileSync(path.join(repo, 'back', '.env.example'), 'EXAMPLE_ONLY=1\n');
  fs.writeFileSync(path.join(repo, 'back', '.env'), 'SYNTHETIC_IGNORED=1\n');
  fs.writeFileSync(path.join(repo, 'front', 'app.js'), '// Fixture');
  assert.equal(run('git', ['add', 'back/Dockerfile', 'back/.env.example', 'front/app.js']).status, 0);
  assert.equal(run('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.org', 'commit', '-qm', 'Synthetic']).status, 0);
  const env = { ...process.env, GITHUB_SHA: run('git', ['rev-parse', 'HEAD']).stdout.trim(), GITHUB_REPOSITORY: 'org/app' };
  const script = path.join(__dirname, 'images.cjs');
  const archive = path.join(repo, 'context.tar');
  const build = (name) => run(process.execPath, [script, 'context', name, archive], env);
  const ok = build('backend');
  assert.equal(ok.status, 0, ok.stderr);
  assert.deepEqual(run('tar', ['-tf', archive]).stdout.trim().split(/\r?\n/), ['Dockerfile']);
  assert.match(build('frontend').stderr, /BLOCKED: teammate production Dockerfile/);
});
