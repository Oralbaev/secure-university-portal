/* eslint-disable no-console */
/**
 * Fills a local development database with a complete, synthetic demo data
 * set: an admin, staff, teachers and students; courses; enrollments; a weekly
 * timetable; last semester's grades; three weeks of attendance; student
 * requests; inbox messages; and a few uploaded documents.
 *
 * Usage (from back/):
 *   npm run seed:demo              create the demo data
 *   npm run seed:demo -- --reset   delete earlier demo data, then create it
 *
 * Every account shares one password: SEED_DEMO_PASSWORD, or DemoPass123!
 *
 * Safety:
 * - Runs only with NODE_ENV=development.
 * - Refuses a MongoDB that is not on localhost unless SEED_ALLOW_REMOTE=1.
 * - Demo usernames start with "demo-" and demo courses use the fixed codes
 *   below; --reset deletes only those and the records that belong to them.
 * - All names and records are invented. Never point this at real data.
 */
const crypto = require('crypto')
const fs = require('fs')
const path = require('path')
const mongoose = require('mongoose')

const config = require('../config')
const models = require('../models')
const ROLES = require('../modules/users/helpers/roles')
const { hashPassword, isStrongEnough } = require('../helpers/utils/password')

const {
  Users,
  Courses,
  Enrollments,
  Grades,
  ScheduleSlots,
  AttendanceRecords,
  StudentRequests,
  Messages,
  StudentFiles,
  AuditLogs
} = models

const PREFIX = 'demo-'
const PASSWORD = process.env.SEED_DEMO_PASSWORD || 'DemoPass123!'

// Seeded random numbers, so every run produces the same data set.
const random = (() => {
  let state = 20261208
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
})()
const pick = (items) => items[Math.floor(random() * items.length)]
const between = (min, max) => min + Math.floor(random() * (max - min + 1))
const shuffled = (items) => {
  const copy = [...items]
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[copy[i], copy[j]] = [copy[j], copy[i]]
  }
  return copy
}
const weighted = (entries) => {
  const total = entries.reduce((sum, [, weight]) => sum + weight, 0)
  let roll = random() * total
  for (const [value, weight] of entries) {
    roll -= weight
    if (roll < 0) return value
  }
  return entries[entries.length - 1][0]
}

const STAFF = [
  { username: `${PREFIX}admin`, role: ROLES.ADMIN, firstName: 'Aliya', lastName: 'Admin' },
  { username: `${PREFIX}staff`, role: ROLES.STAFF, firstName: 'Saule', lastName: 'Registrar' }
]

const TEACHERS = [
  { username: `${PREFIX}teacher1`, firstName: 'Nurlan', lastName: 'Akhmetov' },
  { username: `${PREFIX}teacher2`, firstName: 'Dana', lastName: 'Sarsenova' },
  { username: `${PREFIX}teacher3`, firstName: 'Timur', lastName: 'Bekov' }
]

const STUDENT_NAMES = [
  ['Aruzhan', 'Karimova'],
  ['Daniyar', 'Omarov'],
  ['Madina', 'Tulegenova'],
  ['Yerlan', 'Zhakupov'],
  ['Asel', 'Nurlanova'],
  ['Bauyrzhan', 'Seitkali'],
  ['Kamila', 'Abenova'],
  ['Arman', 'Ibraimov'],
  ['Dilnaz', 'Kassymova'],
  ['Sanzhar', 'Mukanov'],
  ['Togzhan', 'Alieva'],
  ['Nursultan', 'Yesenov']
]

// Each course meets twice a week. Rooms and times never clash, and no two
// courses share a time slot, so any student combination is conflict-free.
const COURSES = [
  {
    code: 'CS201',
    title: 'Data Structures',
    credits: 5,
    teacher: 0,
    description: 'Lists, trees, hash tables and graphs.',
    slots: [[1, '09:00', '10:30', 'A101'], [3, '09:00', '10:30', 'A101']]
  },
  {
    code: 'SEC310',
    title: 'Applied Cryptography',
    credits: 5,
    teacher: 0,
    description: 'Symmetric and public-key cryptography in practice.',
    slots: [[2, '11:00', '12:30', 'B204'], [4, '11:00', '12:30', 'B204']]
  },
  {
    code: 'CS305',
    title: 'Network Security',
    credits: 5,
    teacher: 1,
    description: 'Threats, protocols and defences for networked systems.',
    slots: [[1, '11:00', '12:30', 'A101'], [4, '14:00', '15:30', 'Lab-2']]
  },
  {
    code: 'MATH201',
    title: 'Linear Algebra',
    credits: 4,
    teacher: 1,
    description: 'Vector spaces, matrices and eigenvalues.',
    slots: [[2, '09:00', '10:30', 'A101'], [5, '09:00', '10:30', 'A101']]
  },
  {
    code: 'ENG110',
    title: 'Academic Writing',
    credits: 3,
    teacher: 2,
    description: 'Structuring and citing academic texts.',
    slots: [[3, '14:00', '15:30', 'C110'], [5, '11:00', '12:30', 'C110']]
  },
  {
    code: 'HIST120',
    title: 'History of Kazakhstan',
    credits: 3,
    teacher: 2,
    description: 'From ancient times to the present day.',
    slots: [[1, '14:00', '15:30', 'C110'], [6, '10:00', '11:30', 'C110']]
  }
]
const COURSE_CODES = COURSES.map((course) => course.code)

