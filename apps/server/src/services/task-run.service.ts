import type { BrowsewrightDatabase } from "../db.js"
import { createId, now } from "./common.js"
import { log } from "../log.js"
import type { TaskControlRegistry } from "./task-control.js"
import type { RunService } from "./run.service.js"
import type {
  Task,
  TaskModeConfig,
  TaskRun,
  StartTaskRunRequest,
  RuntimeOutput,
} from "@browsewright/shared"

/** deadline 目标时刻之后再给脚本的执行窗口（用于算脚本超时上限）。用户不配置，系统默认。 */
const DEFAULT_DEADLINE_POST_WINDOW_MS = 10 * 60 * 1000

/** 任务链中跨用例传递的会话状态：登录态 + 停留页面 + 已产出的 outputs。 */
interface TaskChainState {
  storageStateJson?: string
  landingUrl?: string
  runtimeOutputs: RuntimeOutput[]
}

function describeTaskMode(mode: TaskModeConfig): string {
  switch (mode.kind) {
    case "oneshot":
      return "oneshot"
    case "polling":
      return `polling(interval=${mode.intervalMs}ms,max=${mode.maxAttempts},stopOn=${mode.stopOn ?? "success"},attemptTimeout=${mode.attemptTimeoutMs ?? "(runner default)"})`
    case "deadline":
      return "deadline"
    default:
      return "(unknown)"
  }
}

export class TaskRunService {
  private readonly taskRunSubscribers = new Map<string, Set<(taskRun: TaskRun) => void>>()

  /** 注入后由 Store 填充，用于统一子 run 的取消入口。 */
  public cancelRunCallback: ((runId: string) => boolean) | null = null

  constructor(
    private readonly db: BrowsewrightDatabase,
    private readonly tasks: TaskControlRegistry,
    private readonly runService: RunService,
  ) {}

  public listActiveTaskRuns(projectId?: string): TaskRun[] {
    return this.tasks
      .listByKind("task-run")
      .map((ctrl) => this.db.getTaskRun(ctrl.id))
      .filter((taskRun): taskRun is TaskRun => Boolean(taskRun) && (!projectId || taskRun!.projectId === projectId))
  }

  public persistAndNotifyTaskRun(taskRun: TaskRun) {
    this.db.upsertTaskRun(taskRun)
    this.taskRunSubscribers.get(taskRun.id)?.forEach((listener) => listener(taskRun))
  }

  public subscribeTaskRun(taskRunId: string, listener: (taskRun: TaskRun) => void) {
    const set = this.taskRunSubscribers.get(taskRunId) ?? new Set<(taskRun: TaskRun) => void>()
    set.add(listener)
    this.taskRunSubscribers.set(taskRunId, set)

    return () => {
      set.delete(listener)
      if (set.size === 0) {
        this.taskRunSubscribers.delete(taskRunId)
      }
    }
  }

  public createTaskRun(projectId: string, taskId: string, testBaseUrl: string, totalCount: number): TaskRun {
    return {
      id: createId("task_run"),
      projectId,
      taskId,
      status: "queued",
      testBaseUrl,
      totalCount,
      queuedCount: totalCount,
      runningCount: 0,
      passedCount: 0,
      failedCount: 0,
      skippedCount: 0,
      runIds: [],
      logs: ["任务已创建，等待执行。"],
      startedAt: now(),
    }
  }

  private createManagedTaskRunController(taskRun: TaskRun, projectId: string) {
    return this.tasks.create({
      kind: "task-run",
      id: taskRun.id,
      projectId,
      applyAction: (action) => {
        switch (action) {
          case "pause":
            return this.pauseTaskRun(taskRun.id)
          case "resume":
            return this.resumeTaskRun(taskRun.id)
          case "cancel":
            return this.cancelTaskRun(taskRun.id)
          default:
            return false
        }
      },
    })
  }

  private applyRunResult(taskRun: TaskRun, testCaseCode: string, status: string) {
    taskRun.runningCount = 0
    taskRun.currentRunId = undefined
    if (status === "passed") {
      taskRun.passedCount += 1
      taskRun.logs.push(`${testCaseCode} 执行成功。`)
      return
    }
    if (status === "cancelled") {
      taskRun.logs.push(`${testCaseCode} 已取消。`)
      return
    }
    taskRun.failedCount += 1
    taskRun.logs.push(`${testCaseCode} 执行失败。`)
  }

