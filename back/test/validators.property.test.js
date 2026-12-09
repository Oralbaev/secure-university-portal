const assert = require('node:assert/strict')
const test = require('node:test')
const fc = require('fast-check')
const { z } = require('zod')

const {
  objectId,
  isoDate,
  clockTime,
  pagination
} = require('../helpers/validate/schemas')
const {
  loginSchema,
  changePasswordSchema
} = require('../modules/users/users.validator')
const { createSchema } = require('../modules/grades/grades.validator')

const pad = (value) => String(value).padStart(2, '0')
const formatDate = (date) =>
  `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(
    date.getUTCDate()
  )}`
const semesterValue = (year, season) => `${year}-${season}`
const objectIdArb = fc
  .array(fc.constantFrom(...'0123456789abcdef'), {
    minLength: 24,
    maxLength: 24
  })
  .map((characters) => characters.join(''))
const twelveCharHexArb = fc
  .array(fc.constantFrom(...'0123456789abcdef'), {
    minLength: 12,
    maxLength: 12
  })
  .map((characters) => characters.join(''))
const validSemesterArb = fc
  .tuple(
    fc.integer({ min: 1900, max: 2999 }),
    fc.constantFrom('spring', 'summer', 'fall', 'winter')
  )
  .map(([year, season]) => semesterValue(year, season))
const finiteScoreArb = fc.double({
  min: 0,
  max: 100,
  noNaN: true,
  noDefaultInfinity: true
})
const invalidScoreArb = fc.oneof(
  fc.double({ max: -0.0001, noNaN: true, noDefaultInfinity: true }),
  fc.double({ min: 100.0001, noNaN: true, noDefaultInfinity: true }),
  fc.constant(NaN),
  fc.constant(Infinity),
  fc.constant(-Infinity),
  fc.constant('50')
)

test('objectId accepts exactly 24 hexadecimal characters', () => {
  fc.assert(
    fc.property(fc.string(), (value) => {
      const expected = /^[a-f\d]{24}$/i.test(value)
      assert.equal(objectId.safeParse(value).success, expected)
    })
  )

  fc.assert(
    fc.property(objectIdArb, (value) => {
      assert.equal(objectId.safeParse(value).success, true)
    })
  )

  // mongoose.Types.ObjectId.isValid() accepts any 12-character string; the
  // route validator must be stricter.
  fc.assert(
    fc.property(twelveCharHexArb, (value) => {
      assert.equal(objectId.safeParse(value).success, false)
    })
  )
})

test('isoDate accepts only real UTC calendar dates in YYYY-MM-DD form', () => {
  fc.assert(
    fc.property(
      fc.date({
        min: new Date('1970-01-01T00:00:00Z'),
        max: new Date('2100-12-31T23:59:59Z'),
        noInvalidDate: true
      }),
      (date) => {
        assert.equal(isoDate.safeParse(formatDate(date)).success, true)
      }
    )
  )

  fc.assert(
    fc.property(fc.string(), (value) => {
      const matches = /^\d{4}-\d{2}-\d{2}$/.test(value)
      const parsed = new Date(`${value}T00:00:00Z`)
      const expected =
        matches &&
        !Number.isNaN(parsed.getTime()) &&
        parsed.toISOString().slice(0, 10) === value
      assert.equal(isoDate.safeParse(value).success, expected)
    })
  )
})

test('clockTime accepts only 24-hour HH:MM values', () => {
  fc.assert(
    fc.property(
      fc.integer({ min: 0, max: 23 }),
      fc.integer({ min: 0, max: 59 }),
      (hours, minutes) => {
        assert.equal(
          clockTime.safeParse(`${pad(hours)}:${pad(minutes)}`).success,
          true
        )
      }
    )
  )

  fc.assert(
    fc.property(fc.string(), (value) => {
      assert.equal(
        clockTime.safeParse(value).success,
        /^([01]\d|2[0-3]):[0-5]\d$/.test(value)
      )
    })
  )
})

