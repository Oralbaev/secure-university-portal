const scheduleService = require('./schedule.service')
const auditService = require('../audit/audit.service')
const {
  findCourseOrFail,
  personalCourseIds
} = require('../enrollments/course-access')

const ScheduleControllers = {
  /** Weekly timetable for the user's own courses (student or teacher). */
  mine: async (req, res) => {
    const courseIds = await personalCourseIds(req.user)
    const slots = await scheduleService.forCourses(courseIds)
    return res.json({ status: 'success', slots })
  },

  /**
   * Timetable of one course. The course catalogue is readable by every
   * signed-in user, so its meeting times are too.
   */
  forCourse: async (req, res) => {
    const course = await findCourseOrFail(req.params.courseId)
    const slots = await scheduleService.forCourses([course._id])
    return res.json({ status: 'success', slots })
  },

  create: async (req, res) => {
    const slot = await scheduleService.createSlot(req.body)

    await auditService.record({
      req,
      action: 'schedule.create',
      targetType: 'scheduleSlot',
      targetId: slot._id
    })

    return res.status(201).json({
      status: 'success',
      slot: scheduleService.toPublicSlot(slot)
    })
  },

  update: async (req, res) => {
    const slot = await scheduleService.updateSlot(req.params.id, req.body)

    await auditService.record({
      req,
      action: 'schedule.update',
      targetType: 'scheduleSlot',
      targetId: slot._id
    })

    return res.json({
      status: 'success',
      slot: scheduleService.toPublicSlot(slot)
    })
  },

  remove: async (req, res) => {
    await scheduleService.deleteOneOrFail(req.params.id)

    await auditService.record({
      req,
      action: 'schedule.delete',
      targetType: 'scheduleSlot',
      targetId: req.params.id
    })

    return res.json({ status: 'success' })
  }
}

module.exports = ScheduleControllers
