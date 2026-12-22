import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import type {
  ExecutionRun,
  ExecutionStep,
  OpenTaskLinkResponse,
  StartTaskRunResponse,
  Task,
  TaskLink,
  TaskRun,
  TestCase,
} from "@browsewright/shared"

import { request } from "./api"
import { apiRoutes } from "./apiRoutes"
import { RunExecutionFrame } from "./components/run-execution-frame"
import { isShellOnlyRun } from "./components/shell-terminal"
import { EmptyState } from "./components/empty-state"
import { LogPanel } from "./components/log-panel"
import { TaskControlBar } from "./components/TaskControlBar"
import { Badge } from "./components/ui/badge"
import { Button } from "./components/ui/button"
import { Card, CardContent } from "./components/ui/card"
import { inputClassName } from "./components/ui/field"
import {
  buildTaskLinkShareUrl,
  buildTaskShareUrl,
  copyTextToClipboard,
  formatDateTime,
  formatDuration,
  resolveUrl,
  translateArtifactKind,
  translateStatus,
} from "./utils"
import { t } from "../i18n/index.js"

const TASK_RUN_ACTIVE = new Set<TaskRun["status"]>(["queued", "running", "paused", "cancelling"])
const RUN_ACTIVE = new Set<ExecutionRun["status"]>(["queued", "running", "paused", "cancelling", "awaiting_human"])
const AUTO_ADVANCE_STORAGE_KEY = "bw:replay:autoAdvance"

const readAutoAdvancePreference = (): boolean => {
  try {
    return window.localStorage.getItem(AUTO_ADVANCE_STORAGE_KEY) !== "false"
  } catch {
    return true
  }
}

/** Guard against React StrictMode double-mount firing two auto-runs for the same never-run task. */
const autoStartedTaskIds = new Set<string>()

type StepGroup = {
  parent: ExecutionStep
  children: ExecutionStep[]
}

const groupSteps = (steps: ExecutionStep[]): StepGroup[] => {
  const groups: StepGroup[] = []
  for (const step of steps) {
    if (step.kind === "business_step" && groups.length > 0) {
      groups[groups.length - 1].children.push(step)
    } else {
      groups.push({ parent: step, children: [] })
    }
  }
  return groups
}

const pickDisplayScreenshot = (run: ExecutionRun | null): string | undefined => {
  if (!run) return undefined
  const lastStepShot = [...run.steps].reverse().find((step) => step.screenshotUrl?.trim())
  if (lastStepShot?.screenshotUrl) return lastStepShot.screenshotUrl
  const artifactShot = [...run.artifacts].reverse().find((item) => item.kind === "screenshot" && item.url?.trim())
  if (artifactShot?.url) return artifactShot.url
  return run.currentViewport || undefined
}

const formatOutputValue = (value: unknown): string => {
  if (value === null || value === undefined) return ""
  if (typeof value === "string") return value
  try {
    return JSON.stringify(value, null, 2)
  } catch {
    return String(value)
  }
}

const deriveLiveStatusText = (run: ExecutionRun | null): string | undefined => {
  if (!run) return undefined
  const activeStep = [...run.steps].reverse().find((step) => step.status === "running")
  if (activeStep) {
    return activeStep.log?.trim() || activeStep.title
  }
  for (let i = run.logs.length - 1; i >= 0; i--) {
    const line = run.logs[i].replace(/^\[[^\]]+\]\s*/, "").trim()
    if (!line || line.includes("\n") || line.startsWith("调试 ·")) continue
    return line.slice(0, 160)
  }
  return undefined
}

