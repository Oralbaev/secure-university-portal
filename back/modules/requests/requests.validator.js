const { z } = require('zod')
const { pagination, idParams } = require('../../helpers/validate')
const { REQUEST_TYPES, REQUEST_STATUS } = require('./requests.model')

const createSchema = z.object({
  body: z.object({
    type: z.enum(REQUEST_TYPES),
    description: z.string().trim().min(10).max(2000)
  })
})

const mineSchema = z.object({
  query: z.object({
    status: z.enum(Object.values(REQUEST_STATUS)).optional(),
    ...pagination
  })
})

const listSchema = z.object({
  query: z.object({
    status: z.enum(Object.values(REQUEST_STATUS)).optional(),
    type: z.enum(REQUEST_TYPES).optional(),
    ...pagination
  })
})

const idSchema = z.object({ params: idParams })

const reviewSchema = z.object({
  params: idParams,
  body: z.object({
    status: z.enum([REQUEST_STATUS.APPROVED, REQUEST_STATUS.REJECTED]),
    response: z.string().trim().max(2000).optional()
  })
})

module.exports = { createSchema, mineSchema, listSchema, idSchema, reviewSchema }
