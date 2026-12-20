import { randomBytes } from "node:crypto"
import type {
  ExecutionRun,
  RunTaskCollectionRequest,
  RunTaskCollectionResponse,
  TaskCollection,
  TaskCollectionColumn,
  TaskCollectionDetail,
  TaskCollectionRowLatest,
  TaskCollectionRowView,
  TaskRun,
  UpsertTaskCollectionRequest,
  UpsertTaskCollectionRowsRequest,
} from "@browsewright/shared"
import type { BrowsewrightDatabase } from "../db.js"
import { createId } from "./common.js"
import type { TaskRunService } from "./task-run.service.js"
import { log } from "../log.js"

const httpError = (statusCode: number, message: string) => {
  const err = new Error(message) as Error & { statusCode: number }
  err.statusCode = statusCode
  return err
}

const truncate = (text: string, max = 200): string => {
  const clean = text.replace(/\s+/g, " ").trim()
  if (clean.length <= max) return clean
  return `${clean.slice(0, max - 1)}…`
}

const computeDurationMs = (startedAt?: string, finishedAt?: string): number | undefined => {
  if (!startedAt || !finishedAt) return undefined
  const start = Date.parse(startedAt)
  const end = Date.parse(finishedAt)
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return undefined
  return end - start
}

const pickScreenshotUrl = (run: ExecutionRun | undefined, preferFailed: boolean): string | undefined => {
  if (!run) return undefined
  if (preferFailed) {
    const failedStep = [...run.steps].reverse().find((step) => step.status === "failed" && step.screenshotUrl?.trim())
    if (failedStep?.screenshotUrl) return failedStep.screenshotUrl.trim()
  }
  const lastStepShot = [...run.steps].reverse().find((step) => step.screenshotUrl?.trim())
  if (lastStepShot?.screenshotUrl) return lastStepShot.screenshotUrl.trim()
  const artifactShot = [...run.artifacts].reverse().find((a) => a.kind === "screenshot" && a.url?.trim())
  if (artifactShot?.url) return artifactShot.url.trim()
  if (run.currentViewport?.trim()) return run.currentViewport.trim()
  return undefined
}

const pickFailureSummary = (taskRun: TaskRun, childRuns: ExecutionRun[]): string | undefined => {
  const failedRun = childRuns.find((run) => run.status === "failed") ?? childRuns[childRuns.length - 1]
  if (failedRun) {
    const failedStep = failedRun.steps.find((step) => step.status === "failed" && step.log?.trim())
    if (failedStep?.log) return truncate(failedStep.log)
    const errorLine = [...failedRun.logs].reverse().find((line) => line.trim())
    if (errorLine) return truncate(errorLine)
  }
  const taskLine = [...taskRun.logs].reverse().find((line) => line.trim())
  return taskLine ? truncate(taskLine) : undefined
}

const pickSuccessSummary = (taskRun: TaskRun, childRuns: ExecutionRun[]): string => {
  const parts: string[] = []
  for (const run of childRuns) {
    if (Array.isArray(run.runtimeOutputs)) {
      for (const output of run.runtimeOutputs) {
        const text =
          output.summary?.trim() ||
          output.title?.trim() ||
          (output.value !== undefined && output.value !== null
            ? typeof output.value === "string"
              ? output.value.trim()
              : JSON.stringify(output.value)
            : "")
        if (text) parts.push(text)
      }
    }
    if (parts.length === 0 && run.apiResult && Object.keys(run.apiResult).length > 0) {
      parts.push(JSON.stringify(run.apiResult))
    }
  }
  if (parts.length > 0) {
    return truncate(parts.join(" · "))
  }
  return `通过 (${taskRun.passedCount}/${taskRun.totalCount})`
}

interface ActiveBatchState {
  cancelled: boolean
  currentTaskRunId?: string
}

export class TaskCollectionService {
  private readonly activeQueues = new Map<string, ActiveBatchState>()

  constructor(
    private readonly db: BrowsewrightDatabase,
    private readonly taskRunService: TaskRunService,
  ) {}

  private ensureProject(projectId: string) {
    const project = this.db.getProject(projectId)
    if (!project) throw httpError(404, "Project not found")
    return project
  }

  private requireCollection(projectId: string, collectionId: string): TaskCollection {
    this.ensureProject(projectId)
    const collection = this.db.getTaskCollection(collectionId)
    if (!collection || collection.projectId !== projectId) {
      throw httpError(404, "Collection not found")
    }
    return collection
  }

