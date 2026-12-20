import type { Dispatch, SetStateAction } from "react"
import type {
  AuthProfile,
  ExecutionRun,
  Module,
  Project,
  RecorderSession,
  ScriptArtifact,
  Task,
  TaskRun,
  TestCase,
  UpsertProjectRequest,
  UpsertTaskRequest,
  UpsertTestCaseRequest,
} from "@browsewright/shared"
import type { WorkspaceSection } from "../constants.js"
import type { ParsedHash } from "../hashRouter.js"
import type { ProjectRefreshLoaders } from "./streams/useProjectSync.js"

export type Setter<T> = Dispatch<SetStateAction<T>>

export type { WorkspaceSection, ParsedHash }

export interface WorkspaceEffectsParams {
  selectedProject?: Project
  lastTargetUrlId: string
  setLastTargetUrlId: Setter<string>
  selectedTask?: Task
  taskForm: Omit<UpsertTaskRequest, "projectId">
  setTaskForm: Setter<Omit<UpsertTaskRequest, "projectId">>
  selectedCase?: TestCase
  caseForm: Omit<UpsertTestCaseRequest, "projectId">
  setCaseForm: Setter<Omit<UpsertTestCaseRequest, "projectId">>
  activeRun: ExecutionRun | null
  setActiveRun: Setter<ExecutionRun | null>
  setWorkbenchVerificationRunId: Setter<string | null>
  projectRuns: ExecutionRun[]
  loadRun: (runId: string) => Promise<ExecutionRun | null>
  selectedProjectId: string | null
  loadProjectResources: (projectId: string) => Promise<void>
  refreshLoaders: ProjectRefreshLoaders
  activeTaskRun: TaskRun | null
  setTaskRuns: Setter<TaskRun[]>
  taskRuns: TaskRun[]
  activeRecorderSession: RecorderSession | null
  setRecorderSessions: Setter<RecorderSession[]>
  recorderSessions: RecorderSession[]
  selectedCaseId: string | null
  loadScripts: (testCaseId: string) => Promise<void>
  setBusy: Setter<boolean>
  setError: Setter<string | null>
  initialized: boolean
  activeSection: WorkspaceSection
  selectedTaskId: string | null
  parseHash: () => ParsedHash
  setActiveSection: Setter<WorkspaceSection>
  setSelectedProjectId: Setter<string | null>
  setSelectedTaskId: Setter<string | null>
  setSelectedCaseId: Setter<string | null>
  setActiveTaskRunId: Setter<string | null>
  setActiveRecorderSessionId: Setter<string | null>
}

export type WorkspaceActionParams = {
  selectedProjectId: string | null
  selectedProject?: Project
  selectedTaskId: string | null
  selectedTask?: Task
  selectedCase?: TestCase
  prompt: string
  projectForm: UpsertProjectRequest
  taskForm: Omit<UpsertTaskRequest, "projectId">
  caseForm: Omit<UpsertTestCaseRequest, "projectId">
  lastTargetUrlId: string
  setBusy: Setter<boolean>
  setError: Setter<string | null>
  setSuccessMessage: Setter<string | null>
  setSelectedProjectId: Setter<string | null>
  setSelectedTaskId: Setter<string | null>
  setSelectedCaseId: Setter<string | null>
  setSelectedScriptId: Setter<string | null>
  setActiveRun: Setter<ExecutionRun | null>
  setWorkbenchVerificationRunId: Setter<string | null>
  setActiveTaskRunId: Setter<string | null>
  setActiveRecorderSessionId: Setter<string | null>
  setActiveSection: Setter<WorkspaceSection>
  setProjectForm: Setter<UpsertProjectRequest>
  setTaskForm: Setter<Omit<UpsertTaskRequest, "projectId">>
  setTasks: Setter<Task[]>
  setTestCases: Setter<TestCase[]>
  setProjectRuns: Setter<ExecutionRun[]>
  setTaskRuns: Setter<TaskRun[]>
  setRecorderSessions: Setter<RecorderSession[]>
  setScripts: Setter<ScriptArtifact[]>
  setModules: Setter<Module[]>
  setAuthProfiles: Setter<AuthProfile[]>
  loadProjects: () => Promise<Project[]>
  loadProjectResources: (projectId: string) => Promise<void>
  loadScripts: (testCaseId: string) => Promise<void>
  loadTasks: (projectId: string) => Promise<Task[]>
  loadTestCases: (projectId: string) => Promise<TestCase[]>
  loadAllTestCases: () => Promise<TestCase[]>
}
