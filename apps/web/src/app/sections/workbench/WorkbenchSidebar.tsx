import { Button } from "../../components/ui/button"
import { translateStatus } from "../../utils"
import { t } from "../../../i18n/index.js"
import type { ReadyWorkspaceController } from "../../useWorkspaceController"

export type WorkbenchSidebarProps = {
  controller: ReadyWorkspaceController
  targetUrlId: string
  setTargetUrlId: (id: string) => void
}

export function WorkbenchSidebar({ controller, targetUrlId, setTargetUrlId }: WorkbenchSidebarProps) {
  const {
    testCases,
    selectedCase,
    selectedProject,
    scripts,
    selectedScript,
    setSelectedCaseId,
    setSelectedScriptId,
    selectedCaseId,
    activeRecorderSession,
  } = controller
  const targetUrls = selectedProject.targetUrls ?? []
  const recorderRunning = activeRecorderSession?.status === "running" || activeRecorderSession?.status === "starting"

  return (
    <aside className="space-y-4 rounded-2xl border border-border/80 bg-card/30 p-4 shadow-sm">
      <div className="space-y-1.5">
        <label className="text-[11px] font-semibold text-muted-foreground">{t("nav.cases")}</label>
        <select
          className="h-9 w-full rounded-xl border border-border/60 bg-background px-2.5 text-xs text-foreground"
          value={selectedCaseId ?? ""}
          onChange={(e) => setSelectedCaseId(e.target.value || null)}
        >
          {testCases.map((tc) => (
            <option key={tc.id} value={tc.id}>
              {tc.caseCode} {tc.purpose ? `· ${tc.purpose}` : ""}
            </option>
          ))}
        </select>
      </div>

      <div className="space-y-1.5">
        <label className="text-[11px] font-semibold text-muted-foreground">{t("wb.selectTargetUrl")}</label>
        <select
          className="h-9 w-full rounded-xl border border-border/60 bg-background px-2.5 text-xs text-foreground"
          value={targetUrlId}
          onChange={(e) => setTargetUrlId(e.target.value)}
        >
          <option value="">{t("wb.selectTargetUrl")}</option>
          {targetUrls.map((url) => (
            <option key={url.id} value={url.id}>
              {url.label} · {url.url}
            </option>
          ))}
        </select>
      </div>

      {selectedCase && (
        <div className="space-y-2 border-t pt-3 text-xs">
          <div className="font-medium text-foreground">{t("wb.historyVersions")}</div>
          {scripts.length === 0 ? (
            <p className="text-muted-foreground">—</p>
          ) : (
            <div className="max-h-56 space-y-1 overflow-auto">
              {scripts.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setSelectedScriptId(s.id)}
                  className={
                    "flex w-full items-center justify-between rounded-lg border px-2.5 py-1.5 text-left transition " +
                    (selectedScript?.id === s.id
                      ? "border-primary bg-primary/10 text-primary"
                      : "border-border/50 hover:bg-muted")
                  }
                >
                  <span className="font-mono">v{s.version}</span>
                  <span className="text-[11px] text-muted-foreground">{s.source}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {recorderRunning && activeRecorderSession && (
        <div className="space-y-2 border-t pt-3 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-medium text-rose-600 dark:text-rose-400">{t("wb.recording")}</span>
            <span className="text-muted-foreground">{translateStatus(activeRecorderSession.status)}</span>
          </div>
          <p className="text-muted-foreground">
            {activeRecorderSession.actions.length} actions
          </p>
          <Button
            size="sm"
            variant="secondary"
            className="w-full"
            onClick={() => controller.setActiveSection("runs")}
          >
            {t("nav.runs")}
          </Button>
        </div>
      )}
    </aside>
  )
}
