import { useState } from "react"
import type { FC } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import {
  Alert,
  Button,
  Card,
  Form,
  Input,
  Modal,
  Popconfirm,
  Select,
  Space,
  Table,
  Tag,
  Typography,
  message,
} from "antd"
import type { TableProps } from "antd"

import { apiRequest, errorText, getStoredUser } from "../api/client"
import {
  formatDateTime,
  personName,
  type Pagination,
  type RequestStatus,
  type RequestType,
  type StudentRequest,
} from "../api/types"

type RequestsResponse = { requests: StudentRequest[]; pagination: Pagination }

const TYPE_OPTIONS: { value: RequestType; label: string }[] = [
  { value: "academic mobility", label: "Academic Mobility" },
  { value: "course equivalence", label: "Course Equivalence" },
  { value: "other", label: "Other" },
]

const STATUS_COLORS: Record<RequestStatus, string> = {
  pending: "gold",
  approved: "green",
  rejected: "red",
  cancelled: "default",
}

const typeLabel = (type: RequestType) =>
  TYPE_OPTIONS.find((option) => option.value === type)?.label ?? type

const statusTag = (status: RequestStatus) => (
  <Tag color={STATUS_COLORS[status]}>{status}</Tag>
)

const DescriptionModal: FC<{
  request: StudentRequest | null
  onClose: () => void
}> = ({ request, onClose }) => (
  <Modal title="Request details" open={Boolean(request)} onCancel={onClose} footer={null}>
    {request && (
      <>
        <p>
          <strong>Type:</strong> {typeLabel(request.type)} {statusTag(request.status)}
        </p>
        <Typography.Paragraph style={{ whiteSpace: "pre-wrap" }}>
          {request.description}
        </Typography.Paragraph>
        {request.response && (
          <Alert type="info" title="Response" description={request.response} />
        )}
      </>
    )}
  </Modal>
)

/** Student view: submit a request and follow your own requests. */
const StudentRequests: FC = () => {
  const queryClient = useQueryClient()
  const [form] = Form.useForm<{ type: RequestType; description: string }>()
  const [messageApi, contextHolder] = message.useMessage()
  const [selected, setSelected] = useState<StudentRequest | null>(null)

  const { data, isLoading, error } = useQuery({
    queryKey: ["requests", "me"],
    queryFn: () => apiRequest<RequestsResponse>("/requests/me?limit=100"),
  })

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["requests"] })

  const submit = useMutation({
    mutationFn: (values: { type: RequestType; description: string }) =>
      apiRequest("/requests", { method: "POST", body: values }),
    onSuccess: () => {
      form.resetFields()
      void messageApi.success("Request submitted")
      void refresh()
    },
    onError: (submitError) => void messageApi.error(errorText(submitError)),
  })

  const cancel = useMutation({
    mutationFn: (id: string) =>
      apiRequest(`/requests/${id}/cancel`, { method: "POST" }),
    onSuccess: () => {
      void messageApi.success("Request cancelled")
      void refresh()
    },
    onError: (cancelError) => void messageApi.error(errorText(cancelError)),
  })

  const columns: TableProps<StudentRequest>["columns"] = [
    { title: "Submitted", key: "createdAt", render: (_, r) => formatDateTime(r.createdAt) },
    { title: "Type", key: "type", render: (_, r) => typeLabel(r.type) },
    { title: "Status", key: "status", render: (_, r) => statusTag(r.status) },
    {
      title: "Action",
      key: "action",
      render: (_, record) => (
        <Space>
          <Button type="link" onClick={() => setSelected(record)}>
            View
          </Button>
          {record.status === "pending" && (
            <Popconfirm
              title="Cancel this request?"
              onConfirm={() => cancel.mutate(record.id)}
            >
              <Button type="link" danger loading={cancel.isPending}>
                Cancel
              </Button>
            </Popconfirm>
          )}
        </Space>
      ),
    },
  ]

  return (
    <>
      {contextHolder}
      <Card title="New request" style={{ marginBottom: 16 }}>
        <Form form={form} layout="vertical" onFinish={(values) => submit.mutate(values)}>
          <Form.Item
            label="Type of request"
            name="type"
            rules={[{ required: true, message: "Choose a request type" }]}
          >
            <Select options={TYPE_OPTIONS} placeholder="Select a type" />
          </Form.Item>
          <Form.Item
            label="Description"
            name="description"
            rules={[
              { required: true, message: "Describe your request" },
              { min: 10, message: "At least 10 characters" },
              { max: 2000, message: "At most 2000 characters" },
            ]}
          >
            <Input.TextArea rows={4} showCount maxLength={2000} />
          </Form.Item>
          <Button type="primary" htmlType="submit" loading={submit.isPending}>
            Submit
          </Button>
        </Form>
      </Card>

      {error && <Alert type="error" showIcon title={errorText(error)} />}
      <Table<StudentRequest>
        columns={columns}
        dataSource={data?.requests ?? []}
        rowKey="id"
        loading={isLoading}
        locale={{ emptyText: "You have not submitted any requests." }}
      />
      <DescriptionModal request={selected} onClose={() => setSelected(null)} />
    </>
  )
}

