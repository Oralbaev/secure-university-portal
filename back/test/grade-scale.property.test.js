const assert = require('node:assert/strict')
const test = require('node:test')
const fc = require('fast-check')

const {
  GRADE_SCALE,
  gradeFromScore,
  calculateSummary
} = require('../modules/grades/helpers/grade-scale')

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
  fc.constant('not-a-number'),
  fc.constant(undefined)
)

test('every score in 0..100 maps to a consistent grade', () => {
  fc.assert(
    fc.property(finiteScoreArb, (score) => {
      const grade = gradeFromScore(score)
      const expected = GRADE_SCALE.find((entry) => score >= entry.min)

      assert.ok(grade)
      assert.equal(grade.letter, expected.letter)
      assert.equal(grade.points, expected.points)
      assert.equal(grade.passed, score >= 50)
    })
  )
})

test('scores outside 0..100 or non-finite values do not produce a grade', () => {
  fc.assert(
    fc.property(invalidScoreArb, (score) => {
      assert.equal(gradeFromScore(score), null)
    })
  )
})

test('grade points never decrease as the score increases', () => {
  fc.assert(
    fc.property(finiteScoreArb, finiteScoreArb, (first, second) => {
      const lower = Math.min(first, second)
      const higher = Math.max(first, second)
      assert.ok(
        gradeFromScore(lower).points <= gradeFromScore(higher).points
      )
    })
  )
})

test('every scale boundary maps to its own letter', () => {
  fc.assert(
    fc.property(fc.constantFrom(...GRADE_SCALE), (entry) => {
      assert.equal(gradeFromScore(entry.min).letter, entry.letter)
    })
  )

  fc.assert(
    fc.property(
      fc
        .integer({ min: 1, max: GRADE_SCALE.length - 2 })
        .map((index) => GRADE_SCALE[index]),
      (entry) => {
        assert.equal(gradeFromScore(entry.min - 0.01).letter, GRADE_SCALE[
          GRADE_SCALE.indexOf(entry) + 1
        ].letter)
      }
    )
  )
})

test('summary totals and GPA are consistent with the input grades', () => {
  const gradeArb = fc.record({
    credits: fc.integer({ min: 1, max: 6 }),
    points: fc.double({
      min: 0,
      max: 4,
      noNaN: true,
      noDefaultInfinity: true
    }),
    passed: fc.boolean()
  })

  fc.assert(
    fc.property(fc.array(gradeArb, { maxLength: 30 }), (rows) => {
      const grades = rows.map((row) => ({
        course: { credits: row.credits },
        gradePoints: row.points,
        passed: row.passed
      }))
      const summary = calculateSummary(grades)
      const totalCredits = rows.reduce((sum, row) => sum + row.credits, 0)
      const earnedCredits = rows
        .filter((row) => row.passed)
        .reduce((sum, row) => sum + row.credits, 0)
      const weighted = rows.reduce(
        (sum, row) => sum + row.points * row.credits,
        0
      )

      assert.equal(summary.totalCredits, totalCredits)
      assert.equal(summary.earnedCredits, earnedCredits)
      assert.equal(summary.courses, rows.length)
      assert.ok(summary.earnedCredits <= summary.totalCredits)

      if (totalCredits === 0) {
        assert.equal(summary.gpa, null)
      } else {
        assert.equal(
          summary.gpa,
          Number((weighted / totalCredits).toFixed(2))
        )
        assert.ok(summary.gpa >= 0 && summary.gpa <= 4)
      }
    })
  )
})