  private shouldContinueAfterFailure(item: Task["items"][number]): boolean {
    return item.onFailure === "continue"
  }

  private async executeTaskRunLoop(
    task: Task,
    taskRun: TaskRun,
    resolvedItems: Array<{ item: Task["items"][number]; testCase: ReturnType<BrowsewrightDatabase["getTestCase"]>; release?: import("../db/delivery.js").Release }>,
    taskController: ReturnType<TaskRunService["createManagedTaskRunController"]>,
    opts: {
      projectId: string
      taskId: string
      scheduleTriggerId?: string
      attemptNo?: number
      parentTaskRunId?: string
      effectiveTaskMode: TaskModeConfig
      scriptTimeoutMs?: number
      deadlineAt?: string
    },
    startIndex = 0,
  ) {
    void (async () => {
      if (taskRun.status !== "paused") {
        taskRun.status = "running"
        this.persistAndNotifyTaskRun(taskRun)
      }
      // 任务编排即显式执行链：用例自带前置一律跳过。
      // mainStopped=true 后跳过普通步骤（when !== "always"），但继续执行始终执行/清理步骤（when === "always"）。
      let chainState: TaskChainState | null = null
      let mainStopped = false
      let hasFailed = false
      try {
        for (let index = startIndex; index < resolvedItems.length; index += 1) {
          const { item, testCase, release } = resolvedItems[index]
          if (taskController.signal.aborted) break
          await taskController.waitIfPaused()

          const isAlways = item.when === "always"
          if (mainStopped && !isAlways) {
            taskRun.skippedCount += 1
            taskRun.queuedCount = Math.max(0, taskRun.queuedCount - 1)
            taskRun.logs.push(`跳过第 ${index + 1} 项（${testCase?.caseCode ?? item.caseId}）：前置步骤已失败中止。`)
            this.persistAndNotifyTaskRun(taskRun)
            continue
          }

          if (!testCase) {
            taskRun.skippedCount += 1
            taskRun.queuedCount = Math.max(0, taskRun.queuedCount - 1)
            taskRun.logs.push(`跳过第 ${index + 1} 项：引用的用例不存在。`)
            this.persistAndNotifyTaskRun(taskRun)
            chainState = null
            continue
          }

          if (!testCase.latestScriptId) {
            taskRun.queuedCount = Math.max(0, taskRun.queuedCount - 1)
            taskRun.failedCount += 1
            hasFailed = true
            taskRun.logs.push(`${testCase.caseCode} 执行失败：用例缺少可执行脚本。`)
            this.persistAndNotifyTaskRun(taskRun)
            chainState = null
            if (!isAlways && !this.shouldContinueAfterFailure(item)) {
              mainStopped = true
              taskRun.logs.push(`快速失败：${testCase.caseCode} 缺少可执行脚本，将跳过后续普通步骤（仍会执行始终执行/清理步骤）。`)
              this.persistAndNotifyTaskRun(taskRun)
            }
            continue
          }

          const wantsContinue = index > 0 && item.continueSession === true && !mainStopped
          if (item.continueSession === true && index > 0 && !chainState && !mainStopped) {
            taskRun.logs.push(`${testCase.caseCode} 配置了续用上一个用例的会话，但上游会话状态不可用，将以全新会话执行。`)
          }
          const activeChain = wantsContinue ? chainState : null
          const nextWantsContinue = !mainStopped && resolvedItems[index + 1]?.item.continueSession === true

          const run = await this.runService.startRun({
            projectId: opts.projectId,
            testCaseId: testCase.id,
            scriptId: testCase.latestScriptId,
            authProfileId: item.authProfileId,
            url: item.url,
            taskRunId: taskRun.id,
            batchOrder: index + 1,
            scriptTimeoutMs: opts.scriptTimeoutMs,
            skipPreconditions: true,
            stealthOverride: item.stealth,
            artifactPolicy: task.artifactPolicy,
            deadlineWaitUntil: opts.effectiveTaskMode.kind === "deadline" ? opts.deadlineAt : undefined,
            chain: {
              initialStorageStateJson: activeChain?.storageStateJson,
              initialLandingUrl: activeChain?.landingUrl,
              initialRuntimeOutputs: activeChain?.runtimeOutputs,
              captureChainState: nextWantsContinue,
            },
          }, release)
          taskRun.runIds.push(run.id)
          taskRun.currentRunId = run.id
          taskRun.queuedCount = Math.max(0, taskRun.totalCount - taskRun.runIds.length - taskRun.skippedCount)
          taskRun.runningCount = 1
          taskRun.logs.push(
            `开始执行 ${testCase.caseCode}${isAlways && mainStopped ? "（始终执行/清理）" : activeChain ? "（续用上一个用例的会话）" : ""}。`,
          )
          this.persistAndNotifyTaskRun(taskRun)

          const finishedRun = await this.runService.getRunStateService().waitForRunCompletion(run.id)
          this.applyRunResult(taskRun, testCase.caseCode, finishedRun.status)
          this.persistAndNotifyTaskRun(taskRun)

          if (finishedRun.status === "passed") {
            const captured = this.runService.consumeChainState(run.id)
            chainState = mainStopped
              ? null
              : {
                  storageStateJson: captured?.storageStateJson,
                  landingUrl: captured?.landingUrl,
                  runtimeOutputs: finishedRun.runtimeOutputs ?? [],
                }
          } else {
            chainState = null
            this.runService.consumeChainState(run.id)
            if (!taskController.signal.aborted && finishedRun.status === "failed") {
              hasFailed = true
              if (this.shouldContinueAfterFailure(item) || isAlways) {
                taskRun.logs.push(`${testCase.caseCode} ${isAlways ? "（清理步骤）失败" : "配置为失败后继续"}，继续执行后续步骤。`)
                this.persistAndNotifyTaskRun(taskRun)
              } else {
                mainStopped = true
                taskRun.logs.push(`快速失败：${testCase.caseCode} 执行失败，跳过后续普通步骤（仍会执行始终执行/清理步骤）。`)
                this.persistAndNotifyTaskRun(taskRun)
              }
            }
          }
        }

        if (taskController.signal.aborted) {
          taskRun.status = "cancelled"
          taskRun.logs.push("任务已取消。")
        } else {
          taskRun.status = hasFailed || taskRun.failedCount > 0 ? "failed" : "passed"
        }
      } catch (error) {
        taskRun.status = taskController.signal.aborted ? "cancelled" : "failed"
        taskRun.logs.push(`任务执行异常: ${(error as Error).message}`)
      } finally {
        taskRun.finishedAt = now()
        taskRun.currentRunId = undefined
        taskRun.runningCount = 0
        const isPollingMidAttempt = opts.effectiveTaskMode.kind === "polling" && !!opts.parentTaskRunId
        if (!isPollingMidAttempt) {
          this.db.updateTaskLastRun({
            taskId: task.id,
            lastRunId: taskRun.id,
            lastStatus: taskRun.status,
            lastRunAt: taskRun.finishedAt,
          })
        }
        this.persistAndNotifyTaskRun(taskRun)
        this.tasks.unregister(taskRun.id)
      }
    })()
  }

