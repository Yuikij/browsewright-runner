import { randomBytes } from "node:crypto"
import type { DatabaseSync, SQLOutputValue } from "node:sqlite"
import type {
  TaskCollection,
  TaskCollectionBuiltinColumn,
  TaskCollectionColumn,
  TaskCollectionRow,
  UpsertTaskCollectionRequest,
  UpsertTaskCollectionRowInput,
} from "@browsewright/shared"
import { now, parseJson } from "../shared.js"

const typedRows = <TRow>(rows: Record<string, SQLOutputValue>[]): TRow[] => rows as unknown as TRow[]
const typedRow = <TRow>(row: Record<string, SQLOutputValue> | undefined): TRow | undefined => row as TRow | undefined

const BUILTIN_COLUMNS = new Set<TaskCollectionBuiltinColumn>(["task", "status", "result", "evidence", "duration"])

interface TaskCollectionDbRow {
  id: string
  project_id: string
  name: string
  description: string | null
  columns_json: string | null
  hidden_builtins_json: string | null
  row_count?: number
  created_at: string
  updated_at: string
}

interface TaskCollectionRowDbRow {
  id: string
  collection_id: string
  position: number
  task_id: string | null
  cells_json: string | null
  created_at: string
  updated_at: string
}

const makeRowId = () => `crow_${randomBytes(4).toString("hex")}`

const normalizeColumns = (columns?: TaskCollectionColumn[]): TaskCollectionColumn[] => {
  if (!Array.isArray(columns)) return []
  const seen = new Set<string>()
  const result: TaskCollectionColumn[] = []
  for (const col of columns) {
    const label = String(col.label ?? col.key ?? "").trim()
    const key = String(col.key ?? label).trim()
    if (!key || seen.has(key)) continue
    seen.add(key)
    result.push({
      key,
      label: label || key,
      visible: col.visible !== false,
    })
  }
  return result
}

const normalizeHiddenBuiltins = (builtins?: TaskCollectionBuiltinColumn[]): TaskCollectionBuiltinColumn[] => {
  if (!Array.isArray(builtins)) return []
  const seen = new Set<TaskCollectionBuiltinColumn>()
  for (const item of builtins) {
    if (BUILTIN_COLUMNS.has(item)) seen.add(item)
  }
  return Array.from(seen)
}

const normalizeCells = (cells?: Record<string, unknown>): Record<string, string> => {
  const out: Record<string, string> = {}
  if (!cells || typeof cells !== "object") return out
  for (const [rawKey, value] of Object.entries(cells)) {
    const key = rawKey.trim()
    if (!key) continue
    out[key] = value === null || value === undefined ? "" : String(value)
  }
  return out
}

