const assert = require('node:assert/strict')
const test = require('node:test')

const {
  securityHeaders,
  createRateLimiter
} = require('../helpers/middlewares/security')
const auditService = require('../modules/audit/audit.service')

const fakeResponse = () => ({
  statusCode: null,
  headers: {},
  body: null,
  set(name, value) {
    if (typeof name === 'object') Object.assign(this.headers, name)
    else this.headers[name] = value
    return this
  },
  status(code) {
    this.statusCode = code
    return this
  },
  send(body) {
    this.body = body
    return this
  }
})

test('security headers forbid sniffing, framing and caching', () => {
  const res = fakeResponse()
  let continued = false
  securityHeaders({}, res, () => {
    continued = true
  })

  assert.equal(continued, true)
  assert.equal(res.headers['X-Content-Type-Options'], 'nosniff')
  assert.equal(res.headers['X-Frame-Options'], 'DENY')
  assert.equal(res.headers['Cache-Control'], 'no-store')
  assert.match(res.headers['Content-Security-Policy'], /default-src 'none'/)
})

test('rate limiter blocks after the limit and recovers after the window', () => {
  let now = 0
  const limiter = createRateLimiter({
    windowMs: 1000,
    max: 2,
    key: (req) => req.key,
    now: () => now
  })
  const call = (key) => {
    const res = fakeResponse()
    let passed = false
    limiter({ key }, res, () => {
      passed = true
    })
    return { res, passed }
  }

  assert.equal(call('a').passed, true)
  assert.equal(call('a').passed, true)
  const blocked = call('a')
  assert.equal(blocked.passed, false)
  assert.equal(blocked.res.statusCode, 429)
  assert.equal(blocked.res.headers['Retry-After'], '1')

  // Other keys have their own budget.
  assert.equal(call('b').passed, true)

  now = 1000
  assert.equal(call('a').passed, true)
})

test('audit details drop password, token, hash and grade fields', () => {
  assert.deepEqual(
    auditService.redact({
      role: 'teacher',
      password: 'x',
      newPassword: 'x',
      token: 'x',
      passwordHash: 'x',
      grade: 'A',
      score: 90
    }),
    { role: 'teacher' }
  )
  assert.equal(auditService.redact(undefined), undefined)
})
