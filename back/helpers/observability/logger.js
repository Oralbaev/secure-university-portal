const pino = require('pino')

const config = require('../../config')

const level =
  config.LOG_LEVEL || (config.NODE_ENV === 'test' ? 'silent' : 'info')

/**
 * Structured JSON logger. Every runtime log line goes to stdout so it can be
 * collected by the Docker logging driver and shipped to Loki.
 *
 * Sensitive request fields and common secret keys are redacted before they
 * are serialized. Audit records live in MongoDB and use their own allow-list
 * redaction; this only protects application logs.
 */
const redactPaths = [
  'req.headers.authorization',
  'req.headers.cookie',
  'res.headers["set-cookie"]',
  'password',
  'token',
  '*.password',
  '*.token',
  '*.passwordHash'
]

const logger = pino({
  level,
  base: {
    service: 'uninet-api',
    env: config.NODE_ENV || 'development'
  },
  redact: {
    paths: redactPaths,
    censor: '[REDACTED]'
  },
  timestamp: pino.stdTimeFunctions.isoTime
})

logger.redactPaths = redactPaths

module.exports = logger
