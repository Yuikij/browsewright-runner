import { lazy, Suspense } from "react"

import { appName, navGroups, type NavGroup, type WorkspaceSection } from "./constants"
import { lang, setLang, t } from "../i18n/index.js"
import { FrontendErrorBoundary } from "./FrontendErrorBoundary"
import { Activity, ChevronDown, Database, Folder, Inbox, KeyRound, Layers, Moon, Settings, Sun } from "lucide-react"
import { AgentSetup } from "./components/AgentSetup"
import { AutomationsSection } from "./sections/AutomationsSection"
import { Button } from "./components/ui/button"
import { PageHeader } from "./components/page-header"
import type { ReadyWorkspaceController } from "./useWorkspaceController"
import type { AuthSession } from "../App"

const ProjectsSection = lazy(async () => ({ default: (await import("./sections/ProjectsSection")).ProjectsSection }))
const CasesSection = lazy(async () => ({ default: (await import("./sections/CasesSection")).CasesSection }))
const WorkbenchSection = lazy(async () => ({ default: (await import("./sections/WorkbenchSection")).WorkbenchSection }))
const RunsSection = lazy(async () => ({ default: (await import("./sections/RunsSection")).RunsSection }))
const OutboxSection = lazy(async () => ({ default: (await import("./sections/OutboxSection")).OutboxSection }))
const AuthProfilesSection = lazy(async () => ({
  default: (await import("./sections/auth-profiles")).AuthProfilesSection,
}))
const TargetUrlsSection = lazy(async () => ({
  default: (await import("./sections/TargetUrlsSection")).TargetUrlsSection,
}))
const DataTablesSection = lazy(async () => ({
  default: (await import("./sections/DataTablesSection")).DataTablesSection,
}))
const KnowledgeSection = lazy(async () => ({ default: (await import("./sections/KnowledgeSection")).KnowledgeSection }))
const TasksSection = lazy(async () => ({ default: (await import("./sections/TasksSection")).TasksSection }))
const SettingsSection = lazy(async () => ({
  default: (await import("./sections/SettingsSection")).SettingsSection,
}))

const sectionCopyFor = (section: string): { title: string; description: string } => ({
  title: t(`shell.sec.${section}.title`),
  description: t(`shell.sec.${section}.desc`),
})

const groupIcons: Record<NavGroup["id"], React.ReactNode> = {
  automations: <Layers size={18} />,
  runs: <Activity size={18} />,
  outbox: <Inbox size={18} />,
  connections: <KeyRound size={18} />,
  storage: <Database size={18} />,
  settings: <Settings size={18} />,
}

type WorkspaceShellProps = {
  authSession: AuthSession
  controller: ReadyWorkspaceController
  onLogout: () => Promise<void>
}

function SectionLoadingState({ title }: { title: string }) {
  return (
    <div className="rounded-2xl border border-border/70 bg-card/50 px-6 py-8 text-sm text-muted-foreground shadow-sm">
      {t("shell.loadingSection", { title })}
    </div>
  )
}

