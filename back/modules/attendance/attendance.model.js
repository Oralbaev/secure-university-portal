const mongoose = require('mongoose')
const SCHEMAS = require('../../constants/schemas')
const timestamps = require('../../constants/timestamps')

const ATTENDANCE_STATUS = ['present', 'absent', 'late', 'excused']

const attendanceSchema = new mongoose.Schema(
  {
    course: {
      type: mongoose.Schema.Types.ObjectId,
      ref: SCHEMAS.COURSES,
      required: true
    },
    student: {
      type: mongoose.Schema.Types.ObjectId,
      ref: SCHEMAS.USERS,
      required: true,
      index: true
    },
    // Midnight UTC of the class day.
    date: { type: Date, required: true },
    status: { type: String, enum: ATTENDANCE_STATUS, required: true },
    markedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: SCHEMAS.USERS,
      required: true
    },
    isDeleted: { type: Boolean, default: false }
  },
  { timestamps }
)

attendanceSchema.index({ course: 1, student: 1, date: 1 }, { unique: true })
attendanceSchema.index({ course: 1, date: 1 })

module.exports = {
  schema: attendanceSchema,
  name: SCHEMAS.ATTENDANCE,
  ATTENDANCE_STATUS
}
