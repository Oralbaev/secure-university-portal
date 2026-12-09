import { useState } from "react"
import type { FC } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import {
  Alert,
  Button,
  Card,
  Input,
  Popconfirm,
  Select,
  Space,
  Table,
  Typography,
  message,
} from "antd"

import { apiRequest, errorText } from "../api/client"
import { personName, type Person, type RosterStudent } from "../api/types"
import CourseSelect from "../components/CourseSelect"

const SEMESTER = /^\d{4}-(spring|summer|fall|winter)$/

/** Semester for today's date, in the API's "2026-fall" format. */
const currentSemester = () => {
  const now = new Date()
  const month = now.getMonth() + 1
  let season = "fall"
  if (month <= 5) season = "spring"
  else if (month <= 8) season = "summer"
  return `${now.getFullYear()}-${season}`
}

const ManageEnrollments: FC = () => {
  const queryClient = useQueryClient()
  const [messageApi, contextHolder] = message.useMessage()
  const [courseId, setCourseId] = useState<string>()
  const [semester, setSemester] = useState(currentSemester())
  const [search, setSearch] = useState("")
  const [studentId, setStudentId] = useState<string>()

  const semesterValid = SEMESTER.test(semester.trim().toLowerCase())
  const semesterValue = semester.trim().toLowerCase()

  const roster = useQuery({
    queryKey: ["roster", courseId, semesterValue],
    enabled: Boolean(courseId && semesterValid),
    queryFn: () =>
      apiRequest<{ students: RosterStudent[] }>(
        `/enrollments/courses/${courseId}?semester=${encodeURIComponent(semesterValue)}`,
      ).then((result) => result.students),
  })

  const students = useQuery({
    queryKey: ["students", search],
    queryFn: () =>
      apiRequest<{ students: Person[] }>(
        `/users/students?search=${encodeURIComponent(search)}`,
      ).then((result) => result.students),
  })

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["roster"] })

  const enroll = useMutation({
    mutationFn: () =>
      apiRequest("/enrollments", {
        method: "POST",
        body: { studentId, courseId, semester: semesterValue },
      }),
    onSuccess: () => {
      setStudentId(undefined)
      void messageApi.success("Student enrolled")
      void refresh()
    },
    onError: (enrollError) => void messageApi.error(errorText(enrollError)),
  })

  const drop = useMutation({
    mutationFn: (enrollmentId: string) =>
      apiRequest(`/enrollments/${enrollmentId}`, { method: "DELETE" }),
    onSuccess: () => {
      void messageApi.success("Student removed from the course")
      void refresh()
    },
    onError: (dropError) => void messageApi.error(errorText(dropError)),
  })

  const enrolledIds = new Set((roster.data ?? []).map((student) => student.id))

  return (
    <div>
      {contextHolder}
      <Typography.Title level={3} style={{ marginTop: 0 }}>
        Enrollments
      </Typography.Title>

      <Space wrap style={{ marginBottom: 16 }}>
        <CourseSelect value={courseId} onChange={setCourseId} />
        <Space.Compact style={{ width: 230 }}>
          <Space.Addon>Semester</Space.Addon>
          <Input
            aria-label="Semester"
            value={semester}
            onChange={(event) => setSemester(event.target.value)}
            status={semesterValid ? undefined : "error"}
            placeholder="2026-fall"
          />
        </Space.Compact>
      </Space>
      {!semesterValid && (
        <Alert
          type="warning"
          showIcon
          title="Semester must look like 2026-fall (spring, summer, fall or winter)."
          style={{ marginBottom: 16 }}
        />
      )}

      {courseId && semesterValid && (
        <>
          <Card title="Enroll a student" size="small" style={{ marginBottom: 16 }}>
            <Space wrap>
              <Select
                showSearch={{ filterOption: false, onSearch: setSearch }}
                style={{ minWidth: 300 }}
                placeholder="Search students by name or username"
                loading={students.isFetching}
                value={studentId}
                onChange={setStudentId}
                options={(students.data ?? []).map((student) => ({
                  value: student.id,
                  label: personName(student),
                  disabled: enrolledIds.has(student.id),
                }))}
                notFoundContent="No matching students"
              />
              <Button
                type="primary"
                disabled={!studentId}
                loading={enroll.isPending}
                onClick={() => enroll.mutate()}
              >
                Enroll
              </Button>
            </Space>
          </Card>

          {roster.error && (
            <Alert type="error" showIcon title={errorText(roster.error)} />
          )}
          <Table<RosterStudent>
            rowKey="enrollmentId"
            loading={roster.isLoading}
            dataSource={roster.data ?? []}
            locale={{ emptyText: "No students are enrolled for this semester." }}
            columns={[
              { title: "Student", key: "student", render: (_, s) => personName(s) },
              { title: "Semester", dataIndex: "semester", key: "semester" },
              {
                title: "Action",
                key: "action",
                render: (_, student) => (
                  <Popconfirm
                    title={`Remove ${student.username} from this course?`}
                    onConfirm={() => drop.mutate(student.enrollmentId)}
                  >
                    <Button type="link" danger>
                      Remove
                    </Button>
                  </Popconfirm>
                ),
              },
            ]}
          />
        </>
      )}
    </div>
  )
}

export default ManageEnrollments
