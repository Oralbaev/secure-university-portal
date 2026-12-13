const fs = require('node:fs');

const required = [
  'Container build and Trivy (backend)', 'Container build and Trivy (frontend)',
  'Smoke test scanned containers', 'DAST security gate', 'Container security reports',
  'Verify mandatory checks for release', 'Publish validated images to GHCR',
];

function contextFromEvent(env, event) {
  const { GITHUB_REPOSITORY: repo, GITHUB_REF: ref, GITHUB_SHA: sha, GITHUB_EVENT_NAME: trigger } = env;
  if (ref !== 'refs/heads/main' || !/^[a-f0-9]{40}$/.test(sha ?? '') ||
      !/^[a-z0-9_.-]+\/[a-z0-9_.-]+$/i.test(repo ?? '')) {
    throw new Error('Deployment requires a main workflow and a valid repository and commit.');
  }
  let runId;
  let attempt;
  if (trigger === 'workflow_run') {
    const source = event.workflow_run;
    if (event.action !== 'completed' || source?.event !== 'push' || source?.head_branch !== 'main' ||
        source?.conclusion !== 'success' || source?.head_sha !== sha ||
        source?.head_repository?.full_name?.toLowerCase() !== repo.toLowerCase() ||
        !Number.isSafeInteger(source.run_attempt) || source.run_attempt < 1) {
      throw new Error('Automatic deployment requires a successful same-repository main push for this commit.');
    }
    runId = source.id;
    attempt = source.run_attempt;
  } else if (trigger === 'workflow_dispatch' && /^[1-9][0-9]*$/.test(env.DELIVERY_RUN_ID ?? '')) {
    runId = Number(env.DELIVERY_RUN_ID);
  }
  if (!Number.isSafeInteger(runId) || runId < 1) throw new Error('A valid delivery run ID is required.');
  return { repo, sha, runId, attempt };
}

function verifyBranch(branch, sha) {
  if (branch.name !== 'main' || branch.protected !== true || branch.commit?.sha !== sha) {
    throw new Error('Deployment requires the current tip of protected main.');
  }
}

function verifyRun(run, jobs, context) {
  if (run.id !== context.runId || run.path !== '.github/workflows/container-delivery.yml' ||
      run.head_sha !== context.sha || run.head_branch !== 'main' || run.event !== 'push' ||
      run.head_repository?.full_name?.toLowerCase() !== context.repo.toLowerCase() ||
      run.status !== 'completed' || run.conclusion !== 'success' ||
      (context.attempt !== undefined && run.run_attempt !== context.attempt)) {
    throw new Error('Delivery must be a successful main push for this exact commit and attempt.');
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
  if (files.length !== 1 || !Number.isSafeInteger(files[0].id) || files[0].id < 1 ||
      typeof files[0].digest !== 'string' || !/^sha256:[0-9a-f]{64}$/.test(files[0].digest) ||
      files[0].workflow_run?.id !== runId || files[0].workflow_run?.head_sha !== sha) {
    throw new Error('Expected exactly one available release artifact from the verified run.');
  }
  return { id: files[0].id, digest: files[0].digest };
}

async function verifyDelivery(env) {
  if (!env.RELEASE_READ_TOKEN) throw new Error('Deployment preflight requires a read-only Actions token.');
  const context = contextFromEvent(env, JSON.parse(fs.readFileSync(env.GITHUB_EVENT_PATH, 'utf8')));
  const api = env.GITHUB_API_URL + '/repos/' + context.repo;
  const runUrl = '/actions/runs/' + context.runId;
  async function get(suffix) {
    const response = await fetch(api + suffix, {
      headers: { Authorization: 'Bearer ' + env.RELEASE_READ_TOKEN, Accept: 'application/vnd.github+json' },
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error('GitHub Actions API returned HTTP ' + response.status + '.');
    return response.json();
  }
  const run = await get(runUrl);
  if (!Number.isSafeInteger(run.run_attempt) || run.run_attempt < 1) throw new Error('Missing latest run attempt.');
  const [{ jobs }, { artifacts }] = await Promise.all([
    get(runUrl + '/attempts/' + run.run_attempt + '/jobs?per_page=100'),
    get(runUrl + '/artifacts?per_page=100'),
  ]);
  verifyRun(run, jobs, context);
  const artifact = selectArtifact(artifacts, context.runId, context.sha);
  if (env.EXPECTED_ARTIFACT_ID !== undefined &&
      (env.EXPECTED_ARTIFACT_ID !== String(artifact.id) || env.EXPECTED_ARTIFACT_DIGEST !== artifact.digest ||
       env.EXPECTED_DELIVERY_ATTEMPT !== String(run.run_attempt))) {
    throw new Error('Delivery artifact or attempt changed while waiting for deployment.');
  }
  const latest = await get(runUrl);
  verifyRun(latest, jobs, { ...context, attempt: run.run_attempt });
  verifyBranch(await get('/branches/main'), context.sha);
  fs.appendFileSync(env.GITHUB_OUTPUT,
    `artifact_id=${artifact.id}\nartifact_digest=${artifact.digest}\ndelivery_run_id=${context.runId}\ndelivery_attempt=${run.run_attempt}\n`);
  console.log('Verified current protected main and delivery for commit ' + context.sha + '.');
}

if (require.main === module) verifyDelivery(process.env).catch((error) => {
  console.error(error instanceof SyntaxError ? 'Unreadable deployment preflight data.' : error.message);
  process.exitCode = 1;
});
module.exports = { required, contextFromEvent, verifyBranch, verifyRun, selectArtifact, verifyDelivery };
