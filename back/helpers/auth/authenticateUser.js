const passport = require('passport')

const authenticateUser = (req, res, next) => {
  return passport.authenticate(
    'user-jwt',
    { session: false },
    (err, user) => {
      if (err) return next(err)

      if (!user || user.isDeleted) {
        return res.status(401).json({
          status: 'error',
          message: 'Unauthorized request'
        })
      }

      return req.logIn(user, { session: false }, next)
    }
  )(req, res, next)
}

module.exports = authenticateUser