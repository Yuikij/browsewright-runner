import type { DatabaseSync, SQLOutputValue } from "node:sqlite"
import type { TaskLink } from "@browsewright/shared"
import { now } from "../shared.js"

const typedRows = <TRow>(rows: Record<string, SQLOutputValue>[]): TRow[] => rows as unknown as TRow[]
const typedRow = <TRow>(row: Record<string, SQLOutputValue> | undefined): TRow | undefined => row as TRow | undefined

interface TaskLinkDbRow {
  id: string
  project_id: string
  task_id: string
  task_run_id: string | null
  label: string | null
  created_at: string
  triggered_at: string | null
}

const mapTaskLink = (row: TaskLinkDbRow): TaskLink => ({
  id: row.id,
  projectId: row.project_id,
  taskId: row.task_id,
  taskRunId: row.task_run_id ?? null,
  label: row.label ?? undefined,
  createdAt: row.created_at,
  triggeredAt: row.triggered_at ?? null,
})

export const createTaskLink = (
  db: DatabaseSync,
  input: { id: string; projectId: string; taskId: string; label?: string },
): TaskLink => {
  const timestamp = now()
  const label = input.label?.trim() || null
  db.prepare(
    `INSERT INTO task_links (id, project_id, task_id, task_run_id, label, created_at, triggered_at)
     VALUES (?, ?, ?, NULL, ?, ?, NULL)`,
  ).run(input.id, input.projectId, input.taskId, label, timestamp)
  return getTaskLink(db, input.id)!
}

export const getTaskLink = (db: DatabaseSync, linkId: string): TaskLink | undefined => {
  const row = typedRow<TaskLinkDbRow>(db.prepare("SELECT * FROM task_links WHERE id = ?").get(linkId))
  return row ? mapTaskLink(row) : undefined
}

export const listTaskLinksForTask = (db: DatabaseSync, taskId: string): TaskLink[] => {
  const rows = typedRows<TaskLinkDbRow>(
    db.prepare("SELECT * FROM task_links WHERE task_id = ? ORDER BY created_at DESC").all(taskId),
  )
  return rows.map(mapTaskLink)
}

export const bindTaskLinkRun = (
  db: DatabaseSync,
  linkId: string,
  taskRunId: string,
  triggeredAt: string,
): TaskLink | undefined => {
  db.prepare("UPDATE task_links SET task_run_id = ?, triggered_at = ? WHERE id = ?").run(
    taskRunId,
    triggeredAt,
    linkId,
  )
  return getTaskLink(db, linkId)
}