const mapCollection = (row: TaskCollectionDbRow): TaskCollection => {
  const columns = normalizeColumns(parseJson<TaskCollectionColumn[]>(row.columns_json, []))
  const hiddenBuiltins = normalizeHiddenBuiltins(
    parseJson<TaskCollectionBuiltinColumn[]>(row.hidden_builtins_json, []),
  )
  return {
    id: row.id,
    projectId: row.project_id,
    name: row.name,
    description: row.description ?? undefined,
    columns,
    hiddenBuiltins,
    rowCount: Number(row.row_count ?? 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

const mapCollectionRow = (row: TaskCollectionRowDbRow): TaskCollectionRow => ({
  id: row.id,
  collectionId: row.collection_id,
  position: Number(row.position ?? 0),
  taskId: row.task_id ?? null,
  cells: normalizeCells(parseJson<Record<string, unknown>>(row.cells_json, {})),
  createdAt: row.created_at,
  updatedAt: row.updated_at,
})

export const listTaskCollections = (db: DatabaseSync, projectId: string): TaskCollection[] => {
  const rows = typedRows<TaskCollectionDbRow>(
    db
      .prepare(
        `SELECT c.*,
                (SELECT COUNT(*) FROM task_collection_rows r WHERE r.collection_id = c.id) AS row_count
         FROM task_collections c
         WHERE c.project_id = ?
         ORDER BY c.updated_at DESC, c.created_at DESC`,
      )
      .all(projectId),
  )
  return rows.map(mapCollection)
}

export const getTaskCollection = (db: DatabaseSync, collectionId: string): TaskCollection | undefined => {
  const row = typedRow<TaskCollectionDbRow>(
    db
      .prepare(
        `SELECT c.*,
                (SELECT COUNT(*) FROM task_collection_rows r WHERE r.collection_id = c.id) AS row_count
         FROM task_collections c
         WHERE c.id = ?`,
      )
      .get(collectionId),
  )
  return row ? mapCollection(row) : undefined
}

export const upsertTaskCollection = (
  db: DatabaseSync,
  input: UpsertTaskCollectionRequest & { id: string; projectId: string },
): TaskCollection => {
  const existing = typedRow<TaskCollectionDbRow>(
    db.prepare("SELECT * FROM task_collections WHERE id = ?").get(input.id),
  )
  const timestamp = now()
  const columns =
    input.columns !== undefined
      ? normalizeColumns(input.columns)
      : existing
        ? normalizeColumns(parseJson<TaskCollectionColumn[]>(existing.columns_json, []))
        : []
  const hiddenBuiltins =
    input.hiddenBuiltins !== undefined
      ? normalizeHiddenBuiltins(input.hiddenBuiltins)
      : existing
        ? normalizeHiddenBuiltins(parseJson<TaskCollectionBuiltinColumn[]>(existing.hidden_builtins_json, []))
        : []
  const description =
    input.description !== undefined ? input.description.trim() || null : existing?.description ?? null

  if (existing) {
    db.prepare(
      `UPDATE task_collections
       SET name = ?, description = ?, columns_json = ?, hidden_builtins_json = ?, updated_at = ?
       WHERE id = ?`,
    ).run(input.name, description, JSON.stringify(columns), JSON.stringify(hiddenBuiltins), timestamp, input.id)
  } else {
    db.prepare(
      `INSERT INTO task_collections (id, project_id, name, description, columns_json, hidden_builtins_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      input.id,
      input.projectId,
      input.name,
      description,
      JSON.stringify(columns),
      JSON.stringify(hiddenBuiltins),
      timestamp,
      timestamp,
    )
  }

  return getTaskCollection(db, input.id)!
}

export const deleteTaskCollection = (db: DatabaseSync, collectionId: string): void => {
  db.prepare("DELETE FROM task_collections WHERE id = ?").run(collectionId)
}

export const listTaskCollectionRows = (db: DatabaseSync, collectionId: string): TaskCollectionRow[] => {
  const rows = typedRows<TaskCollectionRowDbRow>(
    db
      .prepare(
        `SELECT * FROM task_collection_rows
         WHERE collection_id = ?
         ORDER BY position ASC, created_at ASC`,
      )
      .all(collectionId),
  )
  return rows.map(mapCollectionRow)
}

export const getTaskCollectionRow = (db: DatabaseSync, rowId: string): TaskCollectionRow | undefined => {
  const row = typedRow<TaskCollectionRowDbRow>(
    db.prepare("SELECT * FROM task_collection_rows WHERE id = ?").get(rowId),
  )
  return row ? mapCollectionRow(row) : undefined
}

const normalizePositions = (db: DatabaseSync, collectionId: string) => {
  const rows = typedRows<{ id: string }>(
    db
      .prepare("SELECT id FROM task_collection_rows WHERE collection_id = ? ORDER BY position ASC, created_at ASC")
      .all(collectionId),
  )
  const updatePos = db.prepare("UPDATE task_collection_rows SET position = ? WHERE id = ?")
  rows.forEach((row, index) => updatePos.run(index, row.id))
}

export const upsertTaskCollectionRows = (
  db: DatabaseSync,
  collectionId: string,
  rows: UpsertTaskCollectionRowInput[],
  replaceAll = false,
): TaskCollectionRow[] => {
  const collectionRow = typedRow<TaskCollectionDbRow>(
    db.prepare("SELECT * FROM task_collections WHERE id = ?").get(collectionId),
  )
  if (!collectionRow) {
    throw new Error("Collection not found")
  }

  const timestamp = now()
  const columns = normalizeColumns(parseJson<TaskCollectionColumn[]>(collectionRow.columns_json, []))
  const columnKeys = new Set(columns.map((c) => c.key))
  let columnsChanged = false

  db.exec("BEGIN")
  try {
    if (replaceAll) {
      db.prepare("DELETE FROM task_collection_rows WHERE collection_id = ?").run(collectionId)
    }

    const existingRows = typedRows<TaskCollectionRowDbRow>(
      db.prepare("SELECT * FROM task_collection_rows WHERE collection_id = ?").all(collectionId),
    )
    const existingById = new Map(existingRows.map((row) => [row.id, row]))
    let nextPos = existingRows.reduce((max, row) => Math.max(max, Number(row.position ?? 0) + 1), 0)

    const insertStmt = db.prepare(
      `INSERT INTO task_collection_rows (id, collection_id, position, task_id, cells_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    const updateStmt = db.prepare(
      `UPDATE task_collection_rows
       SET position = ?, task_id = ?, cells_json = ?, updated_at = ?
       WHERE id = ? AND collection_id = ?`,
    )

    for (const input of rows) {
      const cells = normalizeCells(input.cells)
      for (const key of Object.keys(cells)) {
        if (!columnKeys.has(key)) {
          columnKeys.add(key)
          columns.push({ key, label: key, visible: true })
          columnsChanged = true
        }
      }

      const existing = input.id ? existingById.get(input.id) : undefined
      if (existing) {
        const position = typeof input.position === "number" && Number.isFinite(input.position)
          ? Math.max(0, Math.floor(input.position))
          : Number(existing.position ?? 0)
        const taskId = input.taskId !== undefined ? (input.taskId?.trim() || null) : existing.task_id
        const mergedCells =
          input.cells !== undefined
            ? cells
            : normalizeCells(parseJson<Record<string, unknown>>(existing.cells_json, {}))
        updateStmt.run(position, taskId, JSON.stringify(mergedCells), timestamp, existing.id, collectionId)
      } else {
        const rowId = input.id?.trim() || makeRowId()
        const position =
          typeof input.position === "number" && Number.isFinite(input.position)
            ? Math.max(0, Math.floor(input.position))
            : nextPos++
        const taskId = input.taskId?.trim() || null
        insertStmt.run(rowId, collectionId, position, taskId, JSON.stringify(cells), timestamp, timestamp)
      }
    }

    normalizePositions(db, collectionId)

    if (columnsChanged) {
      db.prepare("UPDATE task_collections SET columns_json = ?, updated_at = ? WHERE id = ?").run(
        JSON.stringify(columns),
        timestamp,
        collectionId,
      )
    } else {
      db.prepare("UPDATE task_collections SET updated_at = ? WHERE id = ?").run(timestamp, collectionId)
    }

    db.exec("COMMIT")
  } catch (error) {
    db.exec("ROLLBACK")
    throw error
  }

  return listTaskCollectionRows(db, collectionId)
}

export const deleteTaskCollectionRow = (db: DatabaseSync, collectionId: string, rowId: string): void => {
  const timestamp = now()
  db.exec("BEGIN")
  try {
    db.prepare("DELETE FROM task_collection_rows WHERE id = ? AND collection_id = ?").run(rowId, collectionId)
    normalizePositions(db, collectionId)
    db.prepare("UPDATE task_collections SET updated_at = ? WHERE id = ?").run(timestamp, collectionId)
    db.exec("COMMIT")
  } catch (error) {
    db.exec("ROLLBACK")
    throw error
  }
}

export const reorderTaskCollectionRows = (db: DatabaseSync, collectionId: string, rowIds: string[]): void => {
  const existing = typedRows<{ id: string }>(
    db
      .prepare("SELECT id FROM task_collection_rows WHERE collection_id = ? ORDER BY position ASC, created_at ASC")
      .all(collectionId),
  )
  const existingSet = new Set(existing.map((r) => r.id))
  const ordered: string[] = []
  const seen = new Set<string>()
  for (const id of rowIds) {
    if (existingSet.has(id) && !seen.has(id)) {
      seen.add(id)
      ordered.push(id)
    }
  }
  for (const row of existing) {
    if (!seen.has(row.id)) ordered.push(row.id)
  }

  const timestamp = now()
  db.exec("BEGIN")
  try {
    const updatePos = db.prepare("UPDATE task_collection_rows SET position = ?, updated_at = ? WHERE id = ? AND collection_id = ?")
    ordered.forEach((id, index) => updatePos.run(index, timestamp, id, collectionId))
    db.prepare("UPDATE task_collections SET updated_at = ? WHERE id = ?").run(timestamp, collectionId)
    db.exec("COMMIT")
  } catch (error) {
    db.exec("ROLLBACK")
    throw error
  }
}
