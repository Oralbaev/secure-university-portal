# UNINET frontend

React 19 + TypeScript + Vite + Ant Design student portal.

```sh
npm install
npm run dev     # http://localhost:5173
npm run build
npm run lint
```

Pages live in `src/pages/`, routes in `src/router/router.tsx`. The dashboard's
active section is kept in the `?section=` query parameter.

Every dashboard section reads live data from the API:

| Section | Endpoints | Notes |
|---|---|---|
| Time Table | `GET /api/schedule/me` | Enrolled courses for students, assigned courses for teachers |
| Transcript | `GET /api/grades/me` | |
| Requests | `/api/requests` | Students submit/cancel their own; staff and admins review |
| Attendance | `/api/attendance`, `/api/enrollments/courses/:id` | Students see their record; teachers/admins mark a day |
| Inbox | `/api/messages` | Inbox/sent, unread badge, compose with suggested contacts |
| Student files | `/api/files` | Upload, download, delete |
| Enrollments (staff/admin) | `/api/enrollments`, `/api/users/students` | Pick course and semester, search students, enroll, remove |
| Manage timetable (staff/admin) | `/api/schedule` | Add, edit and remove a course's weekly classes |
| Audit log (admin) | `GET /api/audit` | Filter by action and outcome, paginated, expandable details |

For a fully populated app, run `npm run seed:demo` in `back/` and sign in as
`demo-student01`, `demo-teacher1`, `demo-staff` or `demo-admin` (password
`DemoPass123!`).

The profile page reads `GET /api/users/me`.

API calls go through `src/api/client.ts`. It attaches the Bearer token, turns
API errors into readable messages, and returns to the login page on `401`.
Pages fetch with React Query. The role saved at login (`authUser`) only
chooses which view to show; the API enforces every permission. Protected files
are downloaded with an authorized `fetch`, because a plain link cannot carry
the token.
