const filesService = require('./files.service')
const auditService = require('../audit/audit.service')
const logger = require('../../helpers/observability/logger')
const HttpError = require('../../helpers/errors/HttpError')
const { isStaffOrAdmin } = require('../../helpers/auth/access')
const { contentDisposition } = require('./file-types')

const { toPublicFile } = filesService

const listFor = async (ownerId, { page, limit }) => {
  const result = await filesService.paginate({
    filter: { owner: ownerId },
    sorter: { created_at: -1 },
    pagination: { page, limit }
  })
  return {
    files: result.docs.map(toPublicFile),
    pagination: {
      total: result.totalDocs,
      page: result.page,
      pages: result.totalPages
    }
  }
}

const FilesControllers = {
  upload: async (req, res) => {
    const { description, studentId } = req.body
    if (studentId && !isStaffOrAdmin(req.user)) {
      throw new HttpError(
        403,
        'Only staff can upload for another user',
        'FORBIDDEN'
      )
    }

    const file = await filesService.upload(req.user, req.file, {
      description,
      studentId
    })

    await auditService.record({
      req,
      action: 'file.upload',
      targetType: 'studentFile',
      targetId: file._id,
      details: { owner: String(file.owner), size: file.size }
    })

    return res.status(201).json({ status: 'success', file: toPublicFile(file) })
  },

  mine: async (req, res) => {
    const result = await listFor(req.user._id, req.query)
    return res.json({ status: 'success', ...result })
  },

  forStudent: async (req, res) => {
    const result = await listFor(req.params.studentId, req.query)
    return res.json({ status: 'success', ...result })
  },

  download: async (req, res) => {
    const { file, stream } = await filesService.openForDownload(
      req.user,
      req.params.id
    )

    res.set({
      'Content-Type': file.mimeType,
      'Content-Length': String(file.size),
      'Content-Disposition': contentDisposition(file.originalName)
    })
    stream.on('error', (error) => {
      logger.error({ err: error }, 'file stream failed')
      res.destroy(error)
    })
    stream.pipe(res)
  },

  remove: async (req, res) => {
    const file = await filesService.remove(req.user, req.params.id)

    await auditService.record({
      req,
      action: 'file.delete',
      targetType: 'studentFile',
      targetId: file._id,
      details: { owner: String(file.owner) }
    })

    return res.json({ status: 'success' })
  }
}

module.exports = FilesControllers
