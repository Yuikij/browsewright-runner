import type { AuthLoginSandboxSession, AuthProfile, AuthProfileState } from "./auth-profile.js"
import type { ScriptArtifact, TestCase, TestCaseType } from "./case.js"
import type { CaseContract } from "./contract.js"
import type { Identifier } from "./core.js"
import type { Module, Project, TargetUrl } from "./project.js"
import type { RecorderInteractionType, RecorderSession } from "./recorder.js"
import type { ExecutionRun, ExecutionRunKind, TaskRun } from "./run.js"
import type {
  ScheduleTrigger,
  ScheduleTriggerKind,
  Task,
  TaskItem,
  TaskKind,
  TaskModeConfig,
} from "./task.js"

export interface CreateScriptVersionRequest {
  code: string
  baseScriptId?: Identifier
  prompt?: string
}

export interface CreateScriptVersionResponse {
  script: ScriptArtifact
}

export interface StartRunRequest {
  projectId: Identifier
  testCaseId: Identifier
  scriptId: Identifier
  /** 目标 URL（必须为项目下 TargetUrl 的 id）；省略则使用项目主域名。 */
  targetUrlId?: Identifier
  kind?: ExecutionRunKind
  taskRunId?: Identifier
  batchOrder?: number
}

export interface StartRunResponse {
  run: ExecutionRun
}

export interface StartVerificationRequest {
  projectId: Identifier
  testCaseId: Identifier
  scriptId: Identifier
  /** 目标 URL（必须为项目下 TargetUrl 的 id）；省略则使用项目主域名。 */
  targetUrlId?: Identifier
}

export interface StartVerificationResponse {
  run: ExecutionRun
}

export interface StartTaskRunRequest {
  projectId: Identifier
  taskId: Identifier
  /** 本次启动的执行模式覆盖（不写则沿用 task.executionMode）。 */
  taskMode?: TaskModeConfig
  /** 用于内部串联 polling 链 / Trigger 触发的元数据，外部接口可忽略。 */
  scheduleTriggerId?: Identifier
  attemptNo?: number
  parentTaskRunId?: Identifier
  /**
   * deadline 模式的目标时刻（ISO）。由调度器在触发时按触发器时间计算后注入：任务会被提前启动预热，
   * runner 在目标脚本正文前 `schedule.waitUntil(deadlineAt)` 卡点执行。缺省（如手动立即执行）表示无目标时刻、立即执行不卡点。
   */
  deadlineAt?: string
}

export interface StartTaskRunResponse {
  taskRun: TaskRun
}

export interface StartRecorderSessionRequest {
  projectId: Identifier
  testCaseId: Identifier
  /** 目标 URL（必须为项目下 TargetUrl 的 id）；省略则使用项目主域名。 */
  targetUrlId?: Identifier
}

export interface RecorderInteractionRequest {
  type: RecorderInteractionType
  url?: string
  x?: number
  y?: number
  value?: string
  key?: string
  deltaY?: number
  selector?: string
  role?: string
  label?: string
  text?: string
  placeholder?: string
}

export interface StopRecorderSessionRequest {
  saveAsScript?: boolean
  runAfterSave?: boolean
}

export interface StopRecorderSessionResponse {
  session: RecorderSession
  script?: ScriptArtifact
  run?: ExecutionRun
}

export interface StartAuthLoginSandboxRequest {
  projectId: Identifier
  authProfileId: Identifier
  /** 目标 URL（必须为项目下 TargetUrl 的 id）；省略则使用项目主域名。 */
  targetUrlId?: Identifier
}

export interface SaveAuthLoginSandboxResponse {
  session: AuthLoginSandboxSession
  state: AuthProfileState
}

export interface UpsertProjectRequest {
  id?: Identifier
  name: string
  description: string
  testBaseUrl: string
  version: string
}

export interface UpsertTargetUrlRequest {
  id?: Identifier
  projectId: Identifier
  label: string
  url: string
  needsStealth?: boolean
}

export interface UpsertModuleRequest {
  id?: Identifier
  projectId: Identifier
  name: string
  description: string
}

export interface UpsertTestCaseRequest {
  id?: Identifier
  projectId: Identifier
  caseCode: string
  moduleName?: string
  moduleId?: Identifier
  purpose?: string
  dependencyCaseIds: Identifier[]
  authProfileId?: Identifier
  defaultTargetUrlId?: Identifier
  steps: string[]
  expectedResult: string
  testType: TestCaseType
  bugId?: string
  note?: string
  aiScript?: string
  contract?: CaseContract
  apiIntended?: boolean
  apiEnabled?: boolean
}

