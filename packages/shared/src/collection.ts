import type { Identifier } from "./core.js"
import type { TaskRunStatus } from "./task.js"

/** 内置只读执行列（随关联任务实时带出）。 */
export type TaskCollectionBuiltinColumn = "task" | "status" | "result" | "evidence" | "duration"

/** 合集自定义列定义（全部为纯字符串列）。 */
export interface TaskCollectionColumn {
  key: string
  label: string
  visible?: boolean
}

/** 合集表中的一行：对应一个可选 Task + 该合集自定义列的字符串值。 */
export interface TaskCollectionRow {
  id: Identifier
  collectionId: Identifier
  position: number
  taskId?: Identifier | null
  cells: Record<string, string>
  createdAt: string
  updatedAt: string
}

/** 实时带出的任务最近一次执行信息。 */
export interface TaskCollectionRowLatest {
  taskName: string
  stepCount: number
  status: TaskRunStatus | "never_run"
  taskRunId?: Identifier
  passedCount?: number
  failedCount?: number
  totalCount?: number
  startedAt?: string
  finishedAt?: string
  durationMs?: number
  summary?: string
  screenshotUrl?: string
}

export interface TaskCollectionRowView extends TaskCollectionRow {
  latest?: TaskCollectionRowLatest | null
}

/** 任务合集：列属于合集属性，表是合集的呈现。 */
export interface TaskCollection {
  id: Identifier
  projectId: Identifier
  name: string
  description?: string
  columns: TaskCollectionColumn[]
  hiddenBuiltins?: TaskCollectionBuiltinColumn[]
  rowCount: number
  createdAt: string
  updatedAt: string
}

export interface TaskCollectionDetail extends TaskCollection {
  rows: TaskCollectionRowView[]
  batchRunning: boolean
}

export interface UpsertTaskCollectionRequest {
  id?: Identifier
  name: string
  description?: string
  columns?: TaskCollectionColumn[]
  hiddenBuiltins?: TaskCollectionBuiltinColumn[]
}

export interface UpsertTaskCollectionRowInput {
  id?: Identifier
  taskId?: Identifier | null
  position?: number
  cells?: Record<string, string>
}

export interface UpsertTaskCollectionRowsRequest {
  rows: UpsertTaskCollectionRowInput[]
  replaceAll?: boolean
}

export interface RunTaskCollectionRequest {
  mode?: "all" | "failed"
  rowIds?: Identifier[]
  wait?: boolean
  timeoutSec?: number
}

export interface RunTaskCollectionResponse {
  collectionId: Identifier
  mode: "all" | "failed" | "selected"
  batchRunning: boolean
  queuedCount: number
  triggered: Array<{
    rowId: Identifier
    taskId: Identifier
    taskRunId: Identifier
    status: string
  }>
  skipped: Array<{
    rowId: Identifier
    reason: string
  }>
}
