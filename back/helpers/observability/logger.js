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

const errorTypes = new Set(['Error', 'TypeError', 'RangeError', 'MongoServerError',
  'MongoServerSelectionError', 'MongooseServerSelectionError', 'ValidationError', 'CastError', 'MulterError'])

function errorMetadata(error) {
  return { type: errorTypes.has(error?.name) ? error.name : 'Error' }
}

function requestRoute(req) {
  if (typeof req.route?.path !== 'string') return 'unmatched'
  return (req.baseUrl || '') + req.route.path
}

const requestSerializers = {
  req: (req) => ({ id: req.id, method: req.method }),
  res: (res) => ({ statusCode: res.statusCode }),
  err: errorMetadata
}

const logger = pino({
  level,
  base: {
    service: 'uninet-api',
    env: config.NODE_ENV || 'development',
    log_schema: 'uninet-safe-v1'
  },
  redact: {
    paths: redactPaths,
    censor: '[REDACTED]'
  },
  serializers: { err: errorMetadata },
  timestamp: pino.stdTimeFunctions.isoTime
})

logger.redactPaths = redactPaths
logger.errorMetadata = errorMetadata
logger.requestRoute = requestRoute
logger.requestSerializers = requestSerializers

module.exports = logger
