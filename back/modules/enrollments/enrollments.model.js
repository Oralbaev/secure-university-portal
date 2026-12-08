const mongoose = require('mongoose')
const SCHEMAS = require('../../constants/schemas')
const timestamps = require('../../constants/timestamps')

const ENROLLMENT_STATUS = {
  ENROLLED: 'enrolled',
  DROPPED: 'dropped'
}

/**
 * Course membership: which students take which course in which semester.
 * Rosters, attendance, timetables and inbox contacts are derived from it.
 * Grades remain in the grades module.
 */
const enrollmentSchema = new mongoose.Schema(
  {
    student: {
      type: mongoose.Schema.Types.ObjectId,
      ref: SCHEMAS.USERS,
      required: true,
      index: true
    },
    course: {
      type: mongoose.Schema.Types.ObjectId,
      ref: SCHEMAS.COURSES,
      required: true,
      index: true
    },
    // Same format as grade records, e.g. "2026-fall".
    semester: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      match: /^\d{4}-(spring|summer|fall|winter)$/
    },
    status: {
      type: String,
      enum: Object.values(ENROLLMENT_STATUS),
      default: ENROLLMENT_STATUS.ENROLLED
    },
    isDeleted: { type: Boolean, default: false }
  },
  { timestamps }
)

enrollmentSchema.index(
  { student: 1, course: 1, semester: 1 },
  { unique: true, partialFilterExpression: { isDeleted: false } }
)

module.exports = {
  schema: enrollmentSchema,
  name: SCHEMAS.ENROLLMENTS,
  ENROLLMENT_STATUS
}
