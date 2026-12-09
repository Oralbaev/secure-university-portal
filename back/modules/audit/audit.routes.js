const express = require('express')
const { z } = require('zod')
const requireAdmin = require('../../helpers/auth/requireAdmin')
const { validate, objectId, pagination } = require('../../helpers/validate')
const { wrapAsync } = require('../../helpers/middlewares')
const auditService = require('./audit.service')

const router = express.Router()

const listSchema = z.object({
  query: z.object({
    action: z.string().max(64).optional(),
    actor: objectId.optional(),
    outcome: z.enum(['success', 'failure']).optional(),
    ...pagination
  })
})

router.get(
  '/',
  requireAdmin,
  validate(listSchema),
  wrapAsync(async (req, res) => {
    const { action, actor, outcome, page, limit } = req.query
    const result = await auditService.paginate({
      filter: { action, actor, outcome },
      sorter: { created_at: -1 },
      populate: [{ path: 'actor', select: 'username role' }],
      pagination: { page, limit }
    })

    return res.json({
      status: 'success',
      events: result.docs,
      pagination: {
        total: result.totalDocs,
        page: result.page,
        pages: result.totalPages
      }
    })
  })
)

module.exports = { name: 'audit', router }
