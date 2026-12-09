const crypto = require('crypto')
const fs = require('fs')
const path = require('path')
const BaseService = require('../../helpers/base-service/BaseService')
const HttpError = require('../../helpers/errors/HttpError')
const config = require('../../config')
const { StudentFiles, Users } = require('../../models')
const ROLES = require('../users/helpers/roles')
const { canAccessOwnedRecord } = require('../../helpers/auth/access')
const {
  ALLOWED_EXTENSIONS,
  detectFileType,
  sanitizeFileName
} = require('./file-types')

const NOT_FOUND = new HttpError(404, 'File not found', 'FILE_NOT_FOUND')
const MAX_FILES_PER_OWNER = 100
const STORED_NAME = /^[a-f\d-]{36}\.[a-z]{3,4}$/

/** Absolute path of a stored file, refusing anything outside UPLOAD_DIR. */
const storedPath = (storedName) => {
  if (!STORED_NAME.test(storedName)) {
    throw new Error('Refusing to use an unexpected stored file name')
  }
  // storedName is server-generated (<uuid>.<ext>) and matched against
  // STORED_NAME above, so it cannot contain separators or "..".
  return path.join(config.UPLOAD_DIR, storedName) // nosemgrep: javascript.lang.security.audit.path-traversal.path-join-resolve-traversal.path-join-resolve-traversal
}

const toPublicFile = (file) => ({
  id: file._id,
  name: file.originalName,
  mimeType: file.mimeType,
  size: file.size,
  description: file.description,
  owner: file.owner?._id || file.owner,
  uploadedAt: file.created_at
})

class FilesService extends BaseService {
  constructor() {
    super({ Model: StudentFiles, errorsEnum: { NOT_FOUND } })
  }

  async _resolveOwner(user, studentId) {
    if (!studentId) return user._id
    // Staff/admin may file a document on a student's behalf.
    const student = await Users.exists({
      _id: studentId,
      role: ROLES.STUDENT,
      isDeleted: false
    })
    if (!student) {
      throw new HttpError(404, 'Student not found', 'STUDENT_NOT_FOUND')
    }
    return student._id
  }

  async upload(user, file, { description, studentId } = {}) {
    if (!file?.buffer?.length) {
      throw new HttpError(400, 'A non-empty file is required', 'FILE_REQUIRED')
    }

    const type = detectFileType(file.originalname, file.buffer)
    if (!type) {
      throw new HttpError(
        415,
        `Allowed file types: ${ALLOWED_EXTENSIONS.join(', ')}`,
        'UNSUPPORTED_FILE_TYPE'
      )
    }

    const owner = await this._resolveOwner(user, studentId)
    const count = await this.Model.countDocuments({ owner, isDeleted: false })
    if (count >= MAX_FILES_PER_OWNER) {
      throw new HttpError(
        409,
        `At most ${MAX_FILES_PER_OWNER} files can be stored`,
        'FILE_QUOTA_EXCEEDED'
      )
    }

    const storedName = `${crypto.randomUUID()}.${type.extension}`
    await fs.promises.mkdir(config.UPLOAD_DIR, { recursive: true })
    // 'wx' fails instead of overwriting; 0600 keeps it private on POSIX.
    await fs.promises.writeFile(storedPath(storedName), file.buffer, {
      flag: 'wx',
      mode: 0o600
    })

    try {
      return await this.create({
        owner,
        originalName: sanitizeFileName(file.originalname),
        storedName,
        mimeType: type.mimeType,
        size: file.buffer.length,
        sha256: crypto.createHash('sha256').update(file.buffer).digest('hex'),
        description,
        uploadedBy: user._id
      })
    } catch (error) {
      await fs.promises.unlink(storedPath(storedName)).catch(() => {})
      throw error
    }
  }

  /** The owner or staff/admin; everyone else gets 404. */
  async findAccessibleOrFail(user, id, { withStoredName = false } = {}) {
    const file = await this.Model.findOne({
      _id: id,
      isDeleted: false
    }).select(withStoredName ? '+storedName' : '')
    if (!file || !canAccessOwnedRecord(user, file.owner)) throw NOT_FOUND
    return file
  }

  async openForDownload(user, id) {
    const file = await this.findAccessibleOrFail(user, id, {
      withStoredName: true
    })
    const filePath = storedPath(file.storedName)
    try {
      await fs.promises.access(filePath, fs.constants.R_OK)
    } catch {
      throw NOT_FOUND
    }
    return { file, stream: fs.createReadStream(filePath) }
  }

  async remove(user, id) {
    const file = await this.findAccessibleOrFail(user, id, {
      withStoredName: true
    })
    await this.Model.updateOne({ _id: file._id }, { $set: { isDeleted: true } })
    await fs.promises.unlink(storedPath(file.storedName)).catch((error) => {
      if (error.code !== 'ENOENT') throw error
    })
    return file
  }
}

const filesService = new FilesService()
filesService.toPublicFile = toPublicFile

module.exports = filesService
