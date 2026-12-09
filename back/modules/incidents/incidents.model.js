const mongoose = require('mongoose')
const SCHEMAS = require('../../constants/schemas')
const timestamps = require('../../constants/timestamps')

const INCIDENT_SEVERITIES = ['sev1', 'sev2', 'sev3', 'sev4']
const INCIDENT_STATUSES = [
  'open',
  'investigating',
  'contained',
  'resolved',
  'closed'
]

// Categories map to the threats in the inherent threat model without storing
// free text, so dashboards and queries stay bounded.
const INCIDENT_CATEGORIES = [
  'credential-compromise',
  'token-theft',
  'data-exposure',
  'container-escape',
  'image-supply-chain',
  'docker-socket',
  'waf-bypass',
  'monitoring-leak',
  'log-injection',
  'monitoring-compromise',
  'tls-misconfiguration',
  'secret-exposure',
  'denial-of-service',
  'other'
]

const TIMELINE_TYPES = [
  'created',
  'status',
  'severity',
  'owner',
  'note'
]

const timelineEntrySchema = new mongoose.Schema(
  {
    at: { type: Date, default: Date.now },
    actor: { type: mongoose.Schema.Types.ObjectId, ref: SCHEMAS.USERS },
    type: { type: String, enum: TIMELINE_TYPES, required: true },
    note: { type: String, maxlength: 2000 },
    from: { type: String },
    to: { type: String }
  },
  { _id: true, timestamps: false }
)

/**
 * Security incident record used by administrators to track detection,
 * triage, containment, recovery and closure.
 */
const incidentSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 160 },
    description: {
      type: String,
      required: true,
      trim: true,
      maxlength: 4000
    },
    severity: {
      type: String,
      enum: INCIDENT_SEVERITIES,
      required: true,
      index: true
    },
    status: {
      type: String,
      enum: INCIDENT_STATUSES,
      default: 'open',
      index: true
    },
    category: {
      type: String,
      enum: INCIDENT_CATEGORIES,
      default: 'other',
      index: true
    },
    owner: { type: mongoose.Schema.Types.ObjectId, ref: SCHEMAS.USERS },
    detectedAt: { type: Date, default: Date.now },
    resolvedAt: { type: Date },
    timeline: { type: [timelineEntrySchema], default: [] },
    isDeleted: { type: Boolean, default: false }
  },
  { timestamps }
)

incidentSchema.index({ severity: 1, status: 1, created_at: -1 })

module.exports = {
  schema: incidentSchema,
  name: SCHEMAS.INCIDENTS,
  INCIDENT_SEVERITIES,
  INCIDENT_STATUSES,
  INCIDENT_CATEGORIES,
  TIMELINE_TYPES
}
