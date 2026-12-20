import type { Identifier } from "./core.js"
import type { RunStatus } from "./run.js"

export interface ProjectSummary {
  totalCases: number
  totalScripts: number
  lastRunStatus: RunStatus
}

export interface Project {
  id: Identifier
  name: string
  description: string
  /** 工作区默认 URL（脚本和登录态均未填 URL 时兜底使用）。 */
  testBaseUrl: string
  version: string
  createdAt: string
  updatedAt: string
  summary: ProjectSummary
}

export interface Module {
  id: Identifier
  projectId: Identifier
  name: string
  description: string
  createdAt: string
  updatedAt: string
}

export interface CodeFile {
  id: Identifier
  projectId: Identifier
  filename: string
  content: string
  createdAt: string
}