'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const {
  evaluatePolicy,
  fetchChangedFiles,
  isProtectedPath,
  latestDecisiveReviews,
  parseNextLink,
  run,
  setProtectedPaths,
} = require('./agent-policy.cjs');

const head = 'a'.repeat(40);
const older = 'b'.repeat(40);
const author = 'author';

function review(login, state, commitId = head, overrides = {}) {
  return {
    id: 1,
    state,
    commit_id: commitId,
    submitted_at: '2026-01-01T00:00:00Z',
    user: { login, type: 'User' },
    ...overrides,
  };
}

const protectedFile = { filename: '.github/workflows/security.yml', status: 'modified' };
const ordinaryFile = { filename: 'back/index.js', status: 'modified' };
const labels = ['security-reviewed'];

test('protected path matching covers security, sandbox, gateway, agent and MCP paths', () => {
  const expected = [
    '.github/workflows/security.yml',
    '.github/CODEOWNERS',
    '.github/pull_request_template.md',
    '.github/dependabot.yml',
    'scripts/security/agent-policy.cjs',
    'scripts/agents/run.sh',
    'scripts/delivery/required-checks.cjs',
    'Makefile',
    '.gitleaks.toml',
    '.gitleaksignore',
    '.env.agents',
    '.env.agents.example',
    'compose.agents.yaml',
    'compose.agents.ci.yaml',
    'docker/agents/litellm/config.yaml',
    'docker/agents/litellm/guardrails/detectors.py',
    '.github/workflows/agents.yml',
    'opencode.json',
    'opencode.jsonc',
    '.opencode/opencode.json',
    '.mcp.json',
    '.claude/settings.json',
    '.codex/config.toml',
    'CLAUDE.md',
    'AGENTS.md',
    'docs/security/AI_AGENT_HARDENING.md',
    'docs/INCIDENT_RESPONSE.md',
    'developer-hub/incident-response.md',
  ];

  for (const file of expected) assert.equal(isProtectedPath(file), true, file);
  for (const file of ['back/index.js', 'front/src/App.tsx', 'docs/quick-start.md']) {
    assert.equal(isProtectedPath(file), false, file);
  }
});

test('CODEOWNERS patterns stay inside the policy protected-path list', () => {
  const codeowners = fs.readFileSync(
    path.join(__dirname, '..', '..', '.github', 'CODEOWNERS'),
    'utf8',
  );
  const patterns = codeowners
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith('/') && !line.startsWith('/#'))
    .map((line) => line.split(/\s+/)[0]);

  assert.ok(patterns.length > 0);
  for (const pattern of patterns) {
    const sample = pattern.replace(/\*+/g, 'example').replace(/\/$/, '/example');
    assert.equal(isProtectedPath(sample), true, pattern);
  }
});

test('path normalization rejects traversal and treats malformed paths as protected', () => {
  assert.equal(isProtectedPath('.github\\workflows\\security.yml'), true);
  assert.equal(isProtectedPath('./.github/workflows/security.yml'), true);
  assert.equal(isProtectedPath('../.github/workflows/security.yml'), true);
  assert.equal(isProtectedPath('/etc/passwd'), true);
  assert.equal(isProtectedPath(''), true);
  assert.equal(isProtectedPath(null), true);
});

test('renamed and deleted protected files are still protected', () => {
  const files = [
    { filename: 'back/index.js', previous_filename: '.github/workflows/security.yml' },
    { filename: '.mcp.json', status: 'removed' },
  ];
  assert.deepEqual(setProtectedPaths(files), ['.github/workflows/security.yml', '.mcp.json']);
});

test('no protected paths passes without labels or reviews', () => {
  const decision = evaluatePolicy({
    changedFiles: [ordinaryFile],
    labels: [],
    reviews: [],
    headSha: head,
    prAuthor: author,
  });
  assert.equal(decision.ok, true);
  assert.deepEqual(decision.protectedPaths, []);
});

