import type { DatabaseSync } from "node:sqlite"
import type { AutomationOverview, AutomationSummary, ScheduleTrigger } from "@browsewright/shared"
import { listTasks } from "./repositories/tasks.js"
import { listScheduleTriggers } from "./repositories/scheduleTriggers.js"

export function automationOverview(db: DatabaseSync, projectId: string): AutomationOverview {
  const tasks = listTasks(db, projectId)
  const composed = new Set(tasks.flatMap((task) => task.items.map((item) => item.caseId)))
  const timers = new Map<string, ScheduleTrigger[]>()
  for (const schedule of listScheduleTriggers(db, projectId)) {
    const group = timers.get(schedule.taskId) ?? []
    group.push(schedule)
    timers.set(schedule.taskId, group)
  }

  // Read just the latest status. Materializing all historical artifacts/logs is expensive.
  const rows = db
    .prepare(
      `
    WITH history AS (
      SELECT 'task' AS source, task_id AS parent, id, status, started_at FROM task_runs WHERE project_id = ?
      UNION ALL
      SELECT 'case', test_case_id, id, status, started_at FROM runs WHERE project_id = ? AND task_run_id IS NULL
    )
    , ordered AS (
      SELECT *, ROW_NUMBER() OVER (PARTITION BY source, parent ORDER BY started_at DESC, id DESC) AS seq,
        SUM(CASE WHEN status='failed' THEN 0 ELSE 1 END)
          OVER (PARTITION BY source,parent ORDER BY started_at DESC,id DESC ROWS UNBOUNDED PRECEDING) AS breaks
      FROM history
    )
    SELECT * FROM (
      SELECT *,SUM(CASE WHEN breaks=0 THEN 1 ELSE 0 END) OVER (PARTITION BY source,parent) AS streak FROM ordered
    ) WHERE seq=1
  `,
    )
    .all(projectId, projectId)
  const latest = new Map(
    rows.map((row) => [
      row.source + "/" + row.parent,
      {
        id: String(row.id),
        consecutiveFailures: Number(row.streak),
        startedAt: String(row.started_at),
        status: row.status as NonNullable<AutomationSummary["latest"]>["status"],
      },
    ]),
  )
  const incidents = db
    .prepare(
      `SELECT f.plan_id, max(f.target) AS target, f.state FROM plan_fires f
      JOIN schedule_triggers s ON s.id=f.plan_id WHERE s.project_id=? AND f.reviewed_at IS NULL
      AND f.state IN ('missed','failed','unknown') GROUP BY f.plan_id`,
    )
    .all(projectId)
  const versions = new Map(
    db
      .prepare(
        `SELECT r.case_id,max(r.revision) AS revision FROM case_releases r JOIN test_cases c ON c.id=r.case_id
    WHERE c.project_id=? GROUP BY r.case_id`,
      )
      .all(projectId)
      .map((row) => [String(row.case_id), Number(row.revision)]),
  )
  const automations: AutomationSummary[] = []
  const needsReview = (status?: string) => ["failed", "interrupted", "awaiting_human"].includes(status ?? "")
  function add(source: AutomationSummary["source"], id: string, name: string, caseIds: string[]) {
    const last = latest.get(source + "/" + id)
    const schedules = source === "task" ? (timers.get(id) ?? []) : []
    const missed = schedules.some((item) => item.enabled && !item.nextFireAt)
    const issues = incidents
      .filter((row) => schedules.some((s) => s.id === row.plan_id))
      .map((row) => ({ planId: String(row.plan_id), target: String(row.target), state: String(row.state) }))
    const needsAttention = missed || needsReview(last?.status) || issues.length > 0
    const releases = caseIds.flatMap((caseId) =>
      versions.has(caseId) ? [{ caseId, revision: versions.get(caseId)! }] : [],
    )
    automations.push({ id, source, name, caseIds, latest: last, needsAttention, schedules, issues, releases })
  }
  for (const task of tasks)
    add(
      "task",
      task.id,
      task.name,
      task.items.map((item) => item.caseId),
    )
  const cases = db
    .prepare("SELECT id, purpose, case_code FROM test_cases WHERE project_id = ? ORDER BY updated_at DESC")
    .all(projectId)
  for (const item of cases) {
    const id = String(item.id)
    // A direct check may fail even while a scheduled workflow using that case is healthy.
    const direct = latest.get("case/" + id)
    if (!composed.has(id) || needsReview(direct?.status)) {
      add("case", id, String(item.purpose || item.case_code), [id])
    }
  }
  automations.sort(
    (a, b) =>
      Number(b.needsAttention) - Number(a.needsAttention) ||
      (b.latest?.startedAt ?? "").localeCompare(a.latest?.startedAt ?? ""),
  )
  return { projectId, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, automations }
}
