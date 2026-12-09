const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomBytes } = require('node:crypto');
const { spawnSync } = require('node:child_process');

const components = { backend: 'back', frontend: 'front' };
const digest = /^sha256:[0-9a-f]{64}$/;
const shaPattern = /^[0-9a-f]{40}$/;

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { encoding: 'utf8', ...options });
  if (result.status !== 0) throw new Error(command + ' ' + args[0] + ' failed (exit ' + (result.status ?? 'unavailable') + ').');
  return result.stdout;
}

function coordinates(component, env = process.env) {
  const { GITHUB_SHA: sha, GITHUB_REPOSITORY: repo } = env;
  if (!Object.hasOwn(components, component) || !shaPattern.test(sha ?? '') ||
      !/^[a-z\d_.-]+\/[a-z\d_.-]+$/i.test(repo ?? '')) throw new Error('Invalid delivery coordinates.');
  return { component, sha, image: 'uninet-' + component + ':' + sha, source: 'https://github.com/' + repo };
}

function trackedContext(component, output, env = process.env) {
  const { sha } = coordinates(component, env);
  const directory = components[component];
  const tree = sha + ':' + directory;
  const entries = run('git', ['ls-tree', '-rz', tree]).split('\0').filter(Boolean);
  const paths = [];
  for (const entry of entries) {
    const tab = entry.indexOf('\t');
    const file = entry.slice(tab + 1);
    if (!/^100(?:644|755) blob /.test(entry)) throw new Error('Build context contains a symlink or submodule.');
    // The tracked dotenv template is documentation and is never sent to Docker.
    if (file === '.env.example') continue;
    if (/(^|\/)(?:\.env(?:[./]|$)|node_modules\/|dist\/|coverage\/|security-reports\/|\.vault-runtime\/|\.git\/)|\.(?:key|pem|pfx|p12|pkcs12)$/i.test(file)) {
      throw new Error('A tracked file is prohibited in the production build context.');
    }
    paths.push(file);
  }
  if (!paths.includes('Dockerfile')) throw new Error('BLOCKED: teammate production Dockerfile is unavailable for ' + component + '.');
  const keyCheck = spawnSync('git', ['grep', '-lE', '-e', '-----BEGIN [A-Z ]*PRIVATE KEY-----', sha, '--',
    ...paths.map((file) => directory + '/' + file)]);
  if (keyCheck.status !== 1) throw new Error('Build context private-key validation failed.');
  // Use Git objects from the exact commit, never local or generated working-tree files.
  run('git', ['archive', '--format=tar', '--output=' + output, tree, '--', ...paths]);
}

function inspect(image) {
  return JSON.parse(run('docker', ['image', 'inspect', image]))[0];
}

function assertImage({ image, sha, source }, imageId) {
  const actual = inspect(image);
  if (!digest.test(imageId) || actual.Id !== imageId ||
      actual.Config?.Labels?.['org.opencontainers.image.source'] !== source ||
      actual.Config?.Labels?.['org.opencontainers.image.revision'] !== sha) {
    throw new Error('Loaded image does not match the validated image identity.');
  }
}

function configId(archive) {
  const entries = JSON.parse(run('tar', ['-xOf', archive, 'manifest.json']));
  if (entries.length !== 1 || !/^(?:blobs\/sha256\/)?[0-9a-f]{64}(?:\.json)?$/.test(entries[0].Config)) {
    throw new Error('Expected a single-image Docker archive with a valid config entry.');
  }
  const config = run('tar', ['-xOf', archive, entries[0].Config], { encoding: null });
  return 'sha256:' + createHash('sha256').update(config).digest('hex');
}

