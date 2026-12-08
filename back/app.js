const cors = require('cors')
const express = require('express')
const passport = require('passport')

const config = require('./config')
const { errorHandler } = require('./helpers/middlewares')
const { securityHeaders } = require('./helpers/middlewares/security')

require('./models')
require('./config/passport')(passport)

// Authenticated API requests use explicit Bearer JWTs, not browser cookies;
// cookie-based CSRF protection is not applicable to the current auth flow.
const app = express() // nosemgrep: javascript.express.security.audit.express-check-csurf-middleware-usage.express-check-csurf-middleware-usage

app.disable('x-powered-by')
if (config.TRUST_PROXY) app.set('trust proxy', config.TRUST_PROXY)

app.use(securityHeaders)
app.use(passport.initialize())
app.use(cors({ origin: config.CORS_ORIGINS }))

// Ordinary API JSON is small; file uploads use multipart, not JSON.
app.use(express.json({ limit: config.JSON_BODY_LIMIT }))
app.use(express.urlencoded({ extended: false, limit: config.JSON_BODY_LIMIT }))

require('./routes')(app)

app.use((req, res) => {
  res.status(404).send({ err: 'Not found', code: 'NOT_FOUND' })
})

app.use(errorHandler)

module.exports = app
