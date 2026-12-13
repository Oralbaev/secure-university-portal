const path = require('path')

/**
 * Allowed upload types. The stored MIME type comes from this table, never
 * from the client, and the file content must start with the expected magic
 * bytes so a renamed executable or HTML page is rejected.
 */
const FILE_TYPES = {
  pdf: { mimeType: 'application/pdf', magic: [Buffer.from('%PDF-')] },
  png: {
    mimeType: 'image/png',
    magic: [Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])]
  },
  jpg: { mimeType: 'image/jpeg', magic: [Buffer.from([0xff, 0xd8, 0xff])] },
  jpeg: { mimeType: 'image/jpeg', magic: [Buffer.from([0xff, 0xd8, 0xff])] },
  // Office Open XML documents are ZIP containers.
  docx: {
    mimeType:
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    magic: [Buffer.from([0x50, 0x4b, 0x03, 0x04])]
  }
}

const ALLOWED_EXTENSIONS = Object.keys(FILE_TYPES)

const extensionOf = (fileName) =>
  path.extname(String(fileName || '')).slice(1).toLowerCase()

/**
 * Returns the file type for an upload, or null when the extension is not
 * allowed or the content does not match it.
 *
 * @param {string} fileName client-supplied name
 * @param {Buffer} content file bytes
 */
const detectFileType = (fileName, content) => {
  const extension = extensionOf(fileName)
  if (!Object.prototype.hasOwnProperty.call(FILE_TYPES, extension)) {
    return null
  }
  const type = FILE_TYPES[extension]
  const matches = type.magic.some(
    (signature) =>
      Buffer.isBuffer(content) &&
      content.length >= signature.length &&
      content.subarray(0, signature.length).equals(signature)
  )
  return matches ? { extension, mimeType: type.mimeType } : null
}

/**
 * Makes a client file name safe to store and to echo in a
 * Content-Disposition header: no directories, control characters, quotes or
 * path separators, no unpaired UTF-16 surrogates, and a bounded length.
 */
const replaceLoneSurrogates = (value) =>
  value.replace(
    /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g,
    '_'
  )

const sanitizeFileName = (fileName) => {
  const base = path.basename(String(fileName || '').replace(/\\/g, '/'))
  const cleaned = replaceLoneSurrogates(
    // eslint-disable-next-line no-control-regex
    base.replace(/[\u0000-\u001f\u007f"<>:|?*/\\]/g, '_')
  ).trim()

  const safe = cleaned.replace(/^[.\s]+/, '') || 'file'

  if (safe.length <= 255) return safe

  const extension = path.extname(safe).slice(0, 10)
  const shortened = safe.slice(0, 255 - extension.length) + extension

  return replaceLoneSurrogates(shortened).trim() || 'file'
}

/** Content-Disposition value with an ASCII fallback and an RFC 5987 name. */
const contentDisposition = (fileName) => {
  const ascii = fileName.replace(/[^\x20-\x7e]/g, '_').replace(/[%;]/g, '_')
  const encoded = encodeURIComponent(fileName).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`
  )
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`
}

module.exports = {
  FILE_TYPES,
  ALLOWED_EXTENSIONS,
  detectFileType,
  sanitizeFileName,
  contentDisposition
}
