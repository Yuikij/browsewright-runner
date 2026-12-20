import type { DatabaseSync, SQLOutputValue } from "node:sqlite"

import type { ExecutionRun, TaskRun, UnifiedRun, UnifiedRunSummary } from "@browsewright/shared"
import { mapRun, mapUnifiedRun, mapWorkflowRunAsTaskRun, type RunRow } from "../mappers.js"

const typedRows = <TRow>(rows: Record<string, SQLOutputValue>[]): TRow[] => rows as unknown as TRow[]
const typedRow = <TRow>(row: Record<string, SQLOutputValue> | undefined): TRow | undefined => row as TRow | undefined

// ---- Step Runs (ExecutionRun) ----

export const listRuns = (db: DatabaseSync, projectId: string): ExecutionRun[] => {
  const rows = typedRows<RunRow>(
    db.prepare("SELECT * FROM runs WHERE project_id = ? AND run_type = 'step' ORDER BY started_at DESC").all(projectId),
  )
  return rows.map(mapRun)
}

export const listAllRuns = (db: DatabaseSync): ExecutionRun[] => {
  const rows = typedRows<RunRow>(db.prepare("SELECT * FROM runs WHERE run_type = 'step' ORDER BY started_at DESC").all())
  return rows.map(mapRun)
}

export const listActiveRunsForProject = (db: DatabaseSync, projectId: string): ExecutionRun[] => {
  const rows = typedRows<RunRow>(
    db
      .prepare(
        "SELECT * FROM runs WHERE project_id = ? AND run_type = 'step' AND status IN ('running','paused','cancelling','awaiting_human','queued') ORDER BY started_at DESC",
      )
      .all(projectId),
  )
  return rows.map(mapRun)
}

export const deleteRunById = (db: DatabaseSync, runId: string) => {
  db.prepare("DELETE FROM runs WHERE id = ?").run(runId)
}

export const getRun = (db: DatabaseSync, runId: string): ExecutionRun | undefined => {
  const row = typedRow<RunRow>(db.prepare("SELECT * FROM runs WHERE id = ? AND run_type = 'step'").get(runId))
  return row ? mapRun(row) : undefined
}

