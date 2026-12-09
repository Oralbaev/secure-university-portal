const BaseService = require('../../helpers/base-service/BaseService')
const { AuditLogs } = require('../../models')
const logger = require('../../helpers/observability/logger')

const SENSITIVE_KEY = /pass|token|secret|hash|grade|score/i

/** Removes values whose key looks sensitive, one level deep. */
const redact = (details) => {
  if (!details || typeof details !== 'object') return undefined
  return Object.fromEntries(
    Object.entries(details).filter(([key]) => !SENSITIVE_KEY.test(key))
  )
}

class AuditService extends BaseService {
  constructor() {
    super({ Model: AuditLogs })
  }

  /**
   * Records an audit event. Auditing must never break the request it
   * describes, so failures are logged and swallowed.
   */
  async record({
    req,
    action,
    outcome = 'success',
    actor,
    actorUsername,
    targetType,
    targetId,
    details
  }) {
    try {
      await this.Model.create({
        action,
        outcome,
        actor: actor?._id || actor || req?.user?._id,
        actorUsername,
        targetType,
        targetId: targetId?._id || targetId,
        ip: req?.ip,
        details: redact(details)
      })
    } catch (error) {
      logger.error({ err: error }, 'audit log write failed')
    }
  }
}

const auditService = new AuditService()
auditService.redact = redact

module.exports = auditService
