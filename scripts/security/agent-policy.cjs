'use strict';

const fs = require('node:fs');

// Keep this list in sync with .github/CODEOWNERS and the security docs.
// A path is protected if it can change the trusted CI policy, the AI gateway,
// the sandbox, or an agent/MCP configuration.
const PROTECTED_PATTERNS = Object.freeze([
  /^\.github\/workflows\//,
  /^\.github\/CODEOWNERS$/,
  /^CODEOWNERS$/,
  /^docs\/CODEOWNERS$/,
  /^\.github\/pull_request_template\.md$/,
  /^\.github\/dependabot\.yml$/,
  /^scripts\/security\//,
  /^scripts\/agents\//,
  /^scripts\/delivery\//,
  /^Makefile$/,
  /^\.gitleaks\.toml$/,
  /^\.gitleaksignore$/,
  /^\.env\.agents(?:\.example)?$/,
  /^compose\.agents[^/]*\.ya?ml$/,
  /^docker\/agents\//,
  /^opencode\.jsonc?$/,
  /^\.opencode\//,
  /^\.mcp\.json$/,
  /^\.mcp\//,
  /^\.claude\//,
  /^\.codex\//,
  /^CLAUDE\.md$/,
  /^AGENTS\.md$/,
  /^docs\/security\//,
  /^docs\/INCIDENT_RESPONSE\.md$/,
  /^developer-hub\/incident-response\.md$/,
]);

const SECURITY_LABEL = 'security-reviewed';
const DECISIVE_REVIEW_STATES = new Set(['APPROVED', 'CHANGES_REQUESTED', 'DISMISSED']);
const API_VERSION = '2022-11-28';
const MAX_PAGES = 30;
const MAX_ITEMS = 3000;

function normalizePath(value) {
  if (typeof value !== 'string') return null;
  const path = value.replace(/\\/g, '/').replace(/^\.\/+/, '').replace(/\/+/g, '/');
  if (!path || path.includes('\0') || path.startsWith('/')) return null;
  if (path.split('/').some((part) => part === '' || part === '.' || part === '..')) return null;
  return path;
}

function isProtectedPath(value) {
  const path = normalizePath(value);
  // Malformed or traversal-like paths are treated as protected so the
  // caller fails closed instead of skipping a review.
  if (!path) return true;
  return PROTECTED_PATTERNS.some((pattern) => pattern.test(path));
}

function setProtectedPaths(files) {
  if (!Array.isArray(files)) throw new Error('changed files are unavailable');
  const paths = new Set();
  for (const file of files) {
    if (!file || typeof file !== 'object') throw new Error('changed file entry is malformed');
    const names = [file.filename, file.previous_filename].filter((name) => name !== undefined);
    if (names.length === 0) throw new Error('changed file has no filename');
    for (const name of names) {
      const path = normalizePath(name);
      if (!path) throw new Error('changed file path is malformed');
      if (isProtectedPath(path)) paths.add(path);
    }
  }
  return [...paths].sort();
}

function labelName(label) {
  if (typeof label === 'string') return label;
  if (label && typeof label === 'object' && typeof label.name === 'string') return label.name;
  return null;
}

function latestDecisiveReviews(reviews, author) {
  if (!Array.isArray(reviews)) throw new Error('reviews are unavailable');
  const latest = new Map();
  const authorName = String(author).toLowerCase();

  for (const review of reviews) {
    if (!review || typeof review !== 'object') throw new Error('review entry is malformed');
    if (!DECISIVE_REVIEW_STATES.has(review.state)) continue;
    const login = review.user?.login;
    if (typeof login !== 'string' || !login) throw new Error('review has no user');
    if (login.toLowerCase() === authorName) continue;
    if (review.user?.type !== undefined && review.user.type !== 'User') continue;

    const submitted = Date.parse(review.submitted_at ?? '');
    const order = Number.isFinite(submitted) ? submitted : 0;
    const id = Number.isInteger(review.id) ? review.id : 0;
    const previous = latest.get(login);
    if (!previous || order > previous.order || (order === previous.order && id > previous.id)) {
      latest.set(login, {
        login,
        state: review.state,
        commitId: review.commit_id,
        order,
        id,
      });
    }
  }

  return [...latest.values()].sort((left, right) => left.login.localeCompare(right.login));
}

