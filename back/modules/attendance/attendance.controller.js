const attendanceService = require('./attendance.service')
const auditService = require('../audit/audit.service')
const {
  findManageableCourseOrFail,
  findRosterViewableCourseOrFail
} = require('../enrollments/course-access')

const AttendanceControllers = {
  /** Marks a day of attendance: the course teacher or an admin only. */
  mark: async (req, res) => {
    const course = await findManageableCourseOrFail(
      req.user,
      req.params.courseId
    )

    const result = await attendanceService.mark({
      course,
      date: req.body.date,
      records: req.body.records,
      markedBy: req.user._id
    })

    await auditService.record({
      req,
      action: 'attendance.mark',
      targetType: 'course',
      targetId: course._id,
      details: { date: req.body.date, count: result.count }
    })

    return res.json({ status: 'success', ...result })
  },

  /** Course-wide attendance: the course teacher, staff or admin. */
  forCourse: async (req, res) => {
    const course = await findRosterViewableCourseOrFail(
      req.user,
      req.params.courseId
    )
    const records = await attendanceService.forCourse(course._id, req.query)
    return res.json({ status: 'success', records })
  },

  /** The authenticated student's own attendance. */
  mine: async (req, res) => {
    const courses = await attendanceService.forStudent(
      req.user._id,
      req.query
    )
    return res.json({ status: 'success', courses })
  }
}

module.exports = AttendanceControllers