export const upsertRun = (db: DatabaseSync, run: ExecutionRun) => {
  db.prepare(`
        INSERT OR REPLACE INTO runs (
          id, project_id, run_type, parent_run_id, automation_id, test_case_id, script_id, kind, batch_order, status, started_at, finished_at, current_viewport, live_viewport, pending_human_handoff,
          orchestration_phase, current_precondition_case_id, completed_precondition_case_ids, precondition_summary, runtime_outputs, api_result, summary_json,
          logs, steps, artifacts, test_base_url, target_url_id
        ) VALUES (?, ?, 'step', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?)
      `).run(
    run.id,
    run.projectId,
    run.taskRunId ?? null,
    run.testCaseId,
    run.testCaseId,
    run.scriptId,
    run.kind,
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

// ---- Workflow Runs (TaskRun stored in unified runs table) ----

export const listTaskRuns = (db: DatabaseSync, projectId: string): TaskRun[] => {
  const rows = typedRows<RunRow>(
    db
      .prepare("SELECT * FROM runs WHERE project_id = ? AND run_type = 'workflow' ORDER BY started_at DESC")
      .all(projectId),
  )
  return rows.map(mapWorkflowRunAsTaskRun)
}

export const listTaskRunsForTask = (db: DatabaseSync, taskId: string): TaskRun[] => {
  const rows = typedRows<RunRow>(
    db
      .prepare("SELECT * FROM runs WHERE automation_id = ? AND run_type = 'workflow' ORDER BY started_at DESC")
      .all(taskId),
  )
  return rows.map(mapWorkflowRunAsTaskRun)
}

export const listAllTaskRuns = (db: DatabaseSync): TaskRun[] => {
  const rows = typedRows<RunRow>(
    db.prepare("SELECT * FROM runs WHERE run_type = 'workflow' ORDER BY started_at DESC").all(),
  )
  return rows.map(mapWorkflowRunAsTaskRun)
}

export const listActiveTaskRunsForProject = (db: DatabaseSync, projectId: string): TaskRun[] => {
  const rows = typedRows<RunRow>(
    db
      .prepare(
        "SELECT * FROM runs WHERE project_id = ? AND run_type = 'workflow' AND status IN ('running','paused','cancelling','queued') ORDER BY started_at DESC",
      )
      .all(projectId),
  )
  return rows.map(mapWorkflowRunAsTaskRun)
}

export const getTaskRun = (db: DatabaseSync, taskRunId: string): TaskRun | undefined => {
  const row = typedRow<RunRow>(
    db.prepare("SELECT * FROM runs WHERE id = ? AND run_type = 'workflow'").get(taskRunId),
  )
  return row ? mapWorkflowRunAsTaskRun(row) : undefined
}

export const upsertTaskRun = (db: DatabaseSync, taskRun: TaskRun) => {
  const summary: UnifiedRunSummary = {
    taskId: taskRun.taskId,
    totalCount: taskRun.totalCount,
    queuedCount: taskRun.queuedCount,
    runningCount: taskRun.runningCount,
    passedCount: taskRun.passedCount,
    failedCount: taskRun.failedCount,
    skippedCount: taskRun.skippedCount,
    runIds: taskRun.runIds,
    currentRunId: taskRun.currentRunId,
    scheduleTriggerId: taskRun.scheduleTriggerId,
    attemptNo: taskRun.attemptNo,
    parentTaskRunId: taskRun.parentTaskRunId,
    effectiveTaskMode: taskRun.effectiveTaskMode,
  }
  db.prepare(`
      INSERT OR REPLACE INTO runs (
        id, project_id, run_type, parent_run_id, automation_id, test_case_id, script_id, kind, batch_order,
        status, started_at, finished_at, current_viewport, live_viewport, pending_human_handoff,
        orchestration_phase, current_precondition_case_id, completed_precondition_case_ids, precondition_summary,
        runtime_outputs, api_result, summary_json, logs, steps, artifacts, test_base_url, target_url_id
      ) VALUES (?, ?, 'workflow', NULL, ?, NULL, NULL, 'execution', NULL, ?, ?, ?, '', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, ?, ?, '[]', '[]', ?, ?)
    `).run(
    taskRun.id,
    taskRun.projectId,
    taskRun.taskId,
    taskRun.status,
    taskRun.startedAt,
    taskRun.finishedAt ?? null,
    JSON.stringify(summary),
    JSON.stringify(taskRun.logs),
    taskRun.testBaseUrl,
    taskRun.targetUrlId ?? null,
  )
}

// ---- Unified Runs API ----

export interface ListUnifiedRunsOptions {
  automationId?: string
  runType?: "step" | "workflow"
  status?: string
  topLevelOnly?: boolean
  limit?: number
  offset?: number
}

export const listUnifiedRuns = (
  db: DatabaseSync,
  projectId: string,
  opts: ListUnifiedRunsOptions = {},
): UnifiedRun[] => {
  const where: string[] = ["project_id = ?"]
  const params: Array<string | number> = [projectId]
  if (opts.automationId) {
    where.push("automation_id = ?")
    params.push(opts.automationId)
  }
  if (opts.runType) {
    where.push("run_type = ?")
    params.push(opts.runType)
  }
  if (opts.status) {
    where.push("status = ?")
    params.push(opts.status)
  }
  if (opts.topLevelOnly) {
    where.push("parent_run_id IS NULL")
  }
  const limit = Math.min(Math.max(1, opts.limit ?? 50), 200)
  const offset = Math.max(0, opts.offset ?? 0)
  params.push(limit, offset)
  const rows = typedRows<RunRow>(
    db
      .prepare(`SELECT * FROM runs WHERE ${where.join(" AND ")} ORDER BY started_at DESC, id DESC LIMIT ? OFFSET ?`)
      .all(...params),
  )
  return rows.map(mapUnifiedRun)
}

export const getUnifiedRunWithChildren = (
  db: DatabaseSync,
  runId: string,
): { run: UnifiedRun; children: UnifiedRun[] } | undefined => {
  const row = typedRow<RunRow>(db.prepare("SELECT * FROM runs WHERE id = ?").get(runId))
  if (!row) return undefined
  const childRows = typedRows<RunRow>(
    db.prepare("SELECT * FROM runs WHERE parent_run_id = ? ORDER BY batch_order ASC, started_at ASC").all(runId),
  )
  return { run: mapUnifiedRun(row), children: childRows.map(mapUnifiedRun) }
}

/** 清空已完成（终态）的执行记录，返回被删除的 step run id 列表供上层清理产物目录。 */
export const clearRuns = (db: DatabaseSync, projectId: string): string[] => {
  const terminal = "('passed', 'failed', 'cancelled', 'interrupted')"
  const rows = db
    .prepare(`SELECT id FROM runs WHERE project_id = ? AND run_type = 'step' AND status IN ${terminal}`)
    .all(projectId) as Array<{ id: string }>
  db.prepare(`DELETE FROM runs WHERE project_id = ? AND status IN ${terminal}`).run(projectId)
  return rows.map((row) => row.id)
}
