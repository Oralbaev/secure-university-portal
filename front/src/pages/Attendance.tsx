import { useState } from "react"
import type { FC } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import {
  Alert,
  Button,
  Card,
  Col,
  Empty,
  Input,
  Progress,
  Radio,
  Row,
  Select,
  Space,
  Spin,
  Table,
  Tag,
  Typography,
  message,
} from "antd"

import { apiRequest, errorText, getStoredUser } from "../api/client"
import type {
  AttendanceStatus,
  Course,
  CourseAttendanceRecord,
  MyAttendanceCourse,
  RosterStudent,
} from "../api/types"
import { personName } from "../api/types"

const STATUSES: AttendanceStatus[] = ["present", "late", "absent", "excused"]

const STATUS_COLORS: Record<AttendanceStatus, string> = {
  present: "green",
  late: "gold",
  absent: "red",
  excused: "blue",
}

const today = () => new Date().toISOString().slice(0, 10)

/** Student view: own attendance per course. */
const MyAttendance: FC = () => {
  const { data, isLoading, error } = useQuery({
    queryKey: ["attendance", "me"],
    queryFn: () =>
      apiRequest<{ courses: MyAttendanceCourse[] }>("/attendance/me").then(
        (result) => result.courses,
      ),
  })

  if (isLoading) {
    return (
      <div style={{ textAlign: "center", padding: 40 }}>
        <Spin size="large" />
      </div>
    )
  }
  if (error) return <Alert type="error" showIcon title={errorText(error)} />
  if (!data?.length) return <Empty description="No attendance has been recorded yet." />

  return (
    <Row gutter={[16, 16]}>
      {data.map(({ course, records, summary }) => (
        <Col key={course.id} xs={24} lg={12}>
          <Card
            title={
              <span>
                <Tag color="blue">{course.code}</Tag>
                {course.title}
              </span>
            }
          >
            <Space size="large" align="center" style={{ marginBottom: 12 }}>
              <Progress
                type="circle"
                size={72}
                percent={summary.rate ?? 0}
                format={() => (summary.rate === null ? "N/A" : `${summary.rate}%`)}
              />
              <Space wrap>
                {STATUSES.map((status) => (
                  <Tag key={status} color={STATUS_COLORS[status]}>
                    {status}: {summary[status]}
                  </Tag>
                ))}
              </Space>
            </Space>
            <Table
              size="small"
              rowKey="date"
              dataSource={records}
              pagination={{ pageSize: 5, hideOnSinglePage: true }}
              columns={[
                { title: "Date", dataIndex: "date", key: "date" },
                {
                  title: "Status",
                  dataIndex: "status",
                  key: "status",
                  render: (status: AttendanceStatus) => (
                    <Tag color={STATUS_COLORS[status]}>{status}</Tag>
                  ),
                },
              ]}
            />
          </Card>
        </Col>
      ))}
    </Row>
  )
}

