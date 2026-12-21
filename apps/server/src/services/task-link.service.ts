import type { OpenTaskLinkResponse, TaskLink, TaskRun } from "@browsewright/shared"
import type { BrowsewrightDatabase } from "../db.js"
import { appOrigin, createId, now } from "./common.js"
import type { TaskRunService } from "./task-run.service.js"

const ACTIVE_TASK_RUN_STATUSES = new Set<TaskRun["status"]>(["queued", "running", "paused", "cancelling"])

const httpError = (statusCode: number, message: string) => {
  const err = new Error(message) as Error & { statusCode: number }
  err.statusCode = statusCode
  return err
}

export class TaskLinkService {
  /** Ensures concurrent first-opens (e.g., StrictMode double mount or shared click) trigger at most one TaskRun. */
  private readonly inFlight = new Map<string, Promise<OpenTaskLinkResponse>>()

  constructor(
    private readonly db: BrowsewrightDatabase,
    private readonly taskRunService: TaskRunService,
  ) {}

  private withShareUrl(link: TaskLink): TaskLink {
    return {
      ...link,
      shareUrl: `${appOrigin.replace(/\/+$/, "")}/r/${encodeURIComponent(link.id)}`,
    }
  }

  public createLink(taskId: string, opts: { projectId?: string; label?: string } = {}): TaskLink {
    const task = this.db.getTask(taskId)
    if (!task || (opts.projectId && task.projectId !== opts.projectId)) {
      throw httpError(404, "Task not found")
    }
    const created = this.db.createTaskLink({
      id: createId("lnk"),
      projectId: task.projectId,
      taskId: task.id,
      label: opts.label,
    })
    return this.withShareUrl(created)
  }

  public getLinkDetail(linkId: string, projectId?: string): OpenTaskLinkResponse {
    const link = this.db.getTaskLink(linkId)
    if (!link || (projectId && link.projectId !== projectId)) {
      throw httpError(404, "Link not found")
    }
    const task = this.db.getTask(link.taskId)
    if (!task || (projectId && task.projectId !== projectId)) {
      throw httpError(404, "Task not found")
    }
    const taskRun = link.taskRunId ? (this.db.getTaskRun(link.taskRunId) ?? null) : null
    return {
      link: this.withShareUrl(link),
      task,
      taskRun,
      autoStarted: false,
    }
  }

  public async openLink(linkId: string): Promise<OpenTaskLinkResponse> {
    const existingPromise = this.inFlight.get(linkId)
    if (existingPromise) return existingPromise

    const promise = (async (): Promise<OpenTaskLinkResponse> => {
      const link = this.db.getTaskLink(linkId)
      if (!link) throw httpError(404, "Link not found")
      const task = this.db.getTask(link.taskId)
      if (!task) throw httpError(404, "Task not found")

      if (link.taskRunId) {
        const taskRun = this.db.getTaskRun(link.taskRunId) ?? null
        return {
          link: this.withShareUrl(link),
          task,
          taskRun,
          autoStarted: false,
        }
      }

      const taskRun = await this.taskRunService.startTaskRun({
        projectId: task.projectId,
        taskId: task.id,
      })
      const updated = this.db.bindTaskLinkRun(link.id, taskRun.id, now()) ?? {
        ...link,
        taskRunId: taskRun.id,
        triggeredAt: now(),
      }
      return {
        link: this.withShareUrl(updated),
        task,
        taskRun,
        autoStarted: true,
      }
    })()

    this.inFlight.set(linkId, promise)
    try {
      return await promise
    } finally {
      if (this.inFlight.get(linkId) === promise) {
        this.inFlight.delete(linkId)
      }
    }
  }

  public async rerunLink(linkId: string): Promise<OpenTaskLinkResponse> {
    if (this.inFlight.has(linkId)) {
      throw httpError(409, "该链接正在启动执行中，请稍候。")
    }

    const link = this.db.getTaskLink(linkId)
    if (!link) throw httpError(404, "Link not found")
    const task = this.db.getTask(link.taskId)
    if (!task) throw httpError(404, "Task not found")

    if (link.taskRunId) {
      const currentRun = this.db.getTaskRun(link.taskRunId)
      if (currentRun && ACTIVE_TASK_RUN_STATUSES.has(currentRun.status)) {
        throw httpError(409, "当前实例仍在执行中，请等待完成或先停止。")
      }
    }

    const promise = (async (): Promise<OpenTaskLinkResponse> => {
      const nextTaskRun = await this.taskRunService.startTaskRun({
        projectId: task.projectId,
        taskId: task.id,
      })
      const updated = this.db.bindTaskLinkRun(link.id, nextTaskRun.id, now()) ?? {
        ...link,
        taskRunId: nextTaskRun.id,
        triggeredAt: now(),
      }
      return {
        link: this.withShareUrl(updated),
        task,
        taskRun: nextTaskRun,
        autoStarted: false,
      }
    })()

    this.inFlight.set(linkId, promise)
    try {
      return await promise
    } finally {
      if (this.inFlight.get(linkId) === promise) {
        this.inFlight.delete(linkId)
      }
    }
  }
}
