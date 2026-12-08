const mongoose = require('mongoose')
const { Users } = require('../models')
const ROLES = require('../modules/users/helpers/roles')
const { hashPassword, isStrongEnough } = require('../helpers/utils/password')

async function seedStudent(config, env = process.env) {
  if (config.NODE_ENV !== 'development') {
    throw new Error('The student seed is only available in development.')
  }

  const username = (env.SEED_STUDENT_USERNAME || 'student001')
    .trim()
    .toLowerCase()
  const password = env.SEED_STUDENT_PASSWORD
  if (!password) {
    throw new Error('Set SEED_STUDENT_PASSWORD to seed a development student.')
  }
  if (!isStrongEnough(password)) {
    throw new Error('SEED_STUDENT_PASSWORD must be between 10 and 128 characters.')
  }

  await mongoose.connect(config.MONGO_DB_URL)
  const existing = await Users.findOne({ username })
  if (existing) {
    throw new Error(`Student "${username}" already exists; refusing to overwrite it.`)
  }

  await Users.create({
    username,
    passwordHash: await hashPassword(password),
    firstName: 'Demo',
    lastName: 'Student',
    role: ROLES.STUDENT,
    status: 'active'
  })
  console.log(`Development student created: ${username}`)
}

if (require.main === module) {
  seedStudent(require('../config'))
    .catch((error) => {
      console.error('Failed to seed student:', error.message)
      process.exitCode = 1
    })
    .finally(() => mongoose.disconnect())
}

module.exports = seedStudent
