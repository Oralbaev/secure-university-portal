import { useQuery } from "@tanstack/react-query"

import { apiRequest } from "./client"
import type { Course } from "./types"

/** The course catalogue, shared by every page that picks a course. */
export const useCourses = () =>
  useQuery({
    queryKey: ["courses"],
    queryFn: () =>
      apiRequest<{ courses: Course[] }>("/courses").then((result) => result.courses),
  })
