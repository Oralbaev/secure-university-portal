import { useState } from "react"
import type { FC } from "react"
import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { Alert, AutoComplete, Button, Select, Space, Table, Tag, Typography } from "antd"
import { ReloadOutlined } from "@ant-design/icons"

import { apiRequest, errorText } from "../api/client"
import { formatDateTime, type AuditEvent, type Pagination } from "../api/types"

// Actions the API records; the filter also accepts any other action name.
const KNOWN_ACTIONS = [
  "auth.login",
  "auth.logout",
  "auth.change_password",
  "user.create",
  "user.update",
  "user.reset_password",
  "user.delete",
  "grade.create",
  "grade.update",
  "grade.delete",
  "enrollment.create",
  "enrollment.drop",
  "schedule.create",
  "schedule.update",
  "schedule.delete",
  "attendance.mark",
  "request.approved",
  "request.rejected",
  "file.upload",
  "file.delete",
  "transcript.view",
  "seed.demo",
]

const PAGE_SIZE = 25

const actionColor = (action: string) => {
  if (action.startsWith("auth.")) return "blue"
  if (action.startsWith("user.")) return "purple"
  if (action.startsWith("grade.")) return "magenta"
  if (action.startsWith("file.")) return "cyan"
  return "default"
}

const actorLabel = (event: AuditEvent) => {
  if (event.actor?.username) return `${event.actor.username} (${event.actor.role})`
  if (event.actorUsername) return `${event.actorUsername} (unknown account)`
  return "—"
}

const AuditLog: FC = () => {
  const [actionInput, setActionInput] = useState("")
  const [action, setAction] = useState("")
  const [outcome, setOutcome] = useState<"" | "success" | "failure">("")
  const [page, setPage] = useState(1)

  const params = new URLSearchParams({ page: String(page), limit: String(PAGE_SIZE) })
  if (action) params.set("action", action)
  if (outcome) params.set("outcome", outcome)

  const { data, isFetching, error, refetch } = useQuery({
    queryKey: ["audit", action, outcome, page],
    queryFn: () =>
      apiRequest<{ events: AuditEvent[]; pagination: Pagination }>(
        `/audit?${params.toString()}`,
      ),
    placeholderData: keepPreviousData,
  })

  const applyAction = (value: string) => {
    setAction(value.trim())
    setPage(1)
  }

  return (
    <div>
      <Typography.Title level={3} style={{ marginTop: 0 }}>
        Audit log
      </Typography.Title>
      <Typography.Paragraph type="secondary">
        Security-relevant activity: sign-ins, account changes, grade and enrollment
        changes, attendance, request decisions and file activity. Passwords, tokens,
        grades and scores are never recorded.
      </Typography.Paragraph>

      <Space wrap style={{ marginBottom: 16 }}>
        <AutoComplete
          allowClear
          style={{ width: 240 }}
          placeholder="Action, e.g. auth.login"
          value={actionInput}
          options={KNOWN_ACTIONS.map((value) => ({ value }))}
          showSearch={{
            filterOption: (input, option) =>
              String(option?.value ?? "").includes(input.toLowerCase()),
          }}
          onChange={(value: string) => {
            setActionInput(value ?? "")
            if (!value) applyAction("")
          }}
          onSelect={(value: string) => applyAction(value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") applyAction(actionInput)
          }}
        />
        <Select
          style={{ width: 160 }}
          value={outcome}
          onChange={(value) => {
            setOutcome(value)
            setPage(1)
          }}
          options={[
            { value: "", label: "All outcomes" },
            { value: "success", label: "Success" },
            { value: "failure", label: "Failure" },
          ]}
        />
        <Button icon={<ReloadOutlined />} onClick={() => void refetch()}>
          Refresh
        </Button>
      </Space>

      {error && (
        <Alert type="error" showIcon title={errorText(error)} style={{ marginBottom: 16 }} />
      )}

      <Table<AuditEvent>
        rowKey="_id"
        size="small"
        loading={isFetching}
        dataSource={data?.events ?? []}
        locale={{ emptyText: "No matching events." }}
        pagination={{
          current: page,
          pageSize: PAGE_SIZE,
          total: data?.pagination.total ?? 0,
          showSizeChanger: false,
          onChange: setPage,
        }}
        expandable={{
          rowExpandable: (event) => Boolean(event.details && Object.keys(event.details).length),
          expandedRowRender: (event) => (
            <pre style={{ margin: 0, whiteSpace: "pre-wrap" }}>
              {JSON.stringify(event.details, null, 2)}
            </pre>
          ),
        }}
        columns={[
          { title: "Time", key: "time", render: (_, e) => formatDateTime(e.created_at) },
          {
            title: "Action",
            key: "action",
            render: (_, e) => <Tag color={actionColor(e.action)}>{e.action}</Tag>,
          },
          {
            title: "Outcome",
            key: "outcome",
            render: (_, e) => (
              <Tag color={e.outcome === "failure" ? "red" : "green"}>{e.outcome}</Tag>
            ),
          },
          { title: "Actor", key: "actor", render: (_, e) => actorLabel(e) },
          {
            title: "Target",
            key: "target",
            render: (_, e) =>
              e.targetType ? (
                <span title={e.targetId}>
                  {e.targetType}
                  {e.targetId ? ` …${e.targetId.slice(-6)}` : ""}
                </span>
              ) : (
                "—"
              ),
          },
          { title: "IP", dataIndex: "ip", key: "ip", render: (ip?: string) => ip || "—" },
        ]}
      />
    </div>
  )
}

export default AuditLog
