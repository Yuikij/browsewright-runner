import type { DashboardData, Project } from "@browsewright/shared"

export interface PersistedState extends DashboardData {
  releases?: unknown[]
}

export type LegacyProjectState = Project & {
  summary: Project["summary"] & {
    releaseCount?: number
  }
}
