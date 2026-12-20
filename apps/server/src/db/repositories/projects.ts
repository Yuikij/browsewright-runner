import type { DatabaseSync, SQLOutputValue } from "node:sqlite"

import type {
  Project,
  UpsertProjectRequest,
} from "@browsewright/shared"
import {
  mapProject,
  type ProjectRow,
} from "../mappers.js"
import { now } from "../shared.js"

const typedRows = <TRow>(rows: Record<string, SQLOutputValue>[]): TRow[] => rows as unknown as TRow[]
const typedRow = <TRow>(row: Record<string, SQLOutputValue> | undefined): TRow | undefined => row as TRow | undefined





export const listProjects = (db: DatabaseSync): Project[] => {
  const rows = typedRows<ProjectRow>(db.prepare("SELECT * FROM projects ORDER BY created_at ASC").all())
  return rows.map((row) => getProjectSummary(db, row))
}


export const getProject = (db: DatabaseSync, projectId: string): Project | undefined => {
  const row = typedRow<ProjectRow>(db.prepare("SELECT * FROM projects WHERE id = ?").get(projectId))
  return row ? getProjectSummary(db, row) : undefined
}


export const upsertProject = (db: DatabaseSync, input: UpsertProjectRequest & { id: string }) => {
  const existing = getProject(db, input.id)
  const timestamp = now()

  if (existing) {
    db.prepare("UPDATE projects SET name = ?, description = ?, test_base_url = ?, version = ?, updated_at = ? WHERE id = ?")
      .run(input.name, input.description, input.testBaseUrl ?? "", input.version ?? "", timestamp, input.id)
  } else {
    db.prepare("INSERT INTO projects (id, name, description, test_base_url, version, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(input.id, input.name, input.description, input.testBaseUrl ?? "", input.version ?? "", timestamp, timestamp)
  }

  return getProject(db, input.id)
}


/**
 * 删除项目及其关联数据，返回被删除的 run id（用于清理产物目录）。
 */
export const deleteProject = (db: DatabaseSync, projectId: string): string[] => {
  const runIds = (db.prepare("SELECT id FROM runs WHERE project_id = ? AND run_type = 'step'").all(projectId) as Array<{ id: string }>).map((row) => row.id)
  db.exec("BEGIN")
  try {
    db.prepare("DELETE FROM runs WHERE project_id = ?").run(projectId)
    db.prepare("DELETE FROM schedule_triggers WHERE project_id = ?").run(projectId)
    db.prepare("DELETE FROM tasks WHERE project_id = ?").run(projectId)
    db.prepare("DELETE FROM auth_profiles WHERE project_id = ?").run(projectId)
    db.prepare("DELETE FROM data_table_rows WHERE table_id IN (SELECT id FROM data_tables WHERE project_id = ?)").run(projectId)
    db.prepare("DELETE FROM data_table_columns WHERE table_id IN (SELECT id FROM data_tables WHERE project_id = ?)").run(projectId)
    db.prepare("DELETE FROM data_tables WHERE project_id = ?").run(projectId)
    db.prepare("DELETE FROM scripts WHERE test_case_id IN (SELECT id FROM test_cases WHERE project_id = ?)").run(projectId)
    db.prepare("DELETE FROM test_cases WHERE project_id = ?").run(projectId)
    db.prepare("DELETE FROM modules WHERE project_id = ?").run(projectId)
    db.prepare("DELETE FROM projects WHERE id = ?").run(projectId)
    db.exec("COMMIT")
  } catch (error) {
    db.exec("ROLLBACK")
    throw error
  }
  return runIds
}


const getProjectSummary = (db: DatabaseSync, row: ProjectRow): Project => {
  const counts = db.prepare(`
        SELECT
          (SELECT COUNT(*) FROM test_cases WHERE project_id = ?) AS totalCases,
          (SELECT COUNT(*) FROM scripts WHERE test_case_id IN (SELECT id FROM test_cases WHERE project_id = ?)) AS totalScripts,
          COALESCE((SELECT status FROM runs WHERE project_id = ? AND kind != 'temporary' ORDER BY started_at DESC LIMIT 1), 'idle') AS lastRunStatus
      `)
    .get(row.id, row.id, row.id) as {
    totalCases: number
    totalScripts: number
    lastRunStatus: Project["summary"]["lastRunStatus"]
  }

  return mapProject(row, counts)
}


