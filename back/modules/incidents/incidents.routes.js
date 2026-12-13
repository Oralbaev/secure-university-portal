const express = require('express')
const requireAdmin = require('../../helpers/auth/requireAdmin')
const { validate } = require('../../helpers/validate')
const { wrapAsync } = require('../../helpers/middlewares')
const auditService = require('../audit/audit.service')
const logger = require('../../helpers/observability/logger')
const incidentsService = require('./incidents.service')
const {
  createSchema,
  listSchema,
  idSchema,
  updateSchema,
  noteSchema
} = require('./incidents.validator')

const router = express.Router()

const { toPublicIncident } = incidentsService

const logIncident = (req, incident, event) => {
  logger.info({
    event,
    incident_id: String(incident._id),
    request_id: req.id,
    severity: incident.severity,
    status: incident.status
  })
}

const paginated = (result) => ({
  incidents: result.docs.map(toPublicIncident),
  pagination: {
    total: result.totalDocs,
    page: result.page,
    pages: result.totalPages
  }
})

router.post(
  '/',
  requireAdmin,
  validate(createSchema),
  wrapAsync(async (req, res) => {
    const incident = await incidentsService.createIncident(
      req.user,
      req.body
    )

    await auditService.record({
      req,
      action: 'incident.create',
      targetType: 'incident',
      targetId: incident._id,
      details: {
        severity: incident.severity,
        category: incident.category
      }
    })

    logIncident(req, incident, 'incident.create')
    return res
      .status(201)
      .json({ status: 'success', incident: toPublicIncident(incident) })
  })
)

router.get(
  '/',
  requireAdmin,
  validate(listSchema),
  wrapAsync(async (req, res) => {
    const { severity, status, category, owner, page, limit } = req.query
    const result = await incidentsService.listIncidents({
      filter: { severity, status, category, owner },
      page,
      limit
    })
    return res.json({ status: 'success', ...paginated(result) })
  })
)

router.get(
  '/:id',
  requireAdmin,
  validate(idSchema),
  wrapAsync(async (req, res) => {
    const incident = await incidentsService.getIncident(req.params.id)
    return res.json({
      status: 'success',
      incident: toPublicIncident(incident)
    })
  })
)

router.put(
  '/:id',
  requireAdmin,
  validate(updateSchema),
  wrapAsync(async (req, res) => {
    const incident = await incidentsService.updateIncident(
      req.user,
      req.params.id,
      req.body
    )

    await auditService.record({
      req,
      action: 'incident.update',
      targetType: 'incident',
      targetId: incident._id,
      details: {
        severity: incident.severity,
        status: incident.status
      }
    })

    logIncident(req, incident, 'incident.update')
    return res.json({
      status: 'success',
      incident: toPublicIncident(incident)
    })
  })
)

router.post(
  '/:id/timeline',
  requireAdmin,
  validate(noteSchema),
  wrapAsync(async (req, res) => {
    const incident = await incidentsService.addNote(
      req.user,
      req.params.id,
      req.body.note
    )

    await auditService.record({
      req,
      action: 'incident.note',
      targetType: 'incident',
      targetId: incident._id
    })

    return res
      .status(201)
      .json({ status: 'success', incident: toPublicIncident(incident) })
  })
)

module.exports = { name: 'incidents', router }
