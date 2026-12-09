const { z } = require('zod')
const {
  objectId,
  pagination,
  idParams
} = require('../../helpers/validate')
const {
  INCIDENT_SEVERITIES,
  INCIDENT_STATUSES,
  INCIDENT_CATEGORIES
} = require('./incidents.model')

const createSchema = z.object({
  body: z.object({
    title: z.string().trim().min(5).max(160),
    description: z.string().trim().min(10).max(4000),
    severity: z.enum(INCIDENT_SEVERITIES),
    category: z.enum(INCIDENT_CATEGORIES).optional(),
    owner: objectId.optional(),
    detectedAt: z.coerce.date().optional()
  })
})

const listSchema = z.object({
  query: z.object({
    severity: z.enum(INCIDENT_SEVERITIES).optional(),
    status: z.enum(INCIDENT_STATUSES).optional(),
    category: z.enum(INCIDENT_CATEGORIES).optional(),
    owner: objectId.optional(),
    ...pagination
  })
})

const idSchema = z.object({ params: idParams })

const updateSchema = z.object({
  params: idParams,
  body: z
    .object({
      title: z.string().trim().min(5).max(160).optional(),
      description: z.string().trim().min(10).max(4000).optional(),
      severity: z.enum(INCIDENT_SEVERITIES).optional(),
      status: z.enum(INCIDENT_STATUSES).optional(),
      category: z.enum(INCIDENT_CATEGORIES).optional(),
      owner: objectId.nullable().optional(),
      note: z.string().trim().max(2000).optional()
    })
    .refine((body) => Object.keys(body).length > 0, {
      message: 'At least one field is required'
    })
})

const noteSchema = z.object({
  params: idParams,
  body: z.object({ note: z.string().trim().min(1).max(2000) })
})

module.exports = { createSchema, listSchema, idSchema, updateSchema, noteSchema }