test('protected changes fail without the security-reviewed label', () => {
  const decision = evaluatePolicy({
    changedFiles: [protectedFile],
    labels: [],
    reviews: [review('reviewer', 'APPROVED')],
    headSha: head,
    prAuthor: author,
  });
  assert.equal(decision.ok, false);
  assert.ok(decision.reasons.includes('missing-security-reviewed-label'));
});

test('protected changes pass with the label and a human approval on the latest commit', () => {
  const decision = evaluatePolicy({
    changedFiles: [protectedFile],
    labels: [{ name: 'Security-Reviewed' }],
    reviews: [review('reviewer', 'APPROVED')],
    headSha: head,
    prAuthor: author,
  });
  assert.equal(decision.ok, true);
  assert.deepEqual(decision.latestApprovals, ['reviewer']);
});

test('approval on an older commit does not count', () => {
  const decision = evaluatePolicy({
    changedFiles: [protectedFile],
    labels,
    reviews: [review('reviewer', 'APPROVED', older)],
    headSha: head,
    prAuthor: author,
  });
  assert.equal(decision.ok, false);
  assert.equal(decision.staleApprovals, 1);
  assert.ok(decision.reasons.includes('approval-not-on-latest-commit'));
});

test('a later changes-requested review blocks even when an approval exists', () => {
  const decision = evaluatePolicy({
    changedFiles: [protectedFile],
    labels,
    reviews: [
      review('reviewer', 'APPROVED', head, { id: 1 }),
      review('reviewer', 'CHANGES_REQUESTED', head, {
        id: 2,
        submitted_at: '2026-01-02T00:00:00Z',
      }),
    ],
    headSha: head,
    prAuthor: author,
  });
  assert.equal(decision.ok, false);
  assert.deepEqual(decision.changesRequested, ['reviewer']);
  assert.ok(decision.reasons.includes('changes-requested'));
});

test('a later comment does not revoke a latest-commit approval', () => {
  const decision = evaluatePolicy({
    changedFiles: [protectedFile],
    labels,
    reviews: [
      review('reviewer', 'APPROVED', head, { id: 1 }),
      review('reviewer', 'COMMENTED', head, {
        id: 2,
        submitted_at: '2026-01-02T00:00:00Z',
      }),
    ],
    headSha: head,
    prAuthor: author,
  });
  assert.equal(decision.ok, true);
});

test('bot and author approvals do not satisfy the review requirement', () => {
  const bot = evaluatePolicy({
    changedFiles: [protectedFile],
    labels,
    reviews: [review('robot', 'APPROVED', head, { user: { login: 'robot', type: 'Bot' } })],
    headSha: head,
    prAuthor: author,
  });
  assert.equal(bot.ok, false);

  const self = evaluatePolicy({
    changedFiles: [protectedFile],
    labels,
    reviews: [review(author, 'APPROVED')],
    headSha: head,
    prAuthor: author,
  });
  assert.equal(self.ok, false);
});

test('latest decisive review per reviewer is used', () => {
  const latest = latestDecisiveReviews(
    [
      review('reviewer', 'APPROVED', older, { id: 1 }),
      review('reviewer', 'APPROVED', head, {
        id: 2,
        submitted_at: '2026-01-02T00:00:00Z',
      }),
    ],
    author,
  );
  assert.equal(latest.length, 1);
  assert.equal(latest[0].state, 'APPROVED');
  assert.equal(latest[0].commitId, head);
});

test('malformed inputs fail closed', () => {
  const cases = [
    { changedFiles: [protectedFile], labels, reviews: [], headSha: 'not-a-sha', prAuthor: author },
    { changedFiles: [protectedFile], labels, reviews: [], headSha: head, prAuthor: '' },
    { changedFiles: '{not-an-array}', labels, reviews: [], headSha: head, prAuthor: author },
    { changedFiles: [{ filename: '../etc/passwd' }], labels, reviews: [], headSha: head, prAuthor: author },
    { changedFiles: [protectedFile], labels: [42], reviews: [], headSha: head, prAuthor: author },
    { changedFiles: [protectedFile], labels, reviews: 'nope', headSha: head, prAuthor: author },
  ];
  for (const input of cases) {
    const decision = evaluatePolicy(input);
    assert.equal(decision.ok, false);
    assert.ok(decision.reasons[0].startsWith('fail-closed:'));
  }
});

