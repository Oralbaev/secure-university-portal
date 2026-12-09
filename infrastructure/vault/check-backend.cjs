// Mounted only by the isolated demo Compose file.
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { existsSync, statSync } = require('node:fs');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const config = require('./config');
const { Users } = require('./models');
const { hashPassword } = require('./helpers/utils/password');

function requestBackend(path, options) {
  // This demo uses only the mock account over container-local loopback.
  // Reject redirects so the request can never leave the container.
  return fetch('http://127.0.0.1:5001' + path, { ...options, redirect: 'error' }); // nosemgrep: typescript.react.security.react-insecure-request.react-insecure-request
}

async function verifyBackend() {
  assert.equal(config.SECRETS_PROVIDER, 'vault');
  assert.equal(process.env.SECRET_KEY, undefined);
  assert.equal(process.env.MONGO_DB_URL, undefined);
  assert.equal(existsSync('/approle'), false);
  assert.equal(statSync('/run/vault/backend.json').mode & 0o777, 0o440);
  assert.equal((await requestBackend('/healthz')).status, 200);
  assert.equal((await requestBackend('/readyz')).status, 200);
  assert.equal((await requestBackend('/api/users/me')).status, 401);
  const username = 'vault-check-' + randomBytes(8).toString('hex');
  const password = randomBytes(16).toString('hex');

  try {
    await mongoose.connect(config.MONGO_DB_URL, { serverSelectionTimeoutMS: 5000 });
    assert.equal(mongoose.connection.db.databaseName, 'uninet_demo');
    await Users.create({ username, passwordHash: await hashPassword(password) });
    const login = await requestBackend('/api/users/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    assert.equal(login.status, 200);
    const { token } = await login.json();
    jwt.verify(token, config.SECRET_KEY);
    const me = await requestBackend('/api/users/me', { headers: { Authorization: 'Bearer ' + token } });
    assert.equal(me.status, 200);
    assert.equal((await me.json()).user.username, username);
  } finally {
    if (mongoose.connection.readyState === 1) await Users.deleteOne({ username });
    await mongoose.disconnect();
  }
}

verifyBackend().catch(() => {
  // HTTP error bodies and driver messages can contain sensitive details.
  console.error('Backend configuration or synthetic API check failed.');
  process.exitCode = 1;
});
