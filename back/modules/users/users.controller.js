const jwt = require('jsonwebtoken')
const usersService = require('./users.service')
const config = require('../../config')
const { hashPassword, verifyPassword } = require('../../helpers/utils/password')
const auditService = require('../audit/audit.service')
const { Users } = require('../../models')
const ROLES = require('./helpers/roles')

const UsersControllers = {
  login: async (req, res) => {
    const username = req.body.username.trim().toLowerCase()
    const user = await usersService.findOne({
      filter: { username },
      select: ['+passwordHash']
    })

    if (
      !user ||
      user.status !== 'active' ||
      !(await verifyPassword(req.body.password, user.passwordHash))
    ) {
      await auditService.record({
        req,
        action: 'auth.login',
        outcome: 'failure',
        actor: user?._id,
        actorUsername: username
      })
      return res.status(401).json({
        status: 'error',
        message: 'Invalid username or password'
      })
    }

    const token = jwt.sign(
      { id: user._id, tokenVersion: user.tokenVersion },
      config.SECRET_KEY,
      { expiresIn: config.JWT_EXPIRES_IN }
    )

    await auditService.record({
      req,
      action: 'auth.login',
      actor: user._id,
      actorUsername: username
    })

    return res.json({
      status: 'success',
      token,
      user: {
        id: user._id,
        username: user.username,
        firstName: user.firstName,
        lastName: user.lastName,
        role: user.role,
        mustChangePassword: user.mustChangePassword
      }
    })
  },
  logout: async (req, res) => {
    await usersService.updateOne(
      { _id: req.user._id },
      { $inc: { tokenVersion: 1 } }
    )
    await auditService.record({ req, action: 'auth.logout' })
    return res.json({ status: 'success' })
  },
  currentUser: async (req, res) => {
    const { _id, username, firstName, lastName, role, mustChangePassword } =
      req.user
    return res.json({
      status: 'success',
      user: { id: _id, username, firstName, lastName, role, mustChangePassword }
    })
  },
  changePassword: async (req, res) => {
    const user = await usersService.findById(req.user._id, {
      select: ['+passwordHash']
    })
    if (!(await verifyPassword(req.body.currentPassword, user?.passwordHash))) {
      await auditService.record({
        req,
        action: 'auth.change_password',
        outcome: 'failure'
      })
      return res.status(400).json({
        status: 'error',
        message: 'Current password is incorrect'
      })
    }

    const tokenVersion = req.user.tokenVersion + 1
    await usersService.updateOne(
      { _id: req.user._id },
      {
        $set: {
          passwordHash: await hashPassword(req.body.newPassword),
          mustChangePassword: false,
          tokenVersion
        }
      }
    )
    const token = jwt.sign(
      { id: req.user._id, tokenVersion },
      config.SECRET_KEY,
      { expiresIn: config.JWT_EXPIRES_IN }
    )
    await auditService.record({ req, action: 'auth.change_password' })
    return res.json({ status: 'success', token })
  }
}

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * Student directory for staff and admins, e.g. to enroll a student. Returns
 * only public name fields, at most 20 active students.
 */
UsersControllers.searchStudents = async (req, res) => {
  const filter = { role: ROLES.STUDENT, status: 'active', isDeleted: false }
  const search = req.query.search
  if (search) {
    // Escaped so user input is matched literally, never as a pattern, and
    // evaluated by MongoDB rather than compiled in the API process. The
    // validator caps the search at 64 characters.
    const pattern = { $regex: escapeRegex(search), $options: 'i' }
    filter.$or = [
      { username: pattern },
      { firstName: pattern },
      { lastName: pattern }
    ]
  }

  const students = await Users.find(filter)
    .select('username firstName lastName')
    .sort({ username: 1 })
    .limit(20)

  return res.json({
    status: 'success',
    students: students.map((student) => ({
      id: student._id,
      username: student.username,
      firstName: student.firstName,
      lastName: student.lastName
    }))
  })
}

const toPublicUser = (user) => ({
  id: user._id,
  username: user.username,
  email: user.email,
  firstName: user.firstName,
  lastName: user.lastName,
  role: user.role,
  status: user.status,
  mustChangePassword: user.mustChangePassword
})

UsersControllers.toPublicUser = toPublicUser
module.exports = UsersControllers
