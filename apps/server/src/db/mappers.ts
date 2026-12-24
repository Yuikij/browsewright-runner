import { statSync } from "node:fs"
import { join } from "node:path"
import type {
  AuthProfile,
  ExecutionRun,
  Module,
  Project,
  RunArtifact,
  ScheduleTrigger,
  ScriptArtifact,
  Task,
  TaskArtifactPolicy,
  TaskItem,
  TaskModeConfig,
  TaskRun,
  TestCase,
  UnifiedRun,
  UnifiedRunSummary,
} from "@browsewright/shared"
import { parseJson } from "./shared.js"
import { decryptStoredText } from "./secrets.js"
import { artifactsDir } from "../services/common.js"

const normalizeRunArtifacts = (runId: string, artifacts: RunArtifact[]): RunArtifact[] => {
  const videoIndices: number[] = []
  for (let i = 0; i < artifacts.length; i += 1) {
    if (artifacts[i].kind === "video") {
      videoIndices.push(i)
    }
  }
  if (videoIndices.length <= 1 || videoIndices.some((idx) => artifacts[idx].primary)) {
    return artifacts
  }

  const metas = videoIndices.map((idx) => {
    const item = artifacts[idx]
    let size = 0
    let mtimeMs = 0
    try {
      const s = statSync(join(artifactsDir, runId, item.name))
      size = s.size
      mtimeMs = s.mtimeMs
    } catch {
      size = 0
      mtimeMs = 0
    }
    return { item, size, mtimeMs }
  })
  metas.sort((a, b) => {
    if (a.size !== b.size) return b.size - a.size
    if (a.mtimeMs !== b.mtimeMs) return b.mtimeMs - a.mtimeMs
    return a.item.name.localeCompare(b.item.name)
  })

  const next = artifacts.slice()
  for (let i = 0; i < videoIndices.length; i += 1) {
    next[videoIndices[i]] = i === 0 ? { ...metas[i].item, primary: true } : metas[i].item
  }
  return next
}

export interface ProjectRow {
  id: string
  name: string
  description: string
  test_base_url: string
  version: string
  created_at: string
  updated_at: string
}

export interface ModuleRow {
  id: string
  project_id: string
  name: string
  description: string
  created_at: string
  updated_at: string
}

export interface TestCaseRow {
  id: string
  project_id: string
  case_code: string
  module_name: string | null
  module_id: string | null
  purpose: string
  dependency_case_ids: string | null
  steps: string
  expected_result: string
  test_type: TestCase["testType"]
  bug_id: string | null
  note: string | null
  ai_script: string | null
  contract: string | null
  api_intended: number | null
  api_enabled: number | null
  url: string | null
  needs_stealth: number | null
  latest_script_id: string | null
  last_verified_run_id: string | null
  last_verified_status: string | null
  last_verified_at: string | null
  auth_profile_id: string | null
  created_at: string | null
  updated_at: string | null
}

export interface AuthProfileRow {
  id: string
  project_id: string
  name: string
  description: string | null
  url: string | null
  needs_stealth: number | null
  source_case_id: string | null
  validation_script_id: string | null
  validation_script: string | null
  validation_script_generated_at: string | null
  storage_state_json: string | null
  last_refreshed_at: string | null
  post_login_url_auto: string | null
  post_login_url_override: string | null
  use_persistent_profile: number | null
  prerequisite_auth_profile_ids: string | null
  created_at: string
  updated_at: string
}

export interface TaskRow {
  id: string
  project_id: string
  name: string
  description: string | null
  items_json: string | null
  execution_mode: string | null
  artifact_policy: TaskArtifactPolicy | null
  last_run_id: string | null
  last_status: TaskRun["status"] | null
  last_run_at: string | null
  created_at: string
  updated_at: string
}

export interface ScheduleTriggerRow {
  id: string
  project_id: string
  task_id: string
  name: string
  kind: ScheduleTrigger["kind"]
  at_time: string | null
  cron_expr: string | null
  enabled: number
  last_fired_at: string | null
  next_fire_at: string | null
  created_at: string
  updated_at: string
}

export interface ScriptRow {
  id: string
  test_case_id: string
  version: number
  source: ScriptArtifact["source"]
  provider: ScriptArtifact["provider"]
  prompt: string
  code: string
  created_at: string
}

export interface RunRow {
  id: string
  project_id: string
  run_type: "step" | "workflow"
  parent_run_id: string | null
  automation_id: string | null
  test_case_id: string | null
  script_id: string | null
  kind: ExecutionRun["kind"] | null
  batch_order: number | null
  status: ExecutionRun["status"]
  started_at: string
  finished_at: string | null
  current_viewport: string
  live_viewport: string | null
  pending_human_handoff: string | null
  orchestration_phase: string | null
  current_precondition_case_id: string | null
  completed_precondition_case_ids: string | null
  precondition_summary: string | null
  runtime_outputs: string | null
  api_result: string | null
  summary_json: string | null
  logs: string
  steps: string
  artifacts: string
  test_base_url?: string
}

