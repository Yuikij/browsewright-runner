import type { CaseContract } from "./contract.js"
import type { RunArtifact, RunStatus, RuntimeOutput, ExecutionStep } from "./run.js"
import type { ScheduleTrigger, TaskArtifactPolicy, TaskItem, TaskModeConfig, TaskRunStatus } from "./task.js"

/** Public overview. No script bodies, endpoint URLs, secrets, logs or output values. */
export interface AutomationOverview {
  projectId: string
  timeZone: string
  automations: AutomationSummary[]
}

export interface AutomationSummary {
  id: string
  source: "task" | "case"
  name: string
  caseIds: string[]
  latest?: { id: string; status: RunStatus; startedAt: string; consecutiveFailures: number }
  needsAttention: boolean
  schedules: ScheduleTrigger[]
  issues: { planId: string; target: string; state: string }[]
  releases: { caseId: string; revision: number }[]
}

export interface NavigationEvidence {
  status: number
  challenge: boolean
}
export interface FailureDiagnosis {
  reason:
    | "missing_login_script"
    | "login"
    | "site_verification"
    | "http_error"
    | "locator"
    | "assertion"
    | "network"
    | "ocr"
    | "waiting"
    | "interrupted"
    | "unknown"
  action: "check_login" | "check_case" | "open_run" | "review_result"
  httpStatus?: number
  via?: "navigation" | "trace"
}
export interface DiagnosticStep {
  runId: string
  caseId: string
  diagnosis?: FailureDiagnosis
}

export type AutomationKind = "script" | "workflow"
export type AutomationStep = TaskItem

export interface AutomationDetail {
  id: string
  projectId: string
  kind: AutomationKind
  name: string
  description?: string
  /** For kind="script": latest script source code and execution defaults. */
  latestScriptId?: string
  code?: string
  contract?: CaseContract
  apiIntended?: boolean
  apiEnabled?: boolean
  url?: string
  needsStealth?: boolean
  authProfileId?: string
  releases?: { revision: number; runId: string; scriptId?: string; sourceRevision?: number | null; createdAt: string }[]
  verifiedRunId?: string | null
  /** For kind="workflow": ordered steps and execution mode. */
  steps?: AutomationStep[]
  executionMode?: TaskModeConfig
  artifactPolicy?: TaskArtifactPolicy
  /** Standalone fullscreen runnable/result page URL (workflow only). */
  shareUrl?: string
  /** Associated schedules and latest top-level run summary. */
  schedules: ScheduleTrigger[]
  latestRun?: {
    id: string
    runType: "step" | "workflow"
    status: RunStatus | TaskRunStatus
    startedAt: string
    finishedAt?: string
  }
  createdAt?: string
  updatedAt?: string
}

export interface UpsertAutomationRequest {
  id?: string
  kind: AutomationKind
  name: string
  description?: string
  /** Script fields (kind="script") */
  code?: string
  url?: string | null
  needsStealth?: boolean
  authProfileId?: string | null
  contract?: CaseContract
  apiEnabled?: boolean
  /** Workflow fields (kind="workflow") */
  steps?: AutomationStep[]
  executionMode?: TaskModeConfig
  artifactPolicy?: TaskArtifactPolicy
}

export interface UnifiedRunSummary {
  taskId?: string
  totalCount: number
  queuedCount: number
  runningCount: number
  passedCount: number
  failedCount: number
  skippedCount: number
  runIds: string[]
  currentRunId?: string
  scheduleTriggerId?: string
  attemptNo?: number
  parentTaskRunId?: string
  effectiveTaskMode?: TaskModeConfig
}

export interface UnifiedRun {
  id: string
  projectId: string
  runType: "step" | "workflow"
  parentRunId?: string
  automationId: string
  testCaseId?: string
  scriptId?: string
  status: RunStatus | TaskRunStatus
  startedAt: string
  finishedAt?: string
  testBaseUrl: string
  logs: string[]
  steps?: ExecutionStep[]
  artifacts?: RunArtifact[]
  runtimeOutputs?: RuntimeOutput[]
  apiResult?: Record<string, unknown>
  summary?: UnifiedRunSummary
}
