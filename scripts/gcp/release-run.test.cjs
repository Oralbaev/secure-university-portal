const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { required, contextFromEvent, verifyBranch, verifyRun, selectArtifact, verifyDelivery } = require('./release-run.cjs');

const digest = 'sha256:' + 'd'.repeat(64);
const context = { runId: 12, sha: 'a'.repeat(40), repo: 'org/portal' };
const run = { id: 12, path: '.github/workflows/container-delivery.yml', head_sha: context.sha,
  head_branch: 'main', event: 'push', head_repository: { full_name: 'Org/Portal' },
  status: 'completed', conclusion: 'success', run_attempt: 2 };
const jobs = required.map((name) => ({ name, status: 'completed', conclusion: 'success' }));

test('automatic and manual trigger paths both resolve to the exact release', () => {
  const env = { GITHUB_REF: 'refs/heads/main', GITHUB_SHA: context.sha, GITHUB_REPOSITORY: context.repo };
  const auto = { ...env, GITHUB_EVENT_NAME: 'workflow_run', DELIVERY_RUN_ID: '99' };
  const event = { action: 'completed', workflow_run: run };
  assert.deepEqual(contextFromEvent(auto, event), { ...context, attempt: 2 });
  for (const override of [{ head_sha: 'b'.repeat(40) }, { head_repository: { full_name: 'fork/portal' } },
    { event: 'pull_request' }, { head_branch: 'feature' }, { conclusion: 'failure' }, { run_attempt: 0 }]) {
    assert.throws(() => contextFromEvent(auto, { ...event, workflow_run: { ...run, ...override } }));
  }
  assert.throws(() => contextFromEvent(auto, { ...event, action: 'requested' }));
  assert.throws(() => contextFromEvent({ ...auto, GITHUB_REF: 'refs/heads/feature' }, event));
  const manual = { ...env, GITHUB_EVENT_NAME: 'workflow_dispatch', DELIVERY_RUN_ID: '12' };
  assert.deepEqual(contextFromEvent(manual, {}), { ...context, attempt: undefined });
  assert.throws(() => contextFromEvent({ ...manual, DELIVERY_RUN_ID: '12oops' }, {}));
});

test('revalidation rejects an old main tip, unprotected main and a superseded attempt', () => {
  const branch = { name: 'main', protected: true, commit: { sha: context.sha } };
  assert.doesNotThrow(() => verifyBranch(branch, context.sha));
  assert.throws(() => verifyBranch({ ...branch, protected: false }, context.sha));
  assert.throws(() => verifyBranch({ ...branch, commit: { sha: 'b'.repeat(40) } }, context.sha));
  assert.doesNotThrow(() => verifyRun(run, jobs, { ...context, attempt: 2 }));
  assert.throws(() => verifyRun(run, jobs, { ...context, attempt: 1 }));
});

test('deployment rejects non-main, wrong SHA and every missing or unsuccessful gate', () => {
  assert.doesNotThrow(() => verifyRun(run, jobs, context));
  for (const override of [{ head_sha: 'b'.repeat(40) }, { event: 'pull_request' },
    { head_branch: 'feature' }, { path: '.github/workflows/other.yml' }, { conclusion: 'failure' }]) {
    assert.throws(() => verifyRun({ ...run, ...override }, jobs, context));
  }
  for (const conclusion of ['failure', 'skipped', 'neutral', 'cancelled']) {
    assert.throws(() => verifyRun(run, [{ ...jobs[0], conclusion }, ...jobs.slice(1)], context));
  }
  assert.throws(() => verifyRun(run, jobs.slice(1), context));
});

test('deployment accepts one unexpired release artifact associated with the verified commit', () => {
  const artifact = { id: 45, digest, name: 'container-release', expired: false,
    workflow_run: { id: context.runId, head_sha: context.sha } };
  assert.deepEqual(selectArtifact([artifact], context.runId, context.sha), { id: 45, digest });
  for (const invalid of [undefined, null, '', 'a'.repeat(64), 'sha256:abcd', 'sha256:' + 'z'.repeat(64), [digest]]) {
    assert.throws(() => selectArtifact([{ ...artifact, digest: invalid }], context.runId, context.sha));
  }
  assert.throws(() => selectArtifact([{ ...artifact, expired: true }], context.runId, context.sha));
  assert.throws(() => selectArtifact([artifact], context.runId + 1, context.sha));
  assert.throws(() => selectArtifact([{ ...artifact, workflow_run: undefined }], context.runId, context.sha));
  assert.throws(() => selectArtifact([artifact, artifact], context.runId, context.sha));
});

