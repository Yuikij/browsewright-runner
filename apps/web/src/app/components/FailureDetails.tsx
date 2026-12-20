import { useState } from "react"
import type { DiagnosticStep } from "@browsewright/shared"
import { t } from "../../i18n"
import { request } from "../api"
import type { ReadyWorkspaceController } from "../useWorkspaceController"

export function FailureDetails({
  controller: c,
  runId,
  streak,
}: {
  controller: ReadyWorkspaceController
  runId: string
  streak: number
}) {
  const [steps, setSteps] = useState<DiagnosticStep[]>()
  const [error, setError] = useState("")
  const project = c.selectedProject.id
  const showRun = (id: string) => {
    window.location.hash = "/runs?" + new URLSearchParams({ projectId: project, runId: id })
  }
  async function load() {
    setError("")
    try {
      const res = await request<{ steps: DiagnosticStep[] }>(
        "/api/projects/" + encodeURIComponent(project) + "/diagnostics/" + encodeURIComponent(runId),
      )
      setSteps(res.data.steps.filter((s) => s.diagnosis))
    } catch (e) {
      setError((e as Error).message)
    }
  }
  return (
    <details
      className="basis-full text-sm"
      onToggle={(e) => {
        if (e.currentTarget.open && !steps) void load()
      }}
    >
      <summary className="cursor-pointer font-medium text-amber-800 dark:text-amber-300">
        {streak > 1 ? t("diag.streak", { n: streak }) : t("diag.title")}
      </summary>
      {error ? <p role="alert">{error}</p> : !steps ? <p className="mt-3">{t("outbox.loading")}</p> : null}
      {steps?.length === 0 && <p className="mt-3 text-muted-foreground">{t("diag.unknown")}</p>}
      {steps?.map((step) => {
        const diagnosis = step.diagnosis!
        const item = c.testCases.find((test) => test.id === step.caseId)
        const profile = item?.authProfileId
        const checkLogin = diagnosis.action === "check_login" && profile && c.authProfiles.some((p) => p.id === profile)
        return (
          <div key={step.runId} className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t pt-3">
            <div className="min-w-0 flex-1 basis-64">
              <strong className="break-words">{item?.caseCode ?? step.caseId}</strong>
              {diagnosis.httpStatus && (
                <span className="ml-2 text-xs text-muted-foreground">HTTP {diagnosis.httpStatus}</span>
              )}
              <p className="mt-1 text-sm text-muted-foreground">{t("diag." + diagnosis.reason)}</p>
            </div>
            <div className="flex flex-wrap gap-3">
              {checkLogin && profile && (
                <button
                  className="text-primary hover:underline"
                  onClick={() => {
                    c.setLoginFocus({ projectId: project, profileId: profile, targetUrlId: step.targetUrlId })
                    c.setActiveSection("authProfiles")
                  }}
                >
                  {t("diag.loginAction")}
                </button>
              )}
              {item && (diagnosis.action === "check_case" || diagnosis.action === "check_login") && (
                <button
                  className="text-primary hover:underline"
                  onClick={() => {
                    c.setSelectedCaseId(item.id)
                    c.setActiveSection("cases")
                  }}
                >
                  {t("home.editCase")}
                </button>
              )}
              <button className="text-primary hover:underline" onClick={() => showRun(step.runId)}>
                {t("diag.evidence")}
              </button>
            </div>
          </div>
        )
      })}
    </details>
  )
}
