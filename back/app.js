const crypto = require('node:crypto')
const cors = require('cors')
const express = require('express')
const passport = require('passport')
const pinoHttp = require('pino-http')

const config = require('./config')
const { errorHandler } = require('./helpers/middlewares')
const { securityHeaders } = require('./helpers/middlewares/security')
const logger = require('./helpers/observability/logger')
const { metricsMiddleware } = require('./helpers/observability/metrics')
const healthRouter = require('./helpers/observability/health')
const vaultReady = require('./helpers/observability/vault-readiness')

require('./models')
require('./config/passport')(passport)

// Authenticated API requests use explicit Bearer JWTs, not browser cookies;
// cookie-based CSRF protection is not applicable to the current auth flow.
const app = express() // nosemgrep: javascript.express.security.audit.express-check-csurf-middleware-usage.express-check-csurf-middleware-usage

app.disable('x-powered-by')
if (config.TRUST_PROXY) app.set('trust proxy', config.TRUST_PROXY)

// Structured request logging. Health and metrics probes are ignored to keep
// the log stream focused on real traffic.
app.use(
  pinoHttp({
    logger,
    genReqId: (req, res) => {
      const id = req.headers['x-request-id'] || crypto.randomUUID()
      res.setHeader('x-request-id', id)
      return id
    },
    autoLogging: {
      ignore: (req) =>
        ['/metrics', '/healthz', '/readyz'].includes(req.url.split('?')[0])
    }
  })
)
app.use(metricsMiddleware)

app.use(securityHeaders)
app.use(healthRouter)
app.use(passport.initialize())
app.use(cors({ origin: config.CORS_ORIGINS }))

if (config.VAULT_READY_FILE) {
  app.use('/api', (req, res, next) => {
    if (vaultReady(config.VAULT_READY_FILE)) return next()
    return res.status(503).json({ status: 'unavailable' })
  })
}

// Ordinary API JSON is small; file uploads use multipart, not JSON.
app.use(express.json({ limit: config.JSON_BODY_LIMIT }))
app.use(express.urlencoded({ extended: false, limit: config.JSON_BODY_LIMIT }))

require('./routes')(app)

app.use((req, res) => {
  res.status(404).send({ err: 'Not found', code: 'NOT_FOUND' })
})

app.use(errorHandler)

module.exports = app
