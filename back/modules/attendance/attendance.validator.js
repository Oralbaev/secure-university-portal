const { z } = require('zod')
const { objectId, isoDate } = require('../../helpers/validate')
const { ATTENDANCE_STATUS } = require('./attendance.model')

const courseParams = z.object({ courseId: objectId })

const markSchema = z.object({
  params: courseParams,
  body: z.object({
    date: isoDate,
    records: z
      .array(
        z.object({
          studentId: objectId,
          status: z.enum(ATTENDANCE_STATUS)
        })
      )
      .min(1)
      .max(500)
      .refine(
        (records) =>
          new Set(records.map((record) => record.studentId.toLowerCase()))
            .size === records.length,
        'Each student may appear only once'
      )
  })
})

const courseListSchema = z.object({
  params: courseParams,
  query: z
    .object({ from: isoDate.optional(), to: isoDate.optional() })
    .refine(
      ({ from, to }) => !from || !to || from <= to,
      'from must not be after to'
    )
})

const mineSchema = z.object({
  query: z.object({ courseId: objectId.optional() })
})

module.exports = { markSchema, courseListSchema, mineSchema }
