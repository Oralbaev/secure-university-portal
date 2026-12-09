const config = require('../../config')
const HttpError = require('../errors/HttpError')
const logger = require('../observability/logger')

/**
 * Sends an SMS. No provider is wired up yet: outside production the message
 * is printed to the console, in production the request fails loudly instead
 * of pretending the code was delivered.
 */
async function sendSms({ phoneNumber }) {
  if (config.NODE_ENV !== 'production') {
    // Never log the message body: it may contain a one-time code.
    logger.info({ to: phoneNumber }, '[sms] stub: message not sent')
    return
  }

  throw new HttpError(
    503,
    'SMS provider is not configured',
    'SMS_NOT_CONFIGURED'
  )
}

module.exports = { sendSms }
