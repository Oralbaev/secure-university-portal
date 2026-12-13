const assert = require('node:assert/strict');
const test = require('node:test');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { isMissingAccessor, issue } = require('./setup.cjs');

const accessor = 'synthetic-test-accessor';

const missingError =
  `* failed to find accessor entry for secret_id_accessor: "${accessor}"`;
const destroyPath = 'auth/approle/role/backend/secret-id-accessor/destroy';
const stderr = [
  `Error writing data to ${destroyPath}: Error making API request.`,
  '',
  `URL: PUT https://vault:8200/v1/${destroyPath}`,
  'Code: 500. Errors:',
  '',
  '* 1 error occurred:',
  '\t' + missingError,
  '',
].join('\n');

test('accepts an already absent accessor', () => {
  assert.equal(isMissingAccessor({ status: 2, stderr }, accessor), true);
  assert.equal(isMissingAccessor({ status: 2, stderr: stderr.replaceAll('\n', '\r\n') }, accessor), true);
});

test('rejects permission denied', () => {
  assert.equal(isMissingAccessor({
    status: 2,
    stderr: stderr.replace(missingError, '* permission denied')
  }, accessor), false);
});

test('rejects connection errors', () => {
  assert.equal(isMissingAccessor({
    status: 2,
    stderr: 'connection refused'
  }, accessor), false);
});

test('rejects errors for another accessor', () => {
  assert.equal(isMissingAccessor({
    status: 2,
    stderr
  }, 'another-accessor'), false);
});

test('rejects multiple errors', () => {
  for (const output of [stderr + '* internal error', stderr + 'connection reset', missingError,
    stderr.replace('500', '403'), stderr.replace('1 error', '2 errors')]) {
    assert.equal(isMissingAccessor({ status: 2, stderr: output }, accessor), false);
  }
});

test('rejects process execution failures', () => {
  assert.equal(isMissingAccessor({
    status: 2,
    error: new Error('timeout'),
    stderr
  }, accessor), false);
});

test('does not classify successful commands as errors', () => {
  assert.equal(isMissingAccessor({
    status: 0,
    stderr
  }, accessor), false);
});

// Exercise the real file updates in temporary volumes, without Docker or Vault.
for (const interruption of ['install', 'revoke', 'finalize']) {
  test('resumes rotation after a failure during ' + interruption, (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'approle-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    fs.mkdirSync(path.join(root, 'approle'));
    fs.mkdirSync(path.join(root, 'operator'));
    const current = path.join(root, 'operator/backend-accessor');
    fs.writeFileSync(current, accessor + '\n');
    const shell = process.env.UNINET_TEST_BASH || (process.platform === 'win32'
      ? path.join(process.env.ProgramFiles, 'Git/bin/bash.exe') : 'sh');
    let first = true;
    let issued = 0;
    let revoked = false;

    function store(script, input) {
      script = script.replaceAll('/approle/', './approle/').replaceAll('/operator/', './operator/');
      if (first && interruption === 'install') {
        script = script.replace('mv "$file.next"', 'test "$file" != ./approle/secret-id; mv "$file.next"');
      }
      if (first && interruption === 'finalize' && revoked) return { status: 1 };
      return spawnSync(shell, ['-ec', 'chown() { :; }\n' + script], {
        cwd: root, input, encoding: 'utf8', timeout: 5000,
      });
    }

    function run(args, input) {
      if (args[0] === 'read') return { status: 0, stdout: 'test-role' };
      if (args.includes('-f')) {
        issued++;
        const data = { secret_id: 'synthetic', secret_id_accessor: 'next-accessor' };
        return { status: 0, stdout: JSON.stringify({ data }) };
      }
      assert.deepEqual(args, ['write', destroyPath, 'secret_id_accessor=-']);
      assert.equal(input, accessor);
      assert.equal(fs.readFileSync(path.join(root, 'approle/secret-id'), 'utf8'), 'synthetic\n');
      if (first && interruption === 'revoke') return { status: 2, stderr: '* permission denied' };
      if (revoked) return { status: 2, stderr };
      revoked = true;
      return { status: 0, stdout: '' };
    }

    assert.throws(() => issue({ run, store }), /failed \(exit/);
    assert.equal(fs.readFileSync(current, 'utf8').trim(), accessor);
    assert.equal(fs.existsSync(current + '.pending'), true);
    assert.equal(revoked, interruption === 'finalize');
    first = false;
    issue({ run, store });
    assert.equal(issued, 1);
    assert.equal(revoked, true);
    assert.equal(fs.readFileSync(current, 'utf8').trim(), 'next-accessor');
    assert.equal(fs.existsSync(current + '.pending'), false);
  });
}