async function checksum(file) {
  const hash = createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

async function seal(component, folder, reportPath) {
  const expected = coordinates(component);
  const report = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
  const archive = path.join(folder, 'image.tar');
  const configDigest = configId(archive);
  if (!canSeal(report, component, configDigest)) {
    throw new Error('A passing Trivy report for the exact archive is required.');
  }
  run('docker', ['image', 'load', '--input', archive]);
  const imageId = inspect(expected.image).Id;
  assertImage(expected, imageId);
  fs.writeFileSync(path.join(folder, 'image.json'), JSON.stringify({
    ...expected, imageId, configDigest, archiveSha256: await checksum(archive),
  }, null, 2));
}

function canSeal(report, component, configDigest) {
  return report?.id === 'trivy-' + component && report.gate === 'Passed' &&
    ['PASS', 'WARNING'].includes(report.state) && digest.test(configDigest) &&
    report.imageId === configDigest;
}

async function load(root) {
  const images = {};
  for (const component of Object.keys(components)) {
    const expected = coordinates(component);
    const folder = path.join(root, 'delivery-image-' + process.env.GITHUB_RUN_ATTEMPT + '-' + component);
    const tracked = JSON.parse(fs.readFileSync(path.join(folder, 'image.json'), 'utf8'));
    const archive = path.join(folder, 'image.tar');
    if (Object.entries(expected).some(([key, value]) => tracked[key] !== value) ||
        !digest.test(tracked.imageId) ||
        await checksum(archive) !== tracked.archiveSha256 || configId(archive) !== tracked.configDigest) {
      throw new Error('Archive identity verification failed for ' + component + '.');
    }
    run('docker', ['image', 'load', '--input', archive]);
    assertImage(expected, tracked.imageId);
    images[component] = tracked;
  }
  return images;
}

async function smoke(folder) {
  const images = await load(folder);
  const project = 'uninet-delivery-' + randomBytes(6).toString('hex');
  const env = {
    ...process.env,
    COMPOSE_DISABLE_ENV_FILE: '1',
    BACKEND_IMAGE: images.backend.image,
    FRONTEND_IMAGE: images.frontend.image,
    SECRET_KEY: randomBytes(32).toString('hex'),
  };
  const compose = (files, args) => run('docker', [
    'compose', '-p', project, ...files.flatMap((file) => ['-f', file]), ...args,
  ], { env });
  const local = ['compose.yaml', 'compose.delivery.yaml'];
  compose(['compose.yaml', 'docker-compose.vault.yml', 'compose.production.yaml', 'compose.delivery.yaml'], ['config', '--quiet']);
  try {
    compose(local, ['pull', 'mongo']);
    compose(local, ['up', '-d', '--no-build', '--pull', 'never', '--wait', '--wait-timeout', '120', 'api', 'web']);
    for (const [component, service] of Object.entries({ backend: 'api', frontend: 'web' })) {
      const container = compose(local, ['ps', '-q', service]).trim();
      const actual = run('docker', ['inspect', '--format', '{{.Image}}', container]).trim();
      if (actual !== images[component].imageId) throw new Error('Smoke test started a different image for ' + service + '.');
    }
    compose(local, ['exec', '-T', 'api', 'node', '-e', `
      const assert = require('node:assert/strict');
      Promise.all([
        fetch('http://127.0.0.1:5001/readyz').then(r => assert.equal(r.status, 200)),
        fetch('http://web:8080/').then(r => assert.equal(r.status, 200)),
        fetch('http://web:8080/api/users/me').then(r => assert.equal(r.status, 401)),
      ]).catch(() => { process.exitCode = 1; });
    `]);
    console.log('Scanned API and web image IDs, MongoDB readiness, frontend and API proxy verified.');
  } finally {
    compose(local, ['down', '--volumes']);
  }
}

async function publish(folder, output) {
  // Validate both local images before any push. No build path exists in this job.
  const images = await load(folder);
  const release = { commit: process.env.GITHUB_SHA, validation: 'passed', images: {} };
  for (const [component, tracked] of Object.entries(images)) {
    const tag = 'ghcr.io/' + process.env.GITHUB_REPOSITORY.toLowerCase() + '/' + component + ':' + tracked.sha;
    run('docker', ['image', 'tag', tracked.image, tag]);
    const result = run('docker', ['image', 'push', tag]);
    const pushed = result.match(/digest:\s+(sha256:[0-9a-f]{64})\s+size:/)?.[1];
    if (!pushed) throw new Error('Registry did not return a manifest digest.');
    const reference = tag.split(':')[0] + '@' + pushed;
    const manifest = JSON.parse(run('docker', ['buildx', 'imagetools', 'inspect', reference, '--raw']));
    if (manifest.config?.digest !== tracked.configDigest) throw new Error('Registry config digest differs from the validated image ID.');
    release.images[component] = { reference, tag, imageId: tracked.imageId, configDigest: tracked.configDigest };
  }
  fs.mkdirSync(output, { recursive: true });
  fs.writeFileSync(path.join(output, 'release.json'), JSON.stringify(release, null, 2) + '\n');
  fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, [
    '## Published container release', 'Source commit: ' + release.commit, '',
    ...Object.entries(release.images).map(([component, image]) => '- ' + component + ': ' + image.reference),
    '', 'Required checks passed. Deployment consumes release.json from the release artifact.', '',
  ].join('\n'));
}

async function main([command, ...args]) {
  if (command === 'context') trackedContext(...args);
  else if (command === 'config-id') console.log(configId(...args));
  else if (command === 'seal') await seal(...args);
  else if (command === 'load') console.log(JSON.stringify(await load(...args)));
  else if (command === 'smoke') await smoke(...args);
  else if (command === 'publish') await publish(...args);
  else throw new Error('Expected context, config-id, seal, load, smoke or publish.');
}

if (require.main === module) main(process.argv.slice(2)).catch((error) => {
  console.error(error instanceof SyntaxError ? 'Invalid delivery artifact or registry response.' : error.message);
  process.exitCode = 1;
});
module.exports = { coordinates, trackedContext, canSeal };
