const mongoose = require('mongoose')
const SCHEMAS = require('../../constants/schemas')
const timestamps = require('../../constants/timestamps')

const studentFileSchema = new mongoose.Schema(
  {
    owner: {
      type: mongoose.Schema.Types.ObjectId,
      ref: SCHEMAS.USERS,
      required: true,
      index: true
    },
    // Display name only; the file on disk uses storedName.
    originalName: { type: String, required: true, maxlength: 255 },
    // Random server-generated name: <uuid>.<ext>. Never client-controlled.
    storedName: { type: String, required: true, unique: true, select: false },
    mimeType: { type: String, required: true },
    size: { type: Number, required: true },
    sha256: { type: String, required: true },
    description: { type: String, maxlength: 500 },
    uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: SCHEMAS.USERS },
    isDeleted: { type: Boolean, default: false }
  },
  { timestamps }
)

module.exports = { schema: studentFileSchema, name: SCHEMAS.STUDENT_FILES }
