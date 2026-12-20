import type { RunStatus } from "./run.js"
import type { ScheduleTrigger } from "./task.js"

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
  targetUrlId?: string
  diagnosis?: FailureDiagnosis
}
