const express = require('express')
const mongoose = require('mongoose')

const { metricsHandler } = require('./metrics')
const config = require('../../config')
const vaultReady = require('./vault-readiness')

const router = express.Router()

const READY_TIMEOUT_MS = 2000

const withTimeout = (promise, ms) =>
  Promise.race([
    promise,
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error('timeout')), ms).unref()
    )
  ])

// Liveness: the process is up and can answer. No dependency checks.
router.get('/healthz', (req, res) => {
  res.status(200).json({ status: 'ok' })
})

// Readiness: dependencies needed to serve traffic are usable.
router.get('/readyz', async (req, res) => {
  try {
    if (!vaultReady(config.VAULT_READY_FILE) ||
        mongoose.connection.readyState !== 1 || !mongoose.connection.db) {
      throw new Error('database is not connected')
    }
    await withTimeout(
      mongoose.connection.db.admin().ping(),
      READY_TIMEOUT_MS
    )
    res.status(200).json({ status: 'ok' })
  } catch {
    // Readiness failures are exposed only as a 503; details stay server-side.
    res.status(503).json({ status: 'unavailable' })
  }
})

// Prometheus scrape target. In the container deployment this endpoint is
// reachable only over the internal monitoring network.
router.get('/metrics', metricsHandler)

module.exports = router