/** Staff/admin view: review the request queue. */
const ReviewRequests: FC = () => {
  const queryClient = useQueryClient()
  const [messageApi, contextHolder] = message.useMessage()
  const [status, setStatus] = useState<RequestStatus | "all">("pending")
  const [selected, setSelected] = useState<StudentRequest | null>(null)
  const [reviewing, setReviewing] = useState<{
    request: StudentRequest
    decision: "approved" | "rejected"
  } | null>(null)
  const [response, setResponse] = useState("")

  const { data, isLoading, error } = useQuery({
    queryKey: ["requests", "all", status],
    queryFn: () => {
      const statusQuery = status === "all" ? "" : `&status=${status}`
      return apiRequest<RequestsResponse>(`/requests?limit=100${statusQuery}`)
    },
  })

  const review = useMutation({
    mutationFn: ({ id, decision }: { id: string; decision: string }) =>
      apiRequest(`/requests/${id}/review`, {
        method: "PUT",
        body: { status: decision, ...(response.trim() ? { response } : {}) },
      }),
    onSuccess: () => {
      setReviewing(null)
      setResponse("")
      void messageApi.success("Decision saved")
      void queryClient.invalidateQueries({ queryKey: ["requests"] })
    },
    onError: (reviewError) => void messageApi.error(errorText(reviewError)),
  })

  const columns: TableProps<StudentRequest>["columns"] = [
    { title: "Submitted", key: "createdAt", render: (_, r) => formatDateTime(r.createdAt) },
    {
      title: "Student",
      key: "student",
      render: (_, r) => (typeof r.student === "string" ? r.student : personName(r.student)),
    },
    { title: "Type", key: "type", render: (_, r) => typeLabel(r.type) },
    { title: "Status", key: "status", render: (_, r) => statusTag(r.status) },
    {
      title: "Action",
      key: "action",
      render: (_, record) => (
        <Space>
          <Button type="link" onClick={() => setSelected(record)}>
            View
          </Button>
          {record.status === "pending" && (
            <>
              <Button
                type="link"
                onClick={() => setReviewing({ request: record, decision: "approved" })}
              >
                Approve
              </Button>
              <Button
                type="link"
                danger
                onClick={() => setReviewing({ request: record, decision: "rejected" })}
              >
                Reject
              </Button>
            </>
          )}
        </Space>
      ),
    },
  ]

  return (
    <>
      {contextHolder}
      <Space style={{ marginBottom: 16 }}>
        <span>Status:</span>
        <Select
          value={status}
          onChange={setStatus}
          style={{ width: 160 }}
          options={[
            { value: "all", label: "All" },
            ...Object.keys(STATUS_COLORS).map((value) => ({ value, label: value })),
          ]}
        />
      </Space>
      {error && <Alert type="error" showIcon title={errorText(error)} />}
      <Table<StudentRequest>
        columns={columns}
        dataSource={data?.requests ?? []}
        rowKey="id"
        loading={isLoading}
        locale={{ emptyText: "No requests." }}
      />
      <DescriptionModal request={selected} onClose={() => setSelected(null)} />
      <Modal
        title={reviewing?.decision === "approved" ? "Approve request" : "Reject request"}
        open={Boolean(reviewing)}
        okText={reviewing?.decision === "approved" ? "Approve" : "Reject"}
        okButtonProps={{ danger: reviewing?.decision === "rejected" }}
        confirmLoading={review.isPending}
        onOk={() =>
          reviewing &&
          review.mutate({ id: reviewing.request.id, decision: reviewing.decision })
        }
        onCancel={() => {
          setReviewing(null)
          setResponse("")
        }}
      >
        <Typography.Paragraph style={{ whiteSpace: "pre-wrap" }}>
          {reviewing?.request.description}
        </Typography.Paragraph>
        <Input.TextArea
          rows={3}
          placeholder="Response to the student (optional)"
          maxLength={2000}
          value={response}
          onChange={(event) => setResponse(event.target.value)}
        />
      </Modal>
    </>
  )
}

const Requests: FC = () => {
  const user = getStoredUser()
  const isReviewer = user?.role === "staff" || user?.role === "admin"
  let content = (
    <Alert type="info" showIcon title="Requests are available to students and staff." />
  )
  if (isReviewer) {
    content = <ReviewRequests />
  } else if (user?.role === "student") {
    content = <StudentRequests />
  }

  return (
    <div>
      <Typography.Title level={3} style={{ marginTop: 0 }}>
        Requests
      </Typography.Title>
      {content}
    </div>
  )
}

export default Requests
