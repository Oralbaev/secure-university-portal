/**
 * Incident module integration tests against a real MongoDB. They run only
 * when TEST_MONGO_URL points at a disposable server, for example:
 *
 *   TEST_MONGO_URL=mongodb://127.0.0.1:27017 npm test
 */
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const { describe, it, before, after } = require('node:test')

const MONGO_URL = process.env.TEST_MONGO_URL

describe('incident API (integration)', { skip: !MONGO_URL }, () => {
  let mongoose
  let server
  let apiBase
  let rootBase
  let models
  const tokens = {}
  const PASSWORD = crypto.randomBytes(18).toString('base64url')

  const api = async (method, url, { token, body } = {}) => {
    const headers = {}
    if (token) headers.Authorization = `Bearer ${token}`
    if (body !== undefined) headers['Content-Type'] = 'application/json'

    const res = await fetch(`${apiBase}${url}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body)
    })
    const type = res.headers.get('content-type') || ''
    const data = type.includes('application/json') ? await res.json() : null
    return { status: res.status, data }
  }

  const createIncident = (token, overrides = {}) =>
    api('POST', '/incidents', {
      token,
      body: {
        title: 'Suspicious grade access',
        description:
          'A student account requested a transcript record it does not own.',
        severity: 'sev2',
        category: 'data-exposure',
        ...overrides
      }
    })

  before(async () => {
    process.env.NODE_ENV = 'test'
    process.env.SECRET_KEY = crypto.randomBytes(32).toString('hex')

    mongoose = require('mongoose')
    const app = require('../app')
    models = require('../models')
    const { hashPassword } = require('../helpers/utils/password')

    const dbName = `uninet_incidents_${crypto.randomBytes(4).toString('hex')}`
    await mongoose.connect(MONGO_URL, { dbName })
    await Promise.all(Object.values(models).map((Model) => Model.syncIndexes()))

    const passwordHash = await hashPassword(PASSWORD)
    for (const [username, role] of [
      ['admin', 'admin'],
      ['student', 'student'],
      ['teacher', 'teacher']
    ]) {
      await models.Users.create({
        username,
        role,
        passwordHash,
        firstName: username,
        lastName: 'Test'
      })
    }

    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', resolve)
    })
    rootBase = `http://127.0.0.1:${server.address().port}`
    apiBase = `${rootBase}/api`

    for (const username of ['admin', 'student', 'teacher']) {
      const res = await api('POST', '/users/login', {
        body: { username, password: PASSWORD }
      })
      assert.equal(res.status, 200, `login ${username}`)
      tokens[username] = res.data.token
    }
  })

  after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve))
    if (mongoose?.connection?.readyState === 1) {
      await mongoose.connection.dropDatabase()
      await mongoose.disconnect()
    }
  })

  it('allows only administrators to list or create incidents', async () => {
    const studentList = await api('GET', '/incidents', {
      token: tokens.student
    })
    assert.equal(studentList.status, 403)

    const studentCreate = await createIncident(tokens.student)
    assert.equal(studentCreate.status, 403)

    const teacherList = await api('GET', '/incidents', {
      token: tokens.teacher
    })
    assert.equal(teacherList.status, 403)

    const adminList = await api('GET', '/incidents', {
      token: tokens.admin
    })
    assert.equal(adminList.status, 200)
    assert.ok(Array.isArray(adminList.data.incidents))
  })

  it('validates incident input', async () => {
    const res = await createIncident(tokens.admin, {
      title: '',
      description: 'short'
    })
    assert.equal(res.status, 400)
    assert.ok(Array.isArray(res.data.issues))
  })

  it('creates, reads and filters an incident', async () => {
    const created = await createIncident(tokens.admin)
    assert.equal(created.status, 201)
    assert.equal(created.data.incident.severity, 'sev2')
    assert.equal(created.data.incident.status, 'open')
    assert.equal(created.data.incident.category, 'data-exposure')
    assert.equal(created.data.incident.timeline.length, 1)

    const id = created.data.incident.id
    const fetched = await api('GET', `/incidents/${id}`, {
      token: tokens.admin
    })
    assert.equal(fetched.status, 200)
    assert.equal(fetched.data.incident.title, 'Suspicious grade access')

    const filtered = await api(
      'GET',
      '/incidents?severity=sev2&category=data-exposure&status=open',
      { token: tokens.admin }
    )
    assert.equal(filtered.status, 200)
    assert.ok(
      filtered.data.incidents.some((incident) => incident.id === id)
    )

    const missing = await api(
      'GET',
      '/incidents/000000000000000000000000',
      { token: tokens.admin }
    )
    assert.equal(missing.status, 404)
  })

  it('enforces the lifecycle and records transitions', async (t) => {
    const logger = require('../helpers/observability/logger')
    const info = t.mock.method(logger, 'info')
    const created = await createIncident(tokens.admin)
    const id = created.data.incident.id

    const skip = await api('PUT', `/incidents/${id}`, {
      token: tokens.admin,
      body: { status: 'resolved' }
    })
    assert.equal(skip.status, 409)
    assert.equal(skip.data.code, 'INVALID_STATUS_TRANSITION')

    for (const next of ['investigating', 'contained', 'resolved', 'closed']) {
      const res = await api('PUT', `/incidents/${id}`, {
        token: tokens.admin,
        body: { status: next, note: `Moved to ${next}` }
      })
      assert.equal(res.status, 200, `transition to ${next}`)
      assert.equal(res.data.incident.status, next)
    }

    const fetched = await api('GET', `/incidents/${id}`, {
      token: tokens.admin
    })
    assert.equal(fetched.data.incident.timeline.length, 5)
    assert.ok(fetched.data.incident.resolvedAt)
    const events = info.mock.calls.map(({ arguments: [entry] }) => entry)
      .filter((entry) => entry?.incident_id === id)
    assert.deepEqual(events.map((entry) => entry.status),
      ['open', 'investigating', 'contained', 'resolved', 'closed'])
    for (const entry of events) {
      assert.deepEqual(Object.keys(entry).sort(),
        ['event', 'incident_id', 'request_id', 'severity', 'status'])
      assert.equal(entry.event, entry.status === 'open' ? 'incident.create' : 'incident.update')
      assert.equal(entry.severity, 'sev2')
      assert.match(entry.request_id, /^[0-9a-f-]{36}$/i)
    }
  })

  it('appends timeline notes and writes audit records', async () => {
    const created = await createIncident(tokens.admin, {
      category: 'secret-exposure'
    })
    const id = created.data.incident.id

    const note = await api('POST', `/incidents/${id}/timeline`, {
      token: tokens.admin,
      body: { note: 'Rotated the exposed development key locally.' }
    })
    assert.equal(note.status, 201)
    assert.equal(note.data.incident.timeline.at(-1).type, 'note')
    assert.equal(note.data.incident.timeline.at(-1).note.includes('Rotated'), true)

    const audit = await api(
      'GET',
      '/audit?action=incident.create&limit=10',
      { token: tokens.admin }
    )
    assert.equal(audit.status, 200)
    assert.ok(audit.data.events.length >= 1)
    assert.equal(audit.data.events[0].targetType, 'incident')
  })

  it('exposes security and incident metrics', async () => {
    await createIncident(tokens.admin, { category: 'token-theft' })

    const res = await fetch(`${rootBase}/metrics`)
    assert.equal(res.status, 200)
    const text = await res.text()
    assert.match(
      text,
      /uninet_security_events_total\{[^}]*type="token-theft"[^}]*\}/
    )
    assert.match(text, /uninet_incidents_open\{[^}]*severity="sev2"[^}]*\}/)
  })
})
