const HttpError = require('../../helpers/errors/HttpError')
const { Courses, Enrollments } = require('../../models')
const { ENROLLMENT_STATUS } = require('./enrollments.model')
const {
  isStudent,
  isTeacher,
  canViewCourse,
  canViewCourseRoster,
  canManageCourseRecords
} = require('../../helpers/auth/access')

/**
 * Course lookups combined with the access policy. A caller who may not use a
 * course gets the same 404 as for a missing course, so course-specific
 * records cannot be probed by id.
 */

const COURSE_NOT_FOUND = new HttpError(
  404,
  'Course not found',
  'COURSE_NOT_FOUND'
)

const isEnrolled = async (studentId, courseId) =>
  Boolean(
    await Enrollments.exists({
      student: studentId,
      course: courseId,
      status: ENROLLMENT_STATUS.ENROLLED,
      isDeleted: false
    })
  )

const findCourseOrFail = async (courseId) => {
  const course = await Courses.findOne({ _id: courseId, isDeleted: false })
  if (!course) throw COURSE_NOT_FOUND
  return course
}

const findWithPolicy = async (courseId, policy) => {
  const course = await Courses.findOne({ _id: courseId, isDeleted: false })
  if (!course || !(await policy(course))) throw COURSE_NOT_FOUND
  return course
}

/** Staff/admin, the course teacher, or an enrolled student. */
const findViewableCourseOrFail = (user, courseId) =>
  findWithPolicy(courseId, async (course) =>
    canViewCourse(user, course, {
      isEnrolled: isStudent(user)
        ? await isEnrolled(user._id, course._id)
        : false
    })
  )

/** Staff/admin or the course teacher. */
const findRosterViewableCourseOrFail = (user, courseId) =>
  findWithPolicy(courseId, (course) => canViewCourseRoster(user, course))

/** Admin or the course teacher (attendance marking). */
const findManageableCourseOrFail = (user, courseId) =>
  findWithPolicy(courseId, (course) => canManageCourseRecords(user, course))

/**
 * Courses a user is personally attached to: active enrollments for a
 * student, assigned courses for a teacher, none for other roles.
 */
const personalCourseIds = async (user) => {
  if (isStudent(user)) {
    const enrollments = await Enrollments.find({
      student: user._id,
      status: ENROLLMENT_STATUS.ENROLLED,
      isDeleted: false
    }).select('course')
    return enrollments.map((enrollment) => enrollment.course)
  }

  if (isTeacher(user)) {
    const courses = await Courses.find({
      teacher: user._id,
      isDeleted: false
    }).select('_id')
    return courses.map((course) => course._id)
  }

  return []
}

module.exports = {
  COURSE_NOT_FOUND,
  isEnrolled,
  findCourseOrFail,
  findViewableCourseOrFail,
  findRosterViewableCourseOrFail,
  findManageableCourseOrFail,
  personalCourseIds
}
