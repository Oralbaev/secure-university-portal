const { spawnSync } = require('node:child_process');
const {
  admin, apiPath, authenticated, checked, compose, demo, demoOnly, files, secretPath, unseal, vault,
} = require('./setup.cjs');

const checks = [
  'Vault initialized', 'Vault unsealed', 'Persistent Raft configured', 'TLS hostname and CA verification',
  'Shamir threshold is 2 of 3', 'KV v2 and secret version metadata', 'AppRole authentication and scoped token',
  'Own secret readable', 'Unrelated secret read denied', 'Writes and deletes denied', 'Vault audit logging',
  'Protected Agent rendering', 'Backend starts and serves existing API', 'Backend rejects missing secret file',
  'Persistence across restart and manual unseal',
];
const results = new Map();
function record(name, outcome, reason = '') {
  results.set(name, outcome);
  console.log(outcome + '  ' + name + (reason ? ' · ' + reason : ''));
}
function check(name, action) {
  try {
    const passed = Boolean(action());
    record(name, passed ? 'PASS' : 'FAIL');
    return passed;
  } catch {
    record(name, 'FAIL');
    return false;
  }
}
function done(reason) {
  for (const name of checks) if (!results.has(name)) record(name, 'BLOCKED', reason);
  if ([...results.values()].includes('FAIL')) process.exitCode = 1;
  else if ([...results.values()].includes('BLOCKED')) process.exitCode = 2;
}

const field = (result) => JSON.parse(result.stdout);
const denied = (result) => result.status !== 0 && /code:\s*403|permission denied/i.test(result.stderr);
const metadata = () => JSON.parse(admin(['kv', 'metadata', 'get', '-format=json', secretPath])).data;
const snapshot = () => JSON.stringify(JSON.parse(admin(['kv', 'get', '-format=json', secretPath])).data);

function verifyBackend() {
  return compose(['exec', '-T', 'backend', 'node', 'check-backend.cjs']).status === 0;
}

function verifyRestart() {
  demoOnly();
  const before = snapshot();
  checked('Stop synthetic backend and Agent', compose(['stop', 'backend', 'vault-agent']));
  checked('Restart Vault', compose(['restart', 'vault']));
  let sealed;
  for (let attempt = 0; attempt < 20; attempt++) {
    const result = vault(['status', '-format=json']);
    if (result.status === 2) {
      sealed = field(result);
      break;
    }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500);
  }
  if (!sealed?.initialized || !sealed.sealed) return false;
  // Each invocation submits one share. The server itself stays sealed after a restart.
  unseal(1);
  if (vault(['status']).status !== 2) return false;
  unseal(2);
  if (snapshot() !== before || vault(['status']).status !== 0) return false;
  checked('Restart demo clients', compose(['up', '-d', '--wait', '--wait-timeout', '90', 'backend']));
  return verifyBackend();
}