test('pagination bounds and integer coercion are exact', () => {
  const pageSchema = z.object({ ...pagination })

  fc.assert(
    fc.property(fc.integer({ min: 1, max: 10000 }), (page) => {
      assert.equal(pageSchema.safeParse({ page }).success, true)
    })
  )
  fc.assert(
    fc.property(fc.integer({ min: 1, max: 100 }), (limit) => {
      assert.equal(pageSchema.safeParse({ limit }).success, true)
    })
  )
  fc.assert(
    fc.property(
      fc.oneof(fc.integer({ max: 0 }), fc.integer({ min: 10001 })),
      (page) => {
        assert.equal(pageSchema.safeParse({ page }).success, false)
      }
    )
  )
  fc.assert(
    fc.property(
      fc.oneof(fc.integer({ max: 0 }), fc.integer({ min: 101 })),
      (limit) => {
        assert.equal(pageSchema.safeParse({ limit }).success, false)
      }
    )
  )
  fc.assert(
    fc.property(
      fc
        .double({ min: 1.1, max: 10000, noNaN: true, noDefaultInfinity: true })
        .filter((value) => !Number.isInteger(value)),
      (page) => {
        assert.equal(pageSchema.safeParse({ page }).success, false)
      }
    )
  )
  fc.assert(
    fc.property(
      fc
        .double({ min: 1.1, max: 100, noNaN: true, noDefaultInfinity: true })
        .filter((value) => !Number.isInteger(value)),
      (limit) => {
        assert.equal(pageSchema.safeParse({ limit }).success, false)
      }
    )
  )
  fc.assert(
    fc.property(fc.constantFrom('12', '1', '100'), (value) => {
      assert.equal(pageSchema.safeParse({ page: value }).success, true)
    })
  )
})

test('login validation trims the username and enforces both lengths', () => {
  const loginBody = loginSchema.shape.body

  fc.assert(
    fc.property(fc.string(), fc.string(), (username, password) => {
      const expected =
        username.trim().length >= 3 &&
        username.trim().length <= 64 &&
        password.length >= 10 &&
        password.length <= 128
      assert.equal(
        loginBody.safeParse({ username, password }).success,
        expected
      )
    })
  )

  fc.assert(
    fc.property(
      fc.string({ minLength: 3, maxLength: 64 }).filter((value) => value.trim().length >= 3),
      fc.string({ minLength: 10, maxLength: 128 }),
      (username, password) => {
        assert.equal(
          loginBody.safeParse({ username, password }).success,
          true
        )
      }
    )
  )
})

test('password change validation enforces current and new password lengths', () => {
  const changeBody = changePasswordSchema.shape.body

  fc.assert(
    fc.property(fc.string(), fc.string(), (currentPassword, newPassword) => {
      const expected =
        currentPassword.length >= 1 &&
        currentPassword.length <= 128 &&
        newPassword.length >= 10 &&
        newPassword.length <= 128
      assert.equal(
        changeBody.safeParse({ currentPassword, newPassword }).success,
        expected
      )
    })
  )
})

test('grade creation accepts valid ids, semesters and finite scores', () => {
  fc.assert(
    fc.property(
      objectIdArb,
      objectIdArb,
      validSemesterArb,
      finiteScoreArb,
      (studentId, courseId, semester, score) => {
        assert.equal(
          createSchema.safeParse({
            body: { studentId, courseId, semester, score },
            query: {},
            params: {}
          }).success,
          true
        )
      }
    )
  )

  fc.assert(
    fc.property(
      objectIdArb,
      objectIdArb,
      validSemesterArb,
      invalidScoreArb,
      (studentId, courseId, semester, score) => {
        assert.equal(
          createSchema.safeParse({
            body: { studentId, courseId, semester, score },
            query: {},
            params: {}
          }).success,
          false
        )
      }
    )
  )

  fc.assert(
    fc.property(
      objectIdArb,
      objectIdArb,
      fc.constantFrom('2025-autumn', '25-fall', '2025-13', ''),
      finiteScoreArb,
      (studentId, courseId, semester, score) => {
        assert.equal(
          createSchema.safeParse({
            body: { studentId, courseId, semester, score },
            query: {},
            params: {}
          }).success,
          false
        )
      }
    )
  )
})
