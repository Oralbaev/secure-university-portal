const client = require('@prometheus-io/client')
const mongoose = require('mongoose')

const config = require('../../config')

/**
 * Dedicated registry so application metrics are explicit and do not pick up
 * unrelated process-wide collectors. Default Node metrics are added on top.
 */
const register = new client.Registry()

client.collectDefaultMetrics({
  register,
  prefix: 'uninet_',
  labels: { service: 'uninet-api' }
})

const httpRequestDuration = new client.Histogram({
  name: 'uninet_http_request_duration_seconds',
  help: 'HTTP request duration in seconds',
  labelNames: ['method', 'route', 'status'],
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
  registers: [register]
})

const httpRequestsTotal = new client.Counter({
  name: 'uninet_http_requests_total',
  help: 'Total number of HTTP requests',
  labelNames: ['method', 'route', 'status'],
  registers: [register]
})

const httpRequestsInFlight = new client.Gauge({
  name: 'uninet_http_requests_in_flight',
  help: 'Number of HTTP requests currently being processed',
  registers: [register]
})

const authFailuresTotal = new client.Counter({
  name: 'uninet_auth_failures_total',
  help: 'Total number of authentication or authorization failures (401/403)',
  labelNames: ['method', 'route', 'status'],
  registers: [register]
})

const mongoUp = new client.Gauge({
  name: 'uninet_mongo_up',
  help: '1 when Mongoose reports an established connection, 0 otherwise',
  registers: [register]
})

const securityEventsTotal = new client.Counter({
  name: 'uninet_security_events_total',
  help: 'Security incidents recorded, by category and severity',
  labelNames: ['type', 'severity'],
  registers: [register]
})

const incidentsOpen = new client.Gauge({
  name: 'uninet_incidents_open',
  help: 'Incidents currently open, investigating or contained, by severity',
  labelNames: ['severity'],
  registers: [register]
})

const setMongoUp = () => {
  mongoUp.set(mongoose.connection.readyState === 1 ? 1 : 0)
}

setMongoUp()
mongoose.connection.on('connected', setMongoUp)
mongoose.connection.on('disconnected', setMongoUp)

if (config.NODE_ENV !== 'test') {
  const timer = setInterval(setMongoUp, 15000)
  timer.unref()
}

/**
 * Normalizes the label to the matched route template, not the raw URL, so
 * ids and query values do not create unbounded label cardinality.
 */
const routeLabel = (req) => {
  if (!req.route) return 'unmatched'
  return `${req.baseUrl || ''}${req.route.path || ''}` || 'unknown'
}

const metricsMiddleware = (req, res, next) => {
  if (req.path === '/metrics') return next()

  const start = process.hrtime.bigint()
  httpRequestsInFlight.inc()

  res.on('finish', () => {
    httpRequestsInFlight.dec()
    const seconds = Number(process.hrtime.bigint() - start) / 1e9
    const labels = {
      method: req.method,
      route: routeLabel(req),
      status: String(res.statusCode)
    }
    httpRequestDuration.labels(labels).observe(seconds)
    httpRequestsTotal.labels(labels).inc()
    if (res.statusCode === 401 || res.statusCode === 403) {
      authFailuresTotal.labels(labels).inc()
    }
  })

  return next()
}

const metricsHandler = async (req, res) => {
  res.set('Content-Type', register.contentType)
  res.end(await register.metrics())
}

module.exports = {
  register,
  metricsMiddleware,
  metricsHandler,
  securityEventsTotal,
  incidentsOpen
}
