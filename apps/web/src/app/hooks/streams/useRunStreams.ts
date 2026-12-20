import { useEffect, useMemo } from "react"
import type { ExecutionRun } from "@browsewright/shared"
import { apiRoutes, streamUrl } from "../../apiRoutes.js"
import type { WorkspaceEffectsParams } from "../types.js"
import { useEntityStream } from "./useEntityStream.js"
import type { ProjectSync } from "./useProjectSync.js"

type RunStreamParams = Pick<WorkspaceEffectsParams,
  | "activeRun"
  | "activeSection"
  | "projectRuns"
  | "selectedCase"
  | "selectedProjectId"
  | "setActiveRun"
  | "setWorkbenchVerificationRunId"
>

const isTerminal = (status: ExecutionRun["status"]) =>
  status === "passed" || status === "failed" || status === "cancelled" || status === "interrupted"

export function useRunStreams({
  activeRun,
  activeSection,
  projectRuns,
  selectedCase,
  selectedProjectId,
  setActiveRun,
  setWorkbenchVerificationRunId,
}: RunStreamParams, sync: ProjectSync) {
  useEffect(() => {
    if (!activeRun || activeRun.kind !== "temporary") return
    if (activeSection !== "cases" && activeSection !== "workbench") return
    if (selectedCase && activeRun.testCaseId === selectedCase.id) return
    setActiveRun(null)
    setWorkbenchVerificationRunId(null)
  }, [activeSection, selectedCase?.id, activeRun?.id, activeRun?.kind, activeRun?.testCaseId, selectedCase, setActiveRun, setWorkbenchVerificationRunId])

  useEffect(() => {
    if (!activeRun || !selectedCase) return
    if (activeRun.kind !== "temporary") return
    if (activeRun.testCaseId !== selectedCase.id) return
    setWorkbenchVerificationRunId((current) => (current === activeRun.id ? current : activeRun.id))
  }, [activeRun?.id, activeRun?.kind, activeRun?.testCaseId, selectedCase?.id, setWorkbenchVerificationRunId])

  useEffect(() => {
    if (!activeRun || activeRun.kind === "temporary") return
    if (selectedProjectId && activeRun.projectId !== selectedProjectId) {
      setActiveRun(null)
      return
    }
    const synced = projectRuns.find((item) => item.id === activeRun.id)
    if (synced && synced !== activeRun) {
      setActiveRun(synced)
    }
  }, [projectRuns, activeRun, selectedProjectId, setActiveRun])

  const streamTarget = useMemo(() => (activeRun ? streamUrl(apiRoutes.runs.stream(activeRun.id)) : null), [activeRun?.id])

  useEntityStream<ExecutionRun>(streamTarget, (run) => {
    setActiveRun(run)
    if (isTerminal(run.status) && selectedProjectId) {
      sync.onTerminal(run.id, ["runs", "cases"])
    }
  })
}
