const BaseService = require('../../helpers/base-service/BaseService')
const HttpError = require('../../helpers/errors/HttpError')
const { AttendanceRecords, Enrollments } = require('../../models')
const { ENROLLMENT_STATUS } = require('../enrollments/enrollments.model')

const toUtcDay = (isoDay) => new Date(`${isoDay}T00:00:00.000Z`)

const todayUtc = () => toUtcDay(new Date().toISOString().slice(0, 10))

/**
 * Attendance rate counts "late" as attended; "excused" absences are left out
 * of the denominator.
 */
const summarize = (records) => {
  const counts = { present: 0, absent: 0, late: 0, excused: 0 }
  for (const record of records) counts[record.status] += 1
  const counted = counts.present + counts.late + counts.absent
  return {
    ...counts,
    total: records.length,
    rate:
      counted > 0
        ? Math.round(((counts.present + counts.late) / counted) * 1000) / 10
        : null
  }
}

class AttendanceService extends BaseService {
  constructor() {
    super({ Model: AttendanceRecords })
  }

  /**
   * Upserts one day of attendance for a course. The caller must already have
   * been authorized for the course; every student must be enrolled in it.
   */
  async mark({ course, date, records, markedBy }) {
    const day = toUtcDay(date)
    if (day > todayUtc()) {
      throw new HttpError(
        400,
        'Attendance cannot be marked for a future date',
        'FUTURE_DATE'
      )
    }

    const studentIds = records.map((record) => record.studentId)
    const enrolled = await Enrollments.countDocuments({
      course: course._id,
      student: { $in: studentIds },
      status: ENROLLMENT_STATUS.ENROLLED,
      isDeleted: false
    })
    if (enrolled !== studentIds.length) {
      throw new HttpError(
        400,
        'Every student must be enrolled in the course',
        'STUDENT_NOT_ENROLLED'
      )
    }

    await this.Model.bulkWrite(
      records.map(({ studentId, status }) => ({
        updateOne: {
          filter: { course: course._id, student: studentId, date: day },
          update: {
            $set: { status, markedBy, isDeleted: false }
          },
          upsert: true
        }
      }))
    )

    return { date: day, count: records.length }
  }

  async forCourse(courseId, { from, to } = {}) {
    const date = {}
    if (from) date.$gte = toUtcDay(from)
    if (to) date.$lte = toUtcDay(to)

    const records = await this.Model.find({
      course: courseId,
      isDeleted: false,
      ...(from || to ? { date } : {})
    })
      .sort({ date: -1 })
      .populate({ path: 'student', select: 'username firstName lastName' })

    return records.map((record) => ({
      id: record._id,
      date: record.date.toISOString().slice(0, 10),
      status: record.status,
      student: record.student?._id
        ? {
            id: record.student._id,
            username: record.student.username,
            firstName: record.student.firstName,
            lastName: record.student.lastName
          }
        : null
    }))
  }

  /** The student's own records, grouped per course with a summary. */
  async forStudent(studentId, { courseId } = {}) {
    const records = await this.Model.find({
      student: studentId,
      isDeleted: false,
      ...(courseId ? { course: courseId } : {})
    })
      .sort({ date: -1 })
      .populate({
        path: 'course',
        select: 'code title',
        match: { isDeleted: false }
      })

    const byCourse = new Map()
    for (const record of records) {
      if (!record.course) continue
      const key = String(record.course._id)
      if (!byCourse.has(key)) {
        byCourse.set(key, {
          course: {
            id: record.course._id,
            code: record.course.code,
            title: record.course.title
          },
          records: []
        })
      }
      byCourse.get(key).records.push({
        date: record.date.toISOString().slice(0, 10),
        status: record.status
      })
    }

    return [...byCourse.values()].map((entry) => ({
      ...entry,
      summary: summarize(entry.records)
    }))
  }
}

const attendanceService = new AttendanceService()
attendanceService.summarize = summarize

module.exports = attendanceService
