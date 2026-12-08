import { useState } from "react"
import type { FC } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import {
  Alert,
  Button,
  Form,
  Input,
  Modal,
  Popconfirm,
  Select,
  Space,
  Table,
  Typography,
  message,
} from "antd"
import { PlusOutlined } from "@ant-design/icons"

import { apiRequest, errorText } from "../api/client"
import type { ScheduleSlot } from "../api/types"
import CourseSelect from "../components/CourseSelect"

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]

type SlotValues = {
  dayOfWeek: number
  startTime: string
  endTime: string
  room?: string
}

const ManageTimetable: FC = () => {
  const queryClient = useQueryClient()
  const [messageApi, contextHolder] = message.useMessage()
  const [form] = Form.useForm<SlotValues>()
  const [courseId, setCourseId] = useState<string>()
  // null: closed; "new": creating; otherwise the slot being edited.
  const [editing, setEditing] = useState<ScheduleSlot | "new" | null>(null)

  const slots = useQuery({
    queryKey: ["schedule", "course", courseId],
    enabled: Boolean(courseId),
    queryFn: () =>
      apiRequest<{ slots: ScheduleSlot[] }>(`/schedule/courses/${courseId}`).then(
        (result) => result.slots,
      ),
  })

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["schedule"] })

  const save = useMutation({
    mutationFn: (values: SlotValues) => {
      const body = { ...values, room: values.room?.trim() || undefined }
      return editing && editing !== "new"
        ? apiRequest(`/schedule/${editing.id}`, { method: "PUT", body })
        : apiRequest("/schedule", { method: "POST", body: { ...body, courseId } })
    },
    onSuccess: () => {
      setEditing(null)
      void messageApi.success("Timetable saved")
      void refresh()
    },
    onError: (saveError) => void messageApi.error(errorText(saveError)),
  })

  const remove = useMutation({
    mutationFn: (id: string) => apiRequest(`/schedule/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      void messageApi.success("Class removed from the timetable")
      void refresh()
    },
    onError: (deleteError) => void messageApi.error(errorText(deleteError)),
  })

  const open = (slot: ScheduleSlot | "new") => {
    form.resetFields()
    if (slot !== "new") {
      form.setFieldsValue({
        dayOfWeek: slot.dayOfWeek,
        startTime: slot.startTime,
        endTime: slot.endTime,
        room: slot.room,
      })
    }
    setEditing(slot)
  }

  return (
    <div>
      {contextHolder}
      <Typography.Title level={3} style={{ marginTop: 0 }}>
        Manage timetable
      </Typography.Title>

      <Space wrap style={{ marginBottom: 16 }}>
        <CourseSelect value={courseId} onChange={setCourseId} />
        <Button
          type="primary"
          icon={<PlusOutlined />}
          disabled={!courseId}
          onClick={() => open("new")}
        >
          Add class
        </Button>
      </Space>

      {slots.error && <Alert type="error" showIcon message={errorText(slots.error)} />}

      {courseId && (
        <Table<ScheduleSlot>
          rowKey="id"
          loading={slots.isLoading}
          dataSource={slots.data ?? []}
          pagination={false}
          locale={{ emptyText: "This course has no scheduled classes." }}
          columns={[
            { title: "Day", key: "day", render: (_, s) => DAYS[s.dayOfWeek - 1] },
            { title: "Time", key: "time", render: (_, s) => `${s.startTime}–${s.endTime}` },
            { title: "Room", key: "room", render: (_, s) => s.room || "—" },
            {
              title: "Action",
              key: "action",
              render: (_, slot) => (
                <Space>
                  <Button type="link" onClick={() => open(slot)}>
                    Edit
                  </Button>
                  <Popconfirm title="Remove this class?" onConfirm={() => remove.mutate(slot.id)}>
                    <Button type="link" danger>
                      Remove
                    </Button>
                  </Popconfirm>
                </Space>
              ),
            },
          ]}
        />
      )}

      <Modal
        open={editing !== null}
        title={editing === "new" ? "Add class" : "Edit class"}
        okText="Save"
        confirmLoading={save.isPending}
        onOk={() => form.submit()}
        onCancel={() => setEditing(null)}
      >
        <Form form={form} layout="vertical" onFinish={(values) => save.mutate(values)}>
          <Form.Item
            label="Day"
            name="dayOfWeek"
            rules={[{ required: true, message: "Choose a day" }]}
          >
            <Select options={DAYS.map((label, index) => ({ value: index + 1, label }))} />
          </Form.Item>
          <Space size="large">
            <Form.Item
              label="Start"
              name="startTime"
              rules={[{ required: true, message: "Required" }]}
            >
              <Input type="time" />
            </Form.Item>
            <Form.Item
              label="End"
              name="endTime"
              dependencies={["startTime"]}
              rules={[
                { required: true, message: "Required" },
                ({ getFieldValue }) => ({
                  validator: (_, value?: string) => {
                    const start = getFieldValue("startTime") as string | undefined
                    return !value || !start || start < value
                      ? Promise.resolve()
                      : Promise.reject(new Error("Must be after the start"))
                  },
                }),
              ]}
            >
              <Input type="time" />
            </Form.Item>
          </Space>
          <Form.Item
            label="Room"
            name="room"
            rules={[
              {
                pattern: /^[\w .-]{1,50}$/,
                message: "Letters, digits, spaces, dots and dashes (max 50)",
              },
            ]}
          >
            <Input placeholder="e.g. A101" maxLength={50} />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  )
}

export default ManageTimetable
