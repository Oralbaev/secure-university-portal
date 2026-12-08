export const apiUrl =
  import.meta.env.VITE_API_URL || "http://localhost:5001/api"

export type Role = "admin" | "staff" | "teacher" | "student" | "user"

export type StoredUser = {
  id: string
  username: string
  firstName?: string
  lastName?: string
  role: Role
}

export class ApiError extends Error {
  status: number
  code?: string

  constructor(status: number, message: string, code?: string) {
    super(message)
    this.name = "ApiError"
    this.status = status
    this.code = code
  }
}

export const getToken = () =>
  localStorage.getItem("authToken") || sessionStorage.getItem("authToken")

export const clearSession = () => {
  localStorage.removeItem("authToken")
  localStorage.removeItem("authUser")
  sessionStorage.removeItem("authToken")
  sessionStorage.removeItem("authUser")
}

/**
 * The user saved at login. It only decides which view to show; the API
 * enforces every permission on its own.
 */
export const getStoredUser = (): StoredUser | null => {
  const raw =
    localStorage.getItem("authUser") || sessionStorage.getItem("authUser")
  if (!raw) return null
  try {
    return JSON.parse(raw) as StoredUser
  } catch {
    return null
  }
}

type ErrorBody = {
  err?: string
  message?: string
  code?: string
  issues?: { message?: string; path?: (string | number)[] }[]
}

const errorMessage = (body: ErrorBody | null, status: number) => {
  if (body?.issues?.length) {
    return body.issues
      .map((issue) => {
        const field = issue.path?.filter((part) => part !== "body").join(".")
        return field ? `${field}: ${issue.message}` : issue.message
      })
      .join("; ")
  }
  if (body?.err) return body.err
  if (body?.message) return body.message
  if (status === 429) return "Too many requests. Please try again later."
  return `Request failed (${status})`
}

const handleUnauthorized = () => {
  clearSession()
  window.location.assign("/")
}

type RequestOptions = {
  method?: "GET" | "POST" | "PUT" | "DELETE"
  body?: unknown
  form?: FormData
}

const send = async (path: string, { method = "GET", body, form }: RequestOptions) => {
  const token = getToken()
  if (!token) {
    handleUnauthorized()
    throw new ApiError(401, "Not signed in")
  }

  const headers: Record<string, string> = { Authorization: `Bearer ${token}` }
  let payload: BodyInit | undefined
  if (form) {
    payload = form
  } else if (body !== undefined) {
    headers["Content-Type"] = "application/json"
    payload = JSON.stringify(body)
  }

  const response = await fetch(`${apiUrl}${path}`, {
    method,
    headers,
    body: payload,
  })

  if (response.status === 401) {
    handleUnauthorized()
    throw new ApiError(401, "Your session has expired")
  }

  if (!response.ok) {
    const errorBody = (await response.json().catch(() => null)) as ErrorBody | null
    throw new ApiError(
      response.status,
      errorMessage(errorBody, response.status),
      errorBody?.code,
    )
  }

  return response
}

/** JSON request with the stored Bearer token. */
export const apiRequest = async <T>(
  path: string,
  options: RequestOptions = {},
): Promise<T> => {
  const response = await send(path, options)
  return (await response.json()) as T
}

/**
 * Downloads a protected file. The browser cannot attach the Bearer token to a
 * plain link, so the file is fetched and saved through an object URL.
 */
export const downloadFile = async (path: string, fileName: string) => {
  const response = await send(path, {})
  const blob = await response.blob()
  const url = URL.createObjectURL(blob)
  const link = document.createElement("a")
  link.href = url
  link.download = fileName
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}

export const errorText = (error: unknown) =>
  error instanceof Error ? error.message : "Something went wrong"
