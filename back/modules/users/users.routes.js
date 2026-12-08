const express = require('express')
const UsersControllers = require('./users.controller')
const UsersAdminControllers = require('./users.admin.controller')
const requireUser = require('../../helpers/auth/requireUser')
const requireAdmin = require('../../helpers/auth/requireAdmin')
const requireRole = require('../../helpers/auth/requireRole')
const ROLES = require('./helpers/roles')
const { validate } = require('../../helpers/validate')
const {
  loginSchema,
  adminCreateSchema,
  adminUpdateSchema,
  adminListSchema,
  studentSearchSchema,
  adminIdSchema,
  resetPasswordSchema,
  changePasswordSchema
} = require('./users.validator')
const { wrapAsync } = require('../../helpers/middlewares')
const { createRateLimiter } = require('../../helpers/middlewares/security')
const router = express.Router()

const LOGIN_WINDOW_MS = 15 * 60 * 1000

// Slows password guessing against one account from one address...
const loginAccountLimiter = createRateLimiter({
  windowMs: LOGIN_WINDOW_MS,
  max: 10,
  key: (req) =>
    `${req.ip}|${String(req.body?.username || '').trim().toLowerCase()}`,
  code: 'LOGIN_RATE_LIMITED'
})
// ...and spraying many accounts from one address.
const loginIpLimiter = createRateLimiter({
  windowMs: LOGIN_WINDOW_MS,
  max: 50,
  code: 'LOGIN_RATE_LIMITED'
})

router.post(
  '/login',
  loginIpLimiter,
  loginAccountLimiter,
  validate(loginSchema),
  wrapAsync(UsersControllers.login)
)
router.get('/me', requireUser, wrapAsync(UsersControllers.currentUser))
router.get(
  '/students',
  requireRole(ROLES.ADMIN, ROLES.STAFF),
  validate(studentSearchSchema),
  wrapAsync(UsersControllers.searchStudents)
)
router.post('/logout', requireUser, wrapAsync(UsersControllers.logout))
router.post(
  '/change-password',
  requireUser,
  validate(changePasswordSchema),
  wrapAsync(UsersControllers.changePassword)
)
router.get(
  '/admin/users',
  requireAdmin,
  validate(adminListSchema),
  wrapAsync(UsersAdminControllers.list)
)
router.post(
  '/admin/users',
  requireAdmin,
  validate(adminCreateSchema),
  wrapAsync(UsersAdminControllers.create)
)
router.put(
  '/admin/users/:id',
  requireAdmin,
  validate(adminUpdateSchema),
  wrapAsync(UsersAdminControllers.update)
)
router.post(
  '/admin/users/:id/reset-password',
  requireAdmin,
  validate(resetPasswordSchema),
  wrapAsync(UsersAdminControllers.resetPassword)
)
router.delete(
  '/admin/users/:id',
  requireAdmin,
  validate(adminIdSchema),
  wrapAsync(UsersAdminControllers.remove)
)

module.exports = {
  name: 'users',
  router,
  loginLimiters: [loginIpLimiter, loginAccountLimiter]
}