const REQUESTS = [
  ['academic mobility', 'I would like to spend the spring semester at a partner university in Prague.'],
  ['course equivalence', 'Please recognise the Discrete Mathematics course I completed at my previous university.'],
  ['other', 'I need an official enrollment certificate for a visa application.'],
  ['course equivalence', 'Requesting equivalence for an online course in Python programming.'],
  ['academic mobility', 'Application for the summer exchange programme in Korea.'],
  ['other', 'Request to change my exam date because of a medical appointment.'],
  ['other', 'Please update the spelling of my surname in the student records.'],
  ['course equivalence', 'Recognition of a cybersecurity certificate as an elective.']
]

const STUDENT_QUESTIONS = [
  ['Question about the lab', 'Could you clarify the requirements for the second lab assignment?'],
  ['Missed class', 'I was ill on Monday. Is there anything I should catch up on?'],
  ['Office hours', 'Are you available during office hours this Thursday?'],
  ['Project topic', 'May I choose my own topic for the final project?']
]
const TEACHER_NOTES = [
  ['Reminder: quiz next week', 'There will be a short quiz on the material from weeks 3 and 4.'],
  ['Feedback on your essay', 'Good structure overall. Please review the citation format.'],
  ['Lab moved', 'This week the lab will take place in Lab-2 instead of the usual room.']
]

const SEASONS = ['spring', 'summer', 'fall']

/** Current and previous semester in the "2026-fall" format. */
const semesters = () => {
  const now = new Date()
  const year = now.getFullYear()
  const month = now.getMonth() + 1
  const season = month <= 5 ? 'spring' : month <= 8 ? 'summer' : 'fall'
  const current = `${year}-${season}`
  const previous =
    season === 'spring' ? `${year - 1}-fall` : `${year}-${SEASONS[0]}`
  return { current, previous }
}

const utcDay = (date) =>
  new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()))

