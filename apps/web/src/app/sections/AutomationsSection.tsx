import { FailureDetails } from "../components/FailureDetails"
import { useEffect, useState } from "react"
import { CalendarClock, ChevronRight, CircleAlert, FileCheck2, Layers, Play, RefreshCw } from "lucide-react"
import type { AutomationOverview, AutomationSummary } from "@browsewright/shared"
import { lang, t } from "../../i18n"
import { request } from "../api"
import { apiRoutes } from "../apiRoutes"
import { Button } from "../components/ui/button"
import { translateStatus } from "../utils"
import type { ReadyWorkspaceController } from "../useWorkspaceController"

function planText(item: AutomationSummary, timeZone: string) {
  const plans = item.schedules.filter((plan) => plan.enabled)
  if (!plans.length) return t(item.schedules.length ? "home.paused" : "home.manual")
  if (plans.some((plan) => !plan.nextFireAt)) return t("home.missed")
  const first = plans.map((plan) => plan.nextFireAt!).sort()[0]
  const time = new Date(first).toLocaleString(lang === "zh" ? "zh-CN" : "en-US", {
    timeZone,
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  })
  return t("home.next", { time })
}

export function AutomationsSection({ controller: c }: { controller: ReadyWorkspaceController }) {
  const project = c.selectedProject.id
  const [info, setInfo] = useState<AutomationOverview>()
  const [revision, refresh] = useState(0)
  const [error, setError] = useState("")
  useEffect(() => {
    let active = true
    let timer: ReturnType<typeof setTimeout>
    const load = async () => {
      try {
        const { data } = await request<AutomationOverview>(apiRoutes.projects.automations(project))
        if (!active) return
        setInfo(data)
        setError("")
        const activeRun = data.automations.some((a) =>
          ["running", "queued", "cancelling", "paused", "awaiting_human"].includes(a.latest?.status ?? ""),
        )
        // Schedules can change through MCP while this page stays open.
        timer = setTimeout(load, activeRun ? 4000 : 60000)
      } catch (err) {
        if (active) setError((err as Error).message)
      }
    }
    const focus = () => refresh((n) => n + 1)
    window.addEventListener("focus", focus)
    void load()
    return () => {
      active = false
      clearTimeout(timer)
      window.removeEventListener("focus", focus)
    }
  }, [project, revision])
  const ready = info?.projectId === project ? info : undefined
  const rows = ready?.automations ?? []
  const alerts = rows.filter((a) => a.needsAttention).length

  function edit(item: AutomationSummary) {
    if (item.source === "task") {
      c.setSelectedTaskId(item.id)
      c.setActiveSection("tasks")
    } else {
      c.setSelectedCaseId(item.id)
      c.setActiveSection("cases")
    }
  }
  function inspect(item: AutomationSummary) {
    if (!item.latest) return
    const key = item.source === "task" ? "taskRunId" : "runId"
    window.location.hash = "/runs?" + new URLSearchParams({ projectId: project, [key]: item.latest.id })
  }
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <h3 className="font-semibold">{ready && t("home.count", { count: rows.length })}</h3>
          <span className="text-xs text-muted-foreground">{ready?.timeZone}</span>
          <button
            aria-label={t("outbox.refresh")}
            onClick={() => refresh((n) => n + 1)}
            className="rounded-md p-2 hover:bg-muted"
          >
            <RefreshCw size={15} />
          </button>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="ghost" onClick={() => c.setActiveSection("cases")}>
            {t("nav.cases")}
          </Button>
          <Button size="sm" onClick={c.testCases.length ? c.startNewTaskDraft : () => c.setActiveSection("cases")}>
            {t(c.testCases.length ? "shell.newTask" : "home.firstCase")}
          </Button>
        </div>
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {!ready && !error && <p>{t("shell.loadingSection", { title: t("nav.automations") })}</p>}
      {alerts > 0 && (
        <div className="flex items-center gap-2 rounded-xl bg-amber-500/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-200">
          <CircleAlert size={17} />
          {t("home.attention", { count: alerts })}
        </div>
      )}
      {ready && !rows.length && (
        <div className="rounded-2xl border bg-card p-7">
          <h3 className="font-semibold">{t("home.firstCase")}</h3>
          <p className="mt-2 text-sm text-muted-foreground">{t("home.firstHint")}</p>
          <div className="mt-5 flex flex-wrap gap-3">
            <Button variant="ghost" onClick={() => c.setActiveSection("targetUrls")}>
              {t("nav.targetUrls")}
            </Button>
            <Button variant="ghost" onClick={() => c.setActiveSection("workbench")}>
              {t("nav.workbench")}
            </Button>
          </div>
        </div>
      )}
      {ready && rows.length > 0 && (
        <div className="divide-y rounded-2xl border bg-card shadow-sm">
          {rows.map((item) => {
            const isTask = item.source === "task"
            const Icon = isTask ? Layers : FileCheck2
            return (
              <article key={item.source + item.id} className="flex flex-wrap items-center gap-4 px-5 py-5">
                <div className="flex min-w-0 flex-1 basis-56 gap-3">
                  <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
                    <Icon size={19} />
                  </span>
                  <div className="min-w-0">
                    <button
                      onClick={() => edit(item)}
                      className="break-words text-left font-semibold hover:text-primary"
                    >
                      {item.name}
                    </button>
                    <p className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
                      <CalendarClock size={14} />
                      {planText(item, ready.timeZone)}
                      {item.releases.length > 0 && <span> · {t("release.fixed", { n: item.releases.length })}</span>}
                    </p>
                    {item.issues.map((issue) => (
                      <div key={issue.planId} className="mt-2 text-sm text-amber-700 dark:text-amber-300">
                        <span>
                          {t("incident." + issue.state)} ·{" "}
                          {new Date(issue.target).toLocaleString(undefined, { timeZone: ready.timeZone })}
                        </span>
                        <button
                          className="ml-2 underline"
                          onClick={async () => {
                            if (!window.confirm(t("incident.confirm"))) return
                            try {
                              await request(
                                "/api/projects/" +
                                  encodeURIComponent(project) +
                                  "/plans/" +
                                  encodeURIComponent(issue.planId) +
                                  "/review",
                                { method: "POST", body: JSON.stringify({ through: issue.target }) },
                              )
                              refresh((n) => n + 1)
                            } catch (e) {
                              setError((e as Error).message)
                            }
                          }}
                        >
                          {t("incident.review")}
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  {item.latest ? (
                    <button
                      className={
                        "text-sm underline-offset-4 hover:underline " +
                        (item.needsAttention ? "text-amber-700 dark:text-amber-300" : "text-muted-foreground")
                      }
                      onClick={() => inspect(item)}
                    >
                      {t("home.latest")} · {translateStatus(item.latest.status)}
                    </button>
                  ) : (
                    <span className="text-sm text-muted-foreground">{t("home.notRun")}</span>
                  )}
                  {(() => {
                    const tc = isTask ? undefined : c.testCases.find((itemCase) => itemCase.id === item.id)
                    const canRun = isTask || Boolean(tc?.latestScriptId)
                    if (!canRun) return null
                    return (
                      <Button
                        size="sm"
                        disabled={
                          c.busy || ["running", "queued", "paused", "cancelling"].includes(item.latest?.status ?? "")
                        }
                        variant="ghost"
                        onClick={async () => {
                          if (isTask) {
                            await c.startTaskRun(item.id)
                            return
                          }
                          if (!tc?.latestScriptId) return
                          try {
                            const res = await request<{ run: { id: string } }>(apiRoutes.runs.create(), {
                              method: "POST",
                              body: JSON.stringify({
                                projectId: project,
                                testCaseId: tc.id,
                                scriptId: tc.latestScriptId,
                                targetUrlId: tc.defaultTargetUrlId,
                              }),
                            })
                            window.location.hash =
                              "/runs?" + new URLSearchParams({ projectId: project, runId: res.data.run.id })
                          } catch (err) {
                            setError((err as Error).message)
                          }
                        }}
                      >
                        <Play size={13} />
                        {t("home.run")}
                      </Button>
                    )
                  })()}
                  <Button size="sm" variant="secondary" onClick={() => edit(item)}>
                    {t(isTask ? "home.manage" : "home.editCase")}
                    <ChevronRight size={14} />
                  </Button>
                </div>
                {item.latest && ["failed", "interrupted", "awaiting_human"].includes(item.latest.status) && (
                  <FailureDetails
                    key={item.latest.id + item.latest.status}
                    controller={c}
                    runId={item.latest.id}
                    streak={item.latest.consecutiveFailures}
                  />
                )}
              </article>
            )
          })}
        </div>
      )}
    </div>
  )
}
