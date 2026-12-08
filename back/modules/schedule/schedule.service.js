const BaseService = require('../../helpers/base-service/BaseService')
const HttpError = require('../../helpers/errors/HttpError')
const { ScheduleSlots, Courses } = require('../../models')

const NOT_FOUND = new HttpError(
  404,
  'Schedule slot not found',
  'SLOT_NOT_FOUND'
)

const COURSE_POPULATE = [
  {
    path: 'course',
    select: 'code title teacher',
    match: { isDeleted: false },
    populate: { path: 'teacher', select: 'firstName lastName' }
  }
]

const toPublicSlot = (slot) => ({
  id: slot._id,
  dayOfWeek: slot.dayOfWeek,
  startTime: slot.startTime,
  endTime: slot.endTime,
  room: slot.room,
  course: slot.course?._id
    ? {
        id: slot.course._id,
        code: slot.course.code,
        title: slot.course.title,
        teacher: slot.course.teacher?._id
          ? {
              firstName: slot.course.teacher.firstName,
              lastName: slot.course.teacher.lastName
            }
          : null
      }
    : slot.course
})

class ScheduleService extends BaseService {
  constructor() {
    super({
      Model: ScheduleSlots,
      defaulPopulateOptions: COURSE_POPULATE,
      errorsEnum: { NOT_FOUND }
    })
  }

  async _assertCourse(courseId) {
    if (!(await Courses.exists({ _id: courseId, isDeleted: false }))) {
      throw new HttpError(404, 'Course not found', 'COURSE_NOT_FOUND')
    }
  }

  /** Rejects a slot that would double-book its room. */
  async _assertRoomFree({ dayOfWeek, startTime, endTime, room }, excludeId) {
    if (!room) return
    const query = {
      room,
      dayOfWeek,
      isDeleted: false,
      // Half-open intervals overlap when each starts before the other ends.
      startTime: { $lt: endTime },
      endTime: { $gt: startTime }
    }
    if (excludeId) query._id = { $ne: excludeId }
    const clash = await this.Model.exists(query)
    if (clash) {
      throw new HttpError(
        409,
        'The room is already booked at that time',
        'ROOM_CONFLICT'
      )
    }
  }

  async createSlot({ courseId, ...slot }) {
    await this._assertCourse(courseId)
    await this._assertRoomFree(slot)
    const created = await this.create({ ...slot, course: courseId })
    return this.findByIdOrFail(created._id)
  }

  async updateSlot(id, changes) {
    const current = await this.findOneOrFail({ filter: { _id: id } })
    const next = {
      dayOfWeek: changes.dayOfWeek ?? current.dayOfWeek,
      startTime: changes.startTime ?? current.startTime,
      endTime: changes.endTime ?? current.endTime,
      room: changes.room ?? current.room
    }
    if (next.startTime >= next.endTime) {
      throw new HttpError(
        400,
        'startTime must be before endTime',
        'INVALID_TIME_RANGE'
      )
    }
    await this._assertRoomFree(next, current._id)
    return this.findByIdAndUpdateOrFail(id, { data: { $set: next } })
  }

  async forCourses(courseIds) {
    const slots = await this.find({
      filter: { course: { $in: courseIds } },
      sorter: { dayOfWeek: 1, startTime: 1 }
    })
    return slots.filter((slot) => slot.course).map(toPublicSlot)
  }
}

const scheduleService = new ScheduleService()
scheduleService.toPublicSlot = toPublicSlot

module.exports = scheduleService
