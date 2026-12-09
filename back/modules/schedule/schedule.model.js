const mongoose = require('mongoose')
const SCHEMAS = require('../../constants/schemas')
const timestamps = require('../../constants/timestamps')

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/

/** A weekly recurring class meeting. */
const scheduleSlotSchema = new mongoose.Schema(
  {
    course: {
      type: mongoose.Schema.Types.ObjectId,
      ref: SCHEMAS.COURSES,
      required: true,
      index: true
    },
    // 1 = Monday ... 6 = Saturday, matching the timetable page.
    dayOfWeek: { type: Number, required: true, min: 1, max: 6 },
    startTime: { type: String, required: true, match: TIME },
    endTime: { type: String, required: true, match: TIME },
    room: { type: String, trim: true, maxlength: 50 },
    isDeleted: { type: Boolean, default: false }
  },
  { timestamps }
)

module.exports = { schema: scheduleSlotSchema, name: SCHEMAS.SCHEDULE_SLOTS }
