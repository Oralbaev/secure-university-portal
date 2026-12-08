const { z } = require('zod')

/**
 * A strict 24-character hex ObjectId. mongoose.Types.ObjectId.isValid() also
 * accepts any 12-character string, which is too permissive for route input.
 */
const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id')

const pagination = {
  page: z.coerce.number().int().min(1).max(10000).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional()
}

/** Calendar date in YYYY-MM-DD form, interpreted as a UTC day. */
const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD')
  .refine(
    (value) => {
      const date = new Date(`${value}T00:00:00Z`)
      return (
        !Number.isNaN(date.getTime()) &&
        date.toISOString().slice(0, 10) === value
      )
    },
    { message: 'Invalid date' }
  )

/** 24-hour HH:MM time. */
const clockTime = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Expected HH:MM (24-hour)')

const idParams = z.object({ id: objectId })

module.exports = { objectId, pagination, isoDate, clockTime, idParams }
