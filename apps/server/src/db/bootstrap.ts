import { existsSync, readFileSync } from "node:fs"
import type { DatabaseSync } from "node:sqlite"

import { createSeedState } from "./seed.js"
import { now } from "./shared.js"
import type { PersistedState } from "./types.js"

export const bootstrapDatabase = (db: DatabaseSync, stateFile: string, appOrigin: string) => {
  const count = db.prepare("SELECT COUNT(*) as count FROM projects").get() as { count: number }
  if (count.count > 0) {
    return
  }

  if (existsSync(stateFile)) {
    try {
      const raw = readFileSync(stateFile, "utf8")
      importState(db, JSON.parse(raw) as PersistedState)
      return
    } catch {
      // Fall back to seed data when the legacy state cannot be read.
    }
  }

  importState(db, createSeedState(appOrigin))
}

export const importState = (db: DatabaseSync, state: PersistedState) => {
  const insertProject = db.prepare(`
    INSERT INTO projects (id, name, description, test_base_url, version, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `)
  const insertTask = db.prepare(`
    INSERT INTO tasks (id, project_id, name, description, items_json, execution_mode, last_run_id, last_status, last_run_at, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const insertTestCase = db.prepare(`
    INSERT INTO test_cases (
      id, project_id, case_code, module_name, module_id, purpose,
      dependency_case_ids, auth_profile_id, target_url_id, steps,
      expected_result, test_type, bug_id, note, ai_script, latest_script_id, created_at, updated_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const insertScript = db.prepare(`
    INSERT INTO scripts (id, test_case_id, version, source, provider, prompt, code, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const insertRun = db.prepare(`
    INSERT INTO runs (id, project_id, run_type, parent_run_id, automation_id, test_case_id, script_id, kind, batch_order, status, started_at, finished_at, current_viewport, logs, steps, artifacts, test_base_url)
    VALUES (?, ?, 'step', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const insertWorkflowRun = db.prepare(`
    INSERT INTO runs (id, project_id, run_type, parent_run_id, automation_id, test_case_id, script_id, kind, batch_order, status, started_at, finished_at, current_viewport, summary_json, logs, steps, artifacts, test_base_url)
    VALUES (?, ?, 'workflow', NULL, ?, NULL, NULL, 'execution', NULL, ?, ?, ?, '', ?, ?, '[]', '[]', ?)
  `)
  const insertTargetUrl = db.prepare(`
    INSERT INTO target_urls (id, project_id, label, url, is_primary, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `)

  db.exec("BEGIN")
  try {
    state.projects.forEach((project) => {
      insertProject.run(project.id, project.name, project.description, project.testBaseUrl ?? "", project.version ?? "", project.createdAt, project.updatedAt)
      const primaryUrl = (project.testBaseUrl ?? "").trim()
      if (primaryUrl) {
        const urlId = `target-url-${project.id}-primary`
        insertTargetUrl.run(urlId, project.id, "主域名", primaryUrl, 1, project.createdAt, project.updatedAt)
      }
    })
    state.tasks.forEach((task) =>
      insertTask.run(
        task.id,
        task.projectId,
        task.name,
        task.description ?? null,
        JSON.stringify(task.items ?? []),
        task.executionMode ? JSON.stringify(task.executionMode) : null,
        task.lastRunId ?? null,
        task.lastStatus ?? null,
        task.lastRunAt ?? null,
        task.createdAt,
        task.updatedAt,
      ),
    )
    state.testCases.forEach((item) =>
      insertTestCase.run(
        item.id,
        item.projectId,
        item.caseCode,
        item.moduleName ?? null,
        item.moduleId ?? null,
        item.purpose,
        JSON.stringify(item.dependencyCaseIds ?? []),
        item.authProfileId ?? null,
        item.defaultTargetUrlId ?? null,
        JSON.stringify(item.steps),
        item.expectedResult,
        item.testType,
        item.bugId ?? null,
        item.note ?? null,
        item.aiScript ?? null,
        item.latestScriptId ?? null,
        item.createdAt ?? now(),
        item.updatedAt ?? now(),
      ),
    )
    state.scripts.forEach((item) =>
      insertScript.run(item.id, item.testCaseId, item.version, item.source, item.provider ?? "manual", item.prompt, item.code, item.createdAt),
    )
    state.runs.forEach((item) =>
      insertRun.run(
        item.id,
        item.projectId,
        item.taskRunId ?? null,
        item.testCaseId,
        item.testCaseId,
        item.scriptId,
        item.kind ?? "execution",
        item.batchOrder ?? null,
        item.status,
        item.startedAt,
        item.finishedAt ?? null,
        item.currentViewport,
        JSON.stringify(item.logs),
        JSON.stringify(item.steps),
        JSON.stringify(item.artifacts),
        item.testBaseUrl ?? "http://localhost:8787/demo/admin",
      ),
    )
    state.taskRuns.forEach((item) =>
      insertWorkflowRun.run(
        item.id,
        item.projectId,
        item.taskId,
        item.status,
        item.startedAt,
        item.finishedAt ?? null,
        JSON.stringify({
          taskId: item.taskId,
          totalCount: item.totalCount,
          queuedCount: item.queuedCount,
          runningCount: item.runningCount,
          passedCount: item.passedCount,
          failedCount: item.failedCount,
          skippedCount: item.skippedCount,
          runIds: item.runIds,
          currentRunId: item.currentRunId ?? undefined,
          scheduleTriggerId: item.scheduleTriggerId ?? undefined,
          attemptNo: item.attemptNo ?? undefined,
          parentTaskRunId: item.parentTaskRunId ?? undefined,
          effectiveTaskMode: item.effectiveTaskMode ?? undefined,
        }),
        JSON.stringify(item.logs),
        item.testBaseUrl,
      ),
    )
    db.exec("COMMIT")
  } catch (error) {
    db.exec("ROLLBACK")
    throw error
  }
}