  private resolveTaskDisplayUrl(task: Task, projectId: string): string {
    const firstItem = task.items[0]
    if (firstItem?.url?.trim()) return firstItem.url.trim()
    const firstCase = firstItem ? this.db.getTestCase(firstItem.caseId) : undefined
    const effectiveAuthId = firstItem?.authProfileId === null ? undefined : (firstItem?.authProfileId ?? firstCase?.authProfileId)
    const authProfile = effectiveAuthId ? this.db.getAuthProfile(effectiveAuthId) : undefined
    const authOverridden = firstItem?.authProfileId !== undefined && firstItem?.authProfileId !== firstCase?.authProfileId
    if (authOverridden && authProfile?.url?.trim()) return authProfile.url.trim()
    if (firstCase?.url?.trim()) return firstCase.url.trim()
    if (authProfile?.url?.trim()) return authProfile.url.trim()
    return this.db.getProject(projectId)?.testBaseUrl?.trim() || ""
  }

  public pauseTaskRun(taskRunId: string): boolean {
    const ctrl = this.tasks.get(taskRunId)
    if (!ctrl || ctrl.kind !== "task-run") return false
    if (!ctrl.pause()) return false
    const taskRun = this.db.getTaskRun(taskRunId)
    if (taskRun) {
      taskRun.status = "paused"
      this.persistAndNotifyTaskRun(taskRun)
    }
    return true
  }

