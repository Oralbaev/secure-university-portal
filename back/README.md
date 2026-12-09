# UNINET backend

Express and MongoDB (Mongoose) API for the secure university portal.

## Local setup

Requirements: Node.js 22.x and a local MongoDB instance.

From `back/` in PowerShell:

```powershell
Copy-Item .env.example .env
npm ci
npm run dev
```

Edit `.env` for local development if MongoDB or the frontend URL differs. Keep `NODE_ENV=development`. The API listens on port 5001 by default. Never use the example signing key or demo credentials in a deployed environment.

## Operations endpoints

- `GET /healthz` — liveness. Process is up; does not touch MongoDB.
- `GET /readyz` — readiness. `200` when MongoDB answers a ping, `503` otherwise.
- `GET /metrics` — Prometheus metrics (HTTP latency/counts, in-flight requests, Node.js default metrics, MongoDB up gauge).

`/metrics` is unauthenticated and meant to be scraped over the internal
monitoring network only; the container deployment must not publish it
externally. Request logs are structured JSON (pino) with `authorization`,
cookie, password and token fields redacted. Set `LOG_LEVEL` (`info` by default,
`silent` in tests) to change verbosity.

## Identity and access

- `POST /api/users/login` accepts `{ "username": "...", "password": "..." }` and returns a JWT on successful authentication.
- `GET /api/users/me` returns the authenticated user's public account fields.
- `POST /api/users/change-password` verifies the current password, stores a new scrypt hash, and revokes prior tokens.
- `POST /api/users/logout` revokes issued tokens by incrementing the user's token version.
- `/api/users/admin/*` routes require the Admin role.
- The user model accepts Admin, Student, Teacher, Staff, and User roles. Administrator routes manage users, courses, and grades. Teachers read grades and rosters and mark attendance only for their assigned courses. Staff manage enrollments, timetables, and student requests.
- There is no self-registration. Create accounts through the admin API or seed scripts.

## Academic records

- `GET /api/courses` lists active courses for authenticated users. Course creation and changes require the Admin role.
- `GET /api/grades/me` returns only the authenticated user's grades and GPA. The API ignores any client-supplied student identifier on this route.
- `GET /api/grades/:id` permits an admin, the owning student, or the assigned teacher. Other callers receive `404`.
- `GET /api/grades/teacher` returns grades for courses assigned to the authenticated teacher.
- `/api/grades/admin/*` routes require the Admin role. See [Academic records demonstration](../docs/ACADEMIC_RECORDS_DEMO.md) for request examples and the authorization matrix.

Passwords are hashed with a unique random salt using Node.js `crypto.scrypt`. JWTs use `SECRET_KEY`, which must be at least 32 bytes in production.

## Portal services

All routes below require a Bearer JWT. Identity always comes from the token, never from a client-supplied id. A caller who may not see a specific record gets `404`, the same as for a missing record, so ids cannot be probed. A caller whose role can never use a route gets `403`.