  private normalizeIncomingColumns(columns?: TaskCollectionColumn[]): TaskCollectionColumn[] | undefined {
    if (columns === undefined) return undefined
    const seen = new Set<string>()
    const normalized: TaskCollectionColumn[] = []
    for (const col of columns) {
      const label = (col.label ?? col.key ?? "").trim()
      let key = (col.key ?? "").trim()
      if (!label && !key) continue
      if (!key) {
        key = `col_${randomBytes(3).toString("hex")}`
      }
      if (seen.has(key)) continue
      seen.add(key)
      normalized.push({
        key,
        label: label || key,
        visible: col.visible !== false,
      })
    }
    return normalized
  }

  private hydrateLatest(taskId: string | null | undefined): TaskCollectionRowLatest | null {
    if (!taskId) return null
    const task = this.db.getTask(taskId)
    if (!task) return null

    const taskRun =
      (task.lastRunId ? this.db.getTaskRun(task.lastRunId) : undefined) ??
      this.db.listTaskRunsForTask(task.id)[0]

    if (!taskRun) {
      return {
        taskName: task.name,
        stepCount: task.items.length,
        status: "never_run",
      }
    }

    const childRuns = taskRun.runIds
      .map((runId) => this.db.getRun(runId))
      .filter((run): run is ExecutionRun => Boolean(run))

    const isFailed = taskRun.status === "failed"
    const isPassed = taskRun.status === "passed"
    const summary = isFailed
      ? pickFailureSummary(taskRun, childRuns)
      : isPassed
        ? pickSuccessSummary(taskRun, childRuns)
        : taskRun.logs.length > 0
          ? truncate(taskRun.logs[taskRun.logs.length - 1])
          : undefined

    const targetRunForShot = isFailed
      ? childRuns.find((r) => r.status === "failed") ?? childRuns[childRuns.length - 1]
      : childRuns[childRuns.length - 1]

    return {
      taskName: task.name,
      stepCount: task.items.length,
      status: taskRun.status,
      taskRunId: taskRun.id,
      passedCount: taskRun.passedCount,
      failedCount: taskRun.failedCount,
      totalCount: taskRun.totalCount,
      startedAt: taskRun.startedAt,
      finishedAt: taskRun.finishedAt,
      durationMs: computeDurationMs(taskRun.startedAt, taskRun.finishedAt),
      summary,
      screenshotUrl: pickScreenshotUrl(targetRunForShot, isFailed),
    }
  }

  public listCollections(projectId: string): TaskCollection[] {
    this.ensureProject(projectId)
    return this.db.listTaskCollections(projectId)
  }

  public getCollectionDetail(projectId: string, collectionId: string): TaskCollectionDetail {
    const collection = this.requireCollection(projectId, collectionId)
    const rawRows = this.db.listTaskCollectionRows(collectionId)
    const rows: TaskCollectionRowView[] = rawRows.map((row) => ({
      ...row,
      latest: this.hydrateLatest(row.taskId),
    }))
    return {
      ...collection,
      rowCount: rows.length,
      rows,
      batchRunning: this.activeQueues.has(collectionId),
    }
  }

  public saveCollection(projectId: string, input: UpsertTaskCollectionRequest): TaskCollectionDetail {
    this.ensureProject(projectId)
    const name = input.name?.trim()
    if (!name) throw httpError(400, "合集名称不能为空。")

    if (input.id) {
      const existing = this.db.getTaskCollection(input.id)
      if (existing && existing.projectId !== projectId) {
        throw httpError(404, "Collection not found")
      }
    }

    const id = input.id?.trim() || createId("col")
    const saved = this.db.upsertTaskCollection({
      id,
      projectId,
      name,
      description: input.description,
      columns: this.normalizeIncomingColumns(input.columns),
      hiddenBuiltins: input.hiddenBuiltins,
    })
    return this.getCollectionDetail(projectId, saved.id)
  }

  public deleteCollection(projectId: string, collectionId: string): void {
    this.requireCollection(projectId, collectionId)
    const queue = this.activeQueues.get(collectionId)
    if (queue) {
      queue.cancelled = true
      if (queue.currentTaskRunId) {
        this.taskRunService.cancelTaskRun(queue.currentTaskRunId)
      }
      this.activeQueues.delete(collectionId)
    }
    this.db.deleteTaskCollection(collectionId)
  }

  public upsertRows(
    projectId: string,
    collectionId: string,
    input: UpsertTaskCollectionRowsRequest,
  ): TaskCollectionDetail {
    this.requireCollection(projectId, collectionId)
    if (!Array.isArray(input.rows)) {
      throw httpError(400, "rows 必须是数组。")
    }
    for (const [idx, row] of input.rows.entries()) {
      const taskId = row.taskId?.trim()
      if (taskId) {
        const task = this.db.getTask(taskId)
        if (!task || task.projectId !== projectId) {
          throw httpError(400, `第 ${idx + 1} 行关联的任务不存在或不属于当前项目。`)
        }
      }
    }
    this.db.upsertTaskCollectionRows(collectionId, input.rows, Boolean(input.replaceAll))
    return this.getCollectionDetail(projectId, collectionId)
  }