export function TaskStandaloneView({ taskId: taskIdProp, linkId }: { taskId?: string; linkId?: string }) {
  const isLinkMode = Boolean(linkId)
  const [linkMeta, setLinkMeta] = useState<TaskLink | null>(null)
  const [task, setTask] = useState<Task | null>(null)
  const [runs, setRuns] = useState<TaskRun[]>([])
  const [selectedTaskRunId, setSelectedTaskRunId] = useState<string | null>(null)
  const [selectedTaskRun, setSelectedTaskRun] = useState<TaskRun | null>(null)
  const [childRuns, setChildRuns] = useState<ExecutionRun[]>([])
  const [selectedChildRunId, setSelectedChildRunId] = useState<string | null>(null)
  const [casesMap, setCasesMap] = useState<Map<string, TestCase>>(() => new Map())

  const [loading, setLoading] = useState(true)
  const [notFound, setNotFound] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [autoStarted, setAutoStarted] = useState(false)
  const [rerunning, setRerunning] = useState(false)
  const [copied, setCopied] = useState(false)
  const [detailTab, setDetailTab] = useState<"steps" | "artifacts" | "logs">("steps")
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null)
  const [humanInputValue, setHumanInputValue] = useState("")
  const [submittingHuman, setSubmittingHuman] = useState(false)
  const [, setElapsedTick] = useState(0)
  const [autoAdvanceReplay, setAutoAdvanceReplay] = useState<boolean>(readAutoAdvancePreference)

  const toggleAutoAdvanceReplay = useCallback(() => {
    setAutoAdvanceReplay((prev) => {
      const next = !prev
      try {
        window.localStorage.setItem(AUTO_ADVANCE_STORAGE_KEY, String(next))
      } catch {
        // Ignore storage write errors
      }
      return next
    })
  }, [])

  const userPickedChildRef = useRef(false)
  const shareUrl = useMemo(() => {
    if (linkId) return buildTaskLinkShareUrl(linkId)
    return buildTaskShareUrl(taskIdProp ?? task?.id ?? "")
  }, [linkId, taskIdProp, task?.id])

  const loadChildRuns = useCallback(async (runIds: string[]) => {
    if (runIds.length === 0) {
      setChildRuns([])
      return
    }
    const results = await Promise.all(
      runIds.map(async (rid) => {
        try {
          const res = await request<ExecutionRun>(apiRoutes.runs.detail(rid))
          return res.data
        } catch {
          return null
        }
      }),
    )
    const valid = results.filter((item): item is ExecutionRun => Boolean(item))
    setChildRuns(valid)
  }, [])

  const triggerRun = useCallback(
    async (isAuto: boolean) => {
      setRerunning(true)
      setError(null)
      userPickedChildRef.current = false
      try {
        if (linkId) {
          const res = await request<OpenTaskLinkResponse>(apiRoutes.taskLinks.rerun(linkId), {
            method: "POST",
            body: JSON.stringify({}),
          })
          setLinkMeta(res.data.link)
          setTask(res.data.task)
          const nextTaskRun = res.data.taskRun
          setAutoStarted(false)
          if (nextTaskRun) {
            setSelectedTaskRunId(nextTaskRun.id)
            setSelectedTaskRun(nextTaskRun)
            setChildRuns([])
            setSelectedChildRunId(null)
            setRuns([nextTaskRun])
          }
          return
        }
        if (!taskIdProp) return
        const res = await request<StartTaskRunResponse>(apiRoutes.tasks.run(taskIdProp), {
          method: "POST",
          body: JSON.stringify({}),
        })
        const nextTaskRun = res.data.taskRun
        setAutoStarted(isAuto)
        setSelectedTaskRunId(nextTaskRun.id)
        setSelectedTaskRun(nextTaskRun)
        setChildRuns([])
        setSelectedChildRunId(null)
        setRuns((prev) => [nextTaskRun, ...prev.filter((r) => r.id !== nextTaskRun.id)])
      } catch (reason) {
        setError((reason as Error).message)
      } finally {
        setRerunning(false)
      }
    },
    [linkId, taskIdProp],
  )

  const refreshAll = useCallback(async () => {
    setLoading(true)
    setError(null)
    setNotFound(false)
    try {
      if (linkId) {
        const res = await request<OpenTaskLinkResponse>(apiRoutes.taskLinks.open(linkId), {
          method: "POST",
          body: JSON.stringify({}),
        })
        const { link, task: loadedTask, taskRun: boundRun, autoStarted: startedNow } = res.data
        setLinkMeta(link)
        setTask(loadedTask)
        setAutoStarted(startedNow)
        const casesRes = await request<TestCase[]>(apiRoutes.projects.testCases(loadedTask.projectId)).catch(() => ({
          data: [] as TestCase[],
        }))
        setCasesMap(new Map((casesRes.data ?? []).map((item) => [item.id, item])))
        if (boundRun) {
          setRuns([boundRun])
          setSelectedTaskRunId(boundRun.id)
          setSelectedTaskRun(boundRun)
          await loadChildRuns(boundRun.runIds)
        } else {
          setRuns([])
          setSelectedTaskRunId(null)
          setSelectedTaskRun(null)
          setChildRuns([])
        }
        return
      }

      if (!taskIdProp) {
        setNotFound(true)
        return
      }
      const taskRes = await request<Task>(apiRoutes.tasks.detail(taskIdProp))
      const loadedTask = taskRes.data
      setTask(loadedTask)

      const [runsRes, casesRes] = await Promise.all([
        request<TaskRun[]>(apiRoutes.tasks.runs(taskIdProp)),
        request<TestCase[]>(apiRoutes.projects.testCases(loadedTask.projectId)).catch(() => ({ data: [] as TestCase[] })),
      ])

      const loadedRuns = runsRes.data ?? []
      setRuns(loadedRuns)
      setCasesMap(new Map((casesRes.data ?? []).map((item) => [item.id, item])))

      if (loadedRuns.length > 0) {
        const latest = loadedRuns[0]
        setSelectedTaskRunId(latest.id)
        setSelectedTaskRun(latest)
        await loadChildRuns(latest.runIds)
      } else if (!autoStartedTaskIds.has(taskIdProp)) {
        autoStartedTaskIds.add(taskIdProp)
        await triggerRun(true)
      }
    } catch (reason) {
      const message = (reason as Error).message
      if (/not found|404/i.test(message)) {
        setNotFound(true)
      } else {
        setError(message)
      }
    } finally {
      setLoading(false)
    }
  }, [linkId, taskIdProp, loadChildRuns, triggerRun])

  useEffect(() => {
    void refreshAll()
  }, [refreshAll])

  // Switch selected historical task run
  const handleSelectTaskRun = async (nextId: string) => {
    const found = runs.find((r) => r.id === nextId)
    userPickedChildRef.current = false
    setSelectedTaskRunId(nextId)
    setSelectedChildRunId(null)
    if (found) {
      setSelectedTaskRun(found)
      await loadChildRuns(found.runIds)
    } else {
      try {
        const res = await request<TaskRun>(apiRoutes.taskRuns.detail(nextId))
        setSelectedTaskRun(res.data)
        await loadChildRuns(res.data.runIds)
      } catch (reason) {
        setError((reason as Error).message)
      }
    }
  }

  // Subscribe to selected TaskRun stream while active
  const isTaskRunActive = Boolean(selectedTaskRun && TASK_RUN_ACTIVE.has(selectedTaskRun.status))
  useEffect(() => {
    if (!isTaskRunActive) return
    const timer = window.setInterval(() => setElapsedTick((n) => n + 1), 1000)
    return () => window.clearInterval(timer)
  }, [isTaskRunActive])
  useEffect(() => {
    if (!selectedTaskRunId || !isTaskRunActive) return
    const es = new EventSource(resolveUrl(apiRoutes.taskRuns.stream(selectedTaskRunId)), { withCredentials: true })
    const onPayload = (event: MessageEvent) => {
      try {
        const next = JSON.parse(event.data) as TaskRun
        setSelectedTaskRun(next)
        setRuns((prev) => prev.map((r) => (r.id === next.id ? next : r)))
      } catch {
        // Ignore malformed frame
      }
    }
    es.addEventListener("task-run", onPayload)
    es.onmessage = onPayload
    es.onerror = () => {
      es.close()
    }
    return () => es.close()
  }, [selectedTaskRunId, isTaskRunActive])

  // Poll child runs while taskRun is active so newly started steps appear smoothly
  const runIdsKey = (selectedTaskRun?.runIds ?? []).join(",")
  useEffect(() => {
    if (!selectedTaskRun) return
    void loadChildRuns(selectedTaskRun.runIds)
  }, [runIdsKey, selectedTaskRun?.id, loadChildRuns])

  useEffect(() => {
    if (!selectedTaskRunId || !isTaskRunActive) return
    const timer = window.setInterval(async () => {
      try {
        const res = await request<TaskRun>(apiRoutes.taskRuns.detail(selectedTaskRunId))
        setSelectedTaskRun(res.data)
        setRuns((prev) => prev.map((r) => (r.id === res.data.id ? res.data : r)))
        await loadChildRuns(res.data.runIds)
      } catch {
        // Ignore transient poll errors
      }
    }, 1500)
    return () => window.clearInterval(timer)
  }, [selectedTaskRunId, isTaskRunActive, loadChildRuns])

  // Auto-select current child run unless user picked one manually
  useEffect(() => {
    if (childRuns.length === 0) {
      setSelectedChildRunId(null)
      return
    }
    if (isTaskRunActive && selectedTaskRun?.currentRunId && !userPickedChildRef.current) {
      setSelectedChildRunId(selectedTaskRun.currentRunId)
      return
    }
    setSelectedChildRunId((prev) => {
      if (prev && childRuns.some((c) => c.id === prev)) return prev
      const failed = childRuns.find((c) => c.status === "failed")
      if (failed) return failed.id
      const firstWithVideo = childRuns.find((c) => c.artifacts.some((a) => a.kind === "video" && a.url))
      return firstWithVideo?.id ?? childRuns[0].id
    })
  }, [childRuns, isTaskRunActive, selectedTaskRun?.currentRunId])

  const activeChildRun = useMemo(
    () => childRuns.find((c) => c.id === selectedChildRunId) ?? childRuns[0] ?? null,
    [childRuns, selectedChildRunId],
  )
  const shellOnly = isShellOnlyRun(activeChildRun)

  const activeChildIndex = useMemo(
    () => (activeChildRun ? childRuns.findIndex((c) => c.id === activeChildRun.id) : -1),
    [childRuns, activeChildRun],
  )

  const handleReplayEnded = useCallback(() => {
    if (!autoAdvanceReplay || !activeChildRun || childRuns.length <= 1) return
    const currentIndex = childRuns.findIndex((c) => c.id === activeChildRun.id)
    if (currentIndex < 0) return
    for (let i = currentIndex + 1; i < childRuns.length; i++) {
      const candidate = childRuns[i]
      if (candidate.artifacts.some((a) => a.kind === "video" && a.url)) {
        userPickedChildRef.current = true
        setSelectedChildRunId(candidate.id)
        return
      }
    }
  }, [autoAdvanceReplay, activeChildRun, childRuns])

  // Subscribe to active child ExecutionRun SSE for real-time steps, logs, liveViewport, and human handoff
  const isChildActive = Boolean(activeChildRun && RUN_ACTIVE.has(activeChildRun.status))
  useEffect(() => {
    if (!activeChildRun?.id || !isChildActive) return
    const es = new EventSource(resolveUrl(apiRoutes.runs.stream(activeChildRun.id)), { withCredentials: true })
    const onPayload = (event: MessageEvent) => {
      try {
        const next = JSON.parse(event.data) as ExecutionRun
        setChildRuns((prev) => prev.map((item) => (item.id === next.id ? next : item)))
      } catch {
        // Ignore malformed frame
      }
    }
    es.addEventListener("run", onPayload)
    es.onmessage = onPayload
    es.onerror = () => {
      es.close()
    }
    return () => es.close()
  }, [activeChildRun?.id, isChildActive])

  const replayVideoUrl = useMemo(() => {
    const video = activeChildRun?.artifacts.find((item) => item.kind === "video")?.url
    return video ? resolveUrl(video) : undefined
  }, [activeChildRun?.artifacts])

  const displayViewport = useMemo(
    () => pickDisplayScreenshot(activeChildRun),
    [activeChildRun],
  )

  const groupedSteps = useMemo(
    () => groupSteps(activeChildRun?.steps ?? []),
    [activeChildRun?.steps],
  )

  const allOutputs = useMemo(() => {
    const items: Array<{ id: string; title: string; summary?: string; valueText: string; attention?: boolean }> = []
    for (const run of childRuns) {
      if (Array.isArray(run.runtimeOutputs)) {
        for (const output of run.runtimeOutputs) {
          items.push({
            id: output.id,
            title: output.title || output.description || output.caseCode || "Output",
            summary: output.summary,
            valueText: formatOutputValue(output.value),
            attention: output.attention,
          })
        }
      }
      if ((!run.runtimeOutputs || run.runtimeOutputs.length === 0) && run.apiResult && Object.keys(run.apiResult).length > 0) {
        items.push({
          id: `${run.id}:api`,
          title: casesMap.get(run.testCaseId)?.caseCode || "Result",
          valueText: formatOutputValue(run.apiResult),
        })
      }
    }
    return items
  }, [childRuns, casesMap])

  const handleCopyShareUrl = async () => {
    const ok = await copyTextToClipboard(shareUrl)
    if (ok) {
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    }
  }

  const handleSubmitHumanInput = async () => {
    if (!activeChildRun?.pendingHumanHandoff || !humanInputValue.trim()) return
    setSubmittingHuman(true)
    setError(null)
    try {
      const res = await request<ExecutionRun>(apiRoutes.runs.humanInput(activeChildRun.id), {
        method: "POST",
        body: JSON.stringify({
          handoffId: activeChildRun.pendingHumanHandoff.id,
          value: humanInputValue,
        }),
      })
      setChildRuns((prev) => prev.map((item) => (item.id === res.data.id ? res.data : item)))
      setHumanInputValue("")
    } catch (reason) {
      setError((reason as Error).message)
    } finally {
      setSubmittingHuman(false)
    }
  }

  const consoleHref = task
    ? `/#/tasks?projectId=${encodeURIComponent(task.projectId)}&taskId=${encodeURIComponent(task.id)}`
    : "/#/"

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background p-6">
        <Card className="w-full max-w-md">
          <CardContent className="flex flex-col items-center justify-center gap-3 py-12 text-center">
            <span className="h-8 w-8 rounded-full border-2 border-primary border-t-transparent animate-spin" />
            <p className="text-sm text-muted-foreground">{t("standalone.loadingTask")}</p>
          </CardContent>
        </Card>
      </div>
    )
  }

  if (notFound || !task) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background p-6">
        <Card className="w-full max-w-md">
          <CardContent className="space-y-4 py-10 text-center">
            <span className="material-symbols-outlined text-4xl text-muted-foreground">link_off</span>
            <div className="space-y-1">
              <h1 className="text-lg font-semibold text-foreground">{t("standalone.notFoundTitle")}</h1>
              <p className="text-xs text-muted-foreground">{error || t("standalone.notFoundDesc")}</p>
            </div>
            <a href="/#/" className="inline-flex">
              <Button variant="secondary" size="sm" className="rounded-xl">
                <span className="material-symbols-outlined text-sm">open_in_new</span>
                {t("standalone.openConsole")}
              </Button>
            </a>
          </CardContent>
        </Card>
      </div>
    )
  }

  const currentStatus = selectedTaskRun?.status ?? "idle"
  const statusTone =
    currentStatus === "passed" ? "success" : currentStatus === "failed" ? "danger" : "warning"

  return (
    <div className="min-h-screen flex flex-col bg-background text-foreground">
      {/* Focused Fullscreen Header */}
      <header className="border-b border-border/60 bg-card/80 backdrop-blur sticky top-0 z-20 px-5 py-3.5">
        <div className="max-w-[1600px] mx-auto flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1 className="text-base sm:text-lg font-semibold tracking-tight text-foreground truncate">
                {task.name}
              </h1>
              {linkMeta ? (
                <span className="text-[10px] font-mono text-muted-foreground bg-secondary/70 border border-border/50 px-2 py-0.5 rounded-full">
                  {linkMeta.label || linkMeta.id}
                </span>
              ) : null}
              {selectedTaskRun ? (
                <Badge tone={statusTone}>{translateStatus(selectedTaskRun.status)}</Badge>
              ) : null}
              {selectedTaskRun ? (
                <span className="text-xs font-mono text-muted-foreground bg-secondary/70 border border-border/50 px-2 py-0.5 rounded-full">
                  {selectedTaskRun.passedCount}/{selectedTaskRun.totalCount}
                </span>
              ) : null}
              {selectedTaskRun ? (
                <span className="text-xs font-mono text-muted-foreground">
                  {formatDuration(selectedTaskRun.startedAt, selectedTaskRun.finishedAt)} · {formatDateTime(selectedTaskRun.startedAt)}
                </span>
              ) : null}
            </div>
            {task.description ? (
              <p className="text-xs text-muted-foreground truncate max-w-2xl">{task.description}</p>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {!isLinkMode && runs.length > 1 ? (
              <select
                aria-label={t("standalone.runHistorySelect")}
                className={`${inputClassName} !h-8 !w-auto text-xs font-mono bg-secondary/30`}
                value={selectedTaskRunId ?? ""}
                onChange={(e) => void handleSelectTaskRun(e.target.value)}
              >
                {runs.map((run) => (
                  <option key={run.id} value={run.id}>
                    #{run.id.slice(0, 8)} · {translateStatus(run.status)} · {formatDateTime(run.startedAt)}
                  </option>
                ))}
              </select>
            ) : null}

            {selectedTaskRun && isTaskRunActive ? (
              <TaskControlBar
                kind="task-run"
                id={selectedTaskRun.id}
                status={selectedTaskRun.status}
                onSettled={() => {
                  if (selectedTaskRunId) {
                    void request<TaskRun>(apiRoutes.taskRuns.detail(selectedTaskRunId))
                      .then((res) => setSelectedTaskRun(res.data))
                      .catch(() => undefined)
                  }
                }}
              />
            ) : (
              <Button
                size="sm"
                disabled={rerunning}
                onClick={() => void triggerRun(false)}
                className="h-8 rounded-xl text-xs cursor-pointer"
              >
                <span className={`material-symbols-outlined text-sm ${rerunning ? "animate-spin" : ""}`}>
                  {rerunning ? "sync" : "play_arrow"}
                </span>
                {t("standalone.rerun")}
              </Button>
            )}

            <Button
              variant="secondary"
              size="sm"
              onClick={() => void handleCopyShareUrl()}
              title={shareUrl}
              className="h-8 rounded-xl text-xs cursor-pointer"
            >
              <span className="material-symbols-outlined text-sm">{copied ? "check" : "link"}</span>
              {copied ? t("standalone.copiedCurrentLink") : t("standalone.copyCurrentLink")}
            </Button>

            <a href={consoleHref} className="inline-flex">
              <Button variant="ghost" size="sm" className="h-8 rounded-xl text-xs text-muted-foreground hover:text-foreground">
                <span className="material-symbols-outlined text-sm">open_in_new</span>
                {t("standalone.openConsole")}
              </Button>
            </a>
          </div>
        </div>
      </header>

      <main className="flex-1 w-full max-w-[1600px] mx-auto px-5 py-5 flex flex-col gap-4">
        {autoStarted && isTaskRunActive ? (
          <div className="flex items-center gap-2 rounded-xl border border-primary/30 bg-primary/10 px-4 py-2 text-xs text-primary">
            <span className="h-3 w-3 rounded-full border-2 border-primary border-t-transparent animate-spin" />
            <span>{t("standalone.autoStartedBanner")}</span>
          </div>
        ) : null}

        {error ? (
          <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-600 dark:text-rose-400">
            {error}
          </div>
        ) : null}

        {/* Human Handoff Prompt */}
        {activeChildRun?.status === "awaiting_human" && activeChildRun.pendingHumanHandoff ? (
          <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 space-y-3">
            <div className="flex items-start gap-3">
              <span className="material-symbols-outlined text-amber-500 text-2xl">person</span>
              <div className="space-y-2 flex-1">
                <p className="text-xs font-semibold text-amber-700 dark:text-amber-300">
                  {activeChildRun.pendingHumanHandoff.instruction}
                </p>
                {activeChildRun.pendingHumanHandoff.imageUrl ? (
                  <img
                    src={resolveUrl(activeChildRun.pendingHumanHandoff.imageUrl)}
                    alt="handoff"
                    onClick={() => setLightboxUrl(resolveUrl(activeChildRun.pendingHumanHandoff!.imageUrl))}
                    className="max-h-48 rounded-lg border border-border/60 cursor-zoom-in"
                  />
                ) : null}
                <div className="flex gap-2 max-w-md">
                  <input
                    className={`${inputClassName} h-8 text-xs flex-1`}
                    placeholder={activeChildRun.pendingHumanHandoff.placeholder ?? ""}
                    value={humanInputValue}
                    onChange={(e) => setHumanInputValue(e.target.value)}
                  />
                  <Button
                    size="sm"
                    disabled={submittingHuman || !humanInputValue.trim()}
                    onClick={() => void handleSubmitHumanInput()}
                    className="h-8 text-xs rounded-xl bg-amber-500 hover:bg-amber-600 text-white"
                  >
                    {activeChildRun.pendingHumanHandoff.confirmText ?? "OK"}
                  </Button>
                </div>
              </div>
            </div>
          </div>
        ) : null}

        {/* Step Switcher Strip (multi-step task) */}
        {childRuns.length > 1 ? (
          <div className="flex flex-wrap items-center gap-2">
            {childRuns.map((run, idx) => {
              const isSelected = run.id === activeChildRun?.id
              const caseObj = casesMap.get(run.testCaseId)
              const dotClass =
                run.status === "passed"
                  ? "bg-emerald-500"
                  : run.status === "failed"
                    ? "bg-rose-500"
                    : RUN_ACTIVE.has(run.status)
                      ? "bg-amber-400 animate-pulse"
                      : "bg-muted-foreground/40"
              return (
                <button
                  key={run.id}
                  type="button"
                  onClick={() => {
                    userPickedChildRef.current = true
                    setSelectedChildRunId(run.id)
                  }}
                  className={`flex items-center gap-2 rounded-xl border px-3 py-1.5 text-xs transition cursor-pointer ${
                    isSelected
                      ? "border-primary bg-primary/10 text-primary font-semibold shadow-sm"
                      : "border-border/60 bg-card hover:bg-secondary/40 text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <span className={`h-2 w-2 rounded-full ${dotClass}`} />
                  <span className="font-mono">{idx + 1}.</span>
                  <span>{caseObj?.caseCode ?? run.testCaseId.slice(0, 8)}</span>
                  <span className="font-mono text-[10px] opacity-70">
                    {formatDuration(run.startedAt, run.finishedAt)}
                  </span>
                </button>
              )
            })}
            <button
              type="button"
              aria-pressed={autoAdvanceReplay}
              title={t("standalone.autoAdvanceReplayHint")}
              onClick={toggleAutoAdvanceReplay}
              className={`ml-auto flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs transition cursor-pointer ${
                autoAdvanceReplay
                  ? "border-primary/50 bg-primary/10 text-primary font-semibold"
                  : "border-border/60 bg-card hover:bg-secondary/40 text-muted-foreground hover:text-foreground"
              }`}
            >
              <span className="material-symbols-outlined text-sm leading-none">
                {autoAdvanceReplay ? "playlist_play" : "stop_circle"}
              </span>
              <span>{t("standalone.autoAdvanceReplay")}</span>
            </button>
          </div>
        ) : null}

        {/* Main 2-Column Stage */}
        <div className="grid lg:grid-cols-[1.2fr_0.8fr] gap-5 flex-1 items-start">
          {/* Left: Live Viewport / Video Replay / Screenshot */}
          <div className="rounded-2xl border border-border/80 bg-card overflow-hidden shadow-sm">
            <RunExecutionFrame
              run={activeChildRun}
              noCard
              title={
                activeChildRun
                  ? `${childRuns.length > 1 && activeChildIndex >= 0 ? `${activeChildIndex + 1}/${childRuns.length} · ` : ""}${casesMap.get(activeChildRun.testCaseId)?.caseCode ?? task.name}`
                  : task.name
              }
              url={activeChildRun?.testBaseUrl || selectedTaskRun?.testBaseUrl || "--"}
              viewport={displayViewport}
              replayVideoUrl={replayVideoUrl}
              onReplayEnded={childRuns.length > 1 ? handleReplayEnded : undefined}
              liveViewport={activeChildRun?.liveViewport}
              liveStatusText={deriveLiveStatusText(activeChildRun)}
              emptyText={isTaskRunActive ? t("standalone.runningHint") : t("standalone.noVideoOrScreenshot")}
              className="w-full flex flex-col bg-transparent border-0 shadow-none"
              contentClassName="min-h-[26rem] lg:min-h-[calc(100vh-14rem)] flex items-center justify-center p-2 bg-black/5 dark:bg-black/20"
              imageClassName="max-h-[calc(100vh-15rem)] w-full object-contain rounded-lg"
            />
          </div>

          {/* Right: Result Outputs + Steps / Artifacts / Logs */}
          <div className="flex flex-col gap-4 min-w-0">
            {allOutputs.length > 0 ? (
              <div className="rounded-2xl border border-border/80 bg-card p-4 space-y-2.5 shadow-sm">
                <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
                  <span className="material-symbols-outlined text-base text-primary">output</span>
                  {t("standalone.outputsTitle")}
                </div>
                <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                  {allOutputs.map((out) => (
                    <div
                      key={out.id}
                      className={`rounded-xl border px-3 py-2 text-xs space-y-1 ${
                        out.attention
                          ? "border-amber-500/40 bg-amber-500/10"
                          : "border-border/60 bg-secondary/20"
                      }`}
                    >
                      <div className="font-semibold text-foreground">{out.title}</div>
                      {out.summary ? <div className="text-muted-foreground">{out.summary}</div> : null}
                      {out.valueText ? (
                        <pre className="text-[11px] font-mono text-foreground/90 whitespace-pre-wrap break-words bg-background/60 rounded-lg p-2 border border-border/40">
                          {out.valueText}
                        </pre>
                      ) : null}
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            <div className="rounded-2xl border border-border/80 bg-card overflow-hidden shadow-sm flex flex-col">
              <div className="flex items-center gap-1 p-2 border-b border-border/60 bg-secondary/20">
                {(
                  [
                    { key: "steps", label: t("standalone.tabSteps") },
                    { key: "artifacts", label: `${t("standalone.tabArtifacts")} (${activeChildRun?.artifacts.length ?? 0})` },
                    { key: "logs", label: t("standalone.tabLogs") },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => setDetailTab(tab.key)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                      detailTab === tab.key
                        ? "bg-background text-foreground shadow-sm border border-border/40"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="p-4 max-h-[calc(100vh-20rem)] overflow-y-auto custom-scrollbar">
                {detailTab === "steps" ? (
                  groupedSteps.length === 0 ? (
                    <EmptyState
                      title={isTaskRunActive ? t("standalone.runningHint") : t("runs.noStepsTitle")}
                      description=""
                    />
                  ) : (
                    <div className="space-y-3">
                      {groupedSteps.map(({ parent, children }) => {
                        const tone =
                          parent.status === "passed"
                            ? "success"
                            : parent.status === "failed"
                              ? "danger"
                              : "warning"
                        return (
                          <div
                            key={parent.id}
                            className={`rounded-xl border p-3 space-y-2 ${
                              parent.status === "failed"
                                ? "border-rose-500/40 bg-rose-500/5"
                                : parent.status === "running"
                                  ? "border-primary/40 bg-primary/5"
                                  : "border-border/60 bg-secondary/10"
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-semibold text-foreground">{parent.title}</span>
                              <Badge tone={tone}>{translateStatus(parent.status, true)}</Badge>
                            </div>
                            {parent.log ? (
                              <p className="text-[11px] text-muted-foreground leading-relaxed whitespace-pre-wrap break-words">
                                {parent.log}
                              </p>
                            ) : null}
                            {parent.screenshotUrl && !shellOnly ? (
                              <img
                                src={resolveUrl(parent.screenshotUrl)}
                                alt={parent.title}
                                onClick={() => setLightboxUrl(resolveUrl(parent.screenshotUrl))}
                                className="max-h-32 rounded-lg border border-border/60 cursor-zoom-in object-cover hover:brightness-105 transition"
                              />
                            ) : null}
                            {children.length > 0 ? (
                              <div className="pl-3 border-l-2 border-border/50 space-y-2 pt-1">
                                {children.map((child) => (
                                  <div key={child.id} className="space-y-1">
                                    <div className="flex items-center gap-2 text-[11px]">
                                      <span
                                        className={`h-1.5 w-1.5 rounded-full shrink-0 ${
                                          child.status === "passed"
                                            ? "bg-emerald-500"
                                            : child.status === "failed"
                                              ? "bg-rose-500"
                                              : "bg-amber-400"
                                        }`}
                                      />
                                      <span className="font-medium text-foreground">{child.title}</span>
                                    </div>
                                    {child.log ? (
                                      <p className="text-[10px] text-muted-foreground pl-3.5 whitespace-pre-wrap break-words">
                                        {child.log}
                                      </p>
                                    ) : null}
                                    {child.screenshotUrl && !shellOnly ? (
                                      <img
                                        src={resolveUrl(child.screenshotUrl)}
                                        alt={child.title}
                                        onClick={() => setLightboxUrl(resolveUrl(child.screenshotUrl))}
                                        className="ml-3.5 max-h-24 rounded-md border border-border/60 cursor-zoom-in object-cover"
                                      />
                                    ) : null}
                                  </div>
                                ))}
                              </div>
                            ) : null}
                          </div>
                        )
                      })}
                    </div>
                  )
                ) : null}

                {detailTab === "artifacts" ? (
                  activeChildRun?.artifacts.length ? (
                    <div className="space-y-2">
                      {activeChildRun.artifacts.map((artifact) => {
                        const icon =
                          artifact.kind === "video"
                            ? "videocam"
                            : artifact.kind === "trace"
                              ? "analytics"
                              : artifact.kind === "screenshot"
                                ? "image"
                                : "description"
                        return (
                          <a
                            key={artifact.name}
                            href={resolveUrl(artifact.url)}
                            target="_blank"
                            rel="noreferrer"
                            className="flex items-center justify-between gap-3 rounded-xl border border-border/70 bg-background hover:bg-secondary/40 px-3.5 py-2.5 text-xs transition"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <span className="material-symbols-outlined text-primary text-base shrink-0">{icon}</span>
                              <div className="min-w-0">
                                <div className="font-medium text-foreground">{translateArtifactKind(artifact.kind)}</div>
                                <div className="text-[10px] text-muted-foreground truncate">{artifact.name}</div>
                              </div>
                            </div>
                            <span className="material-symbols-outlined text-muted-foreground text-sm shrink-0">
                              open_in_new
                            </span>
                          </a>
                        )
                      })}
                    </div>
                  ) : (
                    <EmptyState title={t("standalone.noArtifacts")} description="" />
                  )
                ) : null}

                {detailTab === "logs" ? (
                  <LogPanel
                    noCard
                    title={t("standalone.tabLogs")}
                    content={
                      activeChildRun?.logs.join("\n") ||
                      selectedTaskRun?.logs.join("\n") ||
                      t("runs.noLogOutput")
                    }
                    className="h-[24rem] border border-border/80 bg-black/95 rounded-xl font-mono text-xs leading-relaxed text-emerald-400 p-3"
                  />
                ) : null}
              </div>
            </div>
          </div>
        </div>
      </main>

      {lightboxUrl ? (
        <div
          onClick={() => setLightboxUrl(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-6 cursor-zoom-out"
        >
          <img
            src={lightboxUrl}
            alt="Screenshot"
            className="max-h-full max-w-full rounded-xl border border-white/10 shadow-2xl object-contain"
          />
        </div>
      ) : null}
    </div>
  )
}
