const assert = require('node:assert/strict')
const { once } = require('node:events')
const { Writable } = require('node:stream')
const test = require('node:test')
const express = require('express')
const pinoHttp = require('pino-http')
const logger = require('../helpers/observability/logger')

test('HTTP logging keeps metadata without headers, bodies, query values or raw errors', async () => {
  const marker = 'SYNTHETIC_PRIVATE_VALUE'
  const lines = []
  const destination = new Writable({
    write(chunk, _encoding, done) {
      lines.push(JSON.parse(chunk))
      done()
    }
  })
  const app = express()
  app.disable('x-powered-by')
  app.use(pinoHttp({
    wrapSerializers: false,
    serializers: logger.requestSerializers,
    customErrorObject: (req, _res, _error, fields) => ({ ...fields, route: logger.requestRoute(req) }),
    customErrorMessage: () => 'request failed'
  }, destination))
  app.use(express.json())
  app.post('/fixture/:id', (req, res) => {
    res.err = new Error('mongodb://synthetic:' + marker + '@mongo')
    res.status(500).cookie('fixture', marker).send({ body: req.body })
  })
  const server = app.listen(0, '127.0.0.1')
  try {
    await once(server, 'listening')
    const response = await fetch('http://127.0.0.1:' + server.address().port + '/fixture/' + marker + '?token=' + marker, {
      method: 'POST',
      headers: { authorization: 'Bearer ' + marker, cookie: 'fixture=' + marker, 'content-type': 'application/json' },
      body: JSON.stringify({ password: marker })
    })
    await response.text()
    const [record] = lines
    assert.equal(record.req.method, 'POST')
    assert.ok(record.req.id)
    assert.equal(record.route, '/fixture/:id')
    assert.equal(record.res.statusCode, 500)
    assert.equal(typeof record.responseTime, 'number')
    assert.deepEqual(record.err, { type: 'Error' })
    assert.doesNotMatch(JSON.stringify(lines), new RegExp(marker))
  } finally {
    server.close()
  }
})
