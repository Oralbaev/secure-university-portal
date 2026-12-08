const config = require('../../config')

/**
 * Security headers for a JSON API. The API never serves HTML, so the CSP
 * denies everything; downloads are always sent as attachments.
 */
const securityHeaders = (req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    // Responses carry private academic data; keep them out of shared caches.
    'Cache-Control': 'no-store'
  })

  if (config.NODE_ENV === 'production') {
    res.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains')
  }

  return next()
}

/**
 * Small fixed-window, in-memory rate limiter. It is per process, which is
 * enough for a single API instance; a multi-instance deployment needs a
 * shared store (for example Redis) instead.
 *
 * @param {Object} options
 * @param {number} options.windowMs window length
 * @param {number} options.max requests allowed per key and window
 * @param {(req) => string} options.key key builder, defaults to client IP
 * @param {string} options.code error code returned when limited
 * @param {() => number} options.now clock, injectable for tests
 */
const createRateLimiter = ({
  windowMs,
  max,
  key = (req) => req.ip,
  code = 'RATE_LIMITED',
  now = () => Date.now()
}) => {
  const hits = new Map()

  const sweep = setInterval(() => {
    const current = now()
    for (const [entryKey, entry] of hits) {
      if (entry.resetAt <= current) hits.delete(entryKey)
    }
  }, windowMs)
  sweep.unref()

  const limiter = (req, res, next) => {
    const current = now()
    const entryKey = String(key(req))
    let entry = hits.get(entryKey)

    if (!entry || entry.resetAt <= current) {
      entry = { count: 0, resetAt: current + windowMs }
      hits.set(entryKey, entry)
    }

    entry.count += 1

    if (entry.count > max) {
      res.set(
        'Retry-After',
        String(Math.ceil((entry.resetAt - current) / 1000))
      )
      return res
        .status(429)
        .send({ err: 'Too many requests, try again later', code })
    }

    return next()
  }

  limiter.reset = () => hits.clear()
  return limiter
}

module.exports = { securityHeaders, createRateLimiter }