function evaluatePolicy({ changedFiles, labels, reviews, headSha, prAuthor }) {
  const decision = {
    ok: false,
    protectedPaths: [],
    reasons: [],
    hasLabel: false,
    latestApprovals: [],
    staleApprovals: 0,
    changesRequested: [],
  };

  try {
    if (typeof headSha !== 'string' || !/^[0-9a-f]{40}$/i.test(headSha)) {
      throw new Error('pull request head SHA is unavailable');
    }
    if (typeof prAuthor !== 'string' || !prAuthor) {
      throw new Error('pull request author is unavailable');
    }

    decision.protectedPaths = setProtectedPaths(changedFiles);
    if (decision.protectedPaths.length === 0) {
      decision.ok = true;
      return decision;
    }

    if (!Array.isArray(labels)) throw new Error('labels are unavailable');
    const names = labels.map(labelName).filter((name) => name !== null);
    if (names.length !== labels.length) throw new Error('label entry is malformed');
    decision.hasLabel = names.some((name) => name.toLowerCase() === SECURITY_LABEL);

    if (!Array.isArray(reviews)) throw new Error('reviews are unavailable');
    const latest = latestDecisiveReviews(reviews, prAuthor);
    const approvals = latest.filter((review) => review.state === 'APPROVED');
    const changes = latest.filter((review) => review.state === 'CHANGES_REQUESTED');

    decision.latestApprovals = approvals
      .filter((review) => review.commitId === headSha)
      .map((review) => review.login);
    decision.staleApprovals = approvals.filter((review) => review.commitId !== headSha).length;
    decision.changesRequested = changes.map((review) => review.login);

    if (!decision.hasLabel) decision.reasons.push('missing-security-reviewed-label');
    if (decision.changesRequested.length > 0) decision.reasons.push('changes-requested');
    if (decision.latestApprovals.length === 0) {
      decision.reasons.push(
        decision.staleApprovals > 0 ? 'approval-not-on-latest-commit' : 'missing-approval',
      );
    }

    decision.ok = decision.reasons.length === 0;
  } catch (error) {
    decision.ok = false;
    decision.reasons = [`fail-closed: ${error.message}`];
  }

  return decision;
}

function parseNextLink(header) {
  if (typeof header !== 'string' || !header.trim()) return null;
  const next = header
    .split(',')
    .map((part) => part.trim())
    .find((part) => /rel="?next"?/.test(part));
  if (!next) return null;
  const match = next.match(/^<([^>]+)>/);
  return match ? match[1] : null;
}

function apiBase(value) {
  return (value || 'https://api.github.com').replace(/\/+$/, '');
}

function repositoryPath(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(value)) {
    throw new Error('GITHUB_REPOSITORY is unavailable');
  }
  return value.split('/').map((part) => encodeURIComponent(part)).join('/');
}

function requestHeaders(token) {
  if (typeof token !== 'string' || !token) throw new Error('GITHUB_TOKEN is unavailable');
  return {
    accept: 'application/vnd.github+json',
    authorization: `Bearer ${token}`,
    'user-agent': 'uninet-agent-policy',
    'x-github-api-version': API_VERSION,
  };
}

async function requestJson(url, { token, fetchImpl = fetch }) {
  const response = await fetchImpl(url, {
    headers: requestHeaders(token),
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
  });
  if (!response || typeof response.ok !== 'boolean' || !Number.isInteger(response.status)) {
    throw new Error('GitHub API response is malformed');
  }
  if (!response.ok) throw new Error(`GitHub API request failed with status ${response.status}`);
  const data = await response.json();
  return { data, headers: response.headers };
}

async function fetchPaginated(url, { token, fetchImpl = fetch }) {
  const items = [];
  let next = url;
  let pages = 0;
  const origin = new URL(url).origin;

  while (next) {
    if (++pages > MAX_PAGES) throw new Error('GitHub API pagination limit exceeded');
    const { data, headers } = await requestJson(next, { token, fetchImpl });
    if (!Array.isArray(data)) throw new Error('GitHub API list response is malformed');
    items.push(...data);
    // The GitHub files endpoint caps at 3000 entries. At the cap we cannot
    // prove the list is complete, so fail closed rather than miss a path.
    if (items.length >= MAX_ITEMS) throw new Error('GitHub API list is too large to review safely');

    const candidate = parseNextLink(headers?.get?.('link'));
    if (!candidate) break;
    // Never send the token to a different origin just because a response
    // supplied a pagination link.
    if (new URL(candidate).origin !== origin) {
      throw new Error('GitHub API pagination link changed origin');
    }
    next = candidate;
  }

  return items;
}

async function fetchPullRequest({ apiUrl, repository, pullNumber, token, fetchImpl = fetch }) {
  if (!Number.isInteger(pullNumber) || pullNumber <= 0) throw new Error('pull request number is unavailable');
  const url = `${apiBase(apiUrl)}/repos/${repositoryPath(repository)}/pulls/${pullNumber}`;
  const { data } = await requestJson(url, { token, fetchImpl });
  if (!data || typeof data !== 'object' || !data.head || !data.user) {
    throw new Error('pull request metadata is malformed');
  }
  const headSha = data.head.sha;
  const author = data.user.login;
  if (typeof headSha !== 'string' || typeof author !== 'string') {
    throw new Error('pull request metadata is incomplete');
  }
  return { headSha, author };
}

