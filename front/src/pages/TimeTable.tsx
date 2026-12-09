import type { FC } from "react"
import { useQuery } from "@tanstack/react-query"
import { Alert, Card, Col, Empty, Row, Spin, Tag, Typography } from "antd"

import { apiRequest, errorText } from "../api/client"
import type { ScheduleSlot } from "../api/types"

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]

const teacherName = (slot: ScheduleSlot) => {
  const teacher = slot.course.teacher
  if (!teacher) return null
  return [teacher.firstName, teacher.lastName].filter(Boolean).join(" ") || null
}

const TimeTable: FC = () => {
  const { data, isLoading, error } = useQuery({
    queryKey: ["schedule", "me"],
    queryFn: () =>
      apiRequest<{ slots: ScheduleSlot[] }>("/schedule/me").then(
        (result) => result.slots,
      ),
  })

  const slots = data ?? []
  const showEmpty = slots.length === 0 && !error

  return (
    <div>
      <Typography.Title level={3} style={{ marginTop: 0 }}>
        Time Table
      </Typography.Title>

      {error && (
        <Alert type="error" showIcon title={errorText(error)} style={{ marginBottom: 16 }} />
      )}

      {isLoading && (
        <div style={{ textAlign: "center", padding: 40 }}>
          <Spin size="large" />
        </div>
      )}
      {!isLoading && showEmpty && (
        <Empty description="No classes are scheduled for your courses yet." />
      )}
      {!isLoading && !showEmpty && (
        <Row gutter={[12, 12]} wrap>
          {DAYS.map((day, index) => {
            const daySlots = slots
              .filter((slot) => slot.dayOfWeek === index + 1)
              .sort((a, b) => a.startTime.localeCompare(b.startTime))

            return (
              <Col key={day} xs={24} sm={12} lg={8} xl={4}>
                <Card title={day} size="small" styles={{ body: { minHeight: 120 } }}>
                  {daySlots.length === 0 ? (
                    <Typography.Text type="secondary">No classes</Typography.Text>
                  ) : (
                    daySlots.map((slot) => (
                      <Card
                        key={slot.id}
                        size="small"
                        style={{ marginBottom: 8, background: "#f6f9ff" }}
                      >
                        <Typography.Text strong>
                          {slot.startTime}–{slot.endTime}
                        </Typography.Text>
                        <div>
                          <Tag color="blue">{slot.course.code}</Tag>
                          {slot.course.title}
                        </div>
                        {slot.room && (
                          <Typography.Text type="secondary">Room {slot.room}</Typography.Text>
                        )}
                        {teacherName(slot) && (
                          <div>
                            <Typography.Text type="secondary">
                              {teacherName(slot)}
                            </Typography.Text>
                          </div>
                        )}
                      </Card>
                    ))
                  )}
                </Card>
              </Col>
            )
          })}
        </Row>
      )}
    </div>
  )
}

export default TimeTable
