const { z } = require('zod')
const { pagination, idParams } = require('../../helpers/validate')

const sendSchema = z.object({
  body: z.object({
    recipientUsername: z.string().trim().min(3).max(64),
    subject: z.string().trim().min(1).max(200),
    body: z.string().trim().min(1).max(5000)
  })
})

const inboxSchema = z.object({
  query: z.object({
    unread: z.enum(['true', 'false']).optional(),
    ...pagination
  })
})

const sentSchema = z.object({ query: z.object({ ...pagination }) })

const idSchema = z.object({ params: idParams })

module.exports = { sendSchema, inboxSchema, sentSchema, idSchema }