function main() {
  if (spawnSync('docker', ['info', '--format', '{{.ServerVersion}}']).status !== 0) {
    return done('Docker daemon unavailable');
  }
  const result = vault(['status', '-format=json']);
  if (![0, 2].includes(result.status)) return done('Vault service unavailable over TLS');
  const state = field(result);
  check(checks[0], () => state.initialized);
  check(checks[1], () => state.initialized && !state.sealed);
  check(checks[2], () => state.storage_type === 'raft');
  check(checks[3], () => {
    const wrongHost = compose(['exec', '-T', '-e', 'VAULT_ADDR=https://127.0.0.1:8200', 'vault', 'vault', 'status']);
    return wrongHost.status !== 0 && /x509/.test(wrongHost.stderr);
  });
  check(checks[4], () => state.type === 'shamir' && state.n === 3 && state.t === 2);
  if (state.sealed || !state.initialized) return done('Vault must be initialized and unsealed');

  check(checks[5], () => {
    const mounts = JSON.parse(admin(['secrets', 'list', '-format=json']));
    return mounts['secret/']?.options?.version === '2' && metadata().current_version >= 1;
  });

  let token;
  check(checks[6], () => {
    const role = checked('Read Role ID', files('cat /approle/role-id'));
    const secret = checked('Read Secret ID', files('cat /approle/secret-id'));
    const login = vault(['write', '-format=json', 'auth/approle/login', '-'], JSON.stringify({ role_id: role, secret_id: secret }));
    if (login.status !== 0) return false;
    const auth = field(login).auth;
    token = auth.client_token;
    return auth.renewable && auth.lease_duration > 0 && auth.lease_duration <= 900 &&
      auth.policies.length === 1 && auth.policies.includes('university-backend') &&
      authenticated(token, ['write', 'auth/token/renew-self', 'increment=10m']).status === 0;
  });

  if (token) {
    const canRead = check(checks[7], () => authenticated(token, ['read', apiPath]).status === 0);
    check(checks[8], () => denied(authenticated(token, ['read', 'secret/data/university-portal/unrelated'])));
    if (canRead) check(checks[9], () => {
      const capabilities = JSON.parse(admin(['write', '-format=json', 'sys/capabilities', '-'], JSON.stringify({
        token, paths: [apiPath, 'sys/policies/acl', 'auth/token/create'],
      }))).data;
      // CAS 0 cannot overwrite an existing key, even if the policy is misconfigured.
      const casAttempt = authenticated(token, ['write', apiPath, '-'], '{"options":{"cas":0},"data":{"verification":true}}');
      const deleteAttempt = authenticated(token, ['write', 'secret/delete/university-portal/backend', '-'], '{"versions":[2147483647]}');
      return capabilities[apiPath]?.join() === 'read' && capabilities['sys/policies/acl']?.join() === 'deny' &&
        capabilities['auth/token/create']?.join() === 'deny' && denied(casAttempt) && denied(deleteAttempt);
    });
  }

  check(checks[10], () => {
    const device = JSON.parse(admin(['audit', 'list', '-format=json']))['file/'];
    const entries = checked('Read audit evidence privately', files('tail -n 100 /vault/audit/audit.jsonl'));
    return device.type === 'file' && entries.split('\n').some((entry) =>
      JSON.parse(entry).request?.path === apiPath);
  });
  check(checks[11], () => {
    const permissions = checked('Inspect rendered file permissions', compose([
      'exec', '-T', 'vault-agent', 'stat', '-c', '%a %u %g', '/run/vault/backend.json',
    ]));
    const filesystem = checked('Inspect rendered filesystem', compose([
      'exec', '-T', 'vault-agent', 'stat', '-f', '-c', '%T', '/run/vault/backend.json',
    ]));
    return permissions === '440 100 1000' && filesystem === 'tmpfs';
  });
  if (demo) {
    demoOnly();
    check(checks[12], () => {
      const id = checked('Find backend container', compose(['ps', '-q', 'backend']));
      if (!id) return false;
      const mounts = spawnSync('docker', ['inspect', '--format', '{{json .Mounts}}', id], { encoding: 'utf8' });
      const paths = field(mounts);
      return paths.some((mount) => mount.Destination === '/run/vault' && !mount.RW) &&
        paths.every((mount) => !['/operator', '/approle', '/tls'].includes(mount.Destination)) && verifyBackend();
    });
    check(checks[13], () => {
      const missing = compose(['exec', '-T', '-e', 'VAULT_SECRETS_FILE=/run/vault/missing.json',
        'backend', 'node', 'index.js']);
      return missing.status === 1 && /Vault mode requires a readable JSON secret file/.test(missing.stderr);
    });
    if (process.argv.includes('--restart-demo')) check(checks[14], verifyRestart);
  }

  done(token ? 'Requires an active demo and explicit restart flag where applicable' : 'AppRole credentials unavailable');
}

try {
  main();
} catch {
  done('Verification could not safely continue');
}
