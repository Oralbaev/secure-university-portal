const { z } = require('zod')
const { objectId, idParams } = require('../../helpers/validate')

// Same format as grade records.
const semester = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^\d{4}-(spring|summer|fall|winter)$/, 'Expected e.g. 2026-fall')

const enrollSchema = z.object({
  body: z.object({ studentId: objectId, courseId: objectId, semester })
})

const idSchema = z.object({ params: idParams })

const mineSchema = z.object({
  query: z.object({ semester: semester.optional() })
})

const rosterSchema = z.object({
  params: z.object({ courseId: objectId }),
  query: z.object({ semester: semester.optional() })
})

module.exports = { semester, enrollSchema, idSchema, mineSchema, rosterSchema }
