import { useState } from "react"
import type { FC } from "react"
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query"
import {
  Alert,
  Button,
  Card,
  Form,
  Input,
  Modal,
  Select,
  Space,
  Table,
  Tag,
  Typography,
  message,
} from "antd"
import { PlusOutlined, ReloadOutlined } from "@ant-design/icons"

import { apiRequest, errorText } from "../api/client"
import {
  formatDateTime,
  type Incident,
  type IncidentCategory,
  type IncidentSeverity,
  type IncidentStatus,
  type Pagination,
} from "../api/types"

const PAGE_SIZE = 25

const SEVERITIES: { value: IncidentSeverity; label: string; color: string }[] = [
  { value: "sev1", label: "SEV1 Critical", color: "red" },
  { value: "sev2", label: "SEV2 High", color: "volcano" },
  { value: "sev3", label: "SEV3 Medium", color: "orange" },
  { value: "sev4", label: "SEV4 Low", color: "gold" },
]

const STATUSES: { value: IncidentStatus; label: string; color: string }[] = [
  { value: "open", label: "Open", color: "red" },
  { value: "investigating", label: "Investigating", color: "processing" },
  { value: "contained", label: "Contained", color: "gold" },
  { value: "resolved", label: "Resolved", color: "green" },
  { value: "closed", label: "Closed", color: "default" },
]

const CATEGORIES: { value: IncidentCategory; label: string }[] = [
  { value: "credential-compromise", label: "Credential compromise" },
  { value: "token-theft", label: "Token theft" },
  { value: "data-exposure", label: "Data exposure" },
  { value: "container-escape", label: "Container escape" },
  { value: "image-supply-chain", label: "Image supply chain" },
  { value: "docker-socket", label: "Docker socket exposure" },
  { value: "waf-bypass", label: "WAF bypass" },
  { value: "monitoring-leak", label: "Metrics/log leakage" },
  { value: "log-injection", label: "Log injection" },
  { value: "monitoring-compromise", label: "Monitoring compromise" },
  { value: "tls-misconfiguration", label: "TLS misconfiguration" },
  { value: "secret-exposure", label: "Secret exposure" },
  { value: "denial-of-service", label: "Denial of service" },
  { value: "other", label: "Other" },
]

const severityMeta = (severity: IncidentSeverity) =>
  SEVERITIES.find((item) => item.value === severity) ?? SEVERITIES[3]

const categoryLabel = (category: IncidentCategory) =>
  CATEGORIES.find((item) => item.value === category)?.label ?? category

type CreateValues = {
  title: string
  description: string
  severity: IncidentSeverity
  category: IncidentCategory
}