test('parseNextLink returns only the next URL', () => {
  assert.equal(
    parseNextLink('<https://api.github.example/repos/o/r/pulls/1/files?page=2>; rel="next", <https://api.github.example/repos/o/r/pulls/1/files?page=9>; rel="last"'),
    'https://api.github.example/repos/o/r/pulls/1/files?page=2',
  );
  assert.equal(parseNextLink('<https://api.github.example/items?page=2>; rel=next'), 'https://api.github.example/items?page=2');
  assert.equal(parseNextLink(''), null);
  assert.equal(parseNextLink(null), null);
});

function response(data, { link = null, ok = true, status = 200 } = {}) {
  return {
    ok,
    status,
    json: async () => data,
    headers: { get: (name) => (name.toLowerCase() === 'link' ? link : null) },
  };
}

test('changed-file pagination follows the Link header', async () => {
  const urls = [];
  const fetchImpl = async (url) => {
    urls.push(url);
    if (!url.includes('page=2')) {
      return response([{ filename: 'back/index.js' }], {
        link: '<https://api.github.example/repos/o/r/pulls/7/files?per_page=100&page=2>; rel="next"',
      });
    }
    return response([{ filename: '.mcp.json' }]);
  };

  const files = await fetchChangedFiles({
    apiUrl: 'https://api.github.example',
    repository: 'o/r',
    pullNumber: 7,
    token: 'test-token',
    fetchImpl,
  });

  assert.deepEqual(files.map((file) => file.filename), ['back/index.js', '.mcp.json']);
  assert.equal(urls.length, 2);
});

test('API failures fail closed', async () => {
  const fetchImpl = async () => response({}, { ok: false, status: 403 });
  await assert.rejects(
    fetchChangedFiles({
      apiUrl: 'https://api.github.example',
      repository: 'o/r',
      pullNumber: 7,
      token: 'test-token',
      fetchImpl,
    }),
    /status 403/,
  );
});

test('cross-origin pagination links fail closed instead of leaking the token', async () => {
  const fetchImpl = async () => response([{ filename: 'back/index.js' }], {
    link: '<https://attacker.example/repos/o/r/pulls/7/files?page=2>; rel="next"',
  });
  await assert.rejects(
    fetchChangedFiles({
      apiUrl: 'https://api.github.example',
      repository: 'o/r',
      pullNumber: 7,
      token: 'test-token',
      fetchImpl,
    }),
    /changed origin/,
  );
});

test('run enforces the pull_request_target event and evaluates the trusted API data', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-policy-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const eventPath = path.join(directory, 'event.json');
  fs.writeFileSync(eventPath, JSON.stringify({ number: 7, pull_request: {} }));

  const fetchImpl = async (url) => {
    if (url.endsWith('/pulls/7')) {
      return response({ head: { sha: head }, user: { login: author } });
    }
    if (url.includes('/pulls/7/files')) return response([protectedFile]);
    if (url.includes('/issues/7/labels')) return response(labels);
    if (url.includes('/pulls/7/reviews')) return response([review('reviewer', 'APPROVED')]);
    return response({}, { ok: false, status: 404 });
  };

  const decision = await run({
    env: {
      GITHUB_EVENT_NAME: 'pull_request_target',
      GITHUB_EVENT_PATH: eventPath,
      GITHUB_REPOSITORY: 'o/r',
      GITHUB_TOKEN: 'test-token',
      GITHUB_API_URL: 'https://api.github.example',
    },
    fetchImpl,
  });

  assert.equal(decision.ok, true);
  assert.deepEqual(decision.protectedPaths, ['.github/workflows/security.yml']);

  await assert.rejects(
    run({ env: { GITHUB_EVENT_NAME: 'pull_request' }, fetchImpl }),
    /only runs on pull_request_target/,
  );
});