test('approval recheck refuses changed artifacts, reruns and branches before emitting outputs', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'uninet-release-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const eventFile = path.join(directory, 'event.json');
  const output = path.join(directory, 'output');
  await fs.writeFile(eventFile, '{}');
  const env = {
    GITHUB_API_URL: 'https://api.example.test', GITHUB_REPOSITORY: context.repo,
    GITHUB_REF: 'refs/heads/main', GITHUB_SHA: context.sha, GITHUB_EVENT_NAME: 'workflow_dispatch',
    GITHUB_EVENT_PATH: eventFile, GITHUB_OUTPUT: output, DELIVERY_RUN_ID: '12',
    RELEASE_READ_TOKEN: 'synthetic', EXPECTED_ARTIFACT_ID: '45', EXPECTED_ARTIFACT_DIGEST: digest, EXPECTED_DELIVERY_ATTEMPT: '2',
  };
  const runPath = '/repos/org/portal/actions/runs/12';
  const artifact = { id: 45, digest, name: 'container-release', expired: false,
    workflow_run: { id: context.runId, head_sha: context.sha } };
  const responses = {
    [runPath]: run,
    [runPath + '/attempts/2/jobs']: { jobs },
    [runPath + '/artifacts']: { artifacts: [artifact] },
    '/repos/org/portal/branches/main': { name: 'main', protected: true, commit: { sha: context.sha } },
  };
  t.mock.method(globalThis, 'fetch', async (url) => {
    const endpoint = new URL(url).pathname;
    assert.ok(responses[endpoint], endpoint);
    return Response.json(responses[endpoint]);
  });
  await assert.rejects(verifyDelivery({ ...env, EXPECTED_ARTIFACT_DIGEST: 'sha256:' + 'e'.repeat(64) }),
    /artifact or attempt changed/);
  await assert.rejects(verifyDelivery({ ...env, EXPECTED_ARTIFACT_ID: '44' }), /artifact or attempt changed/);
  await assert.rejects(verifyDelivery({ ...env, EXPECTED_DELIVERY_ATTEMPT: '1' }), /artifact or attempt changed/);
  responses['/repos/org/portal/branches/main'].commit.sha = 'b'.repeat(40);
  await assert.rejects(verifyDelivery(env), /current tip of protected main/);
  await assert.rejects(fs.access(output), { code: 'ENOENT' });
  responses['/repos/org/portal/branches/main'].commit.sha = context.sha;
  await verifyDelivery(env);
  assert.equal(await fs.readFile(output, 'utf8'), `artifact_id=45\nartifact_digest=${digest}\ndelivery_run_id=12\ndelivery_attempt=2\n`);
});

test('queued automatic and manual approvals recheck the current tip and attempt independently', () => {
  const workflow = require('node:fs').readFileSync(path.resolve(__dirname, '../../.github/workflows/deploy-gcp.yml'), 'utf8');
  assert.match(workflow, /concurrency:\s+group: uninet-gcp-production\s+cancel-in-progress: false\s+queue: max/);
  assert.match(workflow, /environment: gcp-production/);
  const newer = 'b'.repeat(40);
  const branch = { name: 'main', protected: true, commit: { sha: newer } };
  const queued = [
    { ...context, attempt: 2 },
    { ...context, sha: newer, attempt: 1 },
    { ...context, sha: newer, attempt: 2 },
    { ...context, attempt: 2 },
  ];
  const accepted = queued.filter((candidate) => {
    try {
      verifyBranch(branch, candidate.sha);
      verifyRun({ ...run, head_sha: newer }, jobs, candidate);
      return true;
    } catch {
      return false;
    }
  });
  assert.deepEqual(accepted, [queued[2]]);
});
