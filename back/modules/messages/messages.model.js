const mongoose = require('mongoose')
const SCHEMAS = require('../../constants/schemas')
const timestamps = require('../../constants/timestamps')

const messageSchema = new mongoose.Schema(
  {
    sender: {
      type: mongoose.Schema.Types.ObjectId,
      ref: SCHEMAS.USERS,
      required: true
    },
    recipient: {
      type: mongoose.Schema.Types.ObjectId,
      ref: SCHEMAS.USERS,
      required: true
    },
    subject: { type: String, required: true, trim: true, maxlength: 200 },
    body: { type: String, required: true, maxlength: 5000 },
    readAt: { type: Date, default: null },
    // Each side deletes independently; the other side keeps its copy.
    deletedBySender: { type: Boolean, default: false },
    deletedByRecipient: { type: Boolean, default: false },
    isDeleted: { type: Boolean, default: false }
  },
  { timestamps }
)

messageSchema.index({ recipient: 1, created_at: -1 })
messageSchema.index({ sender: 1, created_at: -1 })

module.exports = { schema: messageSchema, name: SCHEMAS.MESSAGES }
