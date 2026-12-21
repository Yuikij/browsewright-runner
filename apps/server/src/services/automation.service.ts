import type {
  AutomationDetail,
  ScheduleTrigger,
  TaskRun,
  UpsertAutomationRequest,
  UpsertScheduleTriggerRequest,
} from "@browsewright/shared"
import type { BrowsewrightDatabase } from "../db.js"
import { fail } from "../db/delivery.js"
import { appOrigin } from "./common.js"
import { diagnose } from "./diagnosis.js"
import type { ProjectService } from "./project.service.js"
import type { RunService } from "./run.service.js"
import type { RunStateService } from "./run-state.service.js"
import type { SchedulerService } from "./scheduler.service.js"
import type { TaskRunService } from "./task-run.service.js"
import type { TaskService } from "./task.service.js"

const TASK_RUN_TERMINAL = new Set<TaskRun["status"]>(["passed", "failed", "cancelled", "interrupted"])

export class AutomationService {
  constructor(
    private readonly db: BrowsewrightDatabase,
    private readonly projectService: ProjectService,
    private readonly taskService: TaskService,
    private readonly runService: RunService,
    private readonly runStateService: RunStateService,
    private readonly taskRunService: TaskRunService,
    private readonly schedulerService: SchedulerService,
    private readonly saveScriptVersionFn: (
      testCaseId: string,
      input: { code: string; baseScriptId?: string; prompt?: string },
    ) => Promise<{ id: string }>,
  ) {}

  private findWrapperTasksForCase(projectId: string, caseId: string) {
    return this.db
      .listTasks(projectId)
      .filter((task) => task.items.length === 1 && task.items[0].caseId === caseId)
  }

  private getSchedulesForCase(projectId: string, caseId: string): ScheduleTrigger[] {
    const taskIds = new Set(this.findWrapperTasksForCase(projectId, caseId).map((t) => t.id))
    if (taskIds.size === 0) return []
    return this.db.listScheduleTriggers(projectId).filter((s) => taskIds.has(s.taskId))
  }

  public getAutomation(projectId: string, id: string): AutomationDetail | undefined {
    const task = this.db.getTask(id)
    if (task && task.projectId === projectId) {
      const schedules = this.db.listScheduleTriggersForTask(task.id)
      const latest = this.db.listTaskRunsForTask(task.id)[0]
      return {
        id: task.id,
        projectId,
        kind: "workflow",
        name: task.name,
        description: task.description,
        steps: task.items,
        executionMode: task.executionMode,
        artifactPolicy: task.artifactPolicy,
        shareUrl: `${appOrigin.replace(/\/+$/, "")}/t/${encodeURIComponent(task.id)}`,
        schedules,
        latestRun: latest
          ? {
              id: latest.id,
              runType: "workflow",
              status: latest.status,
              startedAt: latest.startedAt,
              finishedAt: latest.finishedAt,
            }
          : undefined,
        createdAt: task.createdAt,
        updatedAt: task.updatedAt,
      }
    }

    const tc = this.db.getTestCase(id)
    if (!tc || tc.projectId !== projectId) return undefined
    const latestScript = tc.latestScriptId ? this.db.getScript(tc.latestScriptId) : undefined
    const releaseInfo = this.db.delivery.versions(projectId, tc.id)
    const latestRun = this.db.listUnifiedRuns(projectId, {
      automationId: tc.id,
      runType: "step",
      topLevelOnly: true,
      limit: 1,
    })[0]
    return {
      id: tc.id,
      projectId,
      kind: "script",
      name: tc.caseCode,
      description: tc.purpose || undefined,
      latestScriptId: tc.latestScriptId,
      code: latestScript?.code,
      contract: tc.contract,
      apiIntended: tc.apiIntended,
      apiEnabled: tc.apiEnabled,
      url: tc.url,
      needsStealth: tc.needsStealth,
      authProfileId: tc.authProfileId,
      releases: releaseInfo.versions as AutomationDetail["releases"],
      verifiedRunId: releaseInfo.verified,
      schedules: this.getSchedulesForCase(projectId, tc.id),
      latestRun: latestRun
        ? {
            id: latestRun.id,
            runType: "step",
            status: latestRun.status,
            startedAt: latestRun.startedAt,
            finishedAt: latestRun.finishedAt,
          }
        : undefined,
      createdAt: tc.createdAt,
      updatedAt: tc.updatedAt,
    }
  }

