const { z } = require('zod')
const { objectId, pagination, idParams } = require('../../helpers/validate')

const uploadSchema = z.object({
  body: z.object({
    description: z.string().trim().max(500).optional(),
    // Only honoured for staff/admin; see the controller.
    studentId: objectId.optional()
  })
})

const listSchema = z.object({ query: z.object({ ...pagination }) })

const studentListSchema = z.object({
  params: z.object({ studentId: objectId }),
  query: z.object({ ...pagination })
})

const idSchema = z.object({ params: idParams })

module.exports = { uploadSchema, listSchema, studentListSchema, idSchema }
