const assert = require('node:assert/strict')
const test = require('node:test')

const access = require('../helpers/auth/access')

const user = (id, role, extra = {}) => ({
  _id: id,
  role,
  isDeleted: false,
  status: 'active',
  ...extra
})

const admin = user('a1', 'admin')
const staff = user('st1', 'staff')
const teacher = user('t1', 'teacher')
const otherTeacher = user('t2', 'teacher')
const student = user('s1', 'student')
const otherStudent = user('s2', 'student')
// A course whose teacher field is populated, as returned by Mongoose.
const course = { _id: 'c1', teacher: { _id: 't1', username: 'teacher1' } }

test('only the assigned teacher or an admin may manage course records', () => {
  assert.equal(access.canManageCourseRecords(admin, course), true)
  assert.equal(access.canManageCourseRecords(teacher, course), true)
  assert.equal(access.canManageCourseRecords(otherTeacher, course), false)
  assert.equal(access.canManageCourseRecords(staff, course), false)
  assert.equal(access.canManageCourseRecords(student, course), false)
  assert.equal(access.canManageCourseRecords(undefined, course), false)
})

test('a student who claims to be a course teacher is still refused', () => {
  const studentWithTeacherId = user('t1', 'student')
  assert.equal(access.canManageCourseRecords(studentWithTeacherId, course), false)
})

test('rosters are visible to staff, admins and the course teacher only', () => {
  assert.equal(access.canViewCourseRoster(staff, course), true)
  assert.equal(access.canViewCourseRoster(admin, course), true)
  assert.equal(access.canViewCourseRoster(teacher, course), true)
  assert.equal(access.canViewCourseRoster(otherTeacher, course), false)
  assert.equal(access.canViewCourseRoster(student, course), false)
})

test('students view a course only when enrolled', () => {
  assert.equal(access.canViewCourse(student, course, { isEnrolled: true }), true)
  assert.equal(access.canViewCourse(student, course, { isEnrolled: false }), false)
  assert.equal(access.canViewCourse(student, course), false)
})

test('owned records are visible to the owner and staff, not other students', () => {
  assert.equal(access.canAccessOwnedRecord(student, 's1'), true)
  assert.equal(access.canAccessOwnedRecord(otherStudent, 's1'), false)
  assert.equal(access.canAccessOwnedRecord(staff, 's1'), true)
  assert.equal(access.canAccessOwnedRecord(admin, 's1'), true)
  assert.equal(access.canAccessOwnedRecord(teacher, 's1'), false)
})

test('deleted accounts lose every role-based permission', () => {
  const deletedAdmin = user('a2', 'admin', { isDeleted: true })
  assert.equal(access.isAdmin(deletedAdmin), false)
  assert.equal(access.canAccessOwnedRecord(deletedAdmin, 's1'), false)
  assert.equal(
    access.canAccessOwnedRecord(user('s1', 'student', { isDeleted: true }), 's1'),
    false
  )
})

test('messages are readable by their two participants only, not admins', () => {
  const message = { sender: { _id: 's1' }, recipient: 't1' }
  assert.equal(access.isMessageParticipant(student, message), true)
  assert.equal(access.isMessageParticipant(teacher, message), true)
  assert.equal(access.isMessageParticipant(otherStudent, message), false)
  assert.equal(access.isMessageParticipant(admin, message), false)
})

test('students may message teachers and staff but not other students', () => {
  assert.equal(access.canMessage(student, teacher), true)
  assert.equal(access.canMessage(student, staff), true)
  assert.equal(access.canMessage(student, otherStudent), false)
  assert.equal(access.canMessage(teacher, student), true)
  assert.equal(access.canMessage(student, student), false)
  assert.equal(access.canMessage(student, null), false)
  assert.equal(
    access.canMessage(student, user('t3', 'teacher', { status: 'inactive' })),
    false
  )
})

test('sameId compares raw ids, ObjectId-like values and populated documents', () => {
  assert.equal(access.sameId('x', 'x'), true)
  assert.equal(access.sameId({ _id: 'x' }, 'x'), true)
  assert.equal(access.sameId({ _id: 'x' }, { _id: 'y' }), false)
  assert.equal(access.sameId(null, null), false)
  assert.equal(access.sameId(undefined, 'x'), false)
})