export function WorkspaceShell({ authSession, controller, onLogout }: WorkspaceShellProps) {
  const {
    activeSection,
    selectedProject,
    error,
    successMessage,
    setActiveSection,
    setActiveRun,
    setActiveTaskRunId,
    setActiveRecorderSessionId,
  } = controller
  const currentSection = sectionCopyFor(activeSection)
  const activeGroup = navGroups.find((group) => group.sections.includes(activeSection)) ?? navGroups[0]

  const go = (section: WorkspaceSection) => {
    if (section === "runs") {
      setActiveRun(null)
      setActiveTaskRunId(null)
      setActiveRecorderSessionId(null)
    }
    setActiveSection(section)
  }

  return (
    <div className="grid min-h-screen grid-cols-1 content-start bg-background text-foreground lg:grid-cols-[232px_minmax(0,1fr)] lg:content-stretch">
      <aside className="min-w-0 border-b bg-card p-4 lg:border-r lg:border-b-0 lg:py-7">
        <div className="flex flex-wrap items-center justify-between gap-3 lg:block">
          <h1 className="flex items-center gap-3 px-1 text-lg font-semibold tracking-tight">
            <span className="grid size-9 place-items-center rounded-xl bg-primary text-base text-white">B</span>
            {appName}
          </h1>
          <button
            type="button"
            onClick={() => go("projects")}
            className="flex min-w-0 max-w-full items-center gap-2 rounded-lg border px-3 py-2 text-sm hover:bg-muted lg:mt-6 lg:w-full"
            title={t("nav.projects")}
          >
            <Folder size={16} className="shrink-0" />
            <span className="truncate">{selectedProject.name}</span>
            <ChevronDown size={14} className="ml-auto shrink-0" />
          </button>
        </div>
        <nav className="mt-4 flex flex-wrap gap-1 lg:mt-6 lg:flex-col" aria-label={t("shell.mainNav")}>
          {navGroups.map((group) => {
            const isActive = group.id === activeGroup.id
            return (
              <button
                key={group.id}
                type="button"
                aria-current={isActive ? "page" : undefined}
                className={
                  "flex min-h-10 items-center gap-2.5 rounded-lg px-3 text-left text-sm transition " +
                  (isActive
                    ? "bg-primary/10 font-semibold text-primary"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground")
                }
                onClick={() => go(group.defaultSection)}
              >
                {groupIcons[group.id]}
                {t(group.labelKey)}
              </button>
            )
          })}
        </nav>
      </aside>
      <div className="flex min-w-0 flex-col">
        <header className="border-b bg-card/70 px-5 py-5 lg:px-9">
          <PageHeader
            description={currentSection.description}
            title={currentSection.title}
            actions={
              <div className="flex flex-wrap items-center gap-2">
                <AgentSetup projectId={selectedProject.id} />
                <Button
                  variant="ghost"
                  title={t("shell.switchLang")}
                  onClick={() => setLang(lang === "zh" ? "en" : "zh")}
                >
                  {lang === "zh" ? "EN" : "中文"}
                </Button>
                <Button
                  variant="ghost"
                  className="w-10 px-0"
                  aria-label={t(controller.theme === "dark" ? "shell.switchToLight" : "shell.switchToDark")}
                  onClick={() => controller.setTheme(controller.theme === "dark" ? "light" : "dark")}
                >
                  {controller.theme === "dark" ? <Sun size={17} /> : <Moon size={17} />}
                </Button>
                {authSession.authEnabled && authSession.user ? (
                  <button className="ghost-button small" type="button" onClick={() => void onLogout()}>
                    <span className="material-symbols-outlined text-sm">logout</span>
                    {authSession.user.username}
                  </button>
                ) : null}
              </div>
            }
          />
          {activeGroup.tabs ? (
            <div
              role="tablist"
              aria-label={t(activeGroup.labelKey)}
              className="mt-4 flex flex-wrap gap-1.5 border-t border-border/60 pt-3"
            >
              {activeGroup.tabs.map((tab) => {
                const selected = activeSection === tab.section
                return (
                  <button
                    key={tab.section}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => go(tab.section)}
                    className={
                      "rounded-lg px-3 py-1.5 text-sm transition " +
                      (selected
                        ? "bg-primary/10 font-semibold text-primary"
                        : "text-muted-foreground hover:bg-muted hover:text-foreground")
                    }
                  >
                    {t(tab.labelKey)}
                  </button>
                )
              })}
            </div>
          ) : null}
        </header>

        <main className="flex-1 px-6 py-6 lg:px-10 lg:py-8">
          <div className="mx-auto flex w-full max-w-[1600px] flex-col gap-6">
            {error ? (
              <div className="flex items-center gap-3 rounded-2xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-red-800 dark:text-red-200 shadow-sm animate-in fade-in slide-in-from-top-2 duration-300">
                <span className="material-symbols-outlined text-destructive shrink-0">error</span>
                <span className="flex-1 break-all">{error}</span>
                <button
                  onClick={() => controller.setError?.(null)}
                  className="flex shrink-0 p-1 opacity-70 hover:opacity-100 transition-opacity"
                  title={t("common.close")}
                >
                  <span className="material-symbols-outlined text-base">close</span>
                </button>
              </div>
            ) : null}
            {successMessage ? (
              <div className="flex items-center gap-3 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-800 dark:text-emerald-200 shadow-sm animate-in fade-in slide-in-from-top-2 duration-300">
                <span className="material-symbols-outlined text-emerald-600 dark:text-emerald-400 shrink-0">
                  check_circle
                </span>
                <span className="flex-1">{successMessage}</span>
                <button
                  onClick={() => controller.setSuccessMessage?.(null)}
                  className="flex shrink-0 p-1 opacity-70 hover:opacity-100 transition-opacity"
                  title={t("common.close")}
                >
                  <span className="material-symbols-outlined text-base">close</span>
                </button>
              </div>
            ) : null}
            <FrontendErrorBoundary section={activeSection} onGoDashboard={() => setActiveSection("automations")}>
              <Suspense fallback={<SectionLoadingState title={currentSection.title} />}>
                {activeSection === "automations" ? <AutomationsSection controller={controller} /> : null}
                {activeSection === "projects" ? <ProjectsSection controller={controller} /> : null}
                {activeSection === "cases" ? <CasesSection controller={controller} /> : null}
                {activeSection === "tasks" ? <TasksSection controller={controller} /> : null}
                {activeSection === "targetUrls" ? <TargetUrlsSection controller={controller} /> : null}
                {activeSection === "dataTables" ? <DataTablesSection controller={controller} /> : null}
                {activeSection === "knowledge" ? <KnowledgeSection controller={controller} /> : null}
                {activeSection === "authProfiles" ? <AuthProfilesSection controller={controller} /> : null}
                {activeSection === "workbench" ? <WorkbenchSection controller={controller} /> : null}
                {activeSection === "runs" ? <RunsSection controller={controller} /> : null}
                {activeSection === "outbox" ? (
                  <OutboxSection key={controller.selectedProject.id} controller={controller} />
                ) : null}
                {activeSection === "settings" ? <SettingsSection /> : null}
              </Suspense>
            </FrontendErrorBoundary>
          </div>
        </main>
      </div>
    </div>
  )
}
