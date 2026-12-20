import { useEffect, useState } from "react"
import { EmptyState } from "../components/empty-state"
import { Button } from "../components/ui/button"
import { t } from "../../i18n/index.js"
import type { ReadyWorkspaceController } from "../useWorkspaceController"
import { WorkbenchSidebar } from "./workbench/WorkbenchSidebar"
import { WorkbenchCodeView } from "./workbench/WorkbenchCodeView"

type WorkbenchSectionProps = {
  controller: ReadyWorkspaceController
}

export function WorkbenchSection({ controller }: WorkbenchSectionProps) {
  const {
    selectedCase,
    latestScript,
    selectedScript,
    startVerification,
    busy,
    activeRecorderSession,
    startRecorder,
    stopRecorder,
  } = controller

  const [overrideUrl, setOverrideUrl] = useState<string>(() => selectedCase?.url ?? "")
  const [copied, setCopied] = useState(false)
  const [isDirty, setIsDirty] = useState(false)

  useEffect(() => {
    setOverrideUrl(selectedCase?.url ?? "")
  }, [selectedCase?.id, selectedCase?.url])

  const handleCopy = () => {
    const code = selectedScript?.code ?? latestScript?.code
    if (code) {
      navigator.clipboard.writeText(code)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    }
  }

  const recorderRunning = activeRecorderSession?.status === "running" || activeRecorderSession?.status === "starting"
  const verificationScriptId = selectedScript?.id ?? selectedCase?.latestScriptId ?? latestScript?.id

  if (!selectedCase) {
    return (
      <EmptyState
        actionLabel={t("wb.goToCases")}
        description={t("wb.workbenchEmptyDescription")}
        onAction={() => controller.setActiveSection("cases")}
        title={t("wb.workbenchTitle")}
      />
    )
  }

  return (
    <div className="space-y-6 animate-fade-in">
      <div className="flex items-center gap-2 text-xs text-muted-foreground select-none pb-2 border-b border-border/30">
        <span className="hover:text-foreground cursor-pointer transition-colors" onClick={() => controller.setActiveSection("cases")}>
          {t("wb.breadcrumbCases")}
        </span>
        <span className="material-symbols-outlined text-[10px] text-muted-foreground/60">chevron_right</span>
        <span className="font-mono bg-secondary/80 text-secondary-foreground px-2 py-0.5 rounded border border-border/40 font-semibold text-[10px]">
          {selectedCase.caseCode}
        </span>
        <span className="material-symbols-outlined text-[10px] text-muted-foreground/60">chevron_right</span>
        <span className="truncate text-foreground font-medium max-w-[300px] sm:max-w-[500px]" title={selectedCase.purpose}>
          {selectedCase.purpose}
        </span>
      </div>

      <div className="grid gap-6 lg:grid-cols-[300px_1fr] items-start">
        <WorkbenchSidebar
          controller={controller}
          url={overrideUrl}
          setUrl={setOverrideUrl}
        />

        <main className="flex flex-col border border-border/80 bg-card/20 backdrop-blur-md rounded-2xl overflow-hidden shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-secondary/10 px-4 py-2.5">
            <span className="text-xs font-semibold text-foreground">{t("wb.tabCodeView")}</span>
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant="ghost" onClick={handleCopy} disabled={!(selectedScript?.code ?? latestScript?.code)}>
                {copied ? t("wb.copied") : t("wb.copyCode")}
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={busy || !verificationScriptId || isDirty}
                onClick={() => verificationScriptId && startVerification(verificationScriptId, overrideUrl || undefined)}
              >
                {t("wb.startVerification")}
              </Button>
              {recorderRunning && activeRecorderSession ? (
                <>
                  <Button size="sm" disabled={busy} onClick={() => stopRecorder(activeRecorderSession.id, false)}>
                    {t("wb.stopAndSave")}
                  </Button>
                  <Button size="sm" variant="secondary" disabled={busy} onClick={() => stopRecorder(activeRecorderSession.id, true)}>
                    {t("wb.saveAndVerify")}
                  </Button>
                </>
              ) : (
                <Button size="sm" disabled={busy} onClick={() => startRecorder(overrideUrl || undefined)}>
                  {t("wb.startRemoteRecording")}
                </Button>
              )}
            </div>
          </div>

          <WorkbenchCodeView controller={controller} isDirty={isDirty} setIsDirty={setIsDirty} />
        </main>
      </div>
    </div>
  )
}
