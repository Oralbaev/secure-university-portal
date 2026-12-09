import { useState } from "react"
import type { FC } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import {
  Alert,
  Button,
  Card,
  Input,
  Popconfirm,
  Space,
  Table,
  Typography,
  Upload,
  message,
} from "antd"
import type { UploadFile } from "antd"
import { DownloadOutlined, UploadOutlined } from "@ant-design/icons"

import { apiRequest, downloadFile, errorText } from "../api/client"
import { formatDateTime, type Pagination, type StudentFile } from "../api/types"

// Mirrors the server's allow-list and limit. These checks only save a
// round trip; the API enforces them.
const ACCEPT = ".pdf,.png,.jpg,.jpeg,.docx"
const MAX_BYTES = 10 * 1024 * 1024

const formatSize = (bytes: number) => {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

const StudentFiles: FC = () => {
  const queryClient = useQueryClient()
  const [messageApi, contextHolder] = message.useMessage()
  const [selected, setSelected] = useState<UploadFile[]>([])
  const [description, setDescription] = useState("")

  const { data, isLoading, error } = useQuery({
    queryKey: ["files", "me"],
    queryFn: () =>
      apiRequest<{ files: StudentFile[]; pagination: Pagination }>("/files/me?limit=100"),
  })

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["files"] })

  const upload = useMutation({
    mutationFn: () => {
      const file = selected[0]?.originFileObj
      if (!file) throw new Error("Choose a file first")
      const form = new FormData()
      if (description.trim()) form.append("description", description.trim())
      form.append("file", file, file.name)
      return apiRequest("/files", { method: "POST", form })
    },
    onSuccess: () => {
      setSelected([])
      setDescription("")
      void messageApi.success("File uploaded")
      void refresh()
    },
    onError: (uploadError) => void messageApi.error(errorText(uploadError)),
  })

  const remove = useMutation({
    mutationFn: (id: string) => apiRequest(`/files/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      void messageApi.success("File deleted")
      void refresh()
    },
    onError: (deleteError) => void messageApi.error(errorText(deleteError)),
  })

  const download = async (file: StudentFile) => {
    try {
      await downloadFile(`/files/${file.id}/download`, file.name)
    } catch (downloadError) {
      void messageApi.error(errorText(downloadError))
    }
  }

  return (
    <div>
      {contextHolder}
      <Typography.Title level={3} style={{ marginTop: 0 }}>
        Student Files
      </Typography.Title>

      <Card title="Upload a document" style={{ marginBottom: 16 }}>
        <Space orientation="vertical" style={{ width: "100%" }}>
          <Upload
            accept={ACCEPT}
            maxCount={1}
            fileList={selected}
            beforeUpload={async (file) => {
              if (file.size > MAX_BYTES) {
                void messageApi.error("Files must be 10 MB or smaller")
                return Upload.LIST_IGNORE
              }
              // Keep the file locally; it is sent when "Upload" is clicked.
              return false
            }}
            onChange={({ fileList }) => setSelected(fileList.slice(-1))}
          >
            <Button icon={<UploadOutlined />}>Choose file</Button>
          </Upload>
          <Typography.Text type="secondary">
            PDF, PNG, JPEG or DOCX, up to 10 MB.
          </Typography.Text>
          <Input
            placeholder="Description (optional)"
            maxLength={500}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
          <Button
            type="primary"
            disabled={selected.length === 0}
            loading={upload.isPending}
            onClick={() => upload.mutate()}
          >
            Upload
          </Button>
        </Space>
      </Card>

      {error && <Alert type="error" showIcon title={errorText(error)} />}
      <Table<StudentFile>
        rowKey="id"
        loading={isLoading}
        dataSource={data?.files ?? []}
        locale={{ emptyText: "You have not uploaded any files." }}
        columns={[
          { title: "Name", dataIndex: "name", key: "name" },
          { title: "Description", dataIndex: "description", key: "description" },
          { title: "Size", key: "size", render: (_, f) => formatSize(f.size) },
          { title: "Uploaded", key: "uploadedAt", render: (_, f) => formatDateTime(f.uploadedAt) },
          {
            title: "Action",
            key: "action",
            render: (_, file) => (
              <Space>
                <Button
                  type="link"
                  icon={<DownloadOutlined />}
                  onClick={() => void download(file)}
                >
                  Download
                </Button>
                <Popconfirm title="Delete this file?" onConfirm={() => remove.mutate(file.id)}>
                  <Button type="link" danger>
                    Delete
                  </Button>
                </Popconfirm>
              </Space>
            ),
          },
        ]}
      />
    </div>
  )
}

export default StudentFiles
