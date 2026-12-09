const assert = require('node:assert/strict')
const { randomBytes } = require('node:crypto')
const test = require('node:test')
const mongoose = require('mongoose')
const { Users } = require('../models')
const { verifyPassword } = require('../helpers/utils/password')
const seedStudent = require('../scripts/seed-student')

const config = { NODE_ENV: 'development' }

test('the student seed rejects a missing or empty password before connecting', async (t) => {
  const connect = t.mock.method(mongoose, 'connect', async () => {})
  for (const env of [{}, { SEED_STUDENT_PASSWORD: '' }]) {
    await assert.rejects(seedStudent(config, env), /Set SEED_STUDENT_PASSWORD/)
  }
  assert.equal(connect.mock.callCount(), 0)
})

test('the student seed rejects a short password without exposing it', async (t) => {
  const connect = t.mock.method(mongoose, 'connect', async () => {})
  const value = randomBytes(4).toString('hex')
  await assert.rejects(seedStudent(config, { SEED_STUDENT_PASSWORD: value }), (error) => {
    assert.match(error.message, /10 and 128 characters/)
    assert.equal(error.message.includes(value), false)
    return true
  })
  assert.equal(connect.mock.callCount(), 0)
})

test('the student seed hashes the configured password without logging it', async (t) => {
  t.mock.method(mongoose, 'connect', async () => {})
  t.mock.method(Users, 'findOne', async () => null)
  const create = t.mock.method(Users, 'create', async () => {})
  const log = t.mock.method(console, 'log', () => {})
  const value = randomBytes(16).toString('hex')
  await seedStudent(config, { SEED_STUDENT_PASSWORD: value })
  const [{ arguments: [user] }] = create.mock.calls
  assert.equal(await verifyPassword(value, user.passwordHash), true)
  assert.equal(log.mock.calls.some(({ arguments: args }) => args.join(' ').includes(value)), false)
})
