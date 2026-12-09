const ROLES = require('../../modules/users/helpers/roles')

/**
 * Pure authorization policy. Controllers and services call these helpers so
 * every rule lives in one place and can be unit tested without a database.
 *
 * Identity always comes from the authenticated server-side user (req.user),
 * never from a client-supplied id.
 */

const toId = (value) => {
  if (value === null || value === undefined) return null
  if (typeof value === 'object' && value._id !== undefined) {
    return String(value._id)
  }
  return String(value)
}

const sameId = (a, b) => {
  const left = toId(a)
  return left !== null && left === toId(b)
}

const hasRole = (user, ...roles) =>
  Boolean(user) && !user.isDeleted && roles.includes(user.role)

const isAdmin = (user) => hasRole(user, ROLES.ADMIN)
const isStaffOrAdmin = (user) => hasRole(user, ROLES.ADMIN, ROLES.STAFF)
const isTeacher = (user) => hasRole(user, ROLES.TEACHER)
const isStudent = (user) => hasRole(user, ROLES.STUDENT)

/** The user is the teacher assigned to this course. */
const isCourseTeacher = (user, course) =>
  isTeacher(user) && Boolean(course) && sameId(course.teacher, user)

/**
 * Grading and attendance marking: the assigned teacher, or an admin.
 * Staff can manage enrollments and timetables but cannot change grades.
 */
const canManageCourseRecords = (user, course) =>
  isAdmin(user) || isCourseTeacher(user, course)

/** Roster and course-wide attendance views. */
const canViewCourseRoster = (user, course) =>
  isStaffOrAdmin(user) || isCourseTeacher(user, course)

/** Course details and timetable: roster viewers plus enrolled students. */
const canViewCourse = (user, course, { isEnrolled = false } = {}) =>
  canViewCourseRoster(user, course) || (isStudent(user) && isEnrolled)

/** Records owned by one user (requests, files): the owner or staff/admin. */
const canAccessOwnedRecord = (user, ownerId) =>
  isStaffOrAdmin(user) ||
  (Boolean(user) && !user.isDeleted && sameId(ownerId, user))

/** Messages: only the two participants. Admins do not read private mail. */
const isMessageParticipant = (user, message) =>
  Boolean(user && message) &&
  (sameId(message.sender, user) || sameId(message.recipient, user))

/**
 * Students may message teachers, staff and admins, but not other students.
 * Other roles may message anyone. This limits student-to-student spam and
 * harassment through the portal.
 */
const canMessage = (sender, recipient) => {
  if (!sender || !recipient || sender.isDeleted || recipient.isDeleted) {
    return false
  }
  if (recipient.status && recipient.status !== 'active') return false
  if (sameId(sender, recipient)) return false
  if (isStudent(sender)) return recipient.role !== ROLES.STUDENT
  return true
}

module.exports = {
  toId,
  sameId,
  hasRole,
  isAdmin,
  isStaffOrAdmin,
  isTeacher,
  isStudent,
  isCourseTeacher,
  canManageCourseRecords,
  canViewCourseRoster,
  canViewCourse,
  canAccessOwnedRecord,
  isMessageParticipant,
  canMessage
}
