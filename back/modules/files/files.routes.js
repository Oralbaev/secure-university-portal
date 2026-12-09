const express = require('express')
const multer = require('multer')
const FilesControllers = require('./files.controller')
const requireUser = require('../../helpers/auth/requireUser')
const requireRole = require('../../helpers/auth/requireRole')
const ROLES = require('../users/helpers/roles')
const config = require('../../config')
const { validate } = require('../../helpers/validate')
const { wrapAsync } = require('../../helpers/middlewares')
const { createRateLimiter } = require('../../helpers/middlewares/security')
const {
  uploadSchema,
  listSchema,
  studentListSchema,
  idSchema
} = require('./files.validator')

const router = express.Router()

// Files are held in memory, checked, then written under a random name.
// The limits bound memory use per request.
const upload = multer({
  storage: multer.memoryStorage(),
  defParamCharset: 'utf8',
  limits: {
    fileSize: config.MAX_UPLOAD_BYTES,
    files: 1,
    fields: 5,
    parts: 6,
    fieldNameSize: 100,
    fieldSize: 4 * 1024
  }
})

const uploadLimiter = createRateLimiter({
  windowMs: 60 * 60 * 1000,
  max: 30,
  key: (req) => `user:${req.user._id}`,
  code: 'UPLOAD_RATE_LIMITED'
})

router.use(requireUser)

router.post(
  '/',
  uploadLimiter,
  upload.single('file'),
  validate(uploadSchema),
  wrapAsync(FilesControllers.upload)
)
router.get('/me', validate(listSchema), wrapAsync(FilesControllers.mine))
router.get(
  '/students/:studentId',
  requireRole(ROLES.ADMIN, ROLES.STAFF),
  validate(studentListSchema),
  wrapAsync(FilesControllers.forStudent)
)
// Ownership is checked in the service: the owner or staff/admin.
router.get(
  '/:id/download',
  validate(idSchema),
  wrapAsync(FilesControllers.download)
)
router.delete('/:id', validate(idSchema), wrapAsync(FilesControllers.remove))

module.exports = { name: 'files', router }
