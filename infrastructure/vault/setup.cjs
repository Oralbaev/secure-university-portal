const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { randomBytes } = require('node:crypto');

const root = path.resolve(__dirname, '../..');
const demo = process.env.VAULT_DEMO === '1';
const production = process.env.VAULT_STACK === 'production';
const project = process.env.COMPOSE_PROJECT_NAME ?? (production ? 'uninet' : 'uninet-vault');
const secretPath = 'secret/university-portal/backend';
const apiPath = 'secret/data/university-portal/backend';
const env = { ...process.env, COMPOSE_DISABLE_ENV_FILE: '1' };
let operatorMaterial;

function compose(args, input = '') {
  const files = ['-f', 'docker-compose.vault.yml'];
  if (production) {
    files.unshift('-f', 'compose.yaml');
    files.push('-f', 'compose.production.yaml');
  } else if (demo) {
    files.push('-f', 'infrastructure/vault/compose.demo.yml');
  }
  return spawnSync('docker', ['compose', '-p', project, ...files, ...args], {
    cwd: root, env, input, encoding: 'utf8', timeout: 120_000,
  });
}

function checked(label, result) {
  if (result.status !== 0) throw new Error(label + ' failed (exit ' + (result.status ?? 'unavailable') + ').');
  return result.stdout.trim();
}

function vault(args, input) {
  return compose(['exec', '-T', 'vault', 'vault', ...args], input);
}

function files(script, input) {
  return compose(['run', '--rm', '--no-deps', '-T', 'vault-files', '-ec', script], input);
}

function authenticated(token, args, input = '') {
  const shell = 'IFS= read -r VAULT_TOKEN; export VAULT_TOKEN; exec vault "$@"';
  return compose(['exec', '-T', 'vault', 'sh', '-ec', shell, 'vault', ...args], token + '\n' + input);
}

function operator() {
  operatorMaterial ??= JSON.parse(checked('Read protected operator material', files('cat /operator/init.json')));
  return operatorMaterial;
}

function adminResult(args, input) {
  if (production && !demo) {
    const tokenFile = process.env.VAULT_OPERATOR_TOKEN_FILE;
    if (!tokenFile) {
      throw new Error('Set VAULT_OPERATOR_TOKEN_FILE to the protected operator token file.');
    }

    let token;

    try {
      token = fs.readFileSync(tokenFile, 'utf8').trim();
    } catch {
      throw new Error('Could not read the protected operator token file.');
    }

    if (!token || /\s/.test(token)) {
      throw new Error('Invalid operator token file.');
    }

    return authenticated(token, args, input);
  }

  return authenticated(operator().root_token, args, input);
}

function admin(args, input) {
  return checked('Vault ' + args[0], adminResult(args, input));
}

function demoOnly() {
  if (!demo || !project.startsWith('uninet-vault-demo-')) {
    throw new Error('Demo commands require VAULT_DEMO=1 and a project named uninet-vault-demo-…');
  }
}

function init() {
  if (production) demoOnly();
  const status = vault(['operator', 'init', '-status']);
  if (status.status === 0) throw new Error('Vault is already initialized. Existing data was left in place.');
  if (status.status !== 2) throw new Error('Unable to check Vault initialization over TLS.');

  // Redirect inside the operator container. Initialization never writes to the console.
  const script = 'test ! -e /operator/init.json; umask 077; set -C; ' +
    'vault operator init -key-shares=3 -key-threshold=2 -format=json > /operator/init.json';
  checked('Initialize Vault', compose(['run', '--rm', '--no-deps', '-T', 'vault-admin', '-ec', script]));
}

function unseal(index) {
  if (production) demoOnly();
  if (![1, 2, 3].includes(index)) throw new Error('Specify a share number from 1 through 3.');
  const share = operator().unseal_keys_b64[index - 1];
  checked('Submit one unseal share', vault(['write', '-format=json', 'sys/unseal', 'key=-'], share));
  const status = vault(['status', '-format=json']);
  if (![0, 2].includes(status.status)) throw new Error('Unable to verify seal status.');
  const { sealed } = JSON.parse(status.stdout);
  console.log(sealed ? 'Share accepted. Vault remains sealed.' : 'Vault is unsealed.');
}

