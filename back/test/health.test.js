const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const { once } = require('node:events')
const { after, before, test } = require('node:test')

process.env.NODE_ENV = 'test'
// CI has no application .env; passport-jwt requires a signing key at load time.
process.env.SECRET_KEY = crypto.randomBytes(32).toString('hex')

const app = require('../app')

let server
let base

before(async () => {
  server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  base = `http://127.0.0.1:${server.address().port}`
})

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve))
})

test('GET /healthz reports liveness without touching MongoDB', async () => {
  const res = await fetch(`${base}/healthz`)
  assert.equal(res.status, 200)
  assert.deepEqual(await res.json(), { status: 'ok' })
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff')
  assert.ok(res.headers.get('x-request-id'))
})

test('GET /readyz returns 503 while MongoDB is not connected', async () => {
  const res = await fetch(`${base}/readyz`)
  assert.equal(res.status, 503)
  assert.deepEqual(await res.json(), { status: 'unavailable' })
})

test('GET /metrics exposes Prometheus metrics', async () => {
  // Generate one measured request first.
  await fetch(`${base}/healthz`)

  const res = await fetch(`${base}/metrics`)
  assert.equal(res.status, 200)
  assert.match(res.headers.get('content-type'), /text\/plain/)

  const body = await res.text()
  assert.match(body, /uninet_http_requests_total/)
  assert.match(body, /uninet_http_request_duration_seconds_bucket/)
  assert.match(body, /uninet_http_requests_in_flight/)
  assert.match(body, /uninet_auth_failures_total/)
  assert.match(body, /uninet_mongo_up/)
  assert.match(body, /uninet_process_cpu_seconds_total/)
})

test('logger redacts authorization headers, cookies, and secrets', () => {
  const logger = require('../helpers/observability/logger')
  assert.ok(logger.redactPaths.includes('req.headers.authorization'))
  assert.ok(logger.redactPaths.includes('req.headers.cookie'))
  assert.ok(logger.redactPaths.includes('*.password'))
  assert.ok(logger.redactPaths.includes('*.token'))
  assert.ok(logger.redactPaths.includes('*.passwordHash'))
})

test('unknown routes return a JSON 404 without a stack trace', async () => {
  const res = await fetch(`${base}/definitely-not-a-route`)
  assert.equal(res.status, 404)
  const body = await res.text()
  assert.match(body, /NOT_FOUND/)
  assert.doesNotMatch(body, /stack|node_modules|at Object/i)
})

test('GET /api/users/me rejects anonymous requests with JSON', async () => {
  const res = await fetch(`${base}/api/users/me`)

  assert.equal(res.status, 401)
  assert.match(res.headers.get('content-type'), /^application\/json\b/)
  assert.deepEqual(await res.json(), {
    status: 'error',
    message: 'Unauthorized request'
  })
})