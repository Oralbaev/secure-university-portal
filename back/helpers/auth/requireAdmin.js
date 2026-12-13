const authenticateUser = require('./authenticateUser')
const ROLES = require('../../modules/users/helpers/roles')

const requireAdmin = [
  authenticateUser,
  (req, res, next) => {
    if (!req.user || req.user.isDeleted) {
      return res.status(401).json({
        status: 'error',
        message: 'Unauthorized request'
      })
    }

    if (req.user.role !== ROLES.ADMIN) {
      return res.status(403).json({
        status: 'error',
        message: 'Forbidden request'
      })
    }

    return next()
  }
]

module.exports = requireAdmin