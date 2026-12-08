const BaseService = require('../../helpers/base-service/BaseService')
const HttpError = require('../../helpers/errors/HttpError')
const { StudentRequests } = require('../../models')
const { REQUEST_STATUS } = require('./requests.model')
const { canAccessOwnedRecord } = require('../../helpers/auth/access')

const NOT_FOUND = new HttpError(404, 'Request not found', 'REQUEST_NOT_FOUND')
const NOT_PENDING = new HttpError(
  409,
  'Only pending requests can be changed',
  'REQUEST_NOT_PENDING'
)

// Caps open requests per student so the review queue cannot be flooded.
const MAX_PENDING_PER_STUDENT = 10

const STUDENT_POPULATE = [
  { path: 'student', select: 'username firstName lastName' }
]

const toPublicRequest = (request) => ({
  id: request._id,
  type: request.type,
  description: request.description,
  status: request.status,
  response: request.response,
  reviewedAt: request.reviewedAt,
  createdAt: request.created_at,
  student: request.student?._id
    ? {
        id: request.student._id,
        username: request.student.username,
        firstName: request.student.firstName,
        lastName: request.student.lastName
      }
    : request.student
})

class RequestsService extends BaseService {
  constructor() {
    super({
      Model: StudentRequests,
      defaulPopulateOptions: STUDENT_POPULATE,
      errorsEnum: { NOT_FOUND }
    })
  }

  async submit(student, { type, description }) {
    const pending = await this.Model.countDocuments({
      student: student._id,
      status: REQUEST_STATUS.PENDING,
      isDeleted: false
    })
    if (pending >= MAX_PENDING_PER_STUDENT) {
      throw new HttpError(
        429,
        `At most ${MAX_PENDING_PER_STUDENT} requests can be pending at once`,
        'TOO_MANY_PENDING_REQUESTS'
      )
    }
    return this.create({ student: student._id, type, description })
  }

  /** The owner or staff/admin; everyone else gets 404. */
  async findAccessibleOrFail(user, id) {
    const request = await this.findOne({ filter: { _id: id } })
    if (!request || !canAccessOwnedRecord(user, request.student)) {
      throw NOT_FOUND
    }
    return request
  }

  /** Owner-only cancel of a pending request, as one atomic update. */
  async cancel(student, id) {
    const updated = await this.Model.findOneAndUpdate(
      {
        _id: id,
        student: student._id,
        status: REQUEST_STATUS.PENDING,
        isDeleted: false
      },
      { $set: { status: REQUEST_STATUS.CANCELLED } },
      { new: true }
    )
    if (updated) return updated

    const owned = await this.Model.exists({
      _id: id,
      student: student._id,
      isDeleted: false
    })
    throw owned ? NOT_PENDING : NOT_FOUND
  }

  /** Staff decision on a pending request, as one atomic update. */
  async review(reviewer, id, { status, response }) {
    const updated = await this.Model.findOneAndUpdate(
      { _id: id, status: REQUEST_STATUS.PENDING, isDeleted: false },
      {
        $set: {
          status,
          response,
          reviewedBy: reviewer._id,
          reviewedAt: new Date()
        }
      },
      { new: true }
    ).populate(STUDENT_POPULATE)
    if (updated) return updated

    const exists = await this.Model.exists({ _id: id, isDeleted: false })
    throw exists ? NOT_PENDING : NOT_FOUND
  }
}

const requestsService = new RequestsService()
requestsService.toPublicRequest = toPublicRequest

module.exports = requestsService