  public resumeTaskRun(taskRunId: string): boolean {
    const ctrl = this.tasks.get(taskRunId)
    if (!ctrl || ctrl.kind !== "task-run") return false
    if (!ctrl.resume()) return false
    const taskRun = this.db.getTaskRun(taskRunId)
    if (taskRun) {
      taskRun.status = "running"
      this.persistAndNotifyTaskRun(taskRun)
    }
    return true
  }

  public cancelTaskRun(taskRunId: string): boolean {
    const ctrl = this.tasks.get(taskRunId)
    if (!ctrl || ctrl.kind !== "task-run") return false
    const taskRun = this.db.getTaskRun(taskRunId)
    if (taskRun) {
      taskRun.status = "cancelling"
      this.persistAndNotifyTaskRun(taskRun)
    }
    const childRun = taskRun?.currentRunId
    if (childRun) {
      this.cancelRunCallback?.(childRun) ?? this.runService.cancelRun(childRun)
    }
    return ctrl.cancel("Task run cancelled by user.")
  }

  public async waitForTaskRunCompletion(taskRunId: string): Promise<TaskRun> {
    for (;;) {
      const taskRun = this.db.getTaskRun(taskRunId)
      if (!taskRun) {
        throw new Error("Task run not found")
      }
      if (
        taskRun.status === "passed" ||
        taskRun.status === "failed" ||
        taskRun.status === "cancelled" ||
        taskRun.status === "interrupted"
      ) {
        return taskRun
      }
      await new Promise((resolve) => setTimeout(resolve, 500))
    }
  }

  private readonly frozenItems = new WeakMap<Task, ReturnType<TaskRunService["resolveItems"]>>()
  private resolveItems(task: Task) {
    return task.items.map((item) => {
      const current = this.db.getTestCase(item.caseId)
      if (current && current.projectId !== task.projectId) throw Error("Case is outside this workspace")
      const release = this.db.delivery.current(item.caseId)
      const testCase = current && this.db.delivery.live(current, release)
      return { item, testCase, release }
    })
  }

  public async startTaskRun(request: StartTaskRunRequest): Promise<TaskRun> {
    const task = this.db.getTask(request.taskId)
    if (!task || task.projectId !== request.projectId) {
      throw new Error("Task not found")
    }

    const effectiveTaskMode: TaskModeConfig = request.taskMode ?? task.executionMode ?? { kind: "oneshot" }
    log.info("task_run.started", {
      projectId: request.projectId,
      taskId: request.taskId,
      mode: describeTaskMode(effectiveTaskMode),
      scheduleTriggerId: request.scheduleTriggerId ?? null,
      parentTaskRunId: request.parentTaskRunId ?? null,
      attemptNo: request.attemptNo ?? 1,
    })

    if (effectiveTaskMode.kind === "polling" && !request.parentTaskRunId) {
      const firstAttempt = await this.runTaskRunOnce(task, {
        projectId: request.projectId,
        taskId: request.taskId,
        scheduleTriggerId: request.scheduleTriggerId,
        attemptNo: request.attemptNo ?? 1,
        parentTaskRunId: undefined,
        effectiveTaskMode,
        scriptTimeoutMs: effectiveTaskMode.attemptTimeoutMs,
      })
      log.info("task_run.polling_chain_started", {
        taskRunId: firstAttempt.id,
        projectId: firstAttempt.projectId,
        taskId: firstAttempt.taskId,
        maxAttempts: effectiveTaskMode.maxAttempts,
        intervalMs: effectiveTaskMode.intervalMs,
        stopOn: effectiveTaskMode.stopOn ?? "success",
      })
      void this.driveTaskPollingChain(firstAttempt, effectiveTaskMode, task, request)
      return firstAttempt
    }

    return this.runTaskRunOnce(task, {
      projectId: request.projectId,
      taskId: request.taskId,
      scheduleTriggerId: request.scheduleTriggerId,
      attemptNo: request.attemptNo,
      parentTaskRunId: request.parentTaskRunId,
      effectiveTaskMode,
      deadlineAt: request.deadlineAt,
      scriptTimeoutMs: this.computeScriptTimeoutMsForMode(effectiveTaskMode, request.deadlineAt),
    })
  }

