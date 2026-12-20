export type WorkspaceSection =
  | "automations"
  | "projects"
  | "cases"
  | "tasks"
  | "targetUrls"
  | "dataTables"
  | "knowledge"
  | "authProfiles"
  | "workbench"
  | "runs"
  | "outbox"
  | "settings"

const runtimeApiBase = typeof window === "undefined"
  ? undefined
  : (window as Window & { __BROWSEWRIGHT_API_BASE__?: string }).__BROWSEWRIGHT_API_BASE__

export const apiBase = runtimeApiBase ?? import.meta.env.VITE_API_BASE_URL ?? ""
export const appName = "Browsewright"
export const appVersion = "v0.12.0-local.2"
export const defaultScriptPrompt = ""
export const defaultRecorderUrl = ""

export interface NavGroup {
  id: "automations" | "runs" | "outbox" | "connections" | "storage" | "settings"
  labelKey: string
  defaultSection: WorkspaceSection
  sections: readonly WorkspaceSection[]
  tabs?: readonly { section: WorkspaceSection; labelKey: string }[]
}

export const navGroups: readonly NavGroup[] = [
  {
    id: "automations",
    labelKey: "nav.automations",
    defaultSection: "automations",
    sections: ["automations", "cases", "tasks", "workbench"],
    tabs: [
      { section: "automations", labelKey: "nav.tab.overview" },
      { section: "cases", labelKey: "nav.cases" },
      { section: "tasks", labelKey: "nav.tasks" },
      { section: "workbench", labelKey: "nav.workbench" },
    ],
  },
  {
    id: "runs",
    labelKey: "nav.runs",
    defaultSection: "runs",
    sections: ["runs"],
  },
  {
    id: "outbox",
    labelKey: "nav.outbox",
    defaultSection: "outbox",
    sections: ["outbox"],
  },
  {
    id: "connections",
    labelKey: "nav.connections",
    defaultSection: "authProfiles",
    sections: ["authProfiles", "targetUrls"],
    tabs: [
      { section: "authProfiles", labelKey: "nav.authProfiles" },
      { section: "targetUrls", labelKey: "nav.targetUrls" },
    ],
  },
  {
    id: "storage",
    labelKey: "nav.storage",
    defaultSection: "dataTables",
    sections: ["dataTables", "knowledge"],
    tabs: [
      { section: "dataTables", labelKey: "nav.dataTables" },
      { section: "knowledge", labelKey: "nav.knowledge" },
    ],
  },
  {
    id: "settings",
    labelKey: "nav.settings",
    defaultSection: "settings",
    sections: ["settings", "projects"],
    tabs: [
      { section: "settings", labelKey: "nav.tab.vision" },
      { section: "projects", labelKey: "nav.projects" },
    ],
  },
]
