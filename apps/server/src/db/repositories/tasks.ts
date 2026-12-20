import type { DatabaseSync, SQLOutputValue } from "node:sqlite"

import type { Task, TaskRun, UpsertTaskRequest } from "@browsewright/shared"
import { mapTask, type TaskRow } from "../mappers.js"
import { now } from "../shared.js"

const typedRows = <TRow>(rows: Record<string, SQLOutputValue>[]): TRow[] => rows as unknown as TRow[]
const typedRow = <TRow>(row: Record<string, SQLOutputValue> | undefined): TRow | undefined => row as TRow | undefined

// ---- Task ----

export const listTasks = (db: DatabaseSync, projectId?: string): Task[] => {
  const rows = projectId
    ? typedRows<TaskRow>(db.prepare("SELECT * FROM tasks WHERE project_id = ? ORDER BY updated_at DESC, created_at DESC").all(projectId))
    : typedRows<TaskRow>(db.prepare("SELECT * FROM tasks ORDER BY updated_at DESC, created_at DESC").all())
  return rows.map(mapTask)
}

export const getTask = (db: DatabaseSync, taskId: string): Task | undefined => {
  const row = typedRow<TaskRow>(db.prepare("SELECT * FROM tasks WHERE id = ?").get(taskId))
  return row ? mapTask(row) : undefined
}

export const upsertTask = (db: DatabaseSync, input: UpsertTaskRequest & { id: string }): Task | undefined => {
  const existing = typedRow<TaskRow>(db.prepare("SELECT * FROM tasks WHERE id = ?").get(input.id))
  const timestamp = now()
  const itemsJson = JSON.stringify(input.items ?? [])
  const executionModeJson = input.executionMode ? JSON.stringify(input.executionMode) : null
  const artifactPolicy = input.artifactPolicy ?? null

  if (existing) {
    db.prepare("UPDATE tasks SET project_id = ?, name = ?, description = ?, items_json = ?, execution_mode = ?, artifact_policy = ?, updated_at = ? WHERE id = ?")
      .run(input.projectId, input.name, input.description ?? null, itemsJson, executionModeJson, artifactPolicy, timestamp, input.id)
  } else {
    db.prepare("INSERT INTO tasks (id, project_id, name, description, items_json, execution_mode, artifact_policy, last_run_id, last_status, last_run_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?, ?)")
      .run(input.id, input.projectId, input.name, input.description ?? null, itemsJson, executionModeJson, artifactPolicy, timestamp, timestamp)
  }

  return getTask(db, input.id)
}

export const deleteTask = (db: DatabaseSync, taskId: string) => {
  db.exec("BEGIN")
  try {
    db.prepare("DELETE FROM schedule_triggers WHERE task_id = ?").run(taskId)
    db.prepare("DELETE FROM runs WHERE automation_id = ? AND run_type = 'workflow'").run(taskId)
    db.prepare("DELETE FROM tasks WHERE id = ?").run(taskId)
    db.exec("COMMIT")
  } catch (error) {
    db.exec("ROLLBACK")
    throw error
  }
}

export const updateTaskLastRun = (
  db: DatabaseSync,
  input: { taskId: string; lastRunId?: string; lastStatus?: TaskRun["status"]; lastRunAt?: string },
) => {
  db.prepare("UPDATE tasks SET last_run_id = ?, last_status = ?, last_run_at = ?, updated_at = ? WHERE id = ?")
    .run(input.lastRunId ?? null, input.lastStatus ?? null, input.lastRunAt ?? null, now(), input.taskId)
}