  public async saveAutomation(projectId: string, input: UpsertAutomationRequest): Promise<AutomationDetail> {
    if (!this.db.getProject(projectId)) fail(404, "Project not found")
    const name = input.name?.trim()
    if (!name) fail(400, "Automation name is required")

    if (input.kind === "workflow") {
      const task = this.taskService.saveTask({
        id: input.id,
        projectId,
        name,
        description: input.description,
        items: input.steps ?? [],
        executionMode: input.executionMode,
        artifactPolicy: input.artifactPolicy,
      })
      if (!task) fail(500, "Failed to save workflow automation")
      return this.getAutomation(projectId, task.id)!
    }

    const existing = input.id ? this.db.getTestCase(input.id) : undefined
    if (input.id && existing && existing.projectId !== projectId) {
      fail(404, "Automation not found")
    }
    const url = input.url === null ? undefined : (input.url !== undefined ? (input.url.trim() || undefined) : existing?.url)
    const needsStealth = input.needsStealth !== undefined ? input.needsStealth : existing?.needsStealth
    const authProfileId = input.authProfileId === null ? undefined : (input.authProfileId ?? existing?.authProfileId)
    const tc = await this.projectService.saveTestCase({
      id: existing?.id ?? input.id,
      projectId,
      caseCode: name,
      moduleName: existing?.moduleName,
      moduleId: existing?.moduleId,
      purpose: input.description !== undefined ? input.description : (existing?.purpose || name),
      dependencyCaseIds: existing?.dependencyCaseIds ?? [],
      authProfileId,
      url,
      needsStealth,
      steps: existing?.steps?.length ? existing.steps : ["run"],
      expectedResult: existing?.expectedResult || "ok",
      testType: existing?.testType ?? "functional",
      bugId: existing?.bugId,
      note: existing?.note,
      aiScript: existing?.aiScript,
      apiIntended: input.apiEnabled || input.contract ? true : existing?.apiIntended,
    })
    if (!tc) fail(500, "Failed to save script automation")

    if (input.code !== undefined) {
      if (!input.code.trim()) fail(400, "Script code cannot be empty")
      await this.saveScriptVersionFn(tc.id, {
        code: input.code,
        prompt: "Saved via automation API",
      })
    }

    if (input.contract !== undefined) {
      this.db.updateTestCaseContract(tc.id, {
        ...input.contract,
        updatedAt: new Date().toISOString(),
      })
    }

    if (input.apiEnabled !== undefined) {
      const latest = this.db.getTestCase(tc.id)
      if (input.apiEnabled && !latest?.contract) {
        fail(400, "Define a contract before enabling API exposure")
      }
      this.db.setTestCaseApiEnabled(tc.id, input.apiEnabled)
    }

    return this.getAutomation(projectId, tc.id)!
  }

  public async deleteAutomation(projectId: string, id: string): Promise<boolean> {
    const task = this.db.getTask(id)
    if (task && task.projectId === projectId) {
      this.taskService.deleteTask(id)
      return true
    }
    const tc = this.db.getTestCase(id)
    if (tc && tc.projectId === projectId) {
      await this.projectService.deleteTestCase(id)
      return true
    }
    fail(404, "Automation not found")
  }

