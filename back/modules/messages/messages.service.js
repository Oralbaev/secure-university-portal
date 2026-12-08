const BaseService = require('../../helpers/base-service/BaseService')
const HttpError = require('../../helpers/errors/HttpError')
const { Messages, Users, Courses, Enrollments } = require('../../models')
const ROLES = require('../users/helpers/roles')
const { ENROLLMENT_STATUS } = require('../enrollments/enrollments.model')
const {
  canMessage,
  isMessageParticipant,
  sameId,
  isStudent,
  isTeacher
} = require('../../helpers/auth/access')

const NOT_FOUND = new HttpError(404, 'Message not found', 'MESSAGE_NOT_FOUND')

// One error for "no such user" and "not allowed", so the endpoint cannot be
// used to discover which usernames exist.
const RECIPIENT_UNAVAILABLE = new HttpError(
  400,
  'Recipient is not available',
  'RECIPIENT_UNAVAILABLE'
)

const PARTY_SELECT = 'username firstName lastName role'
const PARTIES_POPULATE = [
  { path: 'sender', select: PARTY_SELECT },
  { path: 'recipient', select: PARTY_SELECT }
]

const toParty = (user) =>
  user?._id
    ? {
        id: user._id,
        username: user.username,
        firstName: user.firstName,
        lastName: user.lastName,
        role: user.role
      }
    : null

const toPublicMessage = (message, { withBody = false } = {}) => ({
  id: message._id,
  subject: message.subject,
  ...(withBody ? { body: message.body } : {}),
  sender: toParty(message.sender),
  recipient: toParty(message.recipient),
  readAt: message.readAt,
  createdAt: message.created_at
})

class MessagesService extends BaseService {
  constructor() {
    super({
      Model: Messages,
      defaulPopulateOptions: PARTIES_POPULATE,
      errorsEnum: { NOT_FOUND }
    })
  }

  async send(sender, { recipientUsername, subject, body }) {
    const recipient = await Users.findOne({
      username: recipientUsername.trim().toLowerCase(),
      isDeleted: false
    })
    if (!canMessage(sender, recipient)) throw RECIPIENT_UNAVAILABLE

    const message = await this.create({
      sender: sender._id,
      recipient: recipient._id,
      subject,
      body
    })
    return this.findByIdOrFail(message._id)
  }

  inbox(user, { page, limit, unread }) {
    return this.paginate({
      filter: {
        recipient: user._id,
        deletedByRecipient: false,
        ...(unread ? { readAt: null } : {})
      },
      sorter: { created_at: -1 },
      pagination: { page, limit }
    })
  }

  sent(user, { page, limit }) {
    return this.paginate({
      filter: { sender: user._id, deletedBySender: false },
      sorter: { created_at: -1 },
      pagination: { page, limit }
    })
  }

  unreadCount(user) {
    return this.Model.countDocuments({
      recipient: user._id,
      deletedByRecipient: false,
      readAt: null,
      isDeleted: false
    })
  }

  /** Visible to its sender and recipient only, unless they deleted it. */
  async findVisibleOrFail(user, id) {
    const message = await this.findOne({ filter: { _id: id } })
    if (!message || !isMessageParticipant(user, message)) throw NOT_FOUND

    const isRecipient = sameId(message.recipient, user)
    const isSender = sameId(message.sender, user)
    const hidden =
      (isRecipient && message.deletedByRecipient && !isSender) ||
      (isSender && message.deletedBySender && !isRecipient)
    if (hidden) throw NOT_FOUND

    return { message, isRecipient, isSender }
  }

  async read(user, id) {
    const { message, isRecipient } = await this.findVisibleOrFail(user, id)
    if (isRecipient && !message.readAt) {
      message.readAt = new Date()
      await this.updateOne(
        { _id: message._id },
        { $set: { readAt: message.readAt } }
      )
    }
    return message
  }

  async remove(user, id) {
    const { message, isRecipient, isSender } = await this.findVisibleOrFail(
      user,
      id
    )
    const set = {}
    if (isRecipient) set.deletedByRecipient = true
    if (isSender) set.deletedBySender = true
    await this.updateOne({ _id: message._id }, { $set: set })
  }

  /**
   * Suggested recipients: a student's course teachers, or a teacher's
   * students. Staff and admins address users by username.
   */
  async contacts(user) {
    let userIds = []

    if (isStudent(user)) {
      const enrollments = await Enrollments.find({
        student: user._id,
        status: ENROLLMENT_STATUS.ENROLLED,
        isDeleted: false
      }).select('course')
      const courses = await Courses.find({
        _id: { $in: enrollments.map((e) => e.course) },
        isDeleted: false
      }).select('teacher')
      userIds = courses.map((course) => course.teacher).filter(Boolean)
    } else if (isTeacher(user)) {
      const courses = await Courses.find({
        teacher: user._id,
        isDeleted: false
      }).select('_id')
      const enrollments = await Enrollments.find({
        course: { $in: courses.map((course) => course._id) },
        status: ENROLLMENT_STATUS.ENROLLED,
        isDeleted: false
      }).select('student')
      userIds = enrollments.map((enrollment) => enrollment.student)
    }

    const users = await Users.find({
      _id: { $in: userIds },
      isDeleted: false,
      status: 'active',
      role: { $in: Object.values(ROLES) }
    })
      .select(PARTY_SELECT)
      .sort({ username: 1 })

    return users.map(toParty)
  }
}

const messagesService = new MessagesService()
messagesService.toPublicMessage = toPublicMessage

module.exports = messagesService
