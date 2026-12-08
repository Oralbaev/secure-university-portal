const BaseService = require('../../helpers/base-service/BaseService')
const HttpError = require('../../helpers/errors/HttpError')
const { Enrollments, Users } = require('../../models')
const ROLES = require('../users/helpers/roles')
const { ENROLLMENT_STATUS } = require('./enrollments.model')
const { findCourseOrFail } = require('./course-access')

const NOT_FOUND = new HttpError(
  404,
  'Enrollment not found',
  'ENROLLMENT_NOT_FOUND'
)

const toPerson = (user) =>
  user?._id
    ? {
        id: user._id,
        username: user.username,
        firstName: user.firstName,
        lastName: user.lastName
      }
    : null

const toPublicEnrollment = (enrollment) => ({
  id: enrollment._id,
  semester: enrollment.semester,
  status: enrollment.status,
  student: enrollment.student?._id
    ? toPerson(enrollment.student)
    : enrollment.student,
  course: enrollment.course?._id
    ? {
        id: enrollment.course._id,
        code: enrollment.course.code,
        title: enrollment.course.title,
        credits: enrollment.course.credits,
        teacher: toPerson(enrollment.course.teacher)
      }
    : enrollment.course
})

class EnrollmentsService extends BaseService {
  constructor() {
    super({ Model: Enrollments, errorsEnum: { NOT_FOUND } })
  }

  async _assertStudent(studentId) {
    const student = await Users.exists({
      _id: studentId,
      role: ROLES.STUDENT,
      isDeleted: false
    })
    if (!student) {
      throw new HttpError(404, 'Student not found', 'STUDENT_NOT_FOUND')
    }
  }

  /** Enrolls a student, or re-activates a dropped enrollment. */
  async enroll({ studentId, courseId, semester }) {
    await this._assertStudent(studentId)
    await findCourseOrFail(courseId)

    const existing = await this.Model.findOne({
      student: studentId,
      course: courseId,
      semester,
      isDeleted: false
    })

    if (existing?.status === ENROLLMENT_STATUS.ENROLLED) {
      throw new HttpError(
        409,
        'Student is already enrolled in this course for the semester',
        'ALREADY_ENROLLED'
      )
    }

    if (existing) {
      existing.status = ENROLLMENT_STATUS.ENROLLED
      await existing.save()
      return existing
    }

    return this.create({ student: studentId, course: courseId, semester })
  }

  async drop(enrollmentId) {
    const enrollment = await this.Model.findOneAndUpdate(
      {
        _id: enrollmentId,
        status: ENROLLMENT_STATUS.ENROLLED,
        isDeleted: false
      },
      { $set: { status: ENROLLMENT_STATUS.DROPPED } },
      { new: true }
    )
    if (!enrollment) throw NOT_FOUND
    return enrollment
  }

  /** A student's own active enrollments. */
  async forStudent(studentId, { semester } = {}) {
    const enrollments = await this.Model.find({
      student: studentId,
      status: ENROLLMENT_STATUS.ENROLLED,
      isDeleted: false,
      ...(semester ? { semester } : {})
    })
      .sort({ semester: -1 })
      .populate({
        path: 'course',
        match: { isDeleted: false },
        select: 'code title credits teacher',
        populate: { path: 'teacher', select: 'username firstName lastName' }
      })

    return enrollments
      .filter((enrollment) => enrollment.course)
      .map(toPublicEnrollment)
  }

  /** Active students of one course. The caller must be authorized already. */
  async roster(courseId, { semester } = {}) {
    const enrollments = await this.Model.find({
      course: courseId,
      status: ENROLLMENT_STATUS.ENROLLED,
      isDeleted: false,
      ...(semester ? { semester } : {})
    }).populate({
      path: 'student',
      select: 'username firstName lastName',
      match: { isDeleted: false }
    })

    return enrollments
      .filter((enrollment) => enrollment.student)
      .map((enrollment) => ({
        enrollmentId: enrollment._id,
        semester: enrollment.semester,
        ...toPerson(enrollment.student)
      }))
      .sort((a, b) => a.username.localeCompare(b.username))
  }
}

const enrollmentsService = new EnrollmentsService()
enrollmentsService.toPublicEnrollment = toPublicEnrollment

module.exports = enrollmentsService