async function fetchChangedFiles({ apiUrl, repository, pullNumber, token, fetchImpl = fetch }) {
  const url = `${apiBase(apiUrl)}/repos/${repositoryPath(repository)}/pulls/${pullNumber}/files?per_page=100`;
  return fetchPaginated(url, { token, fetchImpl });
}

async function fetchLabels({ apiUrl, repository, pullNumber, token, fetchImpl = fetch }) {
  const url = `${apiBase(apiUrl)}/repos/${repositoryPath(repository)}/issues/${pullNumber}/labels?per_page=100`;
  return fetchPaginated(url, { token, fetchImpl });
}

async function fetchReviews({ apiUrl, repository, pullNumber, token, fetchImpl = fetch }) {
  const url = `${apiBase(apiUrl)}/repos/${repositoryPath(repository)}/pulls/${pullNumber}/reviews?per_page=100`;
  return fetchPaginated(url, { token, fetchImpl });
}

async function run({ env = process.env, fetchImpl = fetch } = {}) {
  if (env.GITHUB_EVENT_NAME !== 'pull_request_target') {
    throw new Error('agent policy only runs on pull_request_target');
  }
  if (typeof env.GITHUB_EVENT_PATH !== 'string' || !env.GITHUB_EVENT_PATH) {
    throw new Error('GITHUB_EVENT_PATH is unavailable');
  }

  const event = JSON.parse(fs.readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
  if (!event || typeof event !== 'object' || !event.pull_request) {
    throw new Error('pull request event is malformed');
  }

  const repository = env.GITHUB_REPOSITORY || event.repository?.full_name;
  const pullNumber = event.number ?? event.pull_request.number;
  if (!repository) throw new Error('repository is unavailable');
  if (!Number.isInteger(pullNumber) || pullNumber <= 0) throw new Error('pull request number is unavailable');

  const token = env.GITHUB_TOKEN;
  const apiUrl = env.GITHUB_API_URL;
  const pullRequest = await fetchPullRequest({ apiUrl, repository, pullNumber, token, fetchImpl });
  const files = await fetchChangedFiles({ apiUrl, repository, pullNumber, token, fetchImpl });
  const protectedPaths = setProtectedPaths(files);

  let labels = [];
  let reviews = [];
  if (protectedPaths.length > 0) {
    labels = await fetchLabels({ apiUrl, repository, pullNumber, token, fetchImpl });
    reviews = await fetchReviews({ apiUrl, repository, pullNumber, token, fetchImpl });
  }

  return evaluatePolicy({
    changedFiles: files,
    labels,
    reviews,
    headSha: pullRequest.headSha,
    prAuthor: pullRequest.author,
  });
}

function renderSummary(decision) {
  const lines = ['### AI agent change policy', ''];
  if (decision.protectedPaths.length === 0) {
    lines.push('No protected AI, sandbox, policy, agent or MCP paths changed.');
  } else {
    lines.push(`Protected paths changed: ${decision.protectedPaths.map((path) => `\`${path}\``).join(', ')}`);
    lines.push('');
    lines.push(`- \`${SECURITY_LABEL}\` label: ${decision.hasLabel ? 'present' : 'missing'}`);
    lines.push(`- Approval on current head: ${decision.latestApprovals.length > 0 ? 'yes' : 'no'}`);
    if (decision.staleApprovals > 0) lines.push('- An approval exists on an older commit and does not count.');
    if (decision.changesRequested.length > 0) lines.push('- A reviewer still has changes requested.');
  }
  if (!decision.ok) {
    lines.push('', `**Blocked:** ${decision.reasons.join(', ')}`);
    lines.push('', 'Add the `security-reviewed` label and a human approval on the latest commit.');
  }
  return lines.join('\n') + '\n';
}

function writeStepSummary(text) {
  const file = process.env.GITHUB_STEP_SUMMARY;
  if (!file) return;
  try {
    fs.appendFileSync(file, text);
  } catch {
    // The decision is also printed to stdout; a summary write failure must not
    // turn a block into an allow.
  }
}

async function main() {
  try {
    const decision = await run();
    const summary = renderSummary(decision);
    process.stdout.write(summary);
    writeStepSummary(summary);
    if (!decision.ok) process.exitCode = 1;
  } catch (error) {
    const summary = `### AI agent change policy\n\n**Failed closed:** ${error.message}\n`;
    process.stderr.write(summary);
    writeStepSummary(summary);
    process.exitCode = 1;
  }
}

if (require.main === module) main();

module.exports = {
  PROTECTED_PATTERNS,
  SECURITY_LABEL,
  evaluatePolicy,
  fetchChangedFiles,
  fetchLabels,
  fetchPullRequest,
  fetchReviews,
  isProtectedPath,
  latestDecisiveReviews,
  normalizePath,
  parseNextLink,
  renderSummary,
  run,
  setProtectedPaths,
};
