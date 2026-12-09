const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const { randomBytes } = require('node:crypto')
const { mkdtempSync, rmSync, utimesSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const test = require('node:test')

const readVaultSecrets = require('../config/vault-secrets')
const vaultReady = require('../helpers/observability/vault-readiness')
const configPath = require.resolve('../config')

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'portal-vault-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return { dir, file: join(dir, 'secrets.json') }
}

test('Vault JSON preserves structured secret values', (t) => {
  const { file } = fixture(t)
  const signingKey = randomBytes(32).toString('hex') + '"\n'
  const mongoUrl = 'mongodb://fixture:' + randomBytes(16).toString('hex') + '@localhost:27017/synthetic'
  writeFileSync(file, JSON.stringify({ SECRET_KEY: signingKey, MONGO_DB_URL: mongoUrl }), { mode: 0o600 })
  const loaded = readVaultSecrets(file)
  assert.equal(loaded.SECRET_KEY, signingKey)
  assert.equal(loaded.MONGO_DB_URL, mongoUrl)
})

test('missing, malformed and invalid Vault secrets fail safely', (t) => {
  const { file } = fixture(t)
  assert.throws(() => readVaultSecrets(file), /requires a readable JSON secret file/)
  writeFileSync(file, '{ malformed fixture')
  assert.throws(() => readVaultSecrets(file), /requires a readable JSON secret file/)
  writeFileSync(file, JSON.stringify({}))
  assert.throws(() => readVaultSecrets(file), /Vault SECRET_KEY/)
  writeFileSync(file, JSON.stringify({
    SECRET_KEY: randomBytes(32).toString('hex'),
    MONGO_DB_URL: 'invalid-synthetic-uri'
  }))
  assert.throws(() => readVaultSecrets(file), /Vault MONGO_DB_URL must be a valid MongoDB connection URI/)
  writeFileSync(file, JSON.stringify({
    SECRET_KEY: randomBytes(32).toString('hex'),
    MONGO_DB_URL: 'mongodb://localhost:27017/synthetic'
  }))
  assert.throws(() => readVaultSecrets(file), /with credentials/)
})

test('a missing, stale or future Vault Agent heartbeat fails closed', (t) => {
  const { file } = fixture(t)
  assert.equal(vaultReady(), true)
  assert.equal(vaultReady(file), false)
  writeFileSync(file, '')
  assert.equal(vaultReady(file), true)
  for (const offset of [-30_000, 30_000]) {
    const time = new Date(Date.now() + offset)
    utimesSync(file, time, time)
    assert.equal(vaultReady(file), false)
  }
})

test('environment mode remains compatible and Vault mode never falls back', (t) => {
  const { dir, file } = fixture(t)
  const env = {
    ...process.env,
    NODE_ENV: 'development',
    SECRETS_PROVIDER: 'env',
    SECRET_KEY: randomBytes(32).toString('hex'),
    MONGO_DB_URL: 'mongodb://127.0.0.1:27017/synthetic',
    VAULT_SECRETS_FILE: file
  }
  const script = 'const config = require(process.argv[1]); process.exit(config.SECRET_KEY === process.env.SECRET_KEY ? 0 : 1)'
  assert.equal(spawnSync(process.execPath, ['-e', script, configPath], { cwd: dir, env }).status, 0)
  const vault = spawnSync(process.execPath, ['-e', script, configPath], {
    cwd: dir, env: { ...env, SECRETS_PROVIDER: 'vault' }, encoding: 'utf8'
  })
  assert.equal(vault.status, 1)
  assert.match(vault.stderr, /Vault mode requires/)
  assert.doesNotMatch(vault.stderr, new RegExp(env.SECRET_KEY))
})
