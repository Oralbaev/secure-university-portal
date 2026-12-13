/**
 * End-to-end API tests against a real MongoDB. They run only when
 * TEST_MONGO_URL points at a disposable server, for example:
 *
 *   TEST_MONGO_URL=mongodb://127.0.0.1:27017 npm test
 *
 * Each run uses a fresh randomly named database and drops it afterwards.
 */
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { describe, it, before, after } = require('node:test')

const MONGO_URL = process.env.TEST_MONGO_URL

describe('academic API (integration)', { skip: !MONGO_URL }, () => {
  let mongoose
  let server
  let base
  let uploadDir
  let models
  const ids = {}
  const tokens = {}
  // Random per run: the test users live only in a throwaway database.
  const PASSWORD = crypto.randomBytes(18).toString('base64url')

  const api = async (method, url, { token, body, form } = {}) => {
    const headers = {}
    if (token) headers.Authorization = `Bearer ${token}`
    let payload
    if (form) payload = form
    else if (body !== undefined) {
      headers['Content-Type'] = 'application/json'
      payload = typeof body === 'string' ? body : JSON.stringify(body)
    }
    const res = await fetch(`${base}${url}`, { method, headers, body: payload })
    const type = res.headers.get('content-type') || ''
    const data = type.includes('application/json')
      ? await res.json()
      : Buffer.from(await res.arrayBuffer())
    return { status: res.status, data, headers: res.headers }
  }

  const unauthorized = { status: 'error', message: 'Unauthorized request' }
  const forbidden = { status: 'error', message: 'Forbidden request' }

  before(async () => {
    uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'uninet-files-'))
    process.env.NODE_ENV = 'test'
    process.env.SECRET_KEY = crypto.randomBytes(32).toString('hex')
    process.env.UPLOAD_DIR = uploadDir

    mongoose = require('mongoose')
    const app = require('../app')
    models = require('../models')
    const { hashPassword } = require('../helpers/utils/password')

    const dbName = `uninet_test_${crypto.randomBytes(4).toString('hex')}`
    await mongoose.connect(MONGO_URL, { dbName })
    await Promise.all(
      Object.values(models).map((Model) => Model.syncIndexes())
    )

    const passwordHash = await hashPassword(PASSWORD)
    const accounts = {
      admin: 'admin',
      staff: 'staff',
      teacher1: 'teacher',
      teacher2: 'teacher',
      student1: 'student',
      student2: 'student',
      student3: 'student'
    }
    for (const [username, role] of Object.entries(accounts)) {
      const user = await models.Users.create({
        username,
        role,
        passwordHash,
        firstName: username,
        lastName: 'Test'
      })
      ids[username] = String(user._id)
    }

    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', resolve)
    })
    base = `http://127.0.0.1:${server.address().port}/api`

    for (const username of Object.keys(accounts)) {
      const res = await api('POST', '/users/login', {
        body: { username, password: PASSWORD }
      })
      assert.equal(res.status, 200, `login ${username}`)
      tokens[username] = res.data.token
    }
  })

  after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve))
    if (mongoose?.connection?.readyState === 1) {
      await mongoose.connection.dropDatabase()
      await mongoose.disconnect()
    }
    if (uploadDir) fs.rmSync(uploadDir, { recursive: true, force: true })
  })

  describe('platform security', () => {
    it('returns JSON for missing or invalid JWTs on all three guards', async () => {
      for (const url of ['/users/me', '/users/students', '/users/admin/users']) {
        for (const token of [undefined, 'invalid']) {
          const res = await api('GET', url, { token })
          assert.equal(res.status, 401)
          assert.match(res.headers.get('content-type'), /^application\/json\b/)
          assert.deepEqual(res.data, unauthorized)
        }
      }
    })

    it('returns JSON when the authenticated role is forbidden', async () => {
      for (const url of ['/users/students', '/users/admin/users']) {
        const res = await api('GET', url, { token: tokens.student1 })
        assert.equal(res.status, 403)
        assert.match(res.headers.get('content-type'), /^application\/json\b/)
        assert.deepEqual(res.data, forbidden)
      }
    })

    it('sends security headers and hides the framework', async () => {
      const res = await api('GET', '/users/me', { token: tokens.student1 })
      assert.equal(res.status, 200)
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff')
      assert.equal(res.headers.get('cache-control'), 'no-store')
      assert.equal(res.headers.get('x-powered-by'), null)
    })

    it('rejects oversized and malformed JSON bodies', async () => {
      const big = await api('POST', '/users/login', {
        body: { username: 'x'.repeat(200 * 1024), password: 'y' }
      })
      assert.equal(big.status, 413)
      const malformed = await api('POST', '/users/login', { body: '{"a":' })
      assert.equal(malformed.status, 400)
      assert.equal(malformed.data.code, 'INVALID_JSON')
    })

    it('returns JSON 404 for unknown routes', async () => {
      const res = await api('GET', '/nope')
      assert.equal(res.status, 404)
      assert.equal(res.data.code, 'NOT_FOUND')
    })

    it('records failed logins in the audit log without the password', async () => {
      const failed = await api('POST', '/users/login', {
        body: { username: 'student1', password: 'Wrong-password-123' }
      })
      assert.equal(failed.status, 401)

      const audit = await api('GET', '/audit?action=auth.login&outcome=failure', {
        token: tokens.admin
      })
      assert.equal(audit.status, 200)
      assert.ok(audit.data.events.length >= 1)
      assert.ok(!JSON.stringify(audit.data).includes('Wrong-password-123'))

      const denied = await api('GET', '/audit', { token: tokens.staff })
      assert.equal(denied.status, 403)
    })
  })

  describe('courses and enrollments', () => {
    it('admin creates courses with assigned teachers', async () => {
      for (const [code, teacher] of [
        ['SEC101', 'teacher1'],
        ['NET201', 'teacher2']
      ]) {
        const res = await api('POST', '/courses', {
          token: tokens.admin,
          body: { code, title: `${code} title`, credits: 5, teacher: ids[teacher] }
        })
        assert.equal(res.status, 201, JSON.stringify(res.data))
        ids[code] = String(res.data.course.id)
      }
    })

    it('staff enrolls students; students cannot enroll themselves', async () => {
      for (const student of ['student1', 'student2']) {
        const res = await api('POST', '/enrollments', {
          token: tokens.staff,
          body: {
            studentId: ids[student],
            courseId: ids.SEC101,
            semester: '2026-Fall'
          }
        })
        assert.equal(res.status, 201, JSON.stringify(res.data))
        assert.equal(res.data.enrollment.semester, '2026-fall')
      }

      const self = await api('POST', '/enrollments', {
        token: tokens.student3,
        body: {
          studentId: ids.student3,
          courseId: ids.SEC101,
          semester: '2026-fall'
        }
      })
      assert.equal(self.status, 403)

      const duplicate = await api('POST', '/enrollments', {
        token: tokens.staff,
        body: {
          studentId: ids.student1,
          courseId: ids.SEC101,
          semester: '2026-fall'
        }
      })
      assert.equal(duplicate.status, 409)

      const teacherAsStudent = await api('POST', '/enrollments', {
        token: tokens.staff,
        body: {
          studentId: ids.teacher1,
          courseId: ids.SEC101,
          semester: '2026-fall'
        }
      })
      assert.equal(teacherAsStudent.status, 404)
    })

    it('shows the roster only to the course teacher and staff', async () => {
      const own = await api('GET', `/enrollments/courses/${ids.SEC101}`, {
        token: tokens.teacher1
      })
      assert.equal(own.status, 200)
      assert.deepEqual(
        own.data.students.map((s) => s.username),
        ['student1', 'student2']
      )

      const otherTeacher = await api(
        'GET',
        `/enrollments/courses/${ids.SEC101}`,
        { token: tokens.teacher2 }
      )
      assert.equal(otherTeacher.status, 404)

      const student = await api('GET', `/enrollments/courses/${ids.SEC101}`, {
        token: tokens.student1
      })
      assert.equal(student.status, 403)
    })

    it("lists only the caller's own enrollments", async () => {
      const mine = await api('GET', '/enrollments/me', {
        token: tokens.student1
      })
      assert.equal(mine.status, 200)
      assert.equal(mine.data.enrollments.length, 1)
      assert.equal(mine.data.enrollments[0].course.code, 'SEC101')

      const none = await api('GET', '/enrollments/me', {
        token: tokens.student3
      })
      assert.equal(none.data.enrollments.length, 0)
    })

    it('rejects malformed ids before they reach the database', async () => {
      const res = await api('GET', '/enrollments/courses/aaaaaaaaaaaa', {
        token: tokens.staff
      })
      assert.equal(res.status, 400)
    })
  })

  describe('timetable', () => {
    it('staff schedules classes and room double-booking is refused', async () => {
      const slot = await api('POST', '/schedule', {
        token: tokens.staff,
        body: {
          courseId: ids.SEC101,
          dayOfWeek: 1,
          startTime: '09:00',
          endTime: '10:30',
          room: 'A101'
        }
      })
      assert.equal(slot.status, 201, JSON.stringify(slot.data))

      const clash = await api('POST', '/schedule', {
        token: tokens.staff,
        body: {
          courseId: ids.NET201,
          dayOfWeek: 1,
          startTime: '10:00',
          endTime: '11:00',
          room: 'A101'
        }
      })
      assert.equal(clash.status, 409)

      const backwards = await api('POST', '/schedule', {
        token: tokens.staff,
        body: {
          courseId: ids.NET201,
          dayOfWeek: 2,
          startTime: '11:00',
          endTime: '10:00'
        }
      })
      assert.equal(backwards.status, 400)

      const byTeacher = await api('POST', '/schedule', {
        token: tokens.teacher1,
        body: {
          courseId: ids.SEC101,
          dayOfWeek: 3,
          startTime: '09:00',
          endTime: '10:00'
        }
      })
      assert.equal(byTeacher.status, 403)
    })

    it("shows each user only their own courses' timetable", async () => {
      const enrolled = await api('GET', '/schedule/me', {
        token: tokens.student1
      })
      assert.equal(enrolled.status, 200)
      assert.equal(enrolled.data.slots.length, 1)
      assert.equal(enrolled.data.slots[0].course.code, 'SEC101')

      const teacher = await api('GET', '/schedule/me', {
        token: tokens.teacher1
      })
      assert.equal(teacher.data.slots.length, 1)

      const notEnrolled = await api('GET', '/schedule/me', {
        token: tokens.student3
      })
      assert.equal(notEnrolled.data.slots.length, 0)
    })
  })

  describe('attendance', () => {
    const today = new Date().toISOString().slice(0, 10)
    const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10)

    it('the course teacher marks attendance for enrolled students', async () => {
      const res = await api('PUT', `/attendance/courses/${ids.SEC101}`, {
        token: tokens.teacher1,
        body: {
          date: today,
          records: [
            { studentId: ids.student1, status: 'present' },
            { studentId: ids.student2, status: 'absent' }
          ]
        }
      })
      assert.equal(res.status, 200, JSON.stringify(res.data))
      assert.equal(res.data.count, 2)

      // Re-marking the same day updates instead of duplicating.
      const again = await api('PUT', `/attendance/courses/${ids.SEC101}`, {
        token: tokens.teacher1,
        body: {
          date: today,
          records: [{ studentId: ids.student2, status: 'late' }]
        }
      })
      assert.equal(again.status, 200)
    })

    it('refuses other teachers, students, future dates and outsiders', async () => {
      const record = [{ studentId: ids.student1, status: 'absent' }]

      const otherTeacher = await api(
        'PUT',
        `/attendance/courses/${ids.SEC101}`,
        { token: tokens.teacher2, body: { date: today, records: record } }
      )
      assert.equal(otherTeacher.status, 404)

      const student = await api('PUT', `/attendance/courses/${ids.SEC101}`, {
        token: tokens.student1,
        body: { date: today, records: record }
      })
      assert.equal(student.status, 403)

      const staff = await api('PUT', `/attendance/courses/${ids.SEC101}`, {
        token: tokens.staff,
        body: { date: today, records: record }
      })
      assert.equal(staff.status, 403)

      const future = await api('PUT', `/attendance/courses/${ids.SEC101}`, {
        token: tokens.teacher1,
        body: { date: tomorrow, records: record }
      })
      assert.equal(future.status, 400)

      const outsider = await api('PUT', `/attendance/courses/${ids.SEC101}`, {
        token: tokens.teacher1,
        body: {
          date: today,
          records: [{ studentId: ids.student3, status: 'present' }]
        }
      })
      assert.equal(outsider.status, 400)
      assert.equal(outsider.data.code, 'STUDENT_NOT_ENROLLED')
    })

    it('students see only their own attendance', async () => {
      const s1 = await api('GET', '/attendance/me', { token: tokens.student1 })
      assert.equal(s1.status, 200)
      assert.equal(s1.data.courses.length, 1)
      assert.equal(s1.data.courses[0].summary.present, 1)
      assert.equal(s1.data.courses[0].summary.total, 1)

      const s2 = await api('GET', '/attendance/me', { token: tokens.student2 })
      assert.equal(s2.data.courses[0].records[0].status, 'late')

      const s3 = await api('GET', '/attendance/me', { token: tokens.student3 })
      assert.equal(s3.data.courses.length, 0)

      const course = await api('GET', `/attendance/courses/${ids.SEC101}`, {
        token: tokens.teacher1
      })
      assert.equal(course.status, 200)
      assert.equal(course.data.records.length, 2)

      const peek = await api('GET', `/attendance/courses/${ids.SEC101}`, {
        token: tokens.teacher2
      })
      assert.equal(peek.status, 404)
    })
  })

  describe('student requests', () => {
    it('owners and staff can read a request; other students cannot', async () => {
      const created = await api('POST', '/requests', {
        token: tokens.student1,
        body: {
          type: 'course equivalence',
          description: 'Please recognise my previous networking course.',
          status: 'approved'
        }
      })
      assert.equal(created.status, 201)
      // A client-supplied status is ignored.
      assert.equal(created.data.request.status, 'pending')
      ids.request1 = String(created.data.request.id)

      const other = await api('GET', `/requests/${ids.request1}`, {
        token: tokens.student2
      })
      assert.equal(other.status, 404)

      const owner = await api('GET', `/requests/${ids.request1}`, {
        token: tokens.student1
      })
      assert.equal(owner.status, 200)

      const staff = await api('GET', `/requests/${ids.request1}`, {
        token: tokens.staff
      })
      assert.equal(staff.status, 200)

      const teacher = await api('GET', `/requests/${ids.request1}`, {
        token: tokens.teacher1
      })
      assert.equal(teacher.status, 403)

      const list = await api('GET', '/requests', { token: tokens.student1 })
      assert.equal(list.status, 403)
    })

    it('only pending requests can be cancelled or reviewed', async () => {
      const otherCancel = await api(
        'POST',
        `/requests/${ids.request1}/cancel`,
        { token: tokens.student2 }
      )
      assert.equal(otherCancel.status, 404)

      const cancel = await api('POST', `/requests/${ids.request1}/cancel`, {
        token: tokens.student1
      })
      assert.equal(cancel.status, 200)
      assert.equal(cancel.data.request.status, 'cancelled')

      const review = await api('PUT', `/requests/${ids.request1}/review`, {
        token: tokens.staff,
        body: { status: 'approved' }
      })
      assert.equal(review.status, 409)

      const second = await api('POST', '/requests', {
        token: tokens.student2,
        body: {
          type: 'academic mobility',
          description: 'Exchange semester at a partner university.'
        }
      })
      const approved = await api(
        'PUT',
        `/requests/${second.data.request.id}/review`,
        {
          token: tokens.staff,
          body: { status: 'approved', response: 'Approved by the registrar.' }
        }
      )
      assert.equal(approved.status, 200)
      assert.equal(approved.data.request.status, 'approved')

      const mine = await api('GET', '/requests/me', { token: tokens.student2 })
      assert.equal(mine.data.requests.length, 1)
      assert.equal(mine.data.requests[0].response, 'Approved by the registrar.')
    })
  })

  describe('inbox', () => {
    it('students cannot message other students and get no username hints', async () => {
      const peer = await api('POST', '/messages', {
        token: tokens.student1,
        body: { recipientUsername: 'student2', subject: 'hi', body: 'hello' }
      })
      const missing = await api('POST', '/messages', {
        token: tokens.student1,
        body: { recipientUsername: 'nobody-here', subject: 'hi', body: 'hi' }
      })
      assert.equal(peer.status, 400)
      assert.equal(missing.status, 400)
      assert.deepEqual(peer.data, missing.data)
    })

    it('messages are private to sender and recipient', async () => {
      const sent = await api('POST', '/messages', {
        token: tokens.student1,
        body: {
          recipientUsername: 'Teacher1',
          subject: 'Question about SEC101',
          body: 'When is the lab due?'
        }
      })
      assert.equal(sent.status, 201, JSON.stringify(sent.data))
      const id = sent.data.message.id

      for (const outsider of ['student2', 'admin', 'teacher2']) {
        const res = await api('GET', `/messages/${id}`, {
          token: tokens[outsider]
        })
        assert.equal(res.status, 404, outsider)
      }

      const unread = await api('GET', '/messages/unread-count', {
        token: tokens.teacher1
      })
      assert.equal(unread.data.count, 1)

      const read = await api('GET', `/messages/${id}`, {
        token: tokens.teacher1
      })
      assert.equal(read.status, 200)
      assert.equal(read.data.message.body, 'When is the lab due?')
      assert.ok(read.data.message.readAt)

      const after = await api('GET', '/messages/unread-count', {
        token: tokens.teacher1
      })
      assert.equal(after.data.count, 0)

      // Deleting on one side keeps the other side's copy.
      const removed = await api('DELETE', `/messages/${id}`, {
        token: tokens.teacher1
      })
      assert.equal(removed.status, 200)
      const gone = await api('GET', `/messages/${id}`, {
        token: tokens.teacher1
      })
      assert.equal(gone.status, 404)
      const kept = await api('GET', '/messages/sent', {
        token: tokens.student1
      })
      assert.equal(kept.data.messages.length, 1)
    })

    it("suggests a student's course teachers as contacts", async () => {
      const res = await api('GET', '/messages/contacts', {
        token: tokens.student1
      })
      assert.deepEqual(
        res.data.contacts.map((c) => c.username),
        ['teacher1']
      )
    })
  })

  describe('student files', () => {
    const pdf = Buffer.from('%PDF-1.4\n% integration test\n')

    const uploadForm = (content, name, extra = {}) => {
      const form = new FormData()
      form.append('file', new Blob([content]), name)
      for (const [key, value] of Object.entries(extra)) form.append(key, value)
      return form
    }

    it('accepts real documents and rejects disguised ones', async () => {
      const ok = await api('POST', '/files', {
        token: tokens.student1,
        form: uploadForm(pdf, '../../Справка.pdf', { description: 'Cert' })
      })
      assert.equal(ok.status, 201, JSON.stringify(ok.data))
      assert.equal(ok.data.file.name, 'Справка.pdf')
      assert.equal(ok.data.file.mimeType, 'application/pdf')
      ids.file1 = String(ok.data.file.id)

      const disguised = await api('POST', '/files', {
        token: tokens.student1,
        form: uploadForm('<script>alert(1)</script>', 'cv.pdf')
      })
      assert.equal(disguised.status, 415)

      const stored = fs.readdirSync(uploadDir)
      assert.equal(stored.length, 1)
      assert.match(stored[0], /^[a-f\d-]{36}\.pdf$/)
    })

    it('students cannot upload on behalf of someone else', async () => {
      const res = await api('POST', '/files', {
        token: tokens.student1,
        form: uploadForm(pdf, 'x.pdf', { studentId: ids.student2 })
      })
      assert.equal(res.status, 403)
    })

    it('downloads are limited to the owner and staff', async () => {
      const other = await api('GET', `/files/${ids.file1}/download`, {
        token: tokens.student2
      })
      assert.equal(other.status, 404)

      const teacher = await api('GET', `/files/${ids.file1}/download`, {
        token: tokens.teacher1
      })
      assert.equal(teacher.status, 404)

      const owner = await api('GET', `/files/${ids.file1}/download`, {
        token: tokens.student1
      })
      assert.equal(owner.status, 200)
      assert.ok(Buffer.compare(owner.data, pdf) === 0)
      assert.match(owner.headers.get('content-disposition'), /^attachment;/)
      assert.equal(owner.headers.get('content-type'), 'application/pdf')

      const staff = await api('GET', `/files/${ids.file1}/download`, {
        token: tokens.staff
      })
      assert.equal(staff.status, 200)

      const list = await api('GET', `/files/students/${ids.student1}`, {
        token: tokens.student2
      })
      assert.equal(list.status, 403)
    })

    it('deleting a file removes it from disk', async () => {
      const other = await api('DELETE', `/files/${ids.file1}`, {
        token: tokens.student2
      })
      assert.equal(other.status, 404)

      const res = await api('DELETE', `/files/${ids.file1}`, {
        token: tokens.student1
      })
      assert.equal(res.status, 200)
      assert.equal(fs.readdirSync(uploadDir).length, 0)

      const again = await api('GET', `/files/${ids.file1}/download`, {
        token: tokens.student1
      })
      assert.equal(again.status, 404)
    })
  })

  describe('student directory', () => {
    it('lets staff find students with public fields only', async () => {
      const res = await api('GET', '/users/students?search=STUDENT', {
        token: tokens.staff
      })
      assert.equal(res.status, 200)
      assert.deepEqual(
        res.data.students.map((s) => s.username),
        ['student1', 'student2', 'student3']
      )
      assert.deepEqual(Object.keys(res.data.students[0]).sort(), [
        'firstName',
        'id',
        'lastName',
        'username'
      ])

      // Only students are listed, even when the search matches others.
      const teachers = await api('GET', '/users/students?search=teacher', {
        token: tokens.admin
      })
      assert.equal(teachers.data.students.length, 0)
    })

    it('matches search text literally and is closed to other roles', async () => {
      const pattern = await api('GET', '/users/students?search=.*', {
        token: tokens.staff
      })
      assert.equal(pattern.status, 200)
      assert.equal(pattern.data.students.length, 0)

      for (const role of ['student1', 'teacher1']) {
        const res = await api('GET', '/users/students', { token: tokens[role] })
        assert.equal(res.status, 403, role)
      }
    })
  })

  describe('account lifecycle', () => {
    it('a deactivated account loses access immediately', async () => {
      const before = await api('GET', '/users/me', { token: tokens.student3 })
      assert.equal(before.status, 200)

      const update = await api('PUT', `/users/admin/users/${ids.student3}`, {
        token: tokens.admin,
        body: { status: 'inactive' }
      })
      assert.equal(update.status, 200)

      const after = await api('GET', '/users/me', { token: tokens.student3 })
      assert.equal(after.status, 401)
      assert.deepEqual(after.data, unauthorized)

      const audit = await api('GET', '/audit?action=user.update', {
        token: tokens.admin
      })
      assert.equal(audit.data.events[0].details.status, 'inactive')
    })

    it('admin user list rejects operator injection in filters', async () => {
      const res = await api('GET', '/users/admin/users?role[$ne]=admin', {
        token: tokens.admin
      })
      assert.equal(res.status, 400)
    })

    it('rejects a revoked JWT and a deleted account with JSON', async () => {
      const logout = await api('POST', '/users/logout', { token: tokens.student2 })
      assert.equal(logout.status, 200)
      await models.Users.updateOne({ _id: ids.teacher2 }, { isDeleted: true })

      for (const token of [tokens.student2, tokens.teacher2]) {
        const res = await api('GET', '/users/me', { token })
        assert.equal(res.status, 401)
        assert.deepEqual(res.data, unauthorized)
      }
    })
  })
})
