const { setTimeout: wait } = require('node:timers/promises');

const required = {
  'quality.yml': ['Backend tests', 'Frontend lint and build'],
  'security.yml': ['Secret scan', 'Agent policy tests', 'Semgrep Community Edition', 'npm audit (back)',
    'npm audit (front)', 'npm audit (developer-hub)', 'Security reports'],
  'developer-hub.yml': ['Developer Hub build'],
};

function selectRun(runs, sha, repo) {
  return runs.filter((run) => run.head_sha === sha && run.head_branch === 'main' &&
    run.event === 'push' && run.head_repository?.full_name?.toLowerCase() === repo.toLowerCase())
    .sort((a, b) => b.run_number - a.run_number || b.run_attempt - a.run_attempt)[0];
}

function jobsPass(run, jobs, names) {
  if (run.status !== 'completed' || !['success', 'failure'].includes(run.conclusion)) return false;
  return names.every((name) => {
    const matches = jobs.filter((job) => job.name === name);
    return matches.length === 1 && matches[0].status === 'completed' && matches[0].conclusion === 'success';
  });
}

async function main(env) {
  const { GITHUB_API_URL, GITHUB_REPOSITORY, GITHUB_SHA, RELEASE_CHECK_TOKEN } = env;
  if (!RELEASE_CHECK_TOKEN || !/^[a-z\d_.-]+\/[a-z\d_.-]+$/i.test(GITHUB_REPOSITORY ?? '') ||
      !/^[a-f0-9]{40}$/.test(GITHUB_SHA ?? '') || env.GITHUB_REF !== 'refs/heads/main' || env.GITHUB_EVENT_NAME !== 'push') {
    throw new Error('Release validation requires a trusted main push and a read-only Actions token.');
  }
  const api = GITHUB_API_URL + '/repos/' + GITHUB_REPOSITORY;
  async function get(resource) {
    const response = await fetch(api + resource, {
      headers: { Authorization: 'Bearer ' + RELEASE_CHECK_TOKEN, Accept: 'application/vnd.github+json' },
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error('GitHub Actions API returned HTTP ' + response.status + '.');
    return response.json();
  }

  for (let attempt = 0; attempt < 32; attempt++) {
    const conclusions = await Promise.all(Object.entries(required).map(async ([workflow, names]) => {
      const query = new URLSearchParams({ head_sha: GITHUB_SHA, branch: 'main', event: 'push', per_page: '100' });
      const { workflow_runs } = await get('/actions/workflows/' + workflow + '/runs?' + query);
      const run = selectRun(workflow_runs, GITHUB_SHA, GITHUB_REPOSITORY);
      if (!run || run.status !== 'completed') return false;
      const { jobs } = await get('/actions/runs/' + run.id + '/attempts/' + run.run_attempt + '/jobs?per_page=100');
      if (!jobsPass(run, jobs, names)) throw new Error(workflow + ' has a failed, cancelled, skipped, or missing mandatory check.');
      return true;
    }));
    if (conclusions.every(Boolean)) {
      console.log('Mandatory checks passed for ' + GITHUB_SHA + ' on main.');
      return;
    }
    await wait(15_000);
  }
  throw new Error('Timed out waiting for mandatory checks on the same commit.');
}

if (require.main === module) main(process.env).catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
module.exports = { jobsPass, selectRun };
