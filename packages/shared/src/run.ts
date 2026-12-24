import type { Identifier } from "./core.js"
import type { TaskModeConfig, TaskRunStatus } from "./task.js"

export type HumanHandoffReason = "captcha" | "otp" | "manual_confirmation" | "custom"
export type RunPhase = "preconditions" | "target" | "archive"
export type ExecutionStepKind = "orchestration" | "precondition_case" | "target" | "archive" | "business_step"
export type RunStatus =
  | "idle"
  | "queued"
  | "running"
  | "paused"
  | "cancelling"
  | "cancelled"
  | "interrupted"
  | "awaiting_human"
  | "passed"
  | "failed"
export type ExecutionStepStatus = "queued" | "running" | "passed" | "failed"
export type ExecutionRunKind = "execution" | "verification" | "temporary"
export type LiveViewportStatus = "connecting" | "live" | "ended" | "unavailable"
export type VerificationStatus = "idle" | "queued" | "running" | "passed" | "failed"

export interface HumanHandoffRequest {
  id: Identifier
  kind: "text_input"
  reason: HumanHandoffReason
  instruction: string
  inputLabel?: string
  placeholder?: string
  confirmText?: string
  imageUrl?: string
  scope?: "precondition" | "target"
  suiteId?: Identifier
  testCaseId?: Identifier
  createdAt: string
}

export interface ExecutionStep {
  navigation?:import("./automation.js").NavigationEvidence
  id: Identifier
  title: string
  kind?: ExecutionStepKind
  status: ExecutionStepStatus
  startedAt: string
  finishedAt?: string
  screenshotUrl?: string
  log: string
  /** Shell transcripts share the existing persisted step and live run events. */
  shellCommands?: ShellCommandTrace[]
}

export interface ShellCommandTrace {
  id: string
  command: string
  target: string
  cwd?: string
  startedAt: string
  finishedAt?: string
  durationMs?: number
  exitCode?: number | null
  stdout: string
  stderr: string
  error?: string
}

export interface RunArtifact {
  kind: "trace" | "video" | "screenshot" | "report"
  name: string
  url: string
  primary?: boolean
  merged?: boolean
}

export interface LiveViewportState {
  mode: "ws-jpeg-stream"
  url: string
  status: LiveViewportStatus
  mimeType: "image/jpeg"
  width?: number
  height?: number
}

export interface RuntimeOutput {
  id: Identifier
  runId: Identifier
  testCaseId?: Identifier
  caseCode?: string
  caseName?: string
  description: string
  value: unknown
  meta?: Record<string, unknown>
  createdAt: string
  /** 「产出收件箱」展示用字段：脚本通过 outputs.add 的 meta 传入，运行时提升到这里。 */
  category?: string
  attention?: boolean
  title?: string
  summary?: string
}

/** 「产出收件箱」聚合项：跨 run 把 runtimeOutputs 摊平成可分类、可快速查看的卡片。 */
export interface OutboxItem {
  id: Identifier
  runId: Identifier
  createdAt: string
  category: string
  attention: boolean
  title: string
  summary?: string
  source?: string
  /** 当前交付项关联的报告。旧记录仅在报告唯一时自动关联。 */
  reportUrl?: string
  /** run 最终截图，用于「看截图」。 */
  screenshotUrl?: string
}

export interface ExecutionRun {
  id: Identifier
  projectId: Identifier
  testCaseId: Identifier
  scriptId: Identifier
  kind: ExecutionRunKind
  taskRunId?: Identifier
  batchOrder?: number
  status: RunStatus
  startedAt: string
  finishedAt?: string
  currentViewport: string
  liveViewport?: LiveViewportState
  pendingHumanHandoff?: HumanHandoffRequest
  logs: string[]
  steps: ExecutionStep[]
  artifacts: RunArtifact[]
  testBaseUrl: string
  orchestrationPhase?: RunPhase
  currentPreconditionCaseId?: Identifier
  completedPreconditionCaseIds?: Identifier[]
  preconditionSummary?: string[]
  runtimeOutputs?: RuntimeOutput[]
  /**
   * API 调用的结构化响应体：目标脚本通过 `result.set()` 写入，
   * 按用例 contract 的 response schema 校验后由 API 网关返回给调用方。
   * 仅在以 API 方式调用用例时产生（区别于 `runtimeOutputs` 的链路传递 + UI 展示）。
   */
  apiResult?: Record<string, unknown>
}

/** 任务的一次执行记录（取代原 TestSuiteRun）。每个任务可查看自己的执行历史。 */
export interface TaskRun {
  id: Identifier
  projectId: Identifier
  taskId: Identifier
  status: TaskRunStatus
  /** 任务级默认 URL（展示用）；每个子 run 按各自 TaskItem 的 authProfileId / url 解析。 */
  testBaseUrl: string
  totalCount: number
  queuedCount: number
  runningCount: number
  passedCount: number
  failedCount: number
  skippedCount: number
  runIds: Identifier[]
  currentRunId?: Identifier
  logs: string[]
  startedAt: string
  finishedAt?: string
  /** 触发该 taskRun 的 ScheduleTrigger id（手动启动则为空）。 */
  scheduleTriggerId?: Identifier
  /** polling 链中本次 attempt 的序号（1 起；oneshot/deadline 为 undefined）。 */
  attemptNo?: number
  /** polling 链中指向上一轮 attempt 的 taskRun id；首轮为空。 */
  parentTaskRunId?: Identifier
  /** 实际生效的执行模式（如 polling/deadline 的具体参数），便于前端展示与排错。 */
  effectiveTaskMode?: TaskModeConfig
}
