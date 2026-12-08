const express = require('express')
const RequestsControllers = require('./requests.controller')
const requireRole = require('../../helpers/auth/requireRole')
const ROLES = require('../users/helpers/roles')
const { validate } = require('../../helpers/validate')
const { wrapAsync } = require('../../helpers/middlewares')
const {
  createSchema,
  mineSchema,
  listSchema,
  idSchema,
  reviewSchema
} = require('./requests.validator')

const router = express.Router()

const student = requireRole(ROLES.STUDENT)
const staffOrAdmin = requireRole(ROLES.ADMIN, ROLES.STAFF)

router.post(
  '/',
  student,
  validate(createSchema),
  wrapAsync(RequestsControllers.create)
)
router.get(
  '/me',
  student,
  validate(mineSchema),
  wrapAsync(RequestsControllers.mine)
)
router.get(
  '/',
  staffOrAdmin,
  validate(listSchema),
  wrapAsync(RequestsControllers.list)
)
// Ownership is checked in the service: the owner or staff/admin.
router.get(
  '/:id',
  requireRole(ROLES.STUDENT, ROLES.STAFF, ROLES.ADMIN),
  validate(idSchema),
  wrapAsync(RequestsControllers.get)
)
router.post(
  '/:id/cancel',
  student,
  validate(idSchema),
  wrapAsync(RequestsControllers.cancel)
)
router.put(
  '/:id/review',
  staffOrAdmin,
  validate(reviewSchema),
  wrapAsync(RequestsControllers.review)
)

module.exports = { name: 'requests', router }
