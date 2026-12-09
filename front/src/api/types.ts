export type Person = {
  id: string
  username: string
  firstName?: string
  lastName?: string
  role?: string
}

export type Pagination = { total: number; page: number; pages: number }

export type Course = {
  id: string
  code: string
  title: string
  credits: number
  description?: string
  teacher: Person | null
}

export type ScheduleSlot = {
  id: string
  dayOfWeek: number
  startTime: string
  endTime: string
  room?: string
  course: {
    id: string
    code: string
    title: string
    teacher: { firstName?: string; lastName?: string } | null
  }
}

export type RequestType = "academic mobility" | "course equivalence" | "other"
export type RequestStatus = "pending" | "approved" | "rejected" | "cancelled"

export type StudentRequest = {
  id: string
  type: RequestType
  description: string
  status: RequestStatus
  response?: string
  reviewedAt?: string
  createdAt: string
  student: Person | string
}

export type AttendanceStatus = "present" | "absent" | "late" | "excused"

export type AttendanceSummary = {
  present: number
  absent: number
  late: number
  excused: number
  total: number
  rate: number | null
}

export type MyAttendanceCourse = {
  course: { id: string; code: string; title: string }
  records: { date: string; status: AttendanceStatus }[]
  summary: AttendanceSummary
}

export type CourseAttendanceRecord = {
  id: string
  date: string
  status: AttendanceStatus
  student: Person | null
}

export type RosterStudent = Person & { enrollmentId: string; semester: string }

export type Message = {
  id: string
  subject: string
  body?: string
  sender: Person | null
  recipient: Person | null
  readAt: string | null
  createdAt: string
}

export type StudentFile = {
  id: string
  name: string
  mimeType: string
  size: number
  description?: string
  uploadedAt: string
}

export type AuditEvent = {
  _id: string
  action: string
  outcome: "success" | "failure"
  actor?: { _id: string; username: string; role: string } | null
  actorUsername?: string
  targetType?: string
  targetId?: string
  ip?: string
  details?: Record<string, unknown>
  created_at: string
}

export const personName =(person?: Person | null) => {
  if (!person) return "Unknown user"
  const name = [person.firstName, person.lastName].filter(Boolean).join(" ")
  return name ? `${name} (${person.username})` : person.username
}

export const formatDateTime = (value?: string | null) =>
  value ? new Date(value).toLocaleString() : "—"
