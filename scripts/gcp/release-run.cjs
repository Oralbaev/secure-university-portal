const fs = require('node:fs');

const required = [
  'Container build and Trivy (backend)', 'Container build and Trivy (frontend)',
  'Smoke test scanned containers',
  'DAST security gate', 'Container security reports', 'Verify mandatory checks for release',
  'Publish validated images to GHCR',
];

function verifyRun(run, jobs, context) {
  if (run.id !== context.runId || run.path !== '.github/workflows/container-delivery.yml' ||
      run.head_sha !== context.sha || run.head_branch !== 'main' || run.event !== 'push' ||
      run.head_repository?.full_name?.toLowerCase() !== context.repo.toLowerCase() ||
      run.status !== 'completed' || run.conclusion !== 'success') {
    throw new Error('Delivery must be a successful main push for this exact commit.');
  }
  for (const name of required) {
    const matches = jobs.filter((job) => job.name === name);
    if (matches.length !== 1 || matches[0].status !== 'completed' || matches[0].conclusion !== 'success') {
      throw new Error('A mandatory delivery job did not pass in the latest attempt.');
    }
  }
}

function selectArtifact(artifacts, runId, sha) {
  const files = artifacts.filter((item) => item.name === 'container-release' && item.expired === false);
  if (files.length !== 1 || !Number.isSafeInteger(files[0].id) ||
      (files[0].workflow_run && (files[0].workflow_run.id !== runId || files[0].workflow_run.head_sha !== sha))) {
    throw new Error('Expected exactly one available release artifact from the verified run.');
  }
  return files[0].id;
}

async function main(env) {
  const { GITHUB_API_URL, GITHUB_REPOSITORY: repo, GITHUB_SHA: sha, DELIVERY_RUN_ID, RELEASE_READ_TOKEN, GITHUB_OUTPUT } = env;
  const runId = Number(DELIVERY_RUN_ID);
  if (env.GITHUB_REF !== 'refs/heads/main' || env.GITHUB_EVENT_NAME !== 'workflow_dispatch' ||
      !/^[1-9][0-9]+$/.test(DELIVERY_RUN_ID ?? '') || !Number.isSafeInteger(runId) ||
      !/^[a-f0-9]{40}$/.test(sha ?? '') || !/^[a-z0-9_.-]+\/[a-z0-9_.-]+$/i.test(repo ?? '') || !RELEASE_READ_TOKEN) {
    throw new Error('Deployment preflight requires a main dispatch and a valid delivery run ID.');
  }
  const api = GITHUB_API_URL + '/repos/' + repo + '/actions/runs/' + runId;
  async function get(suffix) {
    const response = await fetch(api + suffix, {
      headers: { Authorization: 'Bearer ' + RELEASE_READ_TOKEN, Accept: 'application/vnd.github+json' },
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error('GitHub Actions API returned HTTP ' + response.status + '.');
    return response.json();
  }
  const run = await get('');
  if (!Number.isSafeInteger(run.run_attempt)) throw new Error('Missing latest run attempt.');
  const [{ jobs }, { artifacts }] = await Promise.all([
    get('/attempts/' + run.run_attempt + '/jobs?per_page=100'), get('/artifacts?per_page=100'),
  ]);
  verifyRun(run, jobs, { runId, sha, repo });
  const artifact = selectArtifact(artifacts, runId, sha);
  // Refuse a run that changed attempts between reading its jobs and artifact.
  const latest = await get('');
  if (latest.run_attempt !== run.run_attempt || latest.conclusion !== 'success' || latest.status !== 'completed') {
    throw new Error('Delivery run changed during verification.');
  }
  fs.appendFileSync(GITHUB_OUTPUT, 'artifact_id=' + artifact + '\n');
  console.log('Verified delivery jobs and immutable artifact ID for commit ' + sha + '.');
}

if (require.main === module) main(process.env).catch((error) => {
  console.error(error instanceof SyntaxError ? 'Unreadable GitHub Actions API response.' : error.message);
  process.exitCode = 1;
});
module.exports = { required, verifyRun, selectArtifact };