const Incidents: FC = () => {
  const queryClient = useQueryClient()
  const [messageApi, contextHolder] = message.useMessage()
  const [createForm] = Form.useForm<CreateValues>()
  const [noteForm] = Form.useForm<{ note: string }>()
  const [severity, setSeverity] = useState<IncidentSeverity | "">("")
  const [status, setStatus] = useState<IncidentStatus | "">("")
  const [category, setCategory] = useState<IncidentCategory | "">("")
  const [page, setPage] = useState(1)
  const [creating, setCreating] = useState(false)
  const [noteFor, setNoteFor] = useState<Incident | null>(null)

  const params = new URLSearchParams({
    page: String(page),
    limit: String(PAGE_SIZE),
  })
  if (severity) params.set("severity", severity)
  if (status) params.set("status", status)
  if (category) params.set("category", category)

  const incidents = useQuery({
    queryKey: ["incidents", severity, status, category, page],
    queryFn: () =>
      apiRequest<{ incidents: Incident[]; pagination: Pagination }>(
        `/incidents?${params.toString()}`,
      ),
    placeholderData: keepPreviousData,
  })

  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: ["incidents"] })

  const create = useMutation({
    mutationFn: (values: CreateValues) =>
      apiRequest("/incidents", { method: "POST", body: values }),
    onSuccess: () => {
      setCreating(false)
      createForm.resetFields()
      void messageApi.success("Incident recorded")
      void refresh()
    },
    onError: (createError) => void messageApi.error(errorText(createError)),
  })

  const updateStatus = useMutation({
    mutationFn: ({ id, next }: { id: string; next: IncidentStatus }) =>
      apiRequest(`/incidents/${id}`, {
        method: "PUT",
        body: { status: next },
      }),
    onSuccess: () => {
      void messageApi.success("Incident status updated")
      void refresh()
    },
    onError: (updateError) => void messageApi.error(errorText(updateError)),
  })

  const addNote = useMutation({
    mutationFn: ({ id, note }: { id: string; note: string }) =>
      apiRequest(`/incidents/${id}/timeline`, {
        method: "POST",
        body: { note },
      }),
    onSuccess: () => {
      setNoteFor(null)
      noteForm.resetFields()
      void messageApi.success("Timeline note added")
      void refresh()
    },
    onError: (noteError) => void messageApi.error(errorText(noteError)),
  })

  const openCreate = () => {
    createForm.resetFields()
    setCreating(true)
  }

  return (
    <div>
      {contextHolder}
      <Typography.Title level={3} style={{ marginTop: 0 }}>
        Incidents
      </Typography.Title>
      <Typography.Paragraph type="secondary">
        Track security incidents from detection through containment, recovery
        and closure. Every change is written to the audit log; this page never
        stores passwords, tokens or real student data.
      </Typography.Paragraph>

      <Space wrap style={{ marginBottom: 16 }}>
        <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>
          New incident
        </Button>
        <Select
          style={{ width: 170 }}
          value={severity}
          onChange={(value) => {
            setSeverity(value)
            setPage(1)
          }}
          options={[
            { value: "", label: "All severities" },
            ...SEVERITIES.map(({ value, label }) => ({ value, label })),
          ]}
        />
        <Select
          style={{ width: 170 }}
          value={status}
          onChange={(value) => {
            setStatus(value)
            setPage(1)
          }}
          options={[
            { value: "", label: "All statuses" },
            ...STATUSES.map(({ value, label }) => ({ value, label })),
          ]}
        />
        <Select
          style={{ width: 220 }}
          value={category}
          onChange={(value) => {
            setCategory(value)
            setPage(1)
          }}
          options={[
            { value: "", label: "All categories" },
            ...CATEGORIES.map(({ value, label }) => ({ value, label })),
          ]}
        />
        <Button icon={<ReloadOutlined />} onClick={() => void incidents.refetch()}>
          Refresh
        </Button>
      </Space>

      {incidents.error && (
        <Alert
          type="error"
          showIcon
          title={errorText(incidents.error)}
          style={{ marginBottom: 16 }}
        />
      )}

      <Table<Incident>
        rowKey="id"
        size="small"
        loading={incidents.isFetching}
        dataSource={incidents.data?.incidents ?? []}
        locale={{ emptyText: "No incidents recorded." }}
        pagination={{
          current: page,
          pageSize: PAGE_SIZE,
          total: incidents.data?.pagination.total ?? 0,
          showSizeChanger: false,
          onChange: setPage,
        }}
        expandable={{
          expandedRowRender: (incident) => (
            <Card size="small" title="Description and timeline">
              <Typography.Paragraph style={{ whiteSpace: "pre-wrap" }}>
                {incident.description}
              </Typography.Paragraph>
              <Space orientation="vertical" size="small" style={{ width: "100%" }}>
                {incident.timeline.length === 0 && (
                  <Typography.Text type="secondary">No timeline entries.</Typography.Text>
                )}
                {incident.timeline.map((entry) => (
                  <div key={entry.id}>
                    <Typography.Text strong>{entry.type}</Typography.Text>{" "}
                    <Typography.Text type="secondary">
                      {formatDateTime(entry.at)}
                    </Typography.Text>
                    {entry.from || entry.to ? (
                      <Typography.Text>
                        {" "}
                        ({entry.from || "—"} → {entry.to || "—"})
                      </Typography.Text>
                    ) : null}
                    {entry.note ? (
                      <Typography.Paragraph style={{ margin: 0 }}>
                        {entry.note}
                      </Typography.Paragraph>
                    ) : null}
                  </div>
                ))}
              </Space>
            </Card>
          ),
        }}
        columns={[
          {
            title: "Detected",
            key: "detected",
            width: 170,
            render: (_, incident) => formatDateTime(incident.detectedAt),
          },
          {
            title: "Incident",
            key: "title",
            render: (_, incident) => (
              <>
                <Typography.Text strong>{incident.title}</Typography.Text>
                <div>
                  <Tag color={severityMeta(incident.severity).color}>
                    {severityMeta(incident.severity).label}
                  </Tag>
                </div>
              </>
            ),
          },
          {
            title: "Category",
            key: "category",
            render: (_, incident) => categoryLabel(incident.category),
          },
          {
            title: "Status",
            key: "status",
            width: 170,
            render: (_, incident) => (
              <Select<IncidentStatus>
                size="small"
                style={{ width: 150 }}
                value={incident.status}
                loading={
                  updateStatus.isPending &&
                  updateStatus.variables?.id === incident.id
                }
                onChange={(next) =>
                  updateStatus.mutate({ id: incident.id, next })
                }
                options={STATUSES.map(({ value, label }) => ({
                  value,
                  label,
                }))}
              />
            ),
          },
          {
            title: "Owner",
            key: "owner",
            render: (_, incident) =>
              incident.owner
                ? `${incident.owner.username} (${incident.owner.role})`
                : "—",
          },
          {
            title: "Action",
            key: "action",
            render: (_, incident) => (
              <Button size="small" onClick={() => setNoteFor(incident)}>
                Add note
              </Button>
            ),
          },
        ]}
      />

      <Modal
        open={creating}
        title="Record incident"
        okText="Save"
        confirmLoading={create.isPending}
        onOk={() => createForm.submit()}
        onCancel={() => setCreating(false)}
      >
        <Form
          form={createForm}
          layout="vertical"
          initialValues={{ severity: "sev3", category: "other" }}
          onFinish={(values) => create.mutate(values)}
        >
          <Form.Item
            label="Title"
            name="title"
            rules={[{ required: true, message: "Add a short title" }]}
          >
            <Input maxLength={160} placeholder="e.g. Repeated admin login failures" />
          </Form.Item>
          <Form.Item
            label="Description"
            name="description"
            rules={[
              { required: true, message: "Describe what was detected" },
              { min: 10, message: "At least 10 characters" },
            ]}
          >
            <Input.TextArea
              rows={4}
              maxLength={4000}
              placeholder="What happened, what was observed, and the current impact. Do not include secrets or real student data."
            />
          </Form.Item>
          <Space size="large">
            <Form.Item
              label="Severity"
              name="severity"
              rules={[{ required: true, message: "Choose a severity" }]}
            >
              <Select
                style={{ width: 180 }}
                options={SEVERITIES.map(({ value, label }) => ({ value, label }))}
              />
            </Form.Item>
            <Form.Item
              label="Category"
              name="category"
              rules={[{ required: true, message: "Choose a category" }]}
            >
              <Select
                style={{ width: 220 }}
                options={CATEGORIES.map(({ value, label }) => ({ value, label }))}
              />
            </Form.Item>
          </Space>
        </Form>
      </Modal>

      <Modal
        open={Boolean(noteFor)}
        title={noteFor ? `Add note: ${noteFor.title}` : "Add note"}
        okText="Add note"
        confirmLoading={addNote.isPending}
        onOk={() => noteForm.submit()}
        onCancel={() => setNoteFor(null)}
      >
        <Form
          form={noteForm}
          layout="vertical"
          onFinish={(values) =>
            noteFor
              ? addNote.mutate({ id: noteFor.id, note: values.note })
              : undefined
          }
        >
          <Form.Item
            label="Note"
            name="note"
            rules={[{ required: true, message: "Add a note" }]}
          >
            <Input.TextArea
              rows={4}
              maxLength={2000}
              placeholder="Actions taken, findings or next steps."
            />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  )
}

export default Incidents
