import { useState } from "react"
import { Monitor, Terminal } from "lucide-react"
import type { ExecutionRun } from "@browsewright/shared"
import { t } from "../../i18n/index.js"
import { BrowserFrame, type BrowserFrameProps } from "./browser-frame"
import { isRunActive, ShellTerminal, shellCommandsForRun } from "./shell-terminal"

/** Present a terminal during commands, and keep the regular browser view available for mixed scripts. */
export function RunExecutionFrame({ run, ...browser }: BrowserFrameProps & { run?: ExecutionRun | null }) {
  const [selection, setSelection] = useState<{ runId: string; view: "browser" | "shell" }>()
  if (!run) return <BrowserFrame {...browser} />
  const replayVideos = browser.replayVideos ?? run.artifacts
    .filter((artifact) => artifact.kind === "video" && artifact.url)
    .map((artifact) => ({ url: artifact.url, name: artifact.name, primary: artifact.primary, merged: artifact.merged }))
  const browserProps: BrowserFrameProps = { ...browser, replayVideos }
  const commands = shellCommandsForRun(run)
  const active = isRunActive(run)
  const shellOnly = run.testBaseUrl === "about:blank" && (commands.length > 0 || run.steps.some((step) => step.kind === "target" && step.title === "执行 Shell 脚本"))
  const hasShell = commands.length > 0 || (shellOnly && active)
  if (!hasShell) return <BrowserFrame {...browserProps} />

  const showTerminal = selection?.runId === run.id
    ? selection.view === "shell"
    : shellOnly || (active && commands.some((command) => !command.finishedAt))
  return (
    <div className="flex min-w-0 w-full flex-col gap-3">
      <div className="flex items-center gap-1 self-start rounded-lg border border-border/70 bg-secondary/40 p-1 text-xs">
        {([{ view: "shell", title: t("shell.title"), Icon: Terminal }, { view: "browser", title: t("shell.browser"), Icon: Monitor }] as const).map(({ view, title, Icon }) => {
          const selected = showTerminal === (view === "shell")
          return <button key={view} type="button" aria-pressed={selected} onClick={() => setSelection({ runId: run.id, view })} className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium transition-colors ${selected ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}><Icon size={14} />{title}</button>
        })}
      </div>
      {showTerminal ? <ShellTerminal key={run.id} run={run} commands={commands} /> : <BrowserFrame {...browserProps} />}
    </div>
  )
}
