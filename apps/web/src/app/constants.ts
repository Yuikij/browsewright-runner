import { t } from "../i18n/index.js"

export type WorkspaceSection = "automations" | "dashboard" | "projects" | "cases" | "tasks" | "targetUrls" | "dataTables" | "knowledge" | "authProfiles" | "workbench" | "runs" | "outbox" | "llmConnections"

const runtimeApiBase = typeof window === "undefined"
  ? undefined
  : (window as Window & { __BROWSEWRIGHT_API_BASE__?: string }).__BROWSEWRIGHT_API_BASE__

export const apiBase = runtimeApiBase ?? import.meta.env.VITE_API_BASE_URL ?? ""
export const appName = "Browsewright"
export const appVersion = "v0.12.0-local.2"
export const defaultCopilotModel = "gpt-4o"
export const defaultScriptPrompt = ""
export const defaultRecorderUrl = ""

export const mainSections = ["automations", "runs", "outbox"] as const
export const secondarySections: { label: string; sections: WorkspaceSection[] }[] = [
  { label: t("home.authoring"), sections: ["cases", "workbench", "tasks"] },
  { label: t("home.resources"), sections: ["projects","targetUrls","authProfiles","dataTables","knowledge","dashboard","llmConnections"] },
]
