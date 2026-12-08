const mongoose = require('mongoose')
const SCHEMAS = require('../../constants/schemas')
const timestamps = require('../../constants/timestamps')

/**
 * Append-only security audit trail. Entries never contain passwords, tokens
 * or grade values: only who did what to which record, and when.
 */
const auditLogSchema = new mongoose.Schema(
  {
    action: { type: String, required: true, index: true },
    outcome: {
      type: String,
      enum: ['success', 'failure'],
      default: 'success'
    },
    actor: { type: mongoose.Schema.Types.ObjectId, ref: SCHEMAS.USERS },
    // Username attempted on login; kept for failed logins with no actor.
    actorUsername: { type: String },
    targetType: { type: String },
    targetId: { type: mongoose.Schema.Types.ObjectId },
    ip: { type: String },
    details: { type: mongoose.Schema.Types.Mixed },
    isDeleted: { type: Boolean, default: false }
  },
  { timestamps: { ...timestamps, updatedAt: false } }
)

auditLogSchema.index({ created_at: -1 })

module.exports = { schema: auditLogSchema, name: SCHEMAS.AUDIT_LOGS }
