const express = require('express')
const AttendanceControllers = require('./attendance.controller')
const requireRole = require('../../helpers/auth/requireRole')
const ROLES = require('../users/helpers/roles')
const { validate } = require('../../helpers/validate')
const { wrapAsync } = require('../../helpers/middlewares')
const {
  markSchema,
  courseListSchema,
  mineSchema
} = require('./attendance.validator')

const router = express.Router()

router.get(
  '/me',
  requireRole(ROLES.STUDENT),
  validate(mineSchema),
  wrapAsync(AttendanceControllers.mine)
)
// Course ownership is checked in the controller via course-access.
router.get(
  '/courses/:courseId',
  requireRole(ROLES.ADMIN, ROLES.STAFF, ROLES.TEACHER),
  validate(courseListSchema),
  wrapAsync(AttendanceControllers.forCourse)
)
router.put(
  '/courses/:courseId',
  requireRole(ROLES.ADMIN, ROLES.TEACHER),
  validate(markSchema),
  wrapAsync(AttendanceControllers.mark)
)

module.exports = { name: 'attendance', router }
