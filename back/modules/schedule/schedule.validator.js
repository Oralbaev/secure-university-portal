const { z } = require('zod')
const { objectId, clockTime, idParams } = require('../../helpers/validate')

const dayOfWeek = z.number().int().min(1).max(6)
const room = z
  .string()
  .trim()
  .regex(/^[\w .-]{1,50}$/, 'Letters, digits, spaces, dots and dashes only')

const startBeforeEnd = (slot) =>
  !slot.startTime || !slot.endTime || slot.startTime < slot.endTime

const createSchema = z.object({
  body: z
    .object({
      courseId: objectId,
      dayOfWeek,
      startTime: clockTime,
      endTime: clockTime,
      room: room.optional()
    })
    .refine(startBeforeEnd, 'startTime must be before endTime')
})

const updateSchema = z.object({
  params: idParams,
  body: z
    .object({
      dayOfWeek: dayOfWeek.optional(),
      startTime: clockTime.optional(),
      endTime: clockTime.optional(),
      room: room.optional()
    })
    .refine((body) => Object.keys(body).length > 0, 'Nothing to update')
    .refine(startBeforeEnd, 'startTime must be before endTime')
})

const idSchema = z.object({ params: idParams })
const courseSchema = z.object({ params: z.object({ courseId: objectId }) })

module.exports = { createSchema, updateSchema, idSchema, courseSchema }
