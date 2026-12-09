const express = require('express')
const MessagesControllers = require('./messages.controller')
const requireUser = require('../../helpers/auth/requireUser')
const { validate } = require('../../helpers/validate')
const { wrapAsync } = require('../../helpers/middlewares')
const { createRateLimiter } = require('../../helpers/middlewares/security')
const {
  sendSchema,
  inboxSchema,
  sentSchema,
  idSchema
} = require('./messages.validator')

const router = express.Router()

// Per-account limit on outgoing messages (runs after authentication).
const sendLimiter = createRateLimiter({
  windowMs: 10 * 60 * 1000,
  max: 30,
  key: (req) => `user:${req.user._id}`,
  code: 'MESSAGE_RATE_LIMITED'
})

router.use(requireUser)

router.get('/inbox', validate(inboxSchema), wrapAsync(MessagesControllers.inbox))
router.get('/sent', validate(sentSchema), wrapAsync(MessagesControllers.sent))
router.get('/unread-count', wrapAsync(MessagesControllers.unreadCount))
router.get('/contacts', wrapAsync(MessagesControllers.contacts))
router.post(
  '/',
  sendLimiter,
  validate(sendSchema),
  wrapAsync(MessagesControllers.send)
)
router.get('/:id', validate(idSchema), wrapAsync(MessagesControllers.read))
router.delete('/:id', validate(idSchema), wrapAsync(MessagesControllers.remove))

module.exports = { name: 'messages', router, sendLimiter }
