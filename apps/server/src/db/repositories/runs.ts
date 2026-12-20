import type { DatabaseSync, SQLOutputValue } from "node:sqlite"

import type { ExecutionRun } from "@browsewright/shared"
import { mapRun, type RunRow } from "../mappers.js"

const typedRows = <TRow>(rows: Record<string, SQLOutputValue>[]): TRow[] => rows as unknown as TRow[]
const typedRow = <TRow>(row: Record<string, SQLOutputValue> | undefined): TRow | undefined => row as TRow | undefined

export const listRuns = (db: DatabaseSync, projectId: string): ExecutionRun[] => {
  const rows = typedRows<RunRow>(db.prepare("SELECT * FROM runs WHERE project_id = ? ORDER BY started_at DESC").all(projectId))
  return rows.map(mapRun)
}

export const listAllRuns = (db: DatabaseSync): ExecutionRun[] => {
  const rows = typedRows<RunRow>(db.prepare("SELECT * FROM runs ORDER BY started_at DESC").all())
  return rows.map(mapRun)
}

export const listActiveRunsForProject = (db: DatabaseSync, projectId: string): ExecutionRun[] => {
  const rows = typedRows<RunRow>(db.prepare("SELECT * FROM runs WHERE project_id = ? AND status IN ('running','paused','cancelling','awaiting_human','queued') ORDER BY started_at DESC").all(projectId))
  return rows.map(mapRun)
}

export const deleteRunById = (db: DatabaseSync, runId: string) => {
  db.prepare("DELETE FROM runs WHERE id = ?").run(runId)
}

export const getRun = (db: DatabaseSync, runId: string): ExecutionRun | undefined => {
  const row = typedRow<RunRow>(db.prepare("SELECT * FROM runs WHERE id = ?").get(runId))
  return row ? mapRun(row) : undefined
}

export const upsertRun = (db: DatabaseSync, run: ExecutionRun) => {
  db.prepare(`
        INSERT OR REPLACE INTO runs (
          id, project_id, test_case_id, script_id, kind, task_run_id, batch_order, status, started_at, finished_at, current_viewport, live_viewport, pending_human_handoff,
          orchestration_phase, current_precondition_case_id, completed_precondition_case_ids, precondition_summary, runtime_outputs, api_result,
          logs, steps, artifacts, test_base_url, target_url_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
    .run(
      run.id,
      run.projectId,
      run.testCaseId,
      run.scriptId,
      run.kind,
      run.taskRunId ?? null,
      run.batchOrder ?? null,
      run.status,
      run.startedAt,
      run.finishedAt ?? null,
      run.currentViewport,
      run.liveViewport ? JSON.stringify(run.liveViewport) : null,
      run.pendingHumanHandoff ? JSON.stringify(run.pendingHumanHandoff) : null,
      run.orchestrationPhase ?? null,
      run.currentPreconditionCaseId ?? null,
      run.completedPreconditionCaseIds ? JSON.stringify(run.completedPreconditionCaseIds) : null,
      run.preconditionSummary ? JSON.stringify(run.preconditionSummary) : null,
      run.runtimeOutputs ? JSON.stringify(run.runtimeOutputs) : null,
      run.apiResult ? JSON.stringify(run.apiResult) : null,
      JSON.stringify(run.logs),
      JSON.stringify(run.steps),
      JSON.stringify(run.artifacts),
      run.testBaseUrl,
      run.targetUrlId ?? null,
    )
}

/** 清空已完成（终态）的执行记录，返回被删除的 run id 列表供上层清理产物目录。 */
export const clearRuns = (db: DatabaseSync, projectId: string): string[] => {
  const terminal = "('passed', 'failed', 'cancelled', 'interrupted')"
  const rows = db.prepare(`SELECT id FROM runs WHERE project_id = ? AND status IN ${terminal}`).all(projectId) as Array<{ id: string }>
  db.prepare(`DELETE FROM runs WHERE project_id = ? AND status IN ${terminal}`).run(projectId)
  db.prepare(`DELETE FROM task_runs WHERE project_id = ? AND status IN ${terminal}`).run(projectId)
  return rows.map((row) => row.id)
}