/** Teacher/admin view: mark one day for one course. */
const MarkAttendance: FC<{ userId: string; isAdmin: boolean }> = ({ userId, isAdmin }) => {
  const queryClient = useQueryClient()
  const [messageApi, contextHolder] = message.useMessage()
  const [courseId, setCourseId] = useState<string>()
  const [date, setDate] = useState(today())
  // Only the statuses changed on screen; everything else comes from the API.
  const [changes, setChanges] = useState<Record<string, AttendanceStatus>>({})

  const courses = useQuery({
    queryKey: ["courses"],
    queryFn: () =>
      apiRequest<{ courses: Course[] }>("/courses").then((result) => result.courses),
  })
  // The API refuses other teachers' courses anyway; this keeps the list relevant.
  const myCourses = (courses.data ?? []).filter(
    (course) => isAdmin || course.teacher?.id === userId,
  )

  const roster = useQuery({
    queryKey: ["roster", courseId],
    enabled: Boolean(courseId),
    queryFn: () =>
      apiRequest<{ students: RosterStudent[] }>(
        `/enrollments/courses/${courseId}`,
      ).then((result) => result.students),
  })

  const existing = useQuery({
    queryKey: ["attendance", "course", courseId, date],
    enabled: Boolean(courseId && date),
    queryFn: () =>
      apiRequest<{ records: CourseAttendanceRecord[] }>(
        `/attendance/courses/${courseId}?from=${date}&to=${date}`,
      ).then((result) => result.records),
  })

  const savedStatus = (studentId: string) =>
    existing.data?.find((record) => record.student?.id === studentId)?.status

  const statusFor = (studentId: string): AttendanceStatus =>
    changes[studentId] ?? savedStatus(studentId) ?? "present"

  const save = useMutation({
    mutationFn: () =>
      apiRequest<{ count: number }>(`/attendance/courses/${courseId}`, {
        method: "PUT",
        body: {
          date,
          records: (roster.data ?? []).map((student) => ({
            studentId: student.id,
            status: statusFor(student.id),
          })),
        },
      }),
    onSuccess: (result) => {
      setChanges({})
      void messageApi.success(`Attendance saved for ${result.count} students`)
      void queryClient.invalidateQueries({ queryKey: ["attendance"] })
    },
    onError: (saveError) => void messageApi.error(errorText(saveError)),
  })

  const loadError = courses.error || roster.error || existing.error

  return (
    <>
      {contextHolder}
      <Space wrap style={{ marginBottom: 16 }}>
        <Select
          style={{ minWidth: 280 }}
          placeholder="Choose a course"
          loading={courses.isLoading}
          value={courseId}
          onChange={(value: string) => {
            setCourseId(value)
            setChanges({})
          }}
          options={myCourses.map((course) => ({
            value: course.id,
            label: `${course.code} — ${course.title}`,
          }))}
          notFoundContent="No courses are assigned to you."
        />
        <Input
          type="date"
          value={date}
          max={today()}
          onChange={(event) => {
            setDate(event.target.value)
            setChanges({})
          }}
          style={{ width: 170 }}
        />
      </Space>

      {loadError && (
        <Alert type="error" showIcon title={errorText(loadError)} style={{ marginBottom: 16 }} />
      )}

      {courseId && (
        <>
          {existing.data && existing.data.length > 0 && (
            <Alert
              type="info"
              showIcon
              title="Attendance for this day was already recorded. Saving updates it."
              style={{ marginBottom: 16 }}
            />
          )}
          <Table<RosterStudent>
            rowKey="id"
            loading={roster.isLoading || existing.isLoading}
            dataSource={roster.data ?? []}
            pagination={false}
            locale={{ emptyText: "No students are enrolled in this course." }}
            columns={[
              { title: "Student", key: "student", render: (_, student) => personName(student) },
              {
                title: "Status",
                key: "status",
                render: (_, student) => (
                  <Radio.Group
                    value={statusFor(student.id)}
                    onChange={(event) =>
                      setChanges((current) => ({
                        ...current,
                        [student.id]: event.target.value as AttendanceStatus,
                      }))
                    }
                    optionType="button"
                    buttonStyle="solid"
                    options={STATUSES.map((status) => ({ value: status, label: status }))}
                  />
                ),
              },
            ]}
          />
          <Button
            type="primary"
            style={{ marginTop: 16 }}
            disabled={!roster.data?.length || !date}
            loading={save.isPending}
            onClick={() => save.mutate()}
          >
            Save attendance
          </Button>
        </>
      )}
    </>
  )
}

const Attendance: FC = () => {
  const user = getStoredUser()

  let content = (
    <Alert
      type="info"
      showIcon
      title="Attendance is available to students, teachers and administrators."
    />
  )
  if (user?.role === "student") {
    content = <MyAttendance />
  } else if (user && (user.role === "teacher" || user.role === "admin")) {
    content = <MarkAttendance userId={user.id} isAdmin={user.role === "admin"} />
  }

  return (
    <div>
      <Typography.Title level={3} style={{ marginTop: 0 }}>
        Attendance
      </Typography.Title>
      {content}
    </div>
  )
}

export default Attendance