function configure() {
  const audits = JSON.parse(admin(['audit', 'list', '-format=json']));
  if (!audits['file/']) admin(['audit', 'enable', 'file', 'file_path=/vault/audit/audit.jsonl', 'mode=0600']);
  else if (audits['file/'].options?.file_path !== '/vault/audit/audit.jsonl') {
    throw new Error('The audit mount uses a different destination.');
  }

  const mounts = JSON.parse(admin(['secrets', 'list', '-format=json']));
  if (!mounts['secret/']) admin(['secrets', 'enable', '-path=secret', 'kv-v2']);
  else if (mounts['secret/'].type !== 'kv' || mounts['secret/'].options?.version !== '2') {
    throw new Error('The existing secret mount is not KV v2.');
  }

  const auth = JSON.parse(admin(['auth', 'list', '-format=json']));
  if (!auth['approle/']) admin(['auth', 'enable', 'approle']);
  else if (auth['approle/'].type !== 'approle') throw new Error('The approle mount has a different type.');
  admin(['policy', 'write', 'university-backend', '-'], fs.readFileSync(path.join(__dirname, 'backend-policy.hcl'), 'utf8'));
  admin(['write', 'auth/approle/role/backend', 'bind_secret_id=true', 'token_policies=university-backend',
    'token_no_default_policy=true', 'token_type=service', 'token_ttl=15m', 'token_max_ttl=1h',
    'token_explicit_max_ttl=1h', 'secret_id_ttl=24h', 'secret_id_num_uses=0']);
}

const destroyPath = 'auth/approle/role/backend/secret-id-accessor/destroy';

function isMissingAccessor(result, accessor) {
  if (result.status !== 2 || result.error || result.signal || !accessor) return false;

  const lines = String(result.stderr ?? '').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  return lines.length === 5 &&
    lines[0] === 'Error writing data to ' + destroyPath + ': Error making API request.' &&
    lines[1].startsWith('URL: PUT ') && lines[1].endsWith('/v1/' + destroyPath) &&
    lines[2] === 'Code: 500. Errors:' &&
    lines[3] === '* 1 error occurred:' &&
    lines[4] === '* failed to find accessor entry for secret_id_accessor: ' + JSON.stringify(accessor);
}

function issue({ run = adminResult, store = files } = {}) {
  const pending = checked('Check pending rotation', store(
    'if [ -f /operator/backend-accessor.pending ]; then echo pending; fi'
  ));

  if (!pending) {
    const role = checked('Read Role ID', run(['read', '-field=role_id', 'auth/approle/role/backend/role-id']));
    const issued = JSON.parse(checked('Issue Secret ID', run([
      'write', '-format=json', '-f', 'auth/approle/role/backend/secret-id'
    ]))).data;
    const values = [role, issued?.secret_id, issued?.secret_id_accessor];
    if (!values.every(value => typeof value === 'string' && value && !/\s/.test(value))) {
      throw new Error('Invalid AppRole credentials received.');
    }

    // Publish the pending marker only once both protected files are ready.
    const prepare = [
      'umask 077',
      'IFS= read -r role; IFS= read -r secret; IFS= read -r accessor',
      'printf "%s\\n" "$role" > /approle/role-id.next',
      'printf "%s\\n" "$secret" > /approle/secret-id.next',
      'chown 100:1000 /approle/role-id.next /approle/secret-id.next',
      'chmod 0400 /approle/role-id.next /approle/secret-id.next',
      'printf "%s\\n" "$accessor" > /operator/backend-accessor.next',
      'mv /operator/backend-accessor.next /operator/backend-accessor.pending',
    ].join('\n');
    checked('Prepare protected AppRole credentials', store(prepare, values.join('\n') + '\n'));
  }

  // Resume either rename and keep the old accessor until revocation is confirmed.
  const install = [
    'test -s /operator/backend-accessor.pending',
    'for file in /approle/role-id /approle/secret-id; do',
    '  if [ -f "$file.next" ]; then mv "$file.next" "$file"; fi',
    '  test -s "$file"',
    'done',
    'if [ -f /operator/backend-accessor ]; then test -s /operator/backend-accessor; cat /operator/backend-accessor; fi',
  ].join('\n');
  const previous = checked('Install protected AppRole credentials', store(install));
  if (previous) {
    const result = run(['write', destroyPath, 'secret_id_accessor=-'], previous);
    if (!isMissingAccessor(result, previous)) checked('Revoke previous Secret ID', result);
  }
  checked('Complete AppRole rotation', store('mv /operator/backend-accessor.pending /operator/backend-accessor'));
}

