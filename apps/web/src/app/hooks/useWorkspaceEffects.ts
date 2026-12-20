import { useEffect, useRef } from "react"
import type { ActiveTasksResponse, RecorderSession, TaskRun } from "@browsewright/shared"
import { request } from "../api.js"
import { apiRoutes } from "../apiRoutes.js"
import { sectionAllows, writeHash } from "../hashRouter.js"
import type { WorkspaceEffectsParams } from "./types.js"
import { useRecorderStreams } from "./streams/useRecorderStreams.js"
import { useRunStreams } from "./streams/useRunStreams.js"
import { useTaskRunStreams } from "./streams/useTaskRunStreams.js"
import { useProjectSync } from "./streams/useProjectSync.js"

export type WorkspaceEffectParams = WorkspaceEffectsParams

export function useWorkspaceEffects(params: WorkspaceEffectsParams) {
  const projectSync = useProjectSync({
    selectedProjectId: params.selectedProjectId,
    loaders: params.refreshLoaders,
  })

  useRunStreams(params, projectSync)
  useTaskRunStreams(params, projectSync)
  useRecorderStreams(params, projectSync)

  const {
    selectedProject, lastTargetUrlId, setLastTargetUrlId, selectedTask,
    setTaskForm, selectedCase, setCaseForm, activeRun, setActiveRun,
    loadRun, selectedProjectId, setTaskRuns,
    activeTaskRun, activeRecorderSession, setRecorderSessions,
    selectedCaseId, initialized, activeSection, selectedTaskId,
    parseHash, setActiveSection, setSelectedProjectId, setSelectedTaskId,
    setSelectedCaseId, setActiveTaskRunId, setActiveRecorderSessionId,
  } = params
  const rehydratedRef = useRef(false)

  useEffect(() => {
    if (!selectedProject) return
    const urls = selectedProject.targetUrls ?? []
    const matched = lastTargetUrlId && urls.find((u) => u.id === lastTargetUrlId)
    if (matched) return
    const primary = urls.find((u) => u.isPrimary) ?? urls[0]
    const nextId = primary?.id ?? ""
    setLastTargetUrlId(nextId)
    if (typeof window !== "undefined") {
      if (nextId) localStorage.setItem("browsewright_last_target_url_id", nextId)
      else localStorage.removeItem("browsewright_last_target_url_id")
    }
  }, [selectedProject?.id, selectedProject?.targetUrls, lastTargetUrlId, setLastTargetUrlId])

  useEffect(() => {
    if (!selectedTask) return
    setTaskForm({
      id: selectedTask.id,
      name: selectedTask.name,
      description: selectedTask.description ?? "",
      items: selectedTask.items.map((item) => ({
        caseId: item.caseId,
        targetUrlId: item.targetUrlId,
        onFailure: item.onFailure,
        when: item.when,
        continueSession: item.continueSession,
        stealth: item.stealth,
      })),
      executionMode: selectedTask.executionMode ?? { kind: "oneshot" },
    })
  }, [selectedTask?.id, selectedTask, setTaskForm])

  useEffect(() => {
    if (!selectedCase) return
    setCaseForm({
      id: selectedCase.id,
      caseCode: selectedCase.caseCode,
      moduleName: selectedCase.moduleName,
      moduleId: selectedCase.moduleId ?? "",
      purpose: selectedCase.purpose,
      dependencyCaseIds: selectedCase.dependencyCaseIds,
      authProfileId: selectedCase.authProfileId ?? undefined,
      steps: selectedCase.steps.length ? selectedCase.steps : [""],
      expectedResult: selectedCase.expectedResult,
      testType: selectedCase.testType,
      bugId: selectedCase.bugId ?? "",
      note: selectedCase.note ?? "",
      aiScript: selectedCase.aiScript ?? "",
      defaultTargetUrlId: selectedCase.defaultTargetUrlId ?? undefined,
      apiIntended: Boolean(selectedCase.apiIntended),
    })
  }, [selectedCase?.id, selectedCase, setCaseForm])

  useEffect(() => {
    if (!initialized) return
    const currentHash = parseHash()
    if (!rehydratedRef.current && (currentHash.runId || currentHash.taskRunId || currentHash.recorderSessionId)) {
      return
    }

    const runLive = activeRun?.status === "running"
      || activeRun?.status === "paused"
      || activeRun?.status === "awaiting_human"
      || activeRun?.status === "cancelling"
      || activeRun?.status === "queued"
    const recorderLive = activeRecorderSession?.status === "running"
      || activeRecorderSession?.status === "paused"
      || activeRecorderSession?.status === "starting"
    const hashRunId = activeSection === "runs"
      ? activeTaskRun?.id
        ? null
        : activeRun?.id
      : activeSection === "workbench" && runLive
      ? activeRun?.id
      : null
    const hashTaskRunId = activeSection === "runs" ? activeTaskRun?.id : null
    const hashRecorderSessionId = activeSection === "runs"
      ? activeRecorderSession?.id
      : recorderLive
      ? activeRecorderSession?.id
      : null

    writeHash({
      section: activeSection,
      projectId: selectedProjectId,
      taskId: selectedTaskId,
      caseId: selectedCaseId,
      runId: hashRunId,
      taskRunId: hashTaskRunId,
      recorderSessionId: hashRecorderSessionId,
    })
  }, [activeSection, selectedProjectId, selectedTaskId, selectedCaseId, initialized, parseHash, activeRun?.id, activeRun?.status, activeTaskRun?.id, activeTaskRun?.status, activeRecorderSession?.id, activeRecorderSession?.status])

  useEffect(() => {
    const handleHashChange = () => {
      const hashData = parseHash()
      setActiveSection((curr) => (curr !== hashData.section ? hashData.section : curr))
      if (sectionAllows(hashData.section, "projectId")) {
        setSelectedProjectId((curr) => (curr !== hashData.projectId ? hashData.projectId : curr))
      }
      if (sectionAllows(hashData.section, "taskId")) {
        setSelectedTaskId((curr) => (curr !== hashData.taskId ? hashData.taskId : curr))
      }
      if (sectionAllows(hashData.section, "caseId")) {
        setSelectedCaseId((curr) => (curr !== hashData.caseId ? hashData.caseId : curr))
      }
      if (sectionAllows(hashData.section, "runId")) {
        if (hashData.runId) {
          const runId = hashData.runId
          void loadRun(runId).then((run) => {
            if (run && parseHash().runId === runId) setActiveRun(run)
          }).catch(() => undefined)
        } else if (hashData.section === "workbench" || (hashData.section === "runs" && !hashData.taskRunId)) {
          setActiveRun(null)
        }
      }
      if (sectionAllows(hashData.section, "taskRunId")) {
        if (hashData.taskRunId) {
          const taskRunId = hashData.taskRunId
          request<TaskRun>(apiRoutes.taskRuns.detail(taskRunId))
            .then((res) => {
              if (parseHash().taskRunId !== taskRunId) return
              setTaskRuns((current) => {
                const next = current.filter((item) => item.id !== res.data.id)
                return [res.data, ...next]
              })
              setActiveTaskRunId?.(res.data.id)
            })
            .catch(() => undefined)
        } else if (hashData.section === "runs") {
          setActiveTaskRunId?.(null)
        }
      }
      if (sectionAllows(hashData.section, "recorderSessionId")) {
        if (hashData.recorderSessionId) {
          const recorderSessionId = hashData.recorderSessionId
          request<RecorderSession>(apiRoutes.recorderSessions.detail(recorderSessionId))
            .then((res) => {
              if (parseHash().recorderSessionId !== recorderSessionId) return
              setRecorderSessions((current) => {
                const next = current.filter((item) => item.id !== res.data.id)
                return [res.data, ...next]
              })
              setActiveRecorderSessionId?.(res.data.id)
            })
            .catch(() => undefined)
        } else if (hashData.section === "runs") {
          setActiveRecorderSessionId?.(null)
        }
      }
    }

    window.addEventListener("hashchange", handleHashChange)
    return () => {
      window.removeEventListener("hashchange", handleHashChange)
    }
  }, [parseHash, setActiveSection, setSelectedProjectId, setSelectedTaskId, setSelectedCaseId, loadRun, setActiveRun, setTaskRuns, setActiveTaskRunId, setRecorderSessions, setActiveRecorderSessionId])

  useEffect(() => {
    if (!initialized || !selectedProjectId) return
    if (rehydratedRef.current) return
    rehydratedRef.current = true

    const hashData = parseHash()
    const adoptRun = (id: string) => {
      void loadRun(id).then((run) => {
        if (run) setActiveRun(run)
      }).catch(() => undefined)
    }
    const adoptTaskRun = (id: string) => {
      request<TaskRun>(apiRoutes.taskRuns.detail(id))
        .then((res) => {
          setTaskRuns((current) => {
            const next = current.filter((item) => item.id !== res.data.id)
            return [res.data, ...next]
          })
          setActiveTaskRunId?.(res.data.id)
        })
        .catch(() => undefined)
    }
    const adoptRecorder = (id: string) => {
      request<RecorderSession>(apiRoutes.recorderSessions.detail(id))
        .then((res) => {
          setRecorderSessions((current) => {
            const next = current.filter((item) => item.id !== res.data.id)
            return [res.data, ...next]
          })
          setActiveRecorderSessionId?.(res.data.id)
        })
        .catch(() => undefined)
    }

    let adoptedRun = false
    let adoptedTaskRun = false
    let adoptedRecorder = false

    if (hashData.runId) { adoptRun(hashData.runId); adoptedRun = true }
    if (hashData.taskRunId) { adoptTaskRun(hashData.taskRunId); adoptedTaskRun = true }
    if (hashData.recorderSessionId) { adoptRecorder(hashData.recorderSessionId); adoptedRecorder = true }

    if (adoptedRun && adoptedTaskRun && adoptedRecorder) return

    request<ActiveTasksResponse>(apiRoutes.projects.activeTasks(selectedProjectId))
      .then((res) => {
        if (!adoptedRun && res.data.runs[0]) setActiveRun(res.data.runs[0])
        if (!adoptedTaskRun && res.data.taskRuns[0]) {
          const adopted = res.data.taskRuns[0]
          setTaskRuns((current) => {
            const next = current.filter((item) => item.id !== adopted.id)
            return [adopted, ...next]
          })
          setActiveTaskRunId?.(adopted.id)
        }
        if (!adoptedRecorder && res.data.recorderSessions[0]) {
          const adopted = res.data.recorderSessions[0]
          setRecorderSessions((current) => {
            const next = current.filter((item) => item.id !== adopted.id)
            return [adopted, ...next]
          })
          setActiveRecorderSessionId?.(adopted.id)
        }
      })
      .catch(() => undefined)
  }, [initialized, selectedProjectId, parseHash, loadRun, setActiveRun, setTaskRuns, setRecorderSessions, setActiveTaskRunId, setActiveRecorderSessionId])
}
