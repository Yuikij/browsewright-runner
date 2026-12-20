import { useMemo, useState, useEffect } from "react"

import type { ExecutionStep, ExecutionRun, TaskKind } from "@browsewright/shared"
import type { ReadyWorkspaceController } from "../useWorkspaceController"
import { request } from "../api"
import { apiRoutes } from "../apiRoutes"
import { RunDetail } from "./runs/RunDetail"
import { RunsList } from "./runs/RunsList"

type RunsSectionProps = {
  controller: ReadyWorkspaceController
}

export function RunsSection({ controller }: RunsSectionProps) {
  const {
    busy,
    tasks,
    selectedProject,
    projectRuns,
    taskRuns,
    activeRun,
    activeTaskRun,
    allCases,
    submitRunHumanInput,
    setActiveRun,
    setActiveTaskRunId,
    clearRuns,
    deleteRun,
    deleteRunArtifacts,
  } = controller

  const [viewMode, setViewMode] = useState<"list" | "detail">("list")
  const [humanInputValue, setHumanInputValue] = useState("")
  
  // Custom view states for RunsSection
  const [statusFilter, setStatusFilter] = useState<"all" | "running" | "passed" | "failed">("all")
  const [detailTab, setDetailTab] = useState<"steps" | "logs" | "meta">("steps")
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null)

  const runCaseMap = useMemo(() => new Map(allCases.map((item) => [item.id, item])), [allCases])
  const taskMap = useMemo(() => new Map(tasks.map((item) => [item.id, item])), [tasks])
  const executionRuns = useMemo(() => projectRuns.filter((run) => run.kind !== "verification" && run.kind !== "temporary"), [projectRuns])
  const temporaryRuns = useMemo(() => {
    // 用 activeRun 的实时流数据覆盖列表中的同一条记录；刚启动还没进列表的在线运行也补进来。
    const list = projectRuns
      .filter((run) => run.kind === "temporary")
      .map((run) => (activeRun && run.id === activeRun.id ? activeRun : run))
    const activeIsLive = activeRun && activeRun.status !== "passed" && activeRun.status !== "failed" && activeRun.status !== "cancelled" && activeRun.status !== "interrupted"
    if (activeRun?.kind === "temporary" && activeIsLive && !list.some((run) => run.id === activeRun.id)) {
      list.unshift(activeRun)
    }
    return list
  }, [projectRuns, activeRun])
  const taskRunsWithCurrentRun = useMemo(() => {
    return taskRuns.map((taskRun) => ({
      taskRun,
      currentRun: taskRun.currentRunId ? executionRuns.find((run) => run.id === taskRun.currentRunId) ?? null : null,
    }))
  }, [taskRuns, executionRuns])

  const standaloneRuns = useMemo(
    () => executionRuns.filter((run) => !run.taskRunId),
    [executionRuns],
  )

  const timelineItems = useMemo(() => {
    const items = [
      ...taskRunsWithCurrentRun.map(({ taskRun, currentRun }) => ({
        kind: "workflow" as const,
        id: taskRun.id,
        status: taskRun.status,
        startedAt: taskRun.startedAt,
        taskRun,
        currentRun,
      })),
      ...standaloneRuns.map((run) => ({
        kind: "script" as const,
        id: run.id,
        status: run.status,
        startedAt: run.startedAt,
        run,
      })),
    ]
    return items.sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt))
  }, [taskRunsWithCurrentRun, standaloneRuns])

  const filteredTimelineItems = useMemo(() => {
    return timelineItems.filter((item) => {
      if (statusFilter === "all") return true
      if (statusFilter === "running") return item.status === "running" || item.status === "queued" || item.status === "awaiting_human"
      if (statusFilter === "passed") return item.status === "passed"
      if (statusFilter === "failed") return item.status === "failed"
      return true
    })
  }, [timelineItems, statusFilter])

  const currentTaskRuns = useMemo(() => {
    if (!activeTaskRun) {
      return activeRun ? [activeRun] : []
    }
    return executionRuns
      .filter((run) => run.taskRunId === activeTaskRun.id)
      .sort((left, right) => {
        const leftOrder = left.batchOrder ?? Number.MAX_SAFE_INTEGER
        const rightOrder = right.batchOrder ?? Number.MAX_SAFE_INTEGER
        if (leftOrder !== rightOrder) {
          return leftOrder - rightOrder
        }
        return new Date(right.startedAt).getTime() - new Date(left.startedAt).getTime()
      })
  }, [executionRuns, activeRun, activeTaskRun])

  const executionActiveRun = useMemo(() => (activeRun?.kind === "execution" ? activeRun : activeRun?.kind === "temporary" ? activeRun : null), [activeRun])
  const executionReplayVideo = useMemo(
    () => executionActiveRun?.artifacts.find((artifact) => artifact.kind === "video")?.url,
    [executionActiveRun?.artifacts],
  )
  const executionPassCount = useMemo(() => executionRuns.filter((run) => run.status === "passed").length, [executionRuns])
  const executionFailCount = useMemo(() => executionRuns.filter((run) => run.status === "failed").length, [executionRuns])
  const hasActiveExecution = useMemo(
    () => executionRuns.some((run) => run.status === "queued" || run.status === "running" || run.status === "awaiting_human"),
    [executionRuns],
  )
  const awaitingHumanRun = useMemo(() => executionActiveRun?.status === "awaiting_human" ? executionActiveRun : null, [executionActiveRun])
  const currentCase = executionActiveRun ? runCaseMap.get(executionActiveRun.testCaseId) : null
  const activeControlTarget = useMemo<{ kind: TaskKind; id: string } | null>(() => {
    if (activeTaskRun?.id) {
      return { kind: "task-run", id: activeTaskRun.id }
    }
    if (executionActiveRun?.id) {
      return { kind: "run", id: executionActiveRun.id }
    }
    return null
  }, [activeTaskRun?.id, executionActiveRun?.id])

  const [lastActiveRunId, setLastActiveRunId] = useState<string | null>(null)
  const [lastActiveTaskRunId, setLastActiveTaskRunId] = useState<string | null>(null)

  useEffect(() => {
    if (activeRun && activeRun.id !== lastActiveRunId) {
      setViewMode("detail")
      setLastActiveRunId(activeRun.id)
    }
    if (activeTaskRun && activeTaskRun.id !== lastActiveTaskRunId) {
      setViewMode("detail")
      setLastActiveTaskRunId(activeTaskRun.id)
    }
  }, [activeRun?.id, activeTaskRun?.id, lastActiveRunId, lastActiveTaskRunId])

  useEffect(() => {
    if (executionActiveRun?.status === "running" || executionActiveRun?.status === "queued" || executionActiveRun?.status === "awaiting_human" || activeTaskRun?.status === "running") {
      setViewMode("detail")
    }
  }, [executionActiveRun?.status, activeTaskRun?.status, executionActiveRun?.id, activeTaskRun?.id])

  useEffect(() => {
    setHumanInputValue("")
  }, [awaitingHumanRun?.id, awaitingHumanRun?.pendingHumanHandoff?.id])

  const handleOpenTask = (taskRunId: string, run?: ExecutionRun | null) => {
    setActiveTaskRunId(taskRunId)
    if (run) {
      setActiveRun(run)
    } else {
      setActiveRun(null)
    }
    setViewMode("detail")
  }

  const handleOpenTemporaryRun = (run: ExecutionRun) => {
    setActiveTaskRunId(null)
    setActiveRun(run)
    setViewMode("detail")
  }

  const handleDeleteRun = async (runId: string) => {
    const ok = await deleteRun(runId)
    if (ok && activeRun?.id === runId) {
      setActiveRun(null)
      setViewMode("list")
    }
  }

  const handleDeleteRunArtifacts = async (runId: string) => {
    const ok = await deleteRunArtifacts(runId)
    if (ok && activeRun?.id === runId) {
      try {
        const refreshed = await request<ExecutionRun>(apiRoutes.runs.detail(runId))
        setActiveRun(refreshed.data)
      } catch {
        setActiveRun(null)
      }
    }
  }

  const groupedSteps = useMemo(() => {
    if (!executionActiveRun?.steps) return []
    const groups: { parent: ExecutionStep, children: ExecutionStep[] }[] = []
    
    for (const step of executionActiveRun.steps) {
      if (step.kind === "business_step") {
        if (groups.length > 0) {
          groups[groups.length - 1].children.push(step)
        } else {
          groups.push({ parent: step, children: [] })
        }
      } else {
        groups.push({ parent: step, children: [] })
      }
    }
    return groups
  }, [executionActiveRun?.steps])


  if (viewMode === "list") {
    return (
      <RunsList
        activeTaskRunId={activeTaskRun?.id ?? null}
        busy={busy}
        executionFailCount={executionFailCount}
        executionPassCount={executionPassCount}
        executionRuns={executionRuns}
        filteredTimelineItems={filteredTimelineItems}
        hasActiveExecution={hasActiveExecution}
        onClearRuns={() => clearRuns(selectedProject.id)}
        onDeleteRun={handleDeleteRun}
        onDeleteTemporaryRun={handleDeleteRun}
        onOpenTask={handleOpenTask}
        onOpenTemporaryRun={handleOpenTemporaryRun}
        standaloneCount={standaloneRuns.length}
        temporaryRuns={temporaryRuns}
        runCaseMap={runCaseMap}
        statusFilter={statusFilter}
        taskMap={taskMap}
        taskRuns={taskRuns}
        onStatusFilterChange={setStatusFilter}
      />
    )
  }

  return (
    <RunDetail
      activeControlTarget={activeControlTarget}
      activeTaskRun={activeTaskRun}
      awaitingHumanRun={awaitingHumanRun}
      busy={busy}
      currentCase={currentCase ?? null}
      currentTaskRuns={currentTaskRuns}
      detailTab={detailTab}
      executionActiveRun={executionActiveRun}
      executionReplayVideo={executionReplayVideo}
      groupedSteps={groupedSteps}
      humanInputValue={humanInputValue}
      lightboxUrl={lightboxUrl}
      onBack={() => setViewMode("list")}
      onControlSettled={() => undefined}
      onHumanInputChange={setHumanInputValue}
      onOpenWorkbenchRepair={() => {
        controller.setActiveSection("workbench")
      }}
      onDeleteRun={handleDeleteRun}
      onDeleteRunArtifacts={handleDeleteRunArtifacts}
      onSelectDetailTab={setDetailTab}
      onSelectRun={setActiveRun}
      onSetLightboxUrl={setLightboxUrl}
      onSubmitHumanInput={async () => {
        if (!awaitingHumanRun?.pendingHumanHandoff) {
          return
        }
        await submitRunHumanInput(awaitingHumanRun.id, awaitingHumanRun.pendingHumanHandoff.id, humanInputValue)
        setHumanInputValue("")
      }}
      runCaseMap={runCaseMap}
      taskMap={taskMap}
    />
  )
}