export const mapProject = (
  row: ProjectRow,
  counts: {
    totalCases: number
    totalScripts: number
    lastRunStatus: Project["summary"]["lastRunStatus"]
  },
): Project => ({
  id: row.id,
  name: row.name,
  description: row.description,
  testBaseUrl: row.test_base_url ?? "",
  version: row.version ?? "",
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  summary: counts,
})

export const mapModule = (row: ModuleRow): Module => ({
  id: row.id,
  projectId: row.project_id,
  name: row.name,
  description: row.description,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
})

export const mapTestCase = (row: TestCaseRow): TestCase => ({
  id: row.id,
  projectId: row.project_id,
  caseCode: row.case_code,
  moduleName: row.module_name ?? undefined,
  moduleId: row.module_id ?? undefined,
  purpose: row.purpose,
  dependencyCaseIds: parseJson(row.dependency_case_ids, [] as string[]),
  steps: parseJson(row.steps, [] as string[]),
  expectedResult: row.expected_result,
  testType: row.test_type,
  bugId: row.bug_id ?? undefined,
  note: row.note ?? undefined,
  aiScript: row.ai_script ?? undefined,
  contract: parseJson(row.contract, undefined as TestCase["contract"]),
  apiIntended: row.api_intended === 1,
  apiEnabled: row.api_enabled === 1,
  url: row.url?.trim() || undefined,
  needsStealth: row.needs_stealth === 1,
  latestScriptId: row.latest_script_id ?? undefined,
  lastVerifiedRunId: row.last_verified_run_id ?? undefined,
  lastVerifiedStatus: (row.last_verified_status as TestCase["lastVerifiedStatus"]) ?? undefined,
  lastVerifiedAt: row.last_verified_at ?? undefined,
  authProfileId: row.auth_profile_id ?? undefined,
  createdAt: row.created_at ?? undefined,
  updatedAt: row.updated_at ?? undefined,
})