function put(payload) {
  const keys = ['SECRET_KEY', 'MONGO_DB_URL', 'ADMIN_PASSWORD', 'TELEGRAM_BOT_TOKEN', 'PS_CLOUD_ACCESS_KEY', 'PS_CLOUD_SECRET_KEY'];
  if (!payload || typeof payload.SECRET_KEY !== 'string' || Buffer.byteLength(payload.SECRET_KEY.trim()) < 32 ||
      typeof payload.MONGO_DB_URL !== 'string' || !/^mongodb(?:\+srv)?:\/\//.test(payload.MONGO_DB_URL) ||
      Object.entries(payload).some(([key, value]) => !keys.includes(key) || typeof value !== 'string')) {
    throw new Error('Use a JSON object with a valid SECRET_KEY, MONGO_DB_URL and only supported optional secret fields.');
  }
  admin(['kv', 'put', secretPath, '-'], JSON.stringify(payload));
}

function seedDemo() {
  demoOnly();
  if (production) throw new Error('Use the hardened stack MongoDB bootstrap procedure.');
  const script = [
    'umask 077',
    'test ! -e /demo-auth/admin && test ! -e /demo-auth/backend',
    'IFS= read -r admin && IFS= read -r backend',
    'printf "%s\\n" "$admin" > /demo-auth/admin',
    'printf "%s\\n" "$backend" > /demo-auth/backend',
    'chown 999:999 /demo-auth /demo-auth/admin /demo-auth/backend',
    'chmod 0700 /demo-auth',
  ].join('\n');
  const mongoPassword = randomBytes(24).toString('hex');
  checked('Install synthetic MongoDB credentials', files(script, randomBytes(24).toString('hex') + '\n' + mongoPassword + '\n'));
  put({ SECRET_KEY: randomBytes(32).toString('hex'), MONGO_DB_URL: 'mongodb://portal:' + mongoPassword + '@mongo:27017/uninet_demo' });
}

if (require.main === module) {
  const [command, arg] = process.argv.slice(2);
  try {
    switch (command) {
      case 'tls': checked('Prepare TLS and volume permissions', files('sh /setup-tls.sh')); break;
      case 'init': init(); break;
      case 'unseal': unseal(Number(arg)); break;
      case 'configure': configure(); break;
      case 'issue-approle': issue(); break;
      case 'put': put(JSON.parse(fs.readFileSync(0, 'utf8'))); break;
      case 'seed-demo': seedDemo(); break;
      case 'version-demo': {
        demoOnly();
        const current = JSON.parse(admin(['kv', 'get', '-format=json', secretPath])).data;
        put(current.data);
        break;
      }
      default: throw new Error('Commands: tls, init, unseal <share-number>, configure, issue-approle, put < secrets.json, seed-demo, version-demo.');
    }
    console.log('Completed: ' + command);
  } catch (error) {
    // JSON parse errors may quote input. Never surface raw operator or Vault output.
    console.error(error instanceof SyntaxError ? 'Invalid JSON received. Secret values were withheld.' : error.message);
    process.exitCode = 1;
  }
}

module.exports = { admin, apiPath, authenticated, checked, compose, demo, demoOnly, files, secretPath, unseal, vault, isMissingAccessor, issue };