  private computeScriptTimeoutMsForMode(mode: TaskModeConfig, deadlineAt?: string): number | undefined {
    if (mode.kind === "deadline") {
      const targetMs = deadlineAt ? Date.parse(deadlineAt) : NaN
      if (Number.isFinite(targetMs)) {
        const remaining = Math.max(0, targetMs - Date.now())
        return remaining + DEFAULT_DEADLINE_POST_WINDOW_MS
      }
      return undefined
    }
    if (mode.kind === "polling") {
      return mode.attemptTimeoutMs
    }
    return undefined
  }

  private async driveTaskPollingChain(
    firstAttempt: TaskRun,
    mode: TaskModeConfig,
    task: Task,
    request: StartTaskRunRequest,
  ) {
    if (mode.kind !== "polling") return
    const maxAttempts = Math.max(1, mode.maxAttempts)
    const intervalMs = Math.max(0, mode.intervalMs)
    const stopOn = mode.stopOn ?? "success"
    let previous = firstAttempt
    let attemptNo = previous.attemptNo ?? 1

    while (attemptNo < maxAttempts) {
      const finished = await this.waitForTaskRunCompletion(previous.id)
      if (finished.status === "cancelled" || finished.status === "interrupted") return
      if (stopOn === "success" && finished.status === "passed") return
      attemptNo += 1
      if (intervalMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, intervalMs))
      }
      const next = await this.runTaskRunOnce(task, {
        projectId: request.projectId,
        taskId: request.taskId,
        scheduleTriggerId: request.scheduleTriggerId,
        attemptNo,
        parentTaskRunId: previous.id,
        effectiveTaskMode: mode,
        scriptTimeoutMs: mode.attemptTimeoutMs,
      }).catch((err) => {
        log.warn("task_run.polling_attempt_failed", {
          parentTaskRunId: previous.id,
          projectId: previous.projectId,
          taskId: previous.taskId,
          attemptNo,
          error: err,
        })
        return undefined
      })
      if (!next) return
      previous = next
    }
  }

  private async runTaskRunOnce(
    task: Task,
    opts: {
      projectId: string
      taskId: string
      scheduleTriggerId?: string
      attemptNo?: number
      parentTaskRunId?: string
      effectiveTaskMode: TaskModeConfig
      scriptTimeoutMs?: number
      deadlineAt?: string
    },
  ): Promise<TaskRun> {
    const resolvedItems = this.frozenItems.get(task) ?? this.resolveItems(task)
    this.frozenItems.set(task, resolvedItems)

    const displayUrl = this.resolveTaskDisplayUrl(task, opts.projectId)
    const taskRun = this.createTaskRun(opts.projectId, opts.taskId, displayUrl, resolvedItems.length)
    taskRun.scheduleTriggerId = opts.scheduleTriggerId
    taskRun.attemptNo = opts.attemptNo
    taskRun.parentTaskRunId = opts.parentTaskRunId
    taskRun.effectiveTaskMode = opts.effectiveTaskMode
    taskRun.logs.push("任务执行链：跳过用例自带前置；普通步骤失败默认中止主链，标为始终执行（always）的清理步骤仍会执行。")
    if (opts.attemptNo && opts.attemptNo > 1) {
      taskRun.logs.push(`polling · 第 ${opts.attemptNo} 轮（上一轮: ${opts.parentTaskRunId ?? "?"}）。`)
    }
    if (opts.effectiveTaskMode.kind === "deadline") {
      taskRun.logs.push(
        opts.deadlineAt
          ? `deadline · 已提前启动并完成浏览器/登录/首页预热，将自动卡到目标时刻 ${opts.deadlineAt} 再执行脚本正文。`
          : `deadline · 手动立即执行（无触发器目标时刻），按普通预热执行、不卡点。`,
      )
    }

    if (resolvedItems.length === 0) {
      taskRun.status = "failed"
      taskRun.finishedAt = now()
      taskRun.logs.push("该任务没有编排任何测试用例。")
      this.persistAndNotifyTaskRun(taskRun)
      return taskRun
    }

    this.persistAndNotifyTaskRun(taskRun)

    const taskController = this.createManagedTaskRunController(taskRun, opts.projectId)
    this.executeTaskRunLoop(task, taskRun, resolvedItems, taskController, opts)

    return taskRun
  }
}
