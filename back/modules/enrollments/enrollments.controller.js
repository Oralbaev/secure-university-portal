const enrollmentsService = require('./enrollments.service')
const auditService = require('../audit/audit.service')
const { findRosterViewableCourseOrFail } = require('./course-access')

const { toPublicEnrollment } = enrollmentsService

const EnrollmentsControllers = {
  enroll: async (req, res) => {
    const enrollment = await enrollmentsService.enroll(req.body)

    await auditService.record({
      req,
      action: 'enrollment.create',
      targetType: 'enrollment',
      targetId: enrollment._id,
      details: req.body
    })

    return res
      .status(201)
      .json({ status: 'success', enrollment: toPublicEnrollment(enrollment) })
  },

  drop: async (req, res) => {
    const enrollment = await enrollmentsService.drop(req.params.id)

    await auditService.record({
      req,
      action: 'enrollment.drop',
      targetType: 'enrollment',
      targetId: enrollment._id
    })

    return res.json({
      status: 'success',
      enrollment: toPublicEnrollment(enrollment)
    })
  },

  /** The authenticated student's own courses. */
  mine: async (req, res) => {
    const enrollments = await enrollmentsService.forStudent(
      req.user._id,
      req.query
    )
    return res.json({ status: 'success', enrollments })
  },

  /** Course roster: the course teacher, staff or admin. */
  roster: async (req, res) => {
    const course = await findRosterViewableCourseOrFail(
      req.user,
      req.params.courseId
    )
    const students = await enrollmentsService.roster(course._id, req.query)
    return res.json({
      status: 'success',
      course: { id: course._id, code: course.code, title: course.title },
      students
    })
  }
}

module.exports = EnrollmentsControllers