  public deleteRow(projectId: string, collectionId: string, rowId: string): TaskCollectionDetail {
    this.requireCollection(projectId, collectionId)
    this.db.deleteTaskCollectionRow(collectionId, rowId)
    return this.getCollectionDetail(projectId, collectionId)
  }

  public reorderRows(projectId: string, collectionId: string, rowIds: string[]): TaskCollectionDetail {
    this.requireCollection(projectId, collectionId)
    this.db.reorderTaskCollectionRows(collectionId, rowIds)
    return this.getCollectionDetail(projectId, collectionId)
  }

  public async runCollection(
    projectId: string,
    collectionId: string,
    request: RunTaskCollectionRequest = {},
  ): Promise<RunTaskCollectionResponse> {
    this.requireCollection(projectId, collectionId)
    if (this.activeQueues.has(collectionId)) {
      throw httpError(409, "该合集正在批量执行中，请等待完成或先停止。")
    }

    const detail = this.getCollectionDetail(projectId, collectionId)
    const mode: RunTaskCollectionResponse["mode"] =
      request.rowIds && request.rowIds.length > 0
        ? "selected"
        : request.mode === "failed"
          ? "failed"
          : "all"

    const selectedSet = mode === "selected" ? new Set(request.rowIds) : null
    const targetRows = detail.rows.filter((row) => {
      if (selectedSet) return selectedSet.has(row.id)
      if (mode === "failed") return row.latest?.status === "failed"
      return true
    })

    const runnable: Array<{ rowId: string; taskId: string }> = []
    const skipped: RunTaskCollectionResponse["skipped"] = []

    for (const row of targetRows) {
      if (!row.taskId) {
        skipped.push({ rowId: row.id, reason: "no_task" })
        continue
      }
      const task = this.db.getTask(row.taskId)
      if (!task || task.projectId !== projectId) {
        skipped.push({ rowId: row.id, reason: "task_missing" })
        continue
      }
      runnable.push({ rowId: row.id, taskId: task.id })
    }

    if (runnable.length === 0) {
      return {
        collectionId,
        mode,
        batchRunning: false,
        queuedCount: 0,
        triggered: [],
        skipped,
      }
    }

    const queue: ActiveBatchState = { cancelled: false }
    this.activeQueues.set(collectionId, queue)
    const triggered: RunTaskCollectionResponse["triggered"] = []

    const runLoop = async () => {
      try {
        for (const item of runnable) {
          if (queue.cancelled) break
          try {
            const taskRun = await this.taskRunService.startTaskRun({
              projectId,
              taskId: item.taskId,
            })
            queue.currentTaskRunId = taskRun.id
            const done = await this.taskRunService.waitForTaskRunCompletion(taskRun.id)
            triggered.push({
              rowId: item.rowId,
              taskId: item.taskId,
              taskRunId: taskRun.id,
              status: done.status,
            })
          } catch (error) {
            log.warn("task_collection.row_run_failed", {
              collectionId,
              rowId: item.rowId,
              taskId: item.taskId,
              error,
            })
            skipped.push({
              rowId: item.rowId,
              reason: error instanceof Error ? error.message : "start_failed",
            })
          } finally {
            queue.currentTaskRunId = undefined
          }
        }
      } finally {
        if (this.activeQueues.get(collectionId) === queue) {
          this.activeQueues.delete(collectionId)
        }
      }
    }

    if (request.wait === true) {
      const timeoutSec = Math.min(Math.max(1, request.timeoutSec ?? 180), 600)
      let timer: NodeJS.Timeout | undefined
      const loopPromise = runLoop()
      await Promise.race([
        loopPromise,
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, timeoutSec * 1000)
          timer.unref?.()
        }),
      ])
      if (timer) clearTimeout(timer)
      return {
        collectionId,
        mode,
        batchRunning: this.activeQueues.has(collectionId),
        queuedCount: runnable.length,
        triggered,
        skipped,
      }
    }

    void runLoop()
    return {
      collectionId,
      mode,
      batchRunning: true,
      queuedCount: runnable.length,
      triggered: [],
      skipped,
    }
  }

  public stopCollectionRun(projectId: string, collectionId: string): { stopped: boolean } {
    this.requireCollection(projectId, collectionId)
    const queue = this.activeQueues.get(collectionId)
    if (!queue) return { stopped: false }
    queue.cancelled = true
    if (queue.currentTaskRunId) {
      this.taskRunService.cancelTaskRun(queue.currentTaskRunId)
    }
    return { stopped: true }
  }
}
