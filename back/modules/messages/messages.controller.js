const messagesService = require('./messages.service')

const { toPublicMessage } = messagesService

const paginated = (result) => ({
  messages: result.docs.map((message) => toPublicMessage(message)),
  pagination: {
    total: result.totalDocs,
    page: result.page,
    pages: result.totalPages
  }
})

const MessagesControllers = {
  send: async (req, res) => {
    const message = await messagesService.send(req.user, req.body)
    return res.status(201).json({
      status: 'success',
      message: toPublicMessage(message, { withBody: true })
    })
  },

  inbox: async (req, res) => {
    const result = await messagesService.inbox(req.user, {
      ...req.query,
      unread: req.query.unread === 'true'
    })
    return res.json({ status: 'success', ...paginated(result) })
  },

  sent: async (req, res) => {
    const result = await messagesService.sent(req.user, req.query)
    return res.json({ status: 'success', ...paginated(result) })
  },

  unreadCount: async (req, res) => {
    const count = await messagesService.unreadCount(req.user)
    return res.json({ status: 'success', count })
  },

  contacts: async (req, res) => {
    const contacts = await messagesService.contacts(req.user)
    return res.json({ status: 'success', contacts })
  },

  read: async (req, res) => {
    const message = await messagesService.read(req.user, req.params.id)
    return res.json({
      status: 'success',
      message: toPublicMessage(message, { withBody: true })
    })
  },

  remove: async (req, res) => {
    await messagesService.remove(req.user, req.params.id)
    return res.json({ status: 'success' })
  }
}

module.exports = MessagesControllers