  private async waitForTaskRun(taskRunId: string, timeoutMs: number): Promise<TaskRun> {
    const current = this.db.getTaskRun(taskRunId)
    if (current && TASK_RUN_TERMINAL.has(current.status)) return current
    return new Promise<TaskRun>((resolve) => {
      let settled = false
      const finish = (value: TaskRun) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        unsub()
        resolve(value)
      }
      const unsub = this.taskRunService.subscribeTaskRun(taskRunId, (next) => {
        if (TASK_RUN_TERMINAL.has(next.status)) finish(next)
      })
      const timer = setTimeout(() => {
        finish(this.db.getTaskRun(taskRunId) ?? current!)
      }, timeoutMs)
    })
  }

  public async runAutomation(
    projectId: string,
    id: string,
    opts: {
      params?: Record<string, unknown>
      url?: string
      authProfileId?: string | null
      wait?: boolean
      timeoutMs?: number
    } = {},
  ) {
    const wait = opts.wait !== false
    const timeoutMs = Math.min(Math.max(1000, opts.timeoutMs ?? 90_000), 180_000)

    const task = this.db.getTask(id)
    if (task && task.projectId === projectId) {
      const started = await this.taskRunService.startTaskRun({ projectId, taskId: task.id })
      if (!wait) {
        return {
          runId: started.id,
          kind: "workflow" as const,
          status: started.status,
          passedCount: started.passedCount,
          failedCount: started.failedCount,
          skippedCount: started.skippedCount,
          childRunIds: started.runIds,
        }
      }
      const done = await this.waitForTaskRun(started.id, timeoutMs)
      const childDiagnoses = []
      for (const childId of done.runIds) {
        const child = this.db.getRun(childId)
        if (child && child.status === "failed") {
          childDiagnoses.push({ runId: child.id, caseId: child.testCaseId, diagnosis: await diagnose(child) })
        }
      }
      return {
        runId: done.id,
        kind: "workflow" as const,
        status: done.status,
        passedCount: done.passedCount,
        failedCount: done.failedCount,
        skippedCount: done.skippedCount,
        childRunIds: done.runIds,
        diagnosis: childDiagnoses.length ? childDiagnoses : undefined,
      }
    }

    const tc = this.db.getTestCase(id)
    if (!tc || tc.projectId !== projectId) fail(404, "Automation not found")

    if (opts.params !== undefined || (tc.apiEnabled && tc.contract)) {
      const res = await this.runService.invokeCase({
        testCaseId: tc.id,
        params: opts.params,
        url: opts.url,
        authProfileId: opts.authProfileId,
      })
      const runRecord = res.runId ? this.db.getRun(res.runId) : undefined
      return {
        runId: res.runId,
        kind: "script" as const,
        status: res.ok ? "passed" : res.status,
        apiResult: res.result,
        errors: res.errors,
        diagnosis: runRecord && runRecord.status === "failed" ? await diagnose(runRecord) : undefined,
      }
    }

    if (!tc.latestScriptId) fail(400, "Script automation has no runnable script version")
    const started = await this.runService.startRun({
      projectId,
      testCaseId: tc.id,
      scriptId: tc.latestScriptId,
      url: opts.url,
      authProfileId: opts.authProfileId,
    })
    if (!wait) {
      return { runId: started.id, kind: "script" as const, status: started.status }
    }
    const done = await Promise.race([
      this.runStateService.waitForRunCompletion(started.id),
      new Promise<ReturnType<BrowsewrightDatabase["getRun"]>>((resolve) =>
        setTimeout(() => resolve(this.db.getRun(started.id)), timeoutMs),
      ),
    ])
    const finalRun = done ?? started
    return {
      runId: finalRun.id,
      kind: "script" as const,
      status: finalRun.status,
      apiResult: finalRun.apiResult,
      runtimeOutputs: finalRun.runtimeOutputs,
      artifacts: finalRun.artifacts,
      diagnosis: finalRun.status === "failed" ? await diagnose(finalRun) : undefined,
    }
  }

  public createScheduleForAutomation(
    projectId: string,
    automationId: string,
    input: { name?: string; kind: "at" | "cron"; atTime?: string; cronExpr?: string; enabled?: boolean },
  ): ScheduleTrigger {
    let taskId: string
    const task = this.db.getTask(automationId)
    if (task && task.projectId === projectId) {
      taskId = task.id
    } else {
      const tc = this.db.getTestCase(automationId)
      if (!tc || tc.projectId !== projectId) fail(404, "Automation not found")
      const existingWrapper = this.findWrapperTasksForCase(projectId, tc.id)[0]
      if (existingWrapper) {
        taskId = existingWrapper.id
      } else {
        const created = this.taskService.saveTask({
          projectId,
          name: tc.caseCode,
          items: [{ caseId: tc.id }],
        })
        if (!created) fail(500, "Failed to create schedule target workflow")
        taskId = created.id
      }
    }
    const req: UpsertScheduleTriggerRequest = {
      projectId,
      taskId,
      name: input.name,
      kind: input.kind,
      atTime: input.atTime,
      cronExpr: input.cronExpr,
      enabled: input.enabled,
    }
    return this.schedulerService.upsert(req)
  }
}
