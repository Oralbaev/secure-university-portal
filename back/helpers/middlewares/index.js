const config = require('../../config')
const logger = require('../observability/logger')

async function tgSendLog({ message, requestPath }) {
  if (!config.TELEGRAM_BOT_TOKEN || !config.TELEGRAM_CHAT_ID) {
    return
  }

  const res = await fetch(
    `https://api.telegram.org/bot${config.TELEGRAM_BOT_TOKEN}/sendMessage`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: config.TELEGRAM_CHAT_ID,
        // Telegram caps messages at 4096 characters
        text: `🆘 ERROR\nREQUEST PATH: ${requestPath}\n\n${message}`.slice(0, 4096)
      })
    }
  )

  if (!res.ok) {
    throw new Error(`Telegram sendMessage failed with status ${res.status}`)
  }
}

async function errorHandler(err, req, res, next) {
  if (res.headersSent) {
    return next(new Error('Request failed after response headers were sent'))
  }

  if (err.name === 'MulterError') {
    const tooLarge = err.code === 'LIMIT_FILE_SIZE'
    return res.status(tooLarge ? 413 : 400).send({
      err: tooLarge ? 'File is too large' : 'Invalid upload',
      code: err.code
    })
  }

  // Malformed JSON or an oversized body from express.json()
  if (err.type === 'entity.parse.failed') {
    return res.status(400).send({ err: 'Malformed JSON', code: 'INVALID_JSON' })
  }
  if (err.type === 'entity.too.large') {
    return res
      .status(413)
      .send({ err: 'Request body is too large', code: 'PAYLOAD_TOO_LARGE' })
  }

  if (err.status && err.status < 500) {
    return res
      .status(err.status)
      .send({ err: err.message, code: err.code, extra: err.extra })
  }

  if (err.response) {
    return res
      .status(err.response.status)
      .send({ err: { ru: err.response.data } })
  }

  // MongoDB duplicate key, e.g. a product name that already exists
  if (err.code === 11000) {
    return res
      .status(409)
      .send({ err: 'Duplicate value', code: 'DUPLICATE_KEY', extra: err.keyValue })
  }

  if (err.name === 'CastError' || err.name === 'ValidationError') {
    return res.status(400).send({ err: err.message, code: 'INVALID_INPUT' })
  }

  ;(req.log || logger).error({ err }, 'unhandled request error')

  if (config.NODE_ENV === 'production') {
    await tgSendLog({
      message: logger.errorMetadata(err).type,
      requestPath: logger.requestRoute(req)
    }).catch((logErr) =>
      logger.error({ err: logErr }, 'Telegram log failed')
    )
  }

  return res
    .status(err.status || 500)
    .send({ err: err.status ? err.message : 'Internal server error', code: err.code })
}

function wrapAsync(fn) {
  return function (req, res, next) {
    fn(req, res, next).catch(next)
  }
}

module.exports = {
  tgSendLog,
  errorHandler,
  wrapAsync
}