/** Minimal valid one-page PDF with a line of text. */
const demoPdf = (text) => {
  const content = `BT /F1 18 Tf 72 720 Td (${text.replace(/[()\\]/g, '')}) Tj ET`
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
  ]
  let pdf = '%PDF-1.4\n'
  const offsets = []
  objects.forEach((object, index) => {
    offsets.push(pdf.length)
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`
  })
  const xref = pdf.length
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (const offset of offsets) {
    pdf += `${String(offset).padStart(10, '0')} 00000 n \n`
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(pdf, 'latin1')
}

const assertSafeTarget = () => {
  if (config.NODE_ENV !== 'development') {
    throw new Error('The demo seed only runs with NODE_ENV=development.')
  }
  if (!config.MONGO_DB_URL) throw new Error('MONGO_DB_URL is not set.')
  let host = ''
  try {
    host = new URL(config.MONGO_DB_URL).hostname
  } catch {
    host = ''
  }
  const local = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(host)
  if (!local && process.env.SEED_ALLOW_REMOTE !== '1') {
    throw new Error(
      `Refusing to seed a non-local database (${host || 'unknown host'}). ` +
        'Set SEED_ALLOW_REMOTE=1 only for a disposable test database.'
    )
  }
  if (!isStrongEnough(PASSWORD)) {
    throw new Error('SEED_DEMO_PASSWORD must be between 10 and 128 characters.')
  }
}

/** Removes demo users, demo courses and every record that belongs to them. */
const removeDemoData = async () => {
  const users = await Users.find({ username: { $regex: `^${PREFIX}` } }).select('_id')
  const userIds = users.map((user) => user._id)
  const courses = await Courses.find({ code: { $in: COURSE_CODES } }).select('_id')
  const courseIds = courses.map((course) => course._id)

  const files = await StudentFiles.find({ owner: { $in: userIds } }).select('+storedName')
  for (const file of files) {
    if (/^[a-f\d-]{36}\.[a-z]{3,4}$/.test(file.storedName)) {
      await fs.promises
        .unlink(path.join(config.UPLOAD_DIR, file.storedName))
        .catch(() => {})
    }
  }

  const byUserOrCourse = {
    $or: [{ student: { $in: userIds } }, { course: { $in: courseIds } }]
  }
  await Promise.all([
    Enrollments.deleteMany(byUserOrCourse),
    Grades.deleteMany(byUserOrCourse),
    AttendanceRecords.deleteMany(byUserOrCourse),
    ScheduleSlots.deleteMany({ course: { $in: courseIds } }),
    StudentRequests.deleteMany({ student: { $in: userIds } }),
    Messages.deleteMany({
      $or: [{ sender: { $in: userIds } }, { recipient: { $in: userIds } }]
    }),
    StudentFiles.deleteMany({ owner: { $in: userIds } })
  ])
  await Courses.deleteMany({ _id: { $in: courseIds } })
  await Users.deleteMany({ _id: { $in: userIds } })

  return { users: userIds.length, courses: courseIds.length }
}

async function seedDemo() {
  assertSafeTarget()
  const reset = process.argv.includes('--reset')

  await mongoose.connect(config.MONGO_DB_URL)
  await Promise.all(Object.values(models).map((Model) => Model.init()))

  if (reset) {
    const removed = await removeDemoData()
    console.log(
      `Removed earlier demo data (${removed.users} users, ${removed.courses} courses).`
    )
  } else {
    const existingUsers = await Users.exists({ username: { $regex: `^${PREFIX}` } })
    const existingCourses = await Courses.exists({
      code: { $in: COURSE_CODES },
      isDeleted: false
    })
    if (existingUsers || existingCourses) {
      throw new Error(
        'Demo data (or a course with a demo code) already exists. ' +
          'Run "npm run seed:demo -- --reset" to replace it.'
      )
    }
  }

  const { current, previous } = semesters()
  const passwordHash = await hashPassword(PASSWORD)
  const account = (fields) => ({
    ...fields,
    passwordHash,
    status: 'active',
    mustChangePassword: false,
    email: `${fields.username}@demo.invalid`
  })

  // Users
  const [admin, staff] = await Users.insertMany(STAFF.map(account))
  const teachers = await Users.insertMany(
    TEACHERS.map((teacher) => account({ ...teacher, role: ROLES.TEACHER }))
  )
  const students = await Users.insertMany(
    STUDENT_NAMES.map(([firstName, lastName], index) =>
      account({
        username: `${PREFIX}student${String(index + 1).padStart(2, '0')}`,
        role: ROLES.STUDENT,
        firstName,
        lastName
      })
    )
  )

  // Courses and timetable
  const courses = await Courses.insertMany(
    COURSES.map(({ code, title, credits, description, teacher }) => ({
      code,
      title,
      credits,
      description,
      teacher: teachers[teacher]._id
    }))
  )
  await ScheduleSlots.insertMany(
    COURSES.flatMap((course, index) =>
      course.slots.map(([dayOfWeek, startTime, endTime, room]) => ({
        course: courses[index]._id,
        dayOfWeek,
        startTime,
        endTime,
        room
      }))
    )
  )

  // Current-semester enrollments: four courses per student.
  const enrolledBy = new Map(courses.map((course) => [String(course._id), []]))
  const enrollments = []
  for (const student of students) {
    for (const course of shuffled(courses).slice(0, 4)) {
      enrolledBy.get(String(course._id)).push(student)
      enrollments.push({ student: student._id, course: course._id, semester: current })
    }
  }
  await Enrollments.insertMany(enrollments)

  // Last semester's results: three graded courses per student.
  const grades = []
  for (const student of students) {
    for (const course of shuffled(courses).slice(0, 3)) {
      grades.push({
        student: student._id,
        course: course._id,
        semester: previous,
        score: weighted([
          [between(90, 99), 3],
          [between(75, 89), 5],
          [between(55, 74), 3],
          [between(30, 49), 1]
        ])
      })
    }
  }
  await Grades.insertMany(grades)

  // Attendance for every class meeting in the last three weeks.
  const attendance = []
  const today = utcDay(new Date())
  for (let daysAgo = 21; daysAgo >= 1; daysAgo--) {
    const day = new Date(today.getTime() - daysAgo * 86400000)
    const weekday = day.getUTCDay() // 0 = Sunday ... 6 = Saturday
    COURSES.forEach((course, index) => {
      if (!course.slots.some(([dayOfWeek]) => dayOfWeek === weekday)) return
      const courseDoc = courses[index]
      for (const student of enrolledBy.get(String(courseDoc._id))) {
        attendance.push({
          course: courseDoc._id,
          student: student._id,
          date: day,
          status: weighted([
            ['present', 80],
            ['late', 8],
            ['absent', 8],
            ['excused', 4]
          ]),
          markedBy: teachers[course.teacher]._id
        })
      }
    })
  }
  await AttendanceRecords.insertMany(attendance)

  // Student requests in every state.
  const statuses = ['pending', 'pending', 'pending', 'approved', 'approved', 'rejected', 'cancelled', 'pending']
  await StudentRequests.insertMany(
    REQUESTS.map(([type, description], index) => {
      const status = statuses[index]
      const reviewed = status === 'approved' || status === 'rejected'
      return {
        student: students[index % students.length]._id,
        type,
        description,
        status,
        ...(reviewed
          ? {
              reviewedBy: staff._id,
              reviewedAt: new Date(Date.now() - between(1, 5) * 86400000),
              response:
                status === 'approved'
                  ? 'Approved. Please collect the documents from the registrar office.'
                  : 'Rejected: the supporting documents are incomplete.'
            }
          : {})
      }
    })
  )

  // Inbox: students write to their teachers and teachers reply or announce.
  const messages = []
  students.slice(0, 8).forEach((student, index) => {
    const [subject, body] = STUDENT_QUESTIONS[index % STUDENT_QUESTIONS.length]
    const teacher = teachers[index % teachers.length]
    const sentAt = new Date(Date.now() - between(1, 10) * 86400000)
    messages.push({
      sender: student._id,
      recipient: teacher._id,
      subject,
      body,
      readAt: index % 2 === 0 ? sentAt : null,
      created_at: sentAt
    })
  })
  teachers.forEach((teacher, index) => {
    for (const student of students.slice(index * 3, index * 3 + 3)) {
      const [subject, body] = pick(TEACHER_NOTES)
      messages.push({
        sender: teacher._id,
        recipient: student._id,
        subject,
        body,
        readAt: null,
        created_at: new Date(Date.now() - between(0, 6) * 86400000)
      })
    }
  })
  messages.push({
    sender: staff._id,
    recipient: students[0]._id,
    subject: 'Your enrollment certificate is ready',
    body: 'You can collect your certificate from the registrar office.',
    readAt: null
  })
  await Messages.insertMany(messages)

  // A few uploaded documents, stored the same way the upload API stores them.
  await fs.promises.mkdir(config.UPLOAD_DIR, { recursive: true })
  const files = []
  for (const [index, student] of students.slice(0, 4).entries()) {
    const label = index % 2 === 0 ? 'Medical certificate' : 'Language certificate'
    const buffer = demoPdf(`${label} - ${student.firstName} ${student.lastName}`)
    const storedName = `${crypto.randomUUID()}.pdf`
    await fs.promises.writeFile(path.join(config.UPLOAD_DIR, storedName), buffer, {
      flag: 'wx',
      mode: 0o600
    })
    files.push({
      owner: student._id,
      originalName: `${label.toLowerCase().replace(/ /g, '-')}.pdf`,
      storedName,
      mimeType: 'application/pdf',
      size: buffer.length,
      sha256: crypto.createHash('sha256').update(buffer).digest('hex'),
      description: label,
      uploadedBy: student._id
    })
  }
  await StudentFiles.insertMany(files)

  // A genuine audit entry for this seed run; real activity adds the rest.
  await AuditLogs.create({
    action: 'seed.demo',
    actor: admin._id,
    actorUsername: 'seed-demo-script',
    details: { users: 2 + teachers.length + students.length, courses: courses.length }
  })

  console.log('Demo data created:')
  console.log(`  users:       1 admin, 1 staff, ${teachers.length} teachers, ${students.length} students`)
  console.log(`  courses:     ${courses.length} (timetable: ${COURSES.length * 2} weekly classes)`)
  console.log(`  semester:    ${current} enrollments; ${previous} grades`)
  console.log(`  attendance:  ${attendance.length} records over the last 3 weeks`)
  console.log(`  requests:    ${REQUESTS.length}, messages: ${messages.length}, files: ${files.length}`)
  console.log('')
  console.log('Sign in as any of these (development only):')
  console.log(`  ${admin.username}, ${staff.username}, ${teachers.map((t) => t.username).join(', ')},`)
  console.log(`  ${PREFIX}student01 ... ${students[students.length - 1].username}`)
  console.log(
    process.env.SEED_DEMO_PASSWORD
      ? '  password: the value of SEED_DEMO_PASSWORD'
      : `  password: ${PASSWORD}`
  )
}

seedDemo()
  .catch((error) => {
    console.error('Failed to seed demo data:', error.message)
    process.exitCode = 1
  })
  .finally(() => mongoose.disconnect())
