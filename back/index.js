const mongoose = require('mongoose')

const config = require('./config')
const app = require('./app')
const logger = require('./helpers/observability/logger')
const vaultReady = require('./helpers/observability/vault-readiness')

const SHUTDOWN_TIMEOUT_MS = 10000

if (!vaultReady(config.VAULT_READY_FILE)) {
  logger.error('Vault Agent is not ready')
  process.exit(1)
}

mongoose
  .connect(config.MONGO_DB_URL)
  .then(() => logger.info('MongoDB connected'))
  .catch((err) => {
    logger.error(config.SECRETS_PROVIDER === 'vault' ? { errorType: err.name } : { err }, 'MongoDB connection failed')
    process.exit(1)
  })

const host = config.NODE_ENV === 'development' ? '127.0.0.1' : '0.0.0.0'

const server = app.listen(config.PORT, host, () => {
  logger.info({ host, port: config.PORT }, 'API listening')
})

let shuttingDown = false

/**
 * Stop accepting requests, then close the database connection. A hard timeout
 * prevents a hung connection from keeping the container alive forever.
 */
const shutdown = (signal) => {
  if (shuttingDown) return
  shuttingDown = true
  logger.info({ signal }, 'shutting down')

  const forceExit = setTimeout(() => {
    logger.error('graceful shutdown timed out')
    process.exit(1)
  }, SHUTDOWN_TIMEOUT_MS)
  forceExit.unref()

  server.close(async () => {
    try {
      await mongoose.disconnect()
    } catch (err) {
      logger.error(config.SECRETS_PROVIDER === 'vault' ? { errorType: err.name } : { err }, 'MongoDB disconnect failed')
    }
    clearTimeout(forceExit)
    process.exit(0)
  })
}

process.on('SIGTERM', () => shutdown('SIGTERM'))
process.on('SIGINT', () => shutdown('SIGINT'))
