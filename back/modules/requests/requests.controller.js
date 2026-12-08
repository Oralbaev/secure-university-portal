const requestsService = require('./requests.service')
const auditService = require('../audit/audit.service')

const { toPublicRequest } = requestsService

const paginated = (result) => ({
  requests: result.docs.map(toPublicRequest),
  pagination: {
    total: result.totalDocs,
    page: result.page,
    pages: result.totalPages
  }
})

const RequestsControllers = {
  create: async (req, res) => {
    const request = await requestsService.submit(req.user, req.body)
    return res
      .status(201)
      .json({ status: 'success', request: toPublicRequest(request) })
  },

  mine: async (req, res) => {
    const { status, page, limit } = req.query
    const result = await requestsService.paginate({
      filter: { student: req.user._id, status },
      sorter: { created_at: -1 },
      pagination: { page, limit }
    })
    return res.json({ status: 'success', ...paginated(result) })
  },

  list: async (req, res) => {
    const { status, type, page, limit } = req.query
    const result = await requestsService.paginate({
      filter: { status, type },
      sorter: { created_at: -1 },
      pagination: { page, limit }
    })
    return res.json({ status: 'success', ...paginated(result) })
  },

  get: async (req, res) => {
    const request = await requestsService.findAccessibleOrFail(
      req.user,
      req.params.id
    )
    return res.json({ status: 'success', request: toPublicRequest(request) })
  },

  cancel: async (req, res) => {
    const request = await requestsService.cancel(req.user, req.params.id)
    return res.json({ status: 'success', request: toPublicRequest(request) })
  },

  review: async (req, res) => {
    const request = await requestsService.review(
      req.user,
      req.params.id,
      req.body
    )

    await auditService.record({
      req,
      action: `request.${request.status}`,
      targetType: 'studentRequest',
      targetId: request._id
    })

    return res.json({ status: 'success', request: toPublicRequest(request) })
  }
}

module.exports = RequestsControllers
