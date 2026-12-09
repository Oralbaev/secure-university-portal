const BaseService = require('../../helpers/base-service/BaseService')
const HttpError = require('../../helpers/errors/HttpError')
const { Incidents, Users } = require('../../models')
const { INCIDENT_SEVERITIES } = require('./incidents.model')
const {
  incidentsOpen,
  securityEventsTotal
} = require('../../helpers/observability/metrics')

const NOT_FOUND = new HttpError(404, 'Incident not found', 'INCIDENT_NOT_FOUND')
const OWNER_NOT_FOUND = new HttpError(
  400,
  'Owner account not found',
  'OWNER_NOT_FOUND'
)

// Explicit lifecycle so an incident cannot jump from open straight to closed
// without a recorded investigation step.
const TRANSITIONS = {
  open: ['investigating', 'contained', 'closed'],
  investigating: ['contained', 'resolved', 'closed'],
  contained: ['resolved', 'closed'],
  resolved: ['closed', 'investigating'],
  closed: ['investigating']
}

const ACTIVE_STATUSES = ['open', 'investigating', 'contained']

const POPULATE = [
  { path: 'owner', select: 'username role firstName lastName' },
  { path: 'timeline.actor', select: 'username role' }
]

const personView = (person) => {
  if (!person) return null
  if (!person._id) return person
  return {
    id: person._id,
    username: person.username,
    role: person.role,
    firstName: person.firstName,
    lastName: person.lastName
  }
}

const timelineView = (entries = []) =>
  entries.map((entry) => ({
    id: entry._id,
    at: entry.at,
    type: entry.type,
    note: entry.note,
    from: entry.from,
    to: entry.to,
    actor: personView(entry.actor)
  }))

const toPublicIncident = (incident) => ({
  id: incident._id,
  title: incident.title,
  description: incident.description,
  severity: incident.severity,
  status: incident.status,
  category: incident.category,
  owner: personView(incident.owner),
  detectedAt: incident.detectedAt,
  resolvedAt: incident.resolvedAt,
  createdAt: incident.created_at,
  updatedAt: incident.updated_at,
  timeline: timelineView(incident.timeline)
})

const assertTransition = (current, next) => {
  if (current === next) return
  if (!TRANSITIONS[current]?.includes(next)) {
    throw new HttpError(
      409,
      `Cannot move an incident from ${current} to ${next}`,
      'INVALID_STATUS_TRANSITION'
    )
  }
}

const changeEntry = (type, actor, from, to, note) => ({
  type,
  actor: actor._id,
  from,
  to,
  note
})

const statusEntry = (incident, updates, actor, note) => {
  if (!updates.status || updates.status === incident.status) return null
  return changeEntry(
    'status',
    actor,
    incident.status,
    updates.status,
    note
  )
}

const severityEntry = (incident, updates, actor, note) => {
  if (!updates.severity || updates.severity === incident.severity) return null
  return changeEntry(
    'severity',
    actor,
    incident.severity,
    updates.severity,
    note
  )
}

const ownerEntry = (incident, updates, actor, note) => {
  if (updates.owner === undefined) return null
  const from = incident.owner ? String(incident.owner._id) : ''
  const to = updates.owner ? String(updates.owner) : ''
  if (from === to) return null
  return changeEntry('owner', actor, from, to, note)
}

const buildTimeline = (incident, updates, actor, note) =>
  [
    statusEntry(incident, updates, actor, note),
    severityEntry(incident, updates, actor, note),
    ownerEntry(incident, updates, actor, note)
  ].filter(Boolean)

class IncidentsService extends BaseService {
  constructor() {
    super({
      Model: Incidents,
      defaulPopulateOptions: POPULATE,
      errorsEnum: { NOT_FOUND }
    })
  }

  async refreshOpenGauge() {
    try {
      const counts = await this.Model.aggregate([
        { $match: { isDeleted: false, status: { $in: ACTIVE_STATUSES } } },
        { $group: { _id: '$severity', count: { $sum: 1 } } }
      ])

      INCIDENT_SEVERITIES.forEach((severity) => {
        incidentsOpen.labels(severity).set(0)
      })
      counts.forEach((row) => {
        if (INCIDENT_SEVERITIES.includes(row._id)) {
          incidentsOpen.labels(row._id).set(row.count)
        }
      })
    } catch {
      // Metrics must never fail the incident operation.
    }
  }

  async assertOwner(ownerId) {
    if (!ownerId) return
    const exists = await Users.exists({ _id: ownerId, isDeleted: false })
    if (!exists) throw OWNER_NOT_FOUND
  }

  async createIncident(actor, payload) {
    await this.assertOwner(payload.owner)

    const incident = await this.create({
      title: payload.title,
      description: payload.description,
      severity: payload.severity,
      category: payload.category || 'other',
      owner: payload.owner,
      detectedAt: payload.detectedAt || new Date(),
      timeline: [
        {
          type: 'created',
          actor: actor._id,
          note: 'Incident created'
        }
      ]
    })

    securityEventsTotal
      .labels(incident.category, incident.severity)
      .inc()
    await this.refreshOpenGauge()

    return this.findOne({ filter: { _id: incident._id } })
  }

  async listIncidents({ filter, page, limit }) {
    return this.paginate({
      filter,
      sorter: { created_at: -1 },
      populate: POPULATE,
      pagination: { page, limit }
    })
  }

  async getIncident(id) {
    return this.findOneOrFail({ filter: { _id: id } })
  }

  async updateIncident(actor, id, changes) {
    const incident = await this.getIncident(id)
    const { note, ...updates } = changes

    if (updates.owner !== undefined) {
      await this.assertOwner(updates.owner)
    }
    if (updates.status) {
      assertTransition(incident.status, updates.status)
    }

    if (updates.status && updates.status !== incident.status) {
      updates.resolvedAt = ['resolved', 'closed'].includes(updates.status)
        ? new Date()
        : null
    }

    const timeline = buildTimeline(incident, updates, actor, note)
    const update = { $set: updates }
    if (timeline.length) {
      update.$push = { timeline: { $each: timeline } }
    }

    const updated = await this.Model.findOneAndUpdate(
      { _id: id, isDeleted: false },
      update,
      { new: true }
    ).populate(POPULATE)
    if (!updated) throw NOT_FOUND

    await this.refreshOpenGauge()
    return updated
  }

  async addNote(actor, id, note) {
    const updated = await this.Model.findOneAndUpdate(
      { _id: id, isDeleted: false },
      {
        $push: {
          timeline: { type: 'note', actor: actor._id, note }
        }
      },
      { new: true }
    ).populate(POPULATE)
    if (!updated) throw NOT_FOUND
    await this.refreshOpenGauge()
    return updated
  }
}

const incidentsService = new IncidentsService()
incidentsService.toPublicIncident = toPublicIncident

module.exports = incidentsService