| Area | Method and path | Access |
|---|---|---|
| Student directory | `GET /api/users/students?search=` | Staff, admin: up to 20 active students, name fields only; search is matched literally |
| Enrollments | `GET /api/enrollments/me` | Student: own active enrollments |
| | `GET /api/enrollments/courses/:courseId` | Course teacher, staff, admin: course roster |
| | `POST /api/enrollments` `{ studentId, courseId, semester }` | Staff, admin |
| | `DELETE /api/enrollments/:id` | Staff, admin (marks the enrollment dropped) |
| Timetable | `GET /api/schedule/me` | Student: enrolled courses; teacher: assigned courses |
| | `GET /api/schedule/courses/:courseId` | Any academic role (the course catalogue is public to signed-in users) |
| | `POST`, `PUT /:id`, `DELETE /:id` on `/api/schedule` | Staff, admin; double-booking a room returns `409` |
| Attendance | `PUT /api/attendance/courses/:courseId` `{ date, records: [{ studentId, status }] }` | Course teacher or admin; enrolled students only; no future dates |
| | `GET /api/attendance/courses/:courseId?from=&to=` | Course teacher, staff, admin |
| | `GET /api/attendance/me?courseId=` | Student: own records with per-course summary |
| Requests | `POST /api/requests` `{ type, description }` | Student; at most 10 pending |
| | `GET /api/requests/me`, `POST /api/requests/:id/cancel` | Student: own requests; only pending ones can be cancelled |
| | `GET /api/requests/:id` | Owner, staff, admin |
| | `GET /api/requests`, `PUT /api/requests/:id/review` `{ status, response }` | Staff, admin; only pending requests can be reviewed |
| Inbox | `GET /api/messages/inbox?unread=true`, `GET /api/messages/sent`, `GET /api/messages/unread-count` | Own mailbox |
| | `POST /api/messages` `{ recipientUsername, subject, body }` | Any user; students may not message other students; 30 per 10 minutes |
| | `GET /api/messages/:id`, `DELETE /api/messages/:id` | Sender or recipient only (admins cannot read others' mail) |
| | `GET /api/messages/contacts` | A student's course teachers, or a teacher's students |
| Student files | `POST /api/files` (multipart field `file`, optional `description`) | Any user, for their own space; staff/admin may pass `studentId` |
| | `GET /api/files/me`, `GET /api/files/:id/download`, `DELETE /api/files/:id` | Owner, staff, admin |
| | `GET /api/files/students/:studentId` | Staff, admin |
| Audit log | `GET /api/audit?action=&actor=&outcome=` | Admin |

Request types match the frontend form: `academic mobility`, `course equivalence`, `other`. Attendance statuses are `present`, `absent`, `late`, and `excused`. Semesters use the grade format, for example `2026-fall`.

### Security controls

- **Rate limiting:** login is limited to 10 attempts per IP and username and 50 per IP in 15 minutes. Message sending and file uploads have per-account limits. The limiter is in memory, which suits a single API instance; set `TRUST_PROXY` when the API runs behind a reverse proxy.
- **Request limits:** JSON bodies are capped at `JSON_BODY_LIMIT` (100 KB by default). Uploads accept one file up to `MAX_UPLOAD_BYTES` (10 MB by default).
- **Uploads:** only PDF, PNG, JPEG, and DOCX are accepted. The extension and the file's leading bytes must agree, and the stored MIME type comes from a server-side table, not the client. Files are written to `UPLOAD_DIR` under random names with owner-only permissions. They are never served statically, and downloads are always sent as attachments.
- **Headers:** every response carries `nosniff`, `X-Frame-Options: DENY`, a deny-all CSP, `Cache-Control: no-store`, and HSTS in production. `X-Powered-By` is disabled.
- **Validation:** `validate()` replaces the request body, query, and params with the parsed values, so unknown fields are dropped before controllers run.
- **Account state:** tokens of deactivated (`inactive`) accounts are rejected immediately, not only at expiry.
- **Audit log:** logins (success and failure), logout, password changes, admin user changes, course, grade, enrollment, timetable, attendance, request decisions, file uploads and deletes, and staff transcript views are recorded. Password, token, hash, grade, and score fields are removed from audit details.

## Development accounts

- `npm run seed:student` creates a local Student account only when `NODE_ENV=development`. Set `SEED_STUDENT_PASSWORD` in your environment or local `.env` before running it. Use a synthetic password of 10 to 128 characters.
- `npm run seed:academics` creates demo courses, enrollments, and grades for the development student. It is idempotent, development-only, and can attach an existing teacher with `SEED_TEACHER_USERNAME`.
- `npm run seed:admin` creates the first Admin. If `ADMIN_PASSWORD` is not configured, it generates and prints a temporary password once; change that password after first login.

- `npm run seed:demo` fills a local database with a complete synthetic data set for testing the whole app:
  - 1 admin, 1 staff member, 3 teachers and 12 students, all with usernames starting `demo-`.
  - 6 courses with a conflict-free weekly timetable (12 classes).
  - Current-semester enrollments and last semester's grades.
  - Three weeks of attendance, student requests in every state, inbox messages, and 4 uploaded PDFs.

  Every demo account uses `DemoPass123!` unless `SEED_DEMO_PASSWORD` is set. The script refuses to run unless `NODE_ENV=development` and MongoDB is on localhost; set `SEED_ALLOW_REMOTE=1` only for a disposable test database. It also refuses if demo data already exists. `npm run seed:demo -- --reset` first deletes the `demo-` users, the demo course codes (`CS201`, `SEC310`, `CS305`, `MATH201`, `ENG110`, `HIST120`) and everything that belongs to them, including their files on disk. It never deletes other data. Note that `seed:admin` refuses to create an admin while `demo-admin` exists.

Do not run seed scripts against production data.

## Validation

Run the backend unit tests with:

```powershell
npm test
```

The unit tests cover password hashing, verification, password policy, grade-scale calculations, grade-access authorization, the shared access policy (`helpers/auth/access.js`), the rate limiter, security headers, audit redaction, and upload type checks.

`test/api.integration.test.js` exercises the HTTP API against a real MongoDB, including denied-access cases such as another student's request, file, or message. It runs only when `TEST_MONGO_URL` is set. It creates a randomly named database and drops it afterwards, but still point it only at a disposable server:

```powershell
$env:TEST_MONGO_URL = 'mongodb://127.0.0.1:27017'
npm test
```

CI starts a MongoDB service container, so the integration suite runs on every pull request.

## Module structure

- `modules/<name>/` contains module models, routes, controllers, services, and validators.
- `helpers/base-service/BaseService.js` provides shared data access behavior.
- `helpers/auth/` contains authentication and role middleware. `helpers/auth/access.js` holds the record-level access policy shared by the portal modules.
- `modules/enrollments/course-access.js` loads a course only if the caller may use it, and otherwise returns `404`.
- `app.js` builds the Express app; `index.js` connects to MongoDB and listens. Tests import `app.js` directly.
- API routes are mounted at `/api/<module>`.

## Known scope

The backend has user, product, course, grade, enrollment, timetable, attendance, request, inbox, student-file, and audit modules. All dashboard pages in `front/` call these endpoints. Teachers can mark attendance, but grade entry remains admin-only as designed in the grades module. The rate limiter keeps state in process memory, and uploads use local disk; a multi-instance deployment would need a shared store and object storage.
