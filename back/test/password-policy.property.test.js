const assert = require('node:assert/strict')
const test = require('node:test')
const fc = require('fast-check')

const {
  hashPassword,
  verifyPassword,
  isStrongEnough,
  generateTemporaryPassword,
  MIN_PASSWORD_LENGTH,
  MAX_PASSWORD_LENGTH
} = require('../helpers/utils/password')

test('password policy accepts exactly the configured length range', () => {
  fc.assert(
    fc.property(fc.string({ maxLength: 200 }), (password) => {
      assert.equal(
        isStrongEnough(password),
        password.length >= MIN_PASSWORD_LENGTH &&
          password.length <= MAX_PASSWORD_LENGTH
      )
    })
  )

  fc.assert(
    fc.property(
      fc.string({ minLength: MIN_PASSWORD_LENGTH, maxLength: MAX_PASSWORD_LENGTH }),
      (password) => {
        assert.equal(isStrongEnough(password), true)
      }
    )
  )
})

test('generated temporary passwords have the requested length', () => {
  fc.assert(
    fc.property(fc.integer({ min: 1, max: 64 }), (length) => {
      const password = generateTemporaryPassword(length)
      assert.equal(password.length, length)
      assert.match(password, /^[a-zA-Z0-9!@#$%]+$/)
      if (length >= MIN_PASSWORD_LENGTH) {
        assert.equal(isStrongEnough(password), true)
      }
    })
  )
})

test('password hashes verify the original password and reject others', async () => {
  await fc.assert(
    fc.asyncProperty(fc.string({ minLength: 1, maxLength: 40 }), async (password) => {
      const hash = await hashPassword(password)
      assert.equal(await verifyPassword(password, hash), true)
      assert.equal(await verifyPassword(`${password}x`, hash), false)
    }),
    { numRuns: 8 }
  )
})

test('password verification never throws on arbitrary input', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.string(),
      fc.string(),
      async (password, hash) => {
        assert.equal(typeof (await verifyPassword(password, hash)), 'boolean')
      }
    ),
    { numRuns: 40 }
  )
})
