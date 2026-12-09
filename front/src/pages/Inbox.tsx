import { useState } from "react"
import type { FC } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import {
  Alert,
  AutoComplete,
  Badge,
  Button,
  Form,
  Input,
  Modal,
  Popconfirm,
  Space,
  Spin,
  Table,
  Tabs,
  Typography,
  message,
} from "antd"
import { EditOutlined } from "@ant-design/icons"

import { apiRequest, errorText } from "../api/client"
import {
  formatDateTime,
  personName,
  type Message,
  type Pagination,
  type Person,
} from "../api/types"

type Box = "inbox" | "sent"
type ComposeValues = { recipientUsername: string; subject: string; body: string }

const MessageList: FC<{ box: Box; onOpen: (id: string) => void }> = ({ box, onOpen }) => {
  const { data, isLoading, error } = useQuery({
    queryKey: ["messages", box],
    queryFn: () =>
      apiRequest<{ messages: Message[]; pagination: Pagination }>(
        `/messages/${box}?limit=100`,
      ),
  })

  if (error) return <Alert type="error" showIcon title={errorText(error)} />

  return (
    <Table<Message>
      rowKey="id"
      loading={isLoading}
      dataSource={data?.messages ?? []}
      locale={{ emptyText: box === "inbox" ? "Your inbox is empty." : "No sent messages." }}
      onRow={(record) => ({ onClick: () => onOpen(record.id), style: { cursor: "pointer" } })}
      columns={[
        {
          title: box === "inbox" ? "From" : "To",
          key: "party",
          render: (_, m) => personName(box === "inbox" ? m.sender : m.recipient),
        },
        {
          title: "Subject",
          key: "subject",
          render: (_, m) =>
            box === "inbox" && !m.readAt ? (
              <Space>
                <Badge status="processing" />
                <strong>{m.subject}</strong>
              </Space>
            ) : (
              m.subject
            ),
        },
        { title: "Date", key: "date", render: (_, m) => formatDateTime(m.createdAt) },
      ]}
    />
  )
}

const Inbox: FC = () => {
  const queryClient = useQueryClient()
  const [messageApi, contextHolder] = message.useMessage()
  const [box, setBox] = useState<Box>("inbox")
  const [openId, setOpenId] = useState<string | null>(null)
  const [composeOpen, setComposeOpen] = useState(false)
  const [form] = Form.useForm<ComposeValues>()

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["messages"] })

  const unread = useQuery({
    queryKey: ["messages", "unread-count"],
    queryFn: () =>
      apiRequest<{ count: number }>("/messages/unread-count").then((r) => r.count),
  })

  const contacts = useQuery({
    queryKey: ["messages", "contacts"],
    queryFn: () =>
      apiRequest<{ contacts: Person[] }>("/messages/contacts").then((r) => r.contacts),
  })

  // Opening a message marks it read on the server.
  const opened = useQuery({
    queryKey: ["message", openId],
    enabled: Boolean(openId),
    queryFn: async () => {
      const result = await apiRequest<{ message: Message }>(`/messages/${openId}`)
      void refresh()
      return result.message
    },
  })

  const send = useMutation({
    mutationFn: (values: ComposeValues) =>
      apiRequest("/messages", { method: "POST", body: values }),
    onSuccess: () => {
      setComposeOpen(false)
      form.resetFields()
      void messageApi.success("Message sent")
      void refresh()
    },
    onError: (sendError) => void messageApi.error(errorText(sendError)),
  })

  const remove = useMutation({
    mutationFn: (id: string) => apiRequest(`/messages/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      setOpenId(null)
      void messageApi.success("Message deleted")
      void refresh()
    },
    onError: (deleteError) => void messageApi.error(errorText(deleteError)),
  })

  const compose = (values?: Partial<ComposeValues>) => {
    form.resetFields()
    if (values) form.setFieldsValue(values)
    setComposeOpen(true)
  }

  const current = opened.data

  return (
    <div>
      {contextHolder}
      <Space style={{ width: "100%", justifyContent: "space-between", marginBottom: 8 }}>
        <Typography.Title level={3} style={{ margin: 0 }}>
          Inbox
        </Typography.Title>
        <Button type="primary" icon={<EditOutlined />} onClick={() => compose()}>
          New message
        </Button>
      </Space>

      <Tabs
        activeKey={box}
        onChange={(key) => setBox(key as Box)}
        items={[
          {
            key: "inbox",
            label: (
              <Badge count={unread.data ?? 0} size="small" offset={[10, 0]}>
                Inbox
              </Badge>
            ),
            children: <MessageList box="inbox" onOpen={setOpenId} />,
          },
          {
            key: "sent",
            label: "Sent",
            children: <MessageList box="sent" onOpen={setOpenId} />,
          },
        ]}
      />

      <Modal
        open={Boolean(openId)}
        title={current?.subject ?? "Message"}
        onCancel={() => setOpenId(null)}
        footer={
          current && (
            <Space>
              <Popconfirm title="Delete this message?" onConfirm={() => remove.mutate(current.id)}>
                <Button danger loading={remove.isPending}>
                  Delete
                </Button>
              </Popconfirm>
              {box === "inbox" && current.sender && (
                <Button
                  type="primary"
                  onClick={() => {
                    setOpenId(null)
                    compose({
                      recipientUsername: current.sender?.username,
                      subject: current.subject.startsWith("Re:")
                        ? current.subject
                        : `Re: ${current.subject}`.slice(0, 200),
                    })
                  }}
                >
                  Reply
                </Button>
              )}
            </Space>
          )
        }
      >
        {opened.isLoading && <Spin />}
        {opened.error && <Alert type="error" showIcon title={errorText(opened.error)} />}
        {current && (
          <>
            <Typography.Text type="secondary">
              From {personName(current.sender)} to {personName(current.recipient)} ·{" "}
              {formatDateTime(current.createdAt)}
            </Typography.Text>
            <Typography.Paragraph style={{ whiteSpace: "pre-wrap", marginTop: 12 }}>
              {current.body}
            </Typography.Paragraph>
          </>
        )}
      </Modal>

      <Modal
        open={composeOpen}
        title="New message"
        okText="Send"
        confirmLoading={send.isPending}
        onOk={() => form.submit()}
        onCancel={() => setComposeOpen(false)}
      >
        <Form form={form} layout="vertical" onFinish={(values) => send.mutate(values)}>
          <Form.Item
            label="To (username)"
            name="recipientUsername"
            rules={[{ required: true, min: 3, message: "Enter a username" }]}
          >
            <AutoComplete
              placeholder="Username"
              options={(contacts.data ?? []).map((contact) => ({
                value: contact.username,
                label: personName(contact),
              }))}
              showSearch={{
                filterOption: (input, option) =>
                  String(option?.label ?? "").toLowerCase().includes(input.toLowerCase()),
              }}
            />
          </Form.Item>
          <Form.Item
            label="Subject"
            name="subject"
            rules={[{ required: true, max: 200, message: "Enter a subject (max 200)" }]}
          >
            <Input maxLength={200} />
          </Form.Item>
          <Form.Item
            label="Message"
            name="body"
            rules={[{ required: true, max: 5000, message: "Enter a message" }]}
          >
            <Input.TextArea rows={6} maxLength={5000} showCount />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  )
}

export default Inbox
