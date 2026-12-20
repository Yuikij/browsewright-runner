import { useCallback, useEffect, useMemo, useState } from "react"
import type {
  ExecutionRun,
  Project,
  UpsertProjectRequest,
  UpsertTaskRequest,
  UpsertTestCaseRequest,
} from "@browsewright/shared"
import { defaultScriptPrompt, type WorkspaceSection } from "./constants.js"
import { parseHash } from "./hashRouter.js"
import { useWorkspaceData } from "./useWorkspaceData.js"
import { useWorkspaceEffects } from "./hooks/useWorkspaceEffects.js"
import { useWorkspaceActions } from "./useWorkspaceActions.js"
import { emptyCaseForm, emptyProjectForm, emptyTaskForm } from "./workspaceForms.js"

export function useWorkspaceController() {
  const [activeSection, setActiveSection] = useState<WorkspaceSection>(() => parseHash().section)
  const [loginFocus, setLoginFocus] = useState<{ projectId: string; profileId: string; targetUrlId?: string } | null>(null)
  const [initialized, setInitialized] = useState(false)
  const [activeTaskRunId, setActiveTaskRunId] = useState<string | null>(null)
  const [activeRecorderSessionId, setActiveRecorderSessionId] = useState<string | null>(null)
  const [prompt, setPrompt] = useState(defaultScriptPrompt)
  const [activeRun, setActiveRun] = useState<ExecutionRun | null>(null)
  const [workbenchVerificationRunId, setWorkbenchVerificationRunId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [successMessage, setSuccessMessage] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [lastTargetUrlId, setLastTargetUrlId] = useState(() => {
    if (typeof window === "undefined") return ""
    return localStorage.getItem("browsewright_last_target_url_id") || ""
  })
  const [projectForm, setProjectForm] = useState<UpsertProjectRequest>(emptyProjectForm)
  const [taskForm, setTaskForm] = useState<Omit<UpsertTaskRequest, "projectId">>(emptyTaskForm)
  const [caseForm, setCaseForm] = useState<Omit<UpsertTestCaseRequest, "projectId">>(emptyCaseForm)

  const [theme, setThemeState] = useState<"light" | "dark">(() => {
    if (typeof window === "undefined") return "light"
    return (localStorage.getItem("browsewright_theme") as "light" | "dark") || "light"
  })

  const setTheme = useCallback((nextTheme: "light" | "dark") => {
    setThemeState(nextTheme)
    if (typeof window !== "undefined") {
      localStorage.setItem("browsewright_theme", nextTheme)
      if (nextTheme === "dark") {
        document.documentElement.classList.add("dark")
      } else {
        document.documentElement.classList.remove("dark")
      }
    }
  }, [])

  useEffect(() => {
    if (theme === "dark") {
      document.documentElement.classList.add("dark")
    } else {
      document.documentElement.classList.remove("dark")
    }
  }, [theme])

  const data = useWorkspaceData(setError)
  const {
    projects, setProjects,
    selectedProjectId, setSelectedProjectId,
    tasks, setTasks,
    selectedTaskId, setSelectedTaskId,
    testCases, setTestCases,
    allCases, setAllCases,
    modules, setModules,
    authProfiles, setAuthProfiles,
    projectRuns, setProjectRuns,
    taskRuns, setTaskRuns,
    recorderSessions, setRecorderSessions,
    scripts, setScripts,
    selectedScriptId, setSelectedScriptId,
    selectedCaseId, setSelectedCaseId,
    loadProjects,
    loadTasks,
    loadTestCases,
    loadProjectResources,
    loadTaskRunsForTask,
    loadScripts,
    loadRun,
    loadAllTestCases,
    refreshLoaders,
    selectedProject,
    selectedTask,
    selectedCase,
    latestScript,
    selectedScript,
    dependencyCaseCandidates,
    selectedCaseDependencies,
    passCount,
    failCount,
    activeCount,
    executionRate,
  } = data

  useEffect(() => {
    Promise.all([loadProjects(), loadAllTestCases()])
      .catch((reason) => setError((reason as Error).message))
      .finally(() => setInitialized(true))
  }, [])

  const activeTaskRun = useMemo(() => taskRuns.find((item) => item.id === activeTaskRunId) ?? null, [taskRuns, activeTaskRunId])
  const activeRecorderSession = useMemo(() => recorderSessions.find((item) => item.id === activeRecorderSessionId) ?? null, [recorderSessions, activeRecorderSessionId])

  useWorkspaceEffects({
    selectedProject, lastTargetUrlId, setLastTargetUrlId, selectedTask,
    taskForm, setTaskForm, selectedCase, caseForm, setCaseForm,
    activeRun, setActiveRun, setWorkbenchVerificationRunId, projectRuns,
    loadRun, selectedProjectId, loadProjectResources, refreshLoaders,
    activeTaskRun, setTaskRuns, taskRuns,
    activeRecorderSession, setRecorderSessions,
    recorderSessions, selectedCaseId, loadScripts,
    setBusy, setError, initialized, activeSection, selectedTaskId,
    parseHash, setActiveSection, setSelectedProjectId, setSelectedTaskId,
    setSelectedCaseId, setActiveTaskRunId, setActiveRecorderSessionId,
  })

  const actions = useWorkspaceActions({
    selectedProjectId,
    selectedProject,
    selectedTaskId,
    selectedTask,
    selectedCase,
    prompt,
    projectForm,
    taskForm,
    caseForm,
    lastTargetUrlId,
    setBusy,
    setError,
    setSuccessMessage,
    setSelectedProjectId,
    setSelectedTaskId,
    setSelectedCaseId,
    setSelectedScriptId,
    setActiveRun,
    setWorkbenchVerificationRunId,
    setActiveTaskRunId,
    setActiveRecorderSessionId,
    setActiveSection,
    setProjectForm,
    setTaskForm,
    setTasks,
    setTestCases,
    setProjectRuns,
    setTaskRuns,
    setRecorderSessions,
    setScripts,
    setModules,
    setAuthProfiles,
    loadProjects,
    loadProjectResources,
    loadScripts,
    loadTasks,
    loadTestCases,
    loadAllTestCases,
  })

  return {
    loginFocus, setLoginFocus,
    activeSection,
    initialized,
    projects,
    selectedProjectId,
    tasks,
    selectedTaskId,
    testCases,
    allCases,
    modules,
    projectRuns,
    taskRuns,
    activeTaskRunId,
    recorderSessions,
    activeRecorderSessionId,
    scripts,
    selectedCaseId,
    prompt,
    activeRun,
    workbenchVerificationRunId,
    activeTaskRun,
    activeRecorderSession,
    error,
    successMessage,
    busy,
    authProfiles,
    projectForm,
    taskForm,
    caseForm,
    lastTargetUrlId,
    setLastTargetUrlId,
    selectedProject,
    selectedTask,
    selectedCase,
    latestScript,
    selectedScript,
    selectedScriptId,
    dependencyCaseCandidates,
    selectedCaseDependencies,
    passCount,
    failCount,
    activeCount,
    executionRate,
    setActiveSection,
    setSelectedProjectId,
    setSelectedTaskId,
    setSelectedCaseId,
    setSelectedScriptId,
    setPrompt,
    setActiveRun,
    setWorkbenchVerificationRunId,
    setActiveTaskRunId,
    setActiveRecorderSessionId,
    setProjectForm,
    setTaskForm,
    setCaseForm,
    setError,
    setSuccessMessage,
    loadTasks,
    loadTaskRunsForTask,
    loadAllTestCases,
    theme,
    setTheme,
    ...actions,
  }
}

export type WorkspaceController = ReturnType<typeof useWorkspaceController>
export type ReadyWorkspaceController = WorkspaceController & { selectedProject: Project }
