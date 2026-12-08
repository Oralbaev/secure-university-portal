const assert = require('node:assert/strict');
const test = require('node:test');
const { required, verifyRun, selectArtifact } = require('./release-run.cjs');

const context = { runId: 12, sha: 'a'.repeat(40), repo: 'org/portal' };
const run = { id: 12, path: '.github/workflows/container-delivery.yml', head_sha: context.sha,
  head_branch: 'main', event: 'push', head_repository: { full_name: 'Org/Portal' },
  status: 'completed', conclusion: 'success' };
const jobs = required.map((name) => ({ name, status: 'completed', conclusion: 'success' }));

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
  const artifact = { id: 45, name: 'container-release', expired: false,
    workflow_run: { id: context.runId, head_sha: context.sha } };
  assert.equal(selectArtifact([artifact], context.runId, context.sha), 45);
  assert.throws(() => selectArtifact([{ ...artifact, expired: true }], context.runId, context.sha));
  assert.throws(() => selectArtifact([artifact], context.runId + 1, context.sha));
  assert.throws(() => selectArtifact([artifact, artifact], context.runId, context.sha));
});
