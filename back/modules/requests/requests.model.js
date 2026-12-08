const mongoose = require('mongoose')
const SCHEMAS = require('../../constants/schemas')
const timestamps = require('../../constants/timestamps')

// Values match the options of the Requests form in the frontend.
const REQUEST_TYPES = ['academic mobility', 'course equivalence', 'other']

const REQUEST_STATUS = {
  PENDING: 'pending',
  APPROVED: 'approved',
  REJECTED: 'rejected',
  CANCELLED: 'cancelled'
}

const studentRequestSchema = new mongoose.Schema(
  {
    student: {
      type: mongoose.Schema.Types.ObjectId,
      ref: SCHEMAS.USERS,
      required: true,
      index: true
    },
    type: { type: String, enum: REQUEST_TYPES, required: true },
    description: { type: String, required: true, maxlength: 2000 },
    status: {
      type: String,
      enum: Object.values(REQUEST_STATUS),
      default: REQUEST_STATUS.PENDING,
      index: true
    },
    response: { type: String, maxlength: 2000 },
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: SCHEMAS.USERS },
    reviewedAt: { type: Date },
    isDeleted: { type: Boolean, default: false }
  },
  { timestamps }
)

module.exports = {
  schema: studentRequestSchema,
  name: SCHEMAS.REQUESTS,
  REQUEST_TYPES,
  REQUEST_STATUS
}
