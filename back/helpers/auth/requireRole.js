const authenticateUser = require('./authenticateUser')

const requireRole = (...roles) => [
  authenticateUser,
  (req, res, next) => {
    if (!req.user || req.user.isDeleted) {
      return res.status(401).json({
        status: 'error',
        message: 'Unauthorized request'
      })
    }

    if (!roles.includes(req.user.role)) {
      return res.status(403).json({
        status: 'error',
        message: 'Forbidden request'
      })
    }

    return next()
  }
]

module.exports = requireRole