export const mapAuthProfile = (row: AuthProfileRow): AuthProfile => {
  const url = row.url?.trim() ?? ""
  const postLoginUrlAuto = row.post_login_url_auto ?? undefined
  const postLoginUrlOverride = row.post_login_url_override ?? undefined
  return {
    id: row.id,
    projectId: row.project_id,
    name: row.name,
    description: row.description ?? undefined,
    url,
    needsStealth: row.needs_stealth === 1,
    sourceCaseId: row.source_case_id?.trim() || undefined,
    validationScriptId: row.validation_script_id ?? undefined,
    validationScript: row.validation_script ?? undefined,
    validationScriptGeneratedAt: row.validation_script_generated_at ?? undefined,
    storageStateJson: decryptStoredText(row.storage_state_json) ?? undefined,
    lastRefreshedAt: row.last_refreshed_at ?? undefined,
    postLoginUrlAuto,
    postLoginUrlOverride,
    postLoginUrl: postLoginUrlOverride ?? postLoginUrlAuto ?? (url || undefined),
    // 默认开：列为 NULL（老库迁移前）或 1 都视为开，仅显式 0 为关。
    usePersistentProfile: row.use_persistent_profile !== 0,
    prerequisiteAuthProfileIds: parseJson(row.prerequisite_auth_profile_ids, [] as string[]),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

export const mapTask = (row: TaskRow): Task => ({
  id: row.id,
  projectId: row.project_id,
  name: row.name ?? "",
  description: row.description ?? undefined,
  items: parseJson<TaskItem[]>(row.items_json, [] as TaskItem[]),
  executionMode: parseJson<TaskModeConfig | undefined>(row.execution_mode, undefined),
  artifactPolicy: row.artifact_policy ?? undefined,
  lastRunId: row.last_run_id ?? undefined,
  lastStatus: row.last_status ?? undefined,
  lastRunAt: row.last_run_at ?? undefined,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
})

export const mapScheduleTrigger = (row: ScheduleTriggerRow): ScheduleTrigger => ({
  id: row.id,
  projectId: row.project_id,
  taskId: row.task_id,
  name: row.name ?? "",
  kind: row.kind,
  atTime: row.at_time ?? undefined,
  cronExpr: row.cron_expr ?? undefined,
  enabled: row.enabled === 1,
  lastFiredAt: row.last_fired_at ?? undefined,
  nextFireAt: row.next_fire_at ?? undefined,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
})

export const mapScript = (row: ScriptRow): ScriptArtifact => ({
  id: row.id,
  testCaseId: row.test_case_id,
  version: row.version,
  source: row.source,
  provider: row.provider,
  prompt: row.prompt,
  code: row.code,
  createdAt: row.created_at,
})

export const mapRun = (row: RunRow): ExecutionRun => ({
  id: row.id,
  projectId: row.project_id,
  testCaseId: row.test_case_id ?? "",
  scriptId: row.script_id ?? "",
  kind: row.kind ?? "execution",
  taskRunId: row.parent_run_id ?? undefined,
  batchOrder: row.batch_order ?? undefined,
  status: row.status,
  startedAt: row.started_at,
  finishedAt: row.finished_at ?? undefined,
  currentViewport: row.current_viewport,
  liveViewport: parseJson(row.live_viewport, undefined as ExecutionRun["liveViewport"]),
  pendingHumanHandoff: parseJson(row.pending_human_handoff, undefined as ExecutionRun["pendingHumanHandoff"]),
  orchestrationPhase: (row.orchestration_phase ?? undefined) as ExecutionRun["orchestrationPhase"],
  currentPreconditionCaseId: row.current_precondition_case_id ?? undefined,
  completedPreconditionCaseIds: parseJson(row.completed_precondition_case_ids, undefined as ExecutionRun["completedPreconditionCaseIds"]),
  preconditionSummary: parseJson(row.precondition_summary, undefined as ExecutionRun["preconditionSummary"]),
  apiResult: parseJson(row.api_result, undefined as ExecutionRun["apiResult"]),
  runtimeOutputs: parseJson(row.runtime_outputs, undefined as ExecutionRun["runtimeOutputs"]),
  logs: parseJson(row.logs, [] as string[]),
  steps: parseJson(row.steps, [] as ExecutionRun["steps"]),
  artifacts: normalizeRunArtifacts(row.id, parseJson(row.artifacts, [] as ExecutionRun["artifacts"])),
  testBaseUrl: row.test_base_url ?? "",
})

export const mapWorkflowRunAsTaskRun = (row: RunRow): TaskRun => {
  const summary = parseJson<UnifiedRunSummary>(row.summary_json, {
    totalCount: 0,
    queuedCount: 0,
    runningCount: 0,
    passedCount: 0,
    failedCount: 0,
    skippedCount: 0,
    runIds: [],
  })
  return {
    id: row.id,
    projectId: row.project_id,
    taskId: summary.taskId ?? row.automation_id ?? "",
    status: row.status as TaskRun["status"],
    testBaseUrl: row.test_base_url ?? "",
    totalCount: summary.totalCount ?? 0,
    queuedCount: summary.queuedCount ?? 0,
    runningCount: summary.runningCount ?? 0,
    passedCount: summary.passedCount ?? 0,
    failedCount: summary.failedCount ?? 0,
    skippedCount: summary.skippedCount ?? 0,
    runIds: Array.isArray(summary.runIds) ? summary.runIds : [],
    currentRunId: summary.currentRunId ?? undefined,
    logs: parseJson(row.logs, [] as string[]),
    startedAt: row.started_at,
    finishedAt: row.finished_at ?? undefined,
    scheduleTriggerId: summary.scheduleTriggerId ?? undefined,
    attemptNo: summary.attemptNo ?? undefined,
    parentTaskRunId: summary.parentTaskRunId ?? undefined,
    effectiveTaskMode: summary.effectiveTaskMode ?? undefined,
  }
}

export const mapUnifiedRun = (row: RunRow): UnifiedRun => ({
  id: row.id,
  projectId: row.project_id,
  runType: row.run_type === "workflow" ? "workflow" : "step",
  parentRunId: row.parent_run_id ?? undefined,
  automationId: row.automation_id ?? row.test_case_id ?? "",
  testCaseId: row.test_case_id ?? undefined,
  scriptId: row.script_id ?? undefined,
  status: row.status,
  startedAt: row.started_at,
  finishedAt: row.finished_at ?? undefined,
  testBaseUrl: row.test_base_url ?? "",
  logs: parseJson(row.logs, [] as string[]),
  steps: row.run_type === "step" ? parseJson(row.steps, [] as ExecutionRun["steps"]) : undefined,
  artifacts: row.run_type === "step" ? normalizeRunArtifacts(row.id, parseJson(row.artifacts, [] as ExecutionRun["artifacts"])) : undefined,
  runtimeOutputs: parseJson(row.runtime_outputs, undefined as ExecutionRun["runtimeOutputs"]),
  apiResult: parseJson(row.api_result, undefined as ExecutionRun["apiResult"]),
  summary: row.run_type === "workflow" ? parseJson<UnifiedRunSummary | undefined>(row.summary_json, undefined) : undefined,
})
