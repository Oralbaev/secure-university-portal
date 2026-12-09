import type { FC } from "react"
import { Select } from "antd"

import { useCourses } from "../api/useCourses"

/** Searchable picker over the course catalogue. */
const CourseSelect: FC<{
  value?: string
  onChange: (courseId: string) => void
}> = ({ value, onChange }) => {
  const { data, isLoading } = useCourses()

  return (
    <Select
      showSearch={{ optionFilterProp: "label" }}
      style={{ minWidth: 300 }}
      placeholder="Choose a course"
      loading={isLoading}
      value={value}
      onChange={onChange}
      options={(data ?? []).map((course) => ({
        value: course.id,
        label: `${course.code} — ${course.title}`,
      }))}
      notFoundContent="No courses found"
    />
  )
}

export default CourseSelect
