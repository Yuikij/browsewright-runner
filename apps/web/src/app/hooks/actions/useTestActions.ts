import type { WorkspaceActionParams } from "../types.js"
import { request, type RequestError } from "../../api.js"
import { apiRoutes } from "../../apiRoutes.js"
import { useConfirm } from "../../components/ui/confirm.js"
import { t } from "../../../i18n/index.js"
import type {
  ConflictTaskResponse,
  CreateScriptVersionResponse,
  ExecutionRun,
  StartRunResponse,
  TestCase,
} from "@browsewright/shared"

type StartupConflictPayload = ConflictTaskResponse & {
  run?: ExecutionRun
  sessionId?: string
}

const isStartupConflictPayload = (value: unknown): value is StartupConflictPayload => {
  if (!value || typeof value !== "object") {
    return false
  }

  const candidate = value as Partial<StartupConflictPayload>
  return candidate.conflict === true
    && typeof candidate.kind === "string"
    && typeof candidate.id === "string"
    && typeof candidate.status === "string"
}

const getStartupConflict = (reason: unknown): StartupConflictPayload | null => {
  const err = reason as RequestError<StartupConflictPayload>
  return err.status === 409 && isStartupConflictPayload(err.data) ? err.data : null
}

export function useTestActions(params: WorkspaceActionParams, refreshWorkspace: (id?: string | null) => Promise<void>) {
  const confirm = useConfirm()
  const {
    selectedProjectId,
    selectedProject,
    selectedCase,
    caseForm,
    setBusy,
    setError,
    setSuccessMessage,
    setSelectedCaseId,
    setSelectedScriptId,
    setActiveRun,
    setWorkbenchVerificationRunId,
    setActiveTaskRunId,
    setActiveRecorderSessionId,
    loadTestCases,
    loadAllTestCases,
    loadScripts,
    loadProjectResources,
  } = params

  const adoptRunConflict = async (reason: unknown): Promise<boolean> => {
    const conflict = getStartupConflict(reason)
    if (conflict?.kind !== "run") return false
    const adoptedRun = await request<ExecutionRun>(apiRoutes.runs.detail(conflict.id)).then((result) => result.data)
    setActiveRun(adoptedRun)
    setWorkbenchVerificationRunId(adoptedRun.id)
    setError(t("actions.adoptedRun", { status: conflict.status }))
    return true
  }

  const saveTestCase = async () => {
    if (!selectedProject) return false

    setBusy(true)
    setError(null)
    setSuccessMessage(null)
    try {
      const result = await request<TestCase>(apiRoutes.testCases.create(), {
        method: "POST",
        body: JSON.stringify({
          ...caseForm,
          projectId: selectedProject.id,
          bugId: caseForm.bugId || undefined,
          note: caseForm.note || undefined,
          aiScript: caseForm.aiScript || undefined,
          steps: caseForm.steps.filter(Boolean),
        }),
      })
      await refreshWorkspace(selectedProject.id)
      await Promise.all([
        loadTestCases(selectedProject.id),
        loadAllTestCases(),
      ])
      if (result.data?.id) {
        setSelectedCaseId(result.data.id)
      }
      setSuccessMessage(t("actions.caseSaved"))
      setTimeout(() => setSuccessMessage(null), 3000)
      return true
    } catch (reason) {
      setError((reason as Error).message)
      return false
    } finally {
      setBusy(false)
    }
  }

  const deleteTestCase = async (testCaseId: string) => {
    if (!selectedProject) return false

    if (!await confirm(t("actions.caseDeleteConfirm"))) {
      return false
    }

    setBusy(true)
    setError(null)
    setSuccessMessage(null)
    try {
      await request(apiRoutes.testCases.remove(testCaseId), { method: "DELETE" })
      await Promise.all([loadTestCases(selectedProject.id), loadAllTestCases(), loadProjectResources(selectedProject.id)])
      setSuccessMessage(t("actions.caseDeleted"))
      setTimeout(() => setSuccessMessage(null), 3000)
      return true
    } catch (reason) {
      setError((reason as Error).message)
      return false
    } finally {
      setBusy(false)
    }
  }

  const startVerification = async (scriptId: string, url?: string) => {
    if (!selectedProject || !selectedCase) {
      setError(t("actions.selectCaseScriptFirst"))
      return
    }

    setBusy(true)
    setError(null)
    setActiveTaskRunId(null)
    setActiveRecorderSessionId(null)
    setActiveRun(null)
    setWorkbenchVerificationRunId(null)
    try {
      const result = await request<StartRunResponse>(apiRoutes.runs.create(), {
        method: "POST",
        body: JSON.stringify({
          projectId: selectedProject.id,
          testCaseId: selectedCase.id,
          scriptId,
          url: url?.trim() || undefined,
          kind: "temporary",
        }),
      })
      setActiveRun(result.data.run)
      setWorkbenchVerificationRunId(result.data.run.id)
    } catch (reason) {
      if (await adoptRunConflict(reason)) return
      setError((reason as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const startRun = async (url?: string) => {
    if (!selectedProject || !selectedCase?.latestScriptId) return

    setBusy(true)
    setError(null)
    setActiveTaskRunId(null)
    setActiveRecorderSessionId(null)
    setActiveRun(null)
    setWorkbenchVerificationRunId(null)
    try {
      const result = await request<StartRunResponse>(apiRoutes.runs.create(), {
        method: "POST",
        body: JSON.stringify({
          projectId: selectedProject.id,
          testCaseId: selectedCase.id,
          scriptId: selectedCase.latestScriptId,
          url: url?.trim() || undefined,
          kind: "temporary",
        }),
      })
      setActiveRun(result.data.run)
    } catch (reason) {
      if (await adoptRunConflict(reason)) return
      setError((reason as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const submitRunHumanInput = async (runId: string, handoffId: string, value: string) => {
    setBusy(true)
    setError(null)
    try {
      const result = await request<ExecutionRun>(apiRoutes.runs.humanInput(runId), {
        method: "POST",
        body: JSON.stringify({ handoffId, value }),
      })
      setActiveRun(result.data)
      if (selectedProject && result.data.kind !== "temporary") {
        await loadProjectResources(selectedProject.id)
      }
      return result.data
    } catch (reason) {
      setError((reason as Error).message)
      throw reason
    } finally {
      setBusy(false)
    }
  }

  const saveEditedScript = async (code: string, baseScriptId?: string, editPrompt?: string) => {
    if (!selectedCase) {
      throw new Error(t("actions.selectCaseFirst"))
    }
    setBusy(true)
    setError(null)
    try {
      const result = await request<CreateScriptVersionResponse>(apiRoutes.testCases.createScriptVersion(selectedCase.id), {
        method: "POST",
        body: JSON.stringify({ code, baseScriptId, prompt: editPrompt }),
      })
      await loadScripts(selectedCase.id)
      setSelectedScriptId(result.data.script.id)
      if (selectedProject) {
        await loadProjectResources(selectedProject.id)
      }
      return result.data.script
    } catch (reason) {
      setError((reason as Error).message)
      throw reason
    } finally {
      setBusy(false)
    }
  }

  const deleteScriptVersion = async (scriptId: string) => {
    if (!selectedCase) {
      throw new Error(t("actions.selectCaseFirst"))
    }
    setBusy(true)
    setError(null)
    try {
      await request(apiRoutes.testCases.script(selectedCase.id, scriptId), {
        method: "DELETE",
      })
      await loadScripts(selectedCase.id)
      if (selectedProject) {
        await loadProjectResources(selectedProject.id)
      }
    } catch (reason) {
      setError((reason as Error).message)
      throw reason
    } finally {
      setBusy(false)
    }
  }

  const deleteScriptVersions = async (scriptIds: string[]) => {
    if (!selectedCase) {
      throw new Error(t("actions.selectCaseFirst"))
    }
    setBusy(true)
    setError(null)
    try {
      await Promise.all(
        scriptIds.map((scriptId) =>
          request(apiRoutes.testCases.script(selectedCase.id, scriptId), {
            method: "DELETE",
          })
        )
      )
      await loadScripts(selectedCase.id)
      if (selectedProject) {
        await loadProjectResources(selectedProject.id)
      }
    } catch (reason) {
      setError((reason as Error).message)
      throw reason
    } finally {
      setBusy(false)
    }
  }

  return {
    saveTestCase,
    deleteTestCase,
    startVerification,
    startRun,
    submitRunHumanInput,
    saveEditedScript,
    deleteScriptVersion,
    deleteScriptVersions,
  }
}
