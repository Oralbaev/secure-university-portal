const express = require('express')
const EnrollmentsControllers = require('./enrollments.controller')
const requireRole = require('../../helpers/auth/requireRole')
const ROLES = require('../users/helpers/roles')
const { validate } = require('../../helpers/validate')
const { wrapAsync } = require('../../helpers/middlewares')
const {
  enrollSchema,
  idSchema,
  mineSchema,
  rosterSchema
} = require('./enrollments.validator')

const router = express.Router()

const staffOrAdmin = requireRole(ROLES.ADMIN, ROLES.STAFF)

router.get(
  '/me',
  requireRole(ROLES.STUDENT),
  validate(mineSchema),
  wrapAsync(EnrollmentsControllers.mine)
)
// Course ownership is checked in the controller: teacher of that course only.
router.get(
  '/courses/:courseId',
  requireRole(ROLES.ADMIN, ROLES.STAFF, ROLES.TEACHER),
  validate(rosterSchema),
  wrapAsync(EnrollmentsControllers.roster)
)
router.post(
  '/',
  staffOrAdmin,
  validate(enrollSchema),
  wrapAsync(EnrollmentsControllers.enroll)
)
router.delete(
  '/:id',
  staffOrAdmin,
  validate(idSchema),
  wrapAsync(EnrollmentsControllers.drop)
)

module.exports = { name: 'enrollments', router }