/** 调用某个已开启 API 的用例。 */
export interface InvokeCaseRequest {
  /** 外部调用方传入的入参（按 contract.params 校验）。 */
  params?: Record<string, unknown>
  /** 目标 URL（项目下 TargetUrl 的 id）；省略则用用例默认 / 项目主域名。 */
  targetUrlId?: Identifier
}

export interface InvokeCaseResponse {
  ok: boolean
  /** 运行 id；入参校验失败（未进入浏览器）时为空。 */
  runId?: Identifier
  status: string
  /** 按 contract.response 校验后的结构化响应；失败时可能为空。 */
  result?: Record<string, unknown>
  /** 入参 / 出参校验错误或运行错误信息。 */
  errors?: string[]
}

export interface UpsertTaskRequest {
  id?: Identifier
  projectId: Identifier
  name: string
  description?: string
  items: TaskItem[]
  executionMode?: TaskModeConfig
}

export interface UpsertScheduleTriggerRequest {
  id?: Identifier
  projectId: Identifier
  taskId: Identifier
  name?: string
  kind: ScheduleTriggerKind
  atTime?: string
  cronExpr?: string
  enabled?: boolean
}

export interface UpsertAuthProfileRequest {
  id?: Identifier
  projectId: Identifier
  name: string
  description?: string
  sourceCaseId: Identifier
  validationScriptId?: Identifier
  /** 持久 profile 模式（默认开）。缺省视为开。 */
  usePersistentProfile?: boolean
  /** 前置登录态（多选）：手动登录沙盒启动时先注入这些 profile 的 storageState。 */
  prerequisiteAuthProfileIds?: Identifier[]
}

export interface RefreshAuthProfileStateRequest {
  /** 通过对应登录用例跑一次，将 storageState 写入 (profile, targetUrl) 的状态行。 */
  targetUrlId: Identifier
}

export interface RefreshAuthProfileStateResponse {
  runId: Identifier
  targetUrlId: Identifier
}

export interface UpdateAuthProfilePostLoginUrlRequest {
  /** 传 null 或 undefined 表示清除手动覆盖，回退到自动采集值。 */
  postLoginUrl: string | null
}

/**
 * 外部采集的登录态导入请求：把用户在「自己真浏览器」里采集到的 storageState
 * （cookies + localStorage，Playwright 兼容格式）直接写入 (profile, targetUrl) 行。
 * 用于强风控站点（如淘宝详情页）——这些站点对机房 IP / 沙盒环境会触发 punish，
 * 但对用户本机的住宅 IP + 真实指纹放行，因此在本机采集是最可靠的路径。
 */
export interface ImportAuthProfileStateRequest {
  projectId: Identifier
  /** 目标 URL 行；省略则落到项目主域名对应的行。 */
  targetUrlId?: Identifier
  /** Playwright storageState JSON 字符串（{ cookies, origins }）。 */
  storageStateJson: string
  /** 采集时浏览器停留的 URL，会写入 post_login_url_auto，便于后续回放落点。 */
  postLoginUrl?: string
}

export interface DashboardData {
  projects: Project[]
  modules: Module[]
  tasks: Task[]
  authProfiles: AuthProfile[]
  testCases: TestCase[]
  scripts: ScriptArtifact[]
  runs: ExecutionRun[]
  taskRuns: TaskRun[]
  recorderSessions: RecorderSession[]
  /** 项目 → URL 列表（每个项目对应若干 TargetUrl）。 */
  targetUrlsByProject?: Record<Identifier, TargetUrl[]>
  /** 项目 → ScheduleTrigger 列表。 */
  scheduleTriggersByProject?: Record<Identifier, ScheduleTrigger[]>
}

export interface ActiveTaskSummary {
  kind: TaskKind
  id: Identifier
  projectId: Identifier
  testCaseId?: Identifier
  taskId?: Identifier
  status: string
  startedAt: string
  pausedAt?: string
  label?: string
}

export interface ActiveTasksResponse {
  runs: ExecutionRun[]
  taskRuns: TaskRun[]
  recorderSessions: RecorderSession[]
  summaries: ActiveTaskSummary[]
}

export interface TaskControlResponse {
  kind: TaskKind
  id: Identifier
  status: string
}

export interface ConflictTaskResponse {
  conflict: true
  kind: TaskKind
  id: Identifier
  status: string
}

export interface ApiEnvelope<T> {
  data: T
}