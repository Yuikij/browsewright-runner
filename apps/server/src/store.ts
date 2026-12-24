import { mkdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { isShellEnabled } from "@browsewright/runner"
import { BrowsewrightDatabase } from "./db.js"
import { buildOutboxItems } from "./outbox.js"
import { appOrigin, createId, dataDir, now, removeArtifactDirs, resolvePersistentProfileDir } from "./services/common.js"
import { SuiteService } from "./services/suite.service.js"
import { TaskService } from "./services/task.service.js"
import { VisionService } from "./services/vision.service.js"
import { ProjectService } from "./services/project.service.js"
import { RunService } from "./services/run.service.js"
import { RunStateService } from "./services/run-state.service.js"
import { TaskRunService } from "./services/task-run.service.js"
import { TaskCollectionService } from "./services/task-collection.service.js"
import { TaskLinkService } from "./services/task-link.service.js"
import { RecorderService } from "./services/recorder.service.js"
import { AuthLoginSandboxService } from "./services/auth-login-sandbox.service.js"
import { captureStorageStateFromCdp } from "./services/cdp-import.js"
import { PlaywrightBridgeService, type PlaywrightBridgeInput } from "./services/playwright-bridge.service.js"
import { OAuthService } from "./services/oauth.service.js"
import { BrowserMcpService } from "./services/browser-mcp.service.js"
import { SchedulerService } from "./services/scheduler.service.js"
import { AutomationService } from "./services/automation.service.js"
import { TaskControlRegistry } from "./services/task-control.js"
import { getSessionToken, type AuthUser } from "./auth.js"
import { CURRENT_SCHEMA_VERSION } from "./db/migrations.js"
import { log } from "./log.js"
import type { FastifyRequest } from "fastify"

import {
  type CapabilitiesConfig,
  type DataColumnType,
  type ExecutionRun,
  type RecorderInteractionRequest,
  type RecorderSession,
  type ScriptArtifact,
  type StartAuthLoginSandboxRequest,
  type StartRecorderSessionRequest,
  type StartRunRequest,
  type StartTaskRunRequest,
  type StopRecorderSessionRequest,
  type RunTaskCollectionRequest,
  type TaskRun,
  type UpsertAutomationRequest,
  type UpsertAuthProfileRequest,
  type UpsertModuleRequest,
  type UpsertProjectRequest,
  type UpsertScheduleTriggerRequest,
  type UpsertTaskCollectionRequest,
  type UpsertTaskCollectionRowsRequest,
  type UpsertTaskRequest,
  type UpsertTestCaseRequest,
  type TestCase,
} from "@browsewright/shared"

class PersistentStore {
  private readonly db = new BrowsewrightDatabase(dataDir, appOrigin)
  private readonly startedAt = now()
  private schedulerStartedAt?: string

  private readonly tasks = new TaskControlRegistry()
  private readonly suiteService = new SuiteService(this.db)
  private readonly taskService = new TaskService(this.db)
  private readonly visionService = new VisionService(this.db)
  private readonly projectService = new ProjectService(this.db, this.suiteService)
  private readonly runStateService = new RunStateService(this.db)
  private readonly runService = new RunService(this.db, this.suiteService, this.visionService, this.tasks, this.runStateService)
  private readonly taskRunService = new TaskRunService(this.db, this.tasks, this.runService)
  private readonly taskCollectionService = new TaskCollectionService(this.db, this.taskRunService)
  private readonly taskLinkService = new TaskLinkService(this.db, this.taskRunService)
  private readonly recorderService = new RecorderService(
    this.db,
    (req) => this.runService.startVerification(req),
    this.tasks,
  )
  private readonly authLoginSandboxService = new AuthLoginSandboxService(this.db)
  private readonly playwrightBridge = new PlaywrightBridgeService(this.db)
  public readonly oauth = new OAuthService(this.db.getRawDb())
  public readonly browserMcp = new BrowserMcpService(this.db)
  private readonly schedulerService = new SchedulerService(this.db, this.runService, this.taskRunService)
  private readonly automationService = new AutomationService(
    this.db,
    this.projectService,
    this.taskService,
    this.runService,
    this.runStateService,
    this.taskRunService,
    this.schedulerService,
    (testCaseId, input) => this.saveScriptVersion(testCaseId, input),
  )

  constructor() {
    this.taskRunService.cancelRunCallback = (runId) => this.cancelRun(runId)
    this.runService.beforeLaunchBrowser = async ({ authProfileId, userDataDir }) => {
      if (authProfileId) {
        await this.playwrightBridge.releaseForAuthProfile(authProfileId)
        await this.browserMcp.releaseForAuthProfile(authProfileId)
      }
      if (userDataDir) {
        await this.playwrightBridge.releaseByUserDataDir(userDataDir)
        await this.browserMcp.releaseByUserDataDir(userDataDir)
      }
    }
    this.browserMcp.beforeLaunchAuthProfile = async ({ authProfileId, userDataDir }) => {
      await this.playwrightBridge.releaseForAuthProfile(authProfileId)
      await this.playwrightBridge.releaseByUserDataDir(userDataDir)
    }
    this.reapStaleTasks()
    this.scheduleTemporaryRunCleanup()
    this.schedulerService.start()
    this.schedulerStartedAt = now()
  }

  private scheduleTemporaryRunCleanup() {
    const intervalMs = 30 * 60 * 1000
    const maxAgeMs = 24 * 60 * 60 * 1000
    const cleanup = () => {
      const cutoff = Date.now() - maxAgeMs
      for (const run of this.db.listAllRuns()) {
        if (run.kind !== "temporary") continue
        if (this.tasks.has(run.id)) continue
        const isTerminal = run.status === "passed" || run.status === "failed" || run.status === "cancelled" || run.status === "interrupted"
        if (!isTerminal) continue
        const ts = run.finishedAt ? Date.parse(run.finishedAt) : Date.parse(run.startedAt)
        if (Number.isFinite(ts) && ts < cutoff) {
          try {
            this.db.deleteRun(run.id)
            void removeArtifactDirs([run.id])
          } catch (err) {
            log.warn("store.temp_run_cleanup.failed", { runId: run.id, error: err })
          }
        }
      }
    }
    cleanup()
    setInterval(cleanup, intervalMs).unref?.()
  }

  private reapStaleTasks() {
    const reason = "进程重启导致中断"
    for (const run of this.db.listAllRuns()) {
      if (!this.tasks.has(run.id) && (run.status === "running" || run.status === "paused" || run.status === "cancelling" || run.status === "awaiting_human" || run.status === "queued")) {
        run.status = "interrupted"
        run.finishedAt = run.finishedAt || now()
        run.pendingHumanHandoff = undefined
        run.logs.push(`[${new Date().toLocaleTimeString()}] ${reason}`)
        this.db.upsertRun(run)
      }
    }
    for (const taskRun of this.db.listAllTaskRuns()) {
      if (!this.tasks.has(taskRun.id) && (taskRun.status === "running" || taskRun.status === "paused" || taskRun.status === "cancelling" || taskRun.status === "queued")) {
        taskRun.status = "interrupted"
        taskRun.finishedAt = taskRun.finishedAt || now()
        taskRun.logs.push(`[${new Date().toLocaleTimeString()}] ${reason}`)
        this.db.upsertTaskRun(taskRun)
      }
    }
  }

  private isActiveRunStatus(status: string) {
    return status === "running" || status === "paused" || status === "cancelling" || status === "awaiting_human" || status === "queued"
  }

  private isActiveTaskRunStatus(status: string) {
    return status === "running" || status === "paused" || status === "cancelling" || status === "queued"
  }

  getCapabilitiesConfig(): CapabilitiesConfig {
    return this.visionService.getPublicConfig()
  }

  saveCapabilitiesConfig(config: CapabilitiesConfig): CapabilitiesConfig {
    return this.visionService.saveConfig(config.vision)
  }

  testVision() {
    return this.visionService.testVision()
  }

  getReadinessSnapshot() {
    const vision = this.visionService.getPublicConfig().vision
    return {
      ready: Boolean(this.schedulerStartedAt),
      runnerVersion: "0.12.0-local.2",
      localOcrConfigured: this.visionService.isLocalOcrConfigured(),
      visionProvider: vision.provider,
      shellEnabled: isShellEnabled(),
      startedAt: this.startedAt,
      schedulerStartedAt: this.schedulerStartedAt,
      schemaVersion: CURRENT_SCHEMA_VERSION,
    }
  }

  getMetricsSnapshot() {
    const readiness = this.getReadinessSnapshot()
    const runs = this.db.listAllRuns()
    const taskRuns = this.db.listAllTaskRuns()
    const activeRecorders = this.recorderService.listActiveRecorderSessions().length

    return {
      ready: readiness.ready ? 1 : 0,
      schemaVersion: CURRENT_SCHEMA_VERSION,
      uptimeSeconds: Math.floor((Date.now() - Date.parse(this.startedAt)) / 1000),
      projectsTotal: this.db.listProjects().length,
      activeRuns: runs.filter((item) => this.isActiveRunStatus(item.status)).length,
      activeTaskRuns: taskRuns.filter((item) => this.isActiveTaskRunStatus(item.status)).length,
      activeRecorders,
    }
  }

  // -- Project Service Delegation --
  get delivery() { return this.db.delivery }
  automationOverview(projectId: string) { return this.db.automationOverview(projectId) }
  getAutomation(projectId: string, id: string) { return this.automationService.getAutomation(projectId, id) }
  saveAutomation(projectId: string, input: UpsertAutomationRequest) { return this.automationService.saveAutomation(projectId, input) }
  deleteAutomation(projectId: string, id: string) { return this.automationService.deleteAutomation(projectId, id) }
  runAutomation(
    projectId: string,
    id: string,
    opts?: { params?: Record<string, unknown>; url?: string; authProfileId?: string | null; wait?: boolean; timeoutMs?: number },
  ) {
    return this.automationService.runAutomation(projectId, id, opts)
  }
  createScheduleForAutomation(
    projectId: string,
    automationId: string,
    input: { name?: string; kind: "at" | "cron"; atTime?: string; cronExpr?: string; enabled?: boolean },
  ) {
    return this.automationService.createScheduleForAutomation(projectId, automationId, input)
  }
  listUnifiedRuns(
    projectId: string,
    opts?: { automationId?: string; runType?: "step" | "workflow"; status?: string; topLevelOnly?: boolean; limit?: number; offset?: number },
  ) {
    return this.db.listUnifiedRuns(projectId, opts)
  }
  getUnifiedRunWithChildren(runId: string) { return this.db.getUnifiedRunWithChildren(runId) }
  hasTaskInProject(id: string, projectId: string) { return this.db.getTask(id)?.projectId === projectId }
  createExample(english: boolean) { return this.db.createExample(english) }
  async listProjects() { return this.db.listProjects() }
  async getProject(projectId: string) { return this.db.getProject(projectId) }
  async listAuthProfiles(projectId: string) { return this.db.listAuthProfiles(projectId) }
  async getAuthProfile(profileId: string) { return this.db.getAuthProfile(profileId) }
  async saveAuthProfile(input: UpsertAuthProfileRequest) { return this.projectService.saveAuthProfile(input) }
  async deleteAuthProfile(profileId: string) { return this.db.deleteAuthProfile(profileId) }

  async setAuthProfilePostLoginUrl(profileId: string, overrideUrl: string | null) {
    const profile = this.db.getAuthProfile(profileId)
    if (!profile) throw Object.assign(new Error("Auth profile not found"), { statusCode: 404 })
    const trimmed = overrideUrl?.trim()
    return this.db.setAuthProfilePostLoginUrlOverride(profileId, trimmed ? trimmed : null)
  }

  async importAuthProfileState(
    profileId: string,
    input: { projectId: string; storageStateJson: string; url?: string; postLoginUrl?: string },
  ) {
    const profile = this.db.getAuthProfile(profileId)
    if (!profile) throw Object.assign(new Error("Auth profile not found"), { statusCode: 404 })
    if (profile.projectId !== input.projectId) {
      throw Object.assign(new Error("登录态配置不属于该项目，请刷新页面后重试。"), { statusCode: 403 })
    }

    let parsed: { cookies?: unknown[]; origins?: unknown[] }
    try {
      parsed = JSON.parse(input.storageStateJson)
    } catch {
      throw Object.assign(new Error("storageStateJson 不是合法的 JSON。"), { statusCode: 400 })
    }
    if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.cookies)) {
      throw Object.assign(new Error("storageState 缺少 cookies 数组：请确认导出的是 Playwright 兼容格式。"), { statusCode: 400 })
    }
    if (parsed.cookies.length === 0 && (!Array.isArray(parsed.origins) || parsed.origins.length === 0)) {
      throw Object.assign(new Error("storageState 为空（没有任何 cookie / localStorage），请在已登录的页面重新采集。"), { statusCode: 400 })
    }

    const postLoginUrl = input.postLoginUrl?.trim()
    const saved = this.db.upsertAuthProfileState(
      profileId,
      input.storageStateJson,
      postLoginUrl ? postLoginUrl : null,
      input.url?.trim() || postLoginUrl || undefined,
    )
    if (profile.usePersistentProfile !== false) {
      await this.playwrightBridge.releaseForAuthProfile(profileId)
      const profileDir = resolvePersistentProfileDir(profileId)
      await mkdir(profileDir, { recursive: true })
      await writeFile(join(profileDir, ".reseed-storage-state"), now(), "utf8").catch(() => undefined)
    }
    return saved
  }

  async importAuthProfileStateFromCdp(
    profileId: string,
    input: { projectId: string; cdpUrl?: string; domains?: string[]; url?: string; postLoginUrl?: string },
  ) {
    const profile = this.db.getAuthProfile(profileId)
    if (!profile) throw Object.assign(new Error("Auth profile not found"), { statusCode: 404 })
    if (profile.projectId !== input.projectId) {
      throw Object.assign(new Error("登录态配置不属于该项目，请刷新页面后重试。"), { statusCode: 403 })
    }
    const project = this.db.getProject(input.projectId)
    const targetUrl =
      input.url?.trim() ||
      profile.url?.trim() ||
      profile.postLoginUrl?.trim() ||
      project?.testBaseUrl?.trim() ||
      ""
    if (!targetUrl && (!input.domains || input.domains.length === 0)) {
      throw Object.assign(new Error("无法确定要采集的域名：请先给该登录态配置 URL，或传入 domains/url。"), {
        statusCode: 400,
      })
    }
    const captured = await captureStorageStateFromCdp({
      cdpUrl: input.cdpUrl?.trim() || "http://127.0.0.1:9222",
      targetUrl: targetUrl || `https://${input.domains![0]}`,
      domains: input.domains,
    })
    const updated = await this.importAuthProfileState(profileId, {
      projectId: input.projectId,
      storageStateJson: captured.storageStateJson,
      url: input.url?.trim() || undefined,
      postLoginUrl: input.postLoginUrl ?? captured.postLoginUrl,
    })
    return {
      profile: updated,
      cookieCount: captured.cookieCount,
      originCount: captured.originCount,
      domains: captured.domains,
      postLoginUrl: updated.postLoginUrlOverride ?? updated.postLoginUrlAuto ?? updated.url,
    }
  }

  async startRefreshAuthProfileState(profileId: string) {
    const profile = this.db.getAuthProfile(profileId)
    if (!profile) throw Object.assign(new Error("Auth profile not found"), { statusCode: 404 })
    if (!profile.sourceCaseId) {
      throw Object.assign(new Error(`登录态「${profile.name}」未配置登录脚本，请直接使用 Chrome (CDP) 或手动登录采集。`), {
        statusCode: 400,
      })
    }
    const run = await this.runService.runSourceCaseForAuth(profile.id)
    return { runId: run.id, testBaseUrl: run.testBaseUrl }
  }

  // -- DataTable --
  async listDataTables(projectId: string) { return this.db.listDataTables(projectId) }
  async getDataTable(tableId: string) {
    const table = this.db.getDataTable(tableId)
    if (!table) throw new Error("数据表不存在")
    return table
  }
  async createDataTable(input: { projectId: string; name: string; description?: string }) {
    return this.db.createDataTable(input)
  }
  async updateDataTable(tableId: string, patch: { name?: string; description?: string }) {
    return this.db.updateDataTable(tableId, patch)
  }
  async deleteDataTable(tableId: string) { return this.db.deleteDataTable(tableId) }
  async addDataTableColumn(tableId: string, input: { name: string; type: DataColumnType }) {
    return this.db.addDataTableColumn(tableId, input)
  }
  async updateDataTableColumn(columnId: string, patch: { name?: string; type?: DataColumnType }) {
    return this.db.updateDataTableColumn(columnId, patch)
  }
  async deleteDataTableColumn(columnId: string) { return this.db.deleteDataTableColumn(columnId) }
  async listDataTableRows(tableId: string, options?: { limit?: number; offset?: number }) {
    return this.db.listDataTableRows(tableId, options)
  }
  async insertDataTableRow(tableId: string, data: Record<string, unknown>) {
    return this.db.insertDataTableRow(tableId, data)
  }
  async updateDataTableRow(rowId: string, data: Record<string, unknown>) {
    return this.db.updateDataTableRow(rowId, data)
  }
  async deleteDataTableRow(rowId: string) { return this.db.deleteDataTableRow(rowId) }

  async saveProject(input: UpsertProjectRequest) { return this.projectService.saveProject(input) }
  async deleteProject(projectId: string) { return this.projectService.deleteProject(projectId) }
  async clearRuns(projectId: string) { return this.projectService.clearRuns(projectId) }
  async getTestCase(testCaseId: string) { return this.db.getTestCase(testCaseId) }
  async saveTestCase(input: UpsertTestCaseRequest) { return this.projectService.saveTestCase(input) }
  async deleteTestCase(testCaseId: string) { return this.projectService.deleteTestCase(testCaseId) }

  // -- Case API --
  async updateTestCaseContract(testCaseId: string, contract: TestCase["contract"] | null) {
    if (!this.db.getTestCase(testCaseId)) throw new Error("用例不存在或已被删除。")
    return this.db.updateTestCaseContract(testCaseId, contract)
  }
  async setTestCaseApiEnabled(testCaseId: string, enabled: boolean) {
    const testCase = this.db.getTestCase(testCaseId)
    if (!testCase) throw new Error("用例不存在或已被删除。")
    if (enabled && !testCase.contract) throw new Error("请先定义 API 契约（contract）再开启 API。")
    return this.db.setTestCaseApiEnabled(testCaseId, enabled)
  }
  async setTestCaseApiIntended(testCaseId: string, intended: boolean) {
    const testCase = this.db.getTestCase(testCaseId)
    if (!testCase) throw new Error("用例不存在或已被删除。")
    return this.db.setTestCaseApiIntended(testCaseId, intended)
  }
  async invokeCase(input: { testCaseId: string; params?: Record<string, unknown>; url?: string; authProfileId?: string | null; retry?: { actor: string; key: string } }) {
    return this.runService.invokeCase(input)
  }

  async saveScriptVersion(testCaseId: string, input: { code: string; baseScriptId?: string; prompt?: string }): Promise<ScriptArtifact> {
    const testCase = this.db.getTestCase(testCaseId)
    if (!testCase) throw new Error("Test case not found")
    const versions = this.db.listScriptsForTestCase(testCaseId)
    const maxVersion = versions.reduce((max, item) => Math.max(max, item.version), 0)
    const script: ScriptArtifact = {
      id: createId("script"),
      testCaseId,
      version: maxVersion + 1,
      source: "manual",
      provider: "manual",
      prompt: input.prompt?.trim() || "Manual script update",
      code: input.code,
      createdAt: now(),
    }
    this.db.insertScript(script)
    return script
  }

  async listModules(projectId: string) { return this.projectService.listModules(projectId) }
  async saveModule(input: UpsertModuleRequest) { return this.projectService.saveModule(input) }
  async deleteModule(moduleId: string) { return this.projectService.deleteModule(moduleId) }
  async getDashboard(projectId?: string) {
    const activeProjectId = projectId ?? this.db.listProjects()[0]?.id
    const recorderSessions = activeProjectId ? this.recorderService.listRecorderSessions(activeProjectId) : []
    return this.projectService.getDashboard(projectId, recorderSessions)
  }

  // -- DB Delegation (Direct) --
  async listTestCases(projectId: string) { return this.db.listTestCases(projectId) }
  async listAllTestCases() { return this.db.listAllTestCases() }
  async listRuns(projectId: string) { return this.db.listRuns(projectId) }
  getOutbox(limit = 60, projectId?: string) {
    return buildOutboxItems(projectId ? this.db.listRuns(projectId) : this.db.listAllRuns(), limit)
  }
  async listTaskRuns(projectId: string) { return this.db.listTaskRuns(projectId) }
  async getTaskRun(taskRunId: string) { return this.db.getTaskRun(taskRunId) }
  async listRecorderSessions(projectId: string) { return this.recorderService.listRecorderSessions(projectId) }
  async getRecorderSession(sessionId: string) { return this.recorderService.getRecorderSession(sessionId) }
  async listScriptsForTestCase(testCaseId: string) { return this.db.listScriptsForTestCase(testCaseId) }
  async getScript(scriptId: string) { return this.db.getScript(scriptId) }
  async deleteScript(scriptId: string) { return this.db.deleteScript(scriptId) }

  // -- Task Service --
  async listTasks(projectId: string) { return this.taskService.listTasks(projectId) }
  async getTask(taskId: string) { return this.taskService.getTask(taskId) }
  async saveTask(input: UpsertTaskRequest) { return this.taskService.saveTask(input) }
  async deleteTask(taskId: string) { return this.taskService.deleteTask(taskId) }
  async listTaskRunsForTask(taskId: string) { return this.taskService.listTaskRunsForTask(taskId) }

  resolveUserBySessionToken(token: string | undefined): AuthUser | null {
    return this.db.resolveUserBySessionToken(token)
  }

  login(username: string, password: string) {
    return this.db.login(username, password)
  }

  logout(request: FastifyRequest) {
    this.db.logoutToken(getSessionToken(request))
  }

  // -- Recorder Service --
  async startRecorderSession(request: StartRecorderSessionRequest) { return this.recorderService.startRecorderSession(request) }
  async applyRecorderInteraction(sessionId: string, interaction: RecorderInteractionRequest) { return this.recorderService.applyRecorderInteraction(sessionId, interaction) }
  async stopRecorderSession(sessionId: string, options: StopRecorderSessionRequest) { return this.recorderService.stopRecorderSession(sessionId, options) }
  subscribeRecorder(sessionId: string, listener: (session: RecorderSession) => void) { return this.recorderService.subscribeRecorder(sessionId, listener) }

  // -- Playwright Bridge (thin in-memory MCP probe) --
  runPlaywrightBridge(projectId: string, input: PlaywrightBridgeInput) {
    return this.playwrightBridge.execute(projectId, input)
  }
  closePlaywrightBridge() {
    return this.playwrightBridge.closeAll()
  }

  // -- Auth Login Sandbox Service --
  async startAuthLoginSandbox(request: StartAuthLoginSandboxRequest) {
    if (request.authProfileId) {
      await this.playwrightBridge.releaseForAuthProfile(request.authProfileId)
    }
    return this.authLoginSandboxService.start(request)
  }
  async interactAuthLoginSandbox(sessionId: string, interaction: RecorderInteractionRequest) { return this.authLoginSandboxService.interact(sessionId, interaction) }
  async saveAuthLoginSandbox(sessionId: string) { return this.authLoginSandboxService.save(sessionId) }
  async cancelAuthLoginSandbox(sessionId: string) { return this.authLoginSandboxService.cancel(sessionId) }
  getAuthLoginSandbox(sessionId: string) { return this.authLoginSandboxService.getSession(sessionId) }
  subscribeAuthLoginSandboxLiveViewport(sessionId: string, listener: (chunk: Uint8Array) => void) { return this.authLoginSandboxService.subscribeLiveViewport(sessionId, listener) }

  // -- Run Service --
  async startVerification(request: StartRunRequest) { return this.runService.startVerification(request) }
  async startRun(request: StartRunRequest) { return this.runService.startRun(request) }
  async startTaskRun(request: StartTaskRunRequest) { return this.taskRunService.startTaskRun(request) }
  subscribeTaskRun(taskRunId: string, listener: (taskRun: TaskRun) => void) { return this.taskRunService.subscribeTaskRun(taskRunId, listener) }
  async getRun(runId: string) { return this.runStateService.getRun(runId) }
  buildRepairPrompt(testCase: TestCase, run: ExecutionRun, originalPrompt: string) { return this.runService.buildRepairPrompt(testCase, run, originalPrompt) }
  async submitRunHumanInput(runId: string, handoffId: string, value: string) { return this.runStateService.submitRunHumanInput(runId, handoffId, value) }
  subscribe(runId: string, listener: (run: ExecutionRun) => void) { return this.runStateService.subscribe(runId, listener) }
  subscribeLiveViewport(runId: string, listener: (chunk: Uint8Array) => void) { return this.runStateService.subscribeLiveViewport(runId, listener) }
  pauseRun(runId: string) { return this.runService.pauseRun(runId) }
  resumeRun(runId: string) { return this.runService.resumeRun(runId) }
  cancelRun(runId: string) { return this.runService.cancelRun(runId) }

  async deleteRun(runId: string): Promise<"deleted" | "not_found" | "active"> {
    const run = this.db.getRun(runId)
    if (!run) return "not_found"
    if (this.isRunActive(run)) return "active"
    this.db.deleteRun(runId)
    await removeArtifactDirs([runId])
    return "deleted"
  }

  async deleteRunArtifacts(runId: string): Promise<ExecutionRun | "not_found" | "active"> {
    const run = this.db.getRun(runId)
    if (!run) return "not_found"
    if (this.isRunActive(run)) return "active"
    await removeArtifactDirs([runId])
    const cleaned: ExecutionRun = {
      ...run,
      artifacts: [],
      currentViewport: "",
      liveViewport: undefined,
      steps: run.steps.map((step) => ({ ...step, screenshotUrl: undefined })),
    }
    this.db.upsertRun(cleaned)
    this.runStateService.notifyRun(cleaned)
    return cleaned
  }

  private isRunActive(run: ExecutionRun) {
    if (this.tasks.has(run.id)) return true
    return run.status === "queued" || run.status === "running" || run.status === "paused" || run.status === "cancelling" || run.status === "awaiting_human"
  }

  pauseTaskRun(taskRunId: string) { return this.taskRunService.pauseTaskRun(taskRunId) }
  resumeTaskRun(taskRunId: string) { return this.taskRunService.resumeTaskRun(taskRunId) }
  cancelTaskRun(taskRunId: string) { return this.taskRunService.cancelTaskRun(taskRunId) }

  pauseRecorder(sessionId: string) { return this.recorderService.pauseRecorder(sessionId) }
  resumeRecorder(sessionId: string) { return this.recorderService.resumeRecorder(sessionId) }
  async cancelRecorder(sessionId: string) { return this.recorderService.cancelRecorder(sessionId) }

  getActiveTasksForProject(projectId: string) {
    const runs = this.db.listActiveRunsForProject(projectId)
    const taskRuns = this.db.listActiveTaskRunsForProject(projectId)
    const recorderSessions = this.recorderService.listActiveRecorderSessions(projectId)
    const summaries = [
      ...runs.map((r) => ({ kind: "run" as const, id: r.id, projectId: r.projectId, testCaseId: r.testCaseId, status: r.status, startedAt: r.startedAt })),
      ...taskRuns.map((s) => ({ kind: "task-run" as const, id: s.id, projectId: s.projectId, taskId: s.taskId, status: s.status, startedAt: s.startedAt })),
      ...recorderSessions.map((r) => ({ kind: "recorder" as const, id: r.id, projectId: r.projectId, testCaseId: r.testCaseId, status: r.status, startedAt: r.startedAt })),
    ]
    return { runs, taskRuns, recorderSessions, summaries }
  }

  // -- ScheduleTrigger --
  listScheduleTriggers(projectId: string) { return this.db.listScheduleTriggers(projectId) }
  listScheduleTriggersForTask(taskId: string) { return this.db.listScheduleTriggersForTask(taskId) }
  saveScheduleTrigger(input: UpsertScheduleTriggerRequest) { return this.schedulerService.upsert(input) }
  deleteScheduleTrigger(id: string) { return this.schedulerService.delete(id) }
  setScheduleTriggerEnabled(id: string, enabled: boolean) { return this.schedulerService.setEnabled(id, enabled) }
  fireScheduleTriggerNow(id: string) { return this.schedulerService.fireNow(id) }

  // -- TaskCollections --
  listTaskCollections(projectId: string) { return this.taskCollectionService.listCollections(projectId) }
  getTaskCollectionDetail(projectId: string, collectionId: string) { return this.taskCollectionService.getCollectionDetail(projectId, collectionId) }
  saveTaskCollection(projectId: string, input: UpsertTaskCollectionRequest) { return this.taskCollectionService.saveCollection(projectId, input) }
  deleteTaskCollection(projectId: string, collectionId: string) { return this.taskCollectionService.deleteCollection(projectId, collectionId) }
  upsertTaskCollectionRows(projectId: string, collectionId: string, input: UpsertTaskCollectionRowsRequest) { return this.taskCollectionService.upsertRows(projectId, collectionId, input) }
  deleteTaskCollectionRow(projectId: string, collectionId: string, rowId: string) { return this.taskCollectionService.deleteRow(projectId, collectionId, rowId) }
  reorderTaskCollectionRows(projectId: string, collectionId: string, rowIds: string[]) { return this.taskCollectionService.reorderRows(projectId, collectionId, rowIds) }
  runTaskCollection(projectId: string, collectionId: string, input?: RunTaskCollectionRequest) { return this.taskCollectionService.runCollection(projectId, collectionId, input) }
  stopTaskCollectionRun(projectId: string, collectionId: string) { return this.taskCollectionService.stopCollectionRun(projectId, collectionId) }

  // -- TaskLinks --
  createTaskLink(taskId: string, opts?: { projectId?: string; label?: string }) { return this.taskLinkService.createLink(taskId, opts) }
  getTaskLinkDetail(linkId: string, projectId?: string) { return this.taskLinkService.getLinkDetail(linkId, projectId) }
  openTaskLink(linkId: string) { return this.taskLinkService.openLink(linkId) }
  rerunTaskLink(linkId: string) { return this.taskLinkService.rerunLink(linkId) }

  // -- Browser MCP --
  stopBrowserMcp() { return this.browserMcp.stop() }
}

export const store = new PersistentStore()
