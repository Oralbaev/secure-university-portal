const express = require('express')
const ScheduleControllers = require('./schedule.controller')
const requireRole = require('../../helpers/auth/requireRole')
const ROLES = require('../users/helpers/roles')
const { validate } = require('../../helpers/validate')
const { wrapAsync } = require('../../helpers/middlewares')
const {
  createSchema,
  updateSchema,
  idSchema,
  courseSchema
} = require('./schedule.validator')

const router = express.Router()

const academicUser = requireRole(
  ROLES.ADMIN,
  ROLES.STAFF,
  ROLES.TEACHER,
  ROLES.STUDENT
)
const staffOrAdmin = requireRole(ROLES.ADMIN, ROLES.STAFF)

router.get('/me', academicUser, wrapAsync(ScheduleControllers.mine))
router.get(
  '/courses/:courseId',
  academicUser,
  validate(courseSchema),
  wrapAsync(ScheduleControllers.forCourse)
)
router.post(
  '/',
  staffOrAdmin,
  validate(createSchema),
  wrapAsync(ScheduleControllers.create)
)
router.put(
  '/:id',
  staffOrAdmin,
  validate(updateSchema),
  wrapAsync(ScheduleControllers.update)
)
router.delete(
  '/:id',
  staffOrAdmin,
  validate(idSchema),
  wrapAsync(ScheduleControllers.remove)
)

module.exports = { name: 'schedule', router }
