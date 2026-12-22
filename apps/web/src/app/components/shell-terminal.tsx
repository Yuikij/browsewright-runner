import { useEffect, useRef, useState } from "react"
import { Check, ChevronRight, Copy, LoaderCircle, Terminal } from "lucide-react"
import type { ExecutionRun, ShellCommandTrace } from "@browsewright/shared"
import { t } from "../../i18n/index.js"
import { copyTextToClipboard } from "../utils"

const activeStatuses = new Set<ExecutionRun["status"]>(["queued", "running", "paused", "awaiting_human", "cancelling"])
export const isRunActive = (run: ExecutionRun) => activeStatuses.has(run.status)

/** Reuse the human-readable logs for executions saved before structured transcripts existed. */
export function shellCommandsForRun(run: ExecutionRun): ShellCommandTrace[] {
  const commands = run.steps.flatMap((step) => step.shellCommands ?? [])
  if (commands.length) return commands

  const legacy: ShellCommandTrace[] = []
  for (const log of run.logs) {
    const line = log.replace(/^\[[^\]]+\]\s*/, "")
    const done = /^Shell · (.+?) · exit=(null|-?\d+) · (\d+)ms\nstdout: ([\s\S]*?)\nstderr: ([\s\S]*)$/.exec(line)
    if (done) {
      const command = legacy[legacy.length - 1]
      if (command && !command.finishedAt) {
        Object.assign(command, {
          target: done[1], exitCode: done[2] === "null" ? null : Number(done[2]), durationMs: Number(done[3]),
          stdout: done[4], stderr: done[5], finishedAt: run.finishedAt ?? run.startedAt,
        })
      }
      continue
    }
    const start = /^Shell · (.+?) · ([\s\S]*)$/.exec(line)
    if (start) legacy.push({ id: `${run.id}-shell-${legacy.length}`, target: start[1], command: start[2], startedAt: run.startedAt, stdout: "", stderr: "" })
  }
  return legacy
}

export const isShellOnlyRun = (run: ExecutionRun | null | undefined) => Boolean(run && run.testBaseUrl === "about:blank" && shellCommandsForRun(run).length > 0)

const cleanAnsi = (value: string) => value.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")

export function ShellTerminal({ run, commands }: { run: ExecutionRun; commands: ShellCommandTrace[] }) {
  const [clock, setClock] = useState(Date.now)
  const [copied, setCopied] = useState(false)
  const scrollRef = useRef<HTMLDivElement>(null)
  const followRef = useRef(true)
  const active = isRunActive(run)
  const running = active && commands.some((entry) => !entry.finishedAt)
  const last = commands.at(-1)

  useEffect(() => {
    if (!active) return
    const timer = setInterval(() => setClock(Date.now()), 250)
    return () => clearInterval(timer)
  }, [active])

  useEffect(() => {
    followRef.current = true
    setCopied(false)
  }, [run.id])

  useEffect(() => {
    if (followRef.current && scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight
  }, [commands, run.id])

  const copyTranscript = async () => {
    const text = commands.map((command) => [
      `$ ${command.command}`,
      `[${command.target}]`,
      cleanAnsi(command.stdout),
      cleanAnsi(command.stderr),
      command.error,
      command.finishedAt ? `exit ${command.exitCode ?? "—"}` : "",
    ].filter(Boolean).join("\n")).join("\n\n")
    setCopied(await copyTextToClipboard(text))
  }

  return (
    <div className="min-w-0 overflow-hidden rounded-2xl border border-slate-700/80 bg-[#0b111d] text-slate-200 shadow-lg">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-700/70 bg-[#151f2e] px-4 py-3">
        <div className="flex min-w-0 items-center gap-3">
          <div className="grid size-9 shrink-0 place-items-center rounded-lg border border-emerald-400/25 bg-emerald-400/10 text-emerald-300"><Terminal size={19} /></div>
          <div className="min-w-0">
            <div className="text-sm font-semibold tracking-wide text-slate-100">{t("shell.title")}</div>
            <div className="truncate font-mono text-[11px] text-slate-400" title={last?.target}>{last?.target ?? "Runner"}</div>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <span className="flex items-center gap-1.5 rounded-full border border-slate-700 px-2.5 py-1 text-[10px] font-semibold tracking-wider text-slate-300">
            <span className={`size-1.5 rounded-full ${active ? "animate-pulse bg-emerald-400" : "bg-slate-500"}`} />
            {active ? t("shell.live") : t("shell.history")}
          </span>
          <button type="button" disabled={!commands.length} onClick={() => void copyTranscript()} title={t("shell.copy")} aria-label={t("shell.copy")} className="rounded-lg p-2 text-slate-400 hover:bg-slate-700/70 hover:text-white disabled:opacity-30">
            {copied ? <Check size={15} className="text-emerald-400" /> : <Copy size={15} />}
          </button>
        </div>
      </div>

      <div ref={scrollRef} onScroll={() => {
        const node = scrollRef.current
        if (node) followRef.current = node.scrollHeight - node.scrollTop - node.clientHeight < 80
      }} className="min-h-[24rem] max-h-[65vh] space-y-5 overflow-auto p-4 sm:p-5 [scrollbar-color:#334155_#0b111d]">
        {!commands.length && (
          <div className="flex min-h-[20rem] flex-col items-center justify-center gap-3 text-center text-slate-500">
            {active ? <LoaderCircle className="animate-spin text-emerald-400" size={25} /> : <Terminal size={25} />}
            <span className="text-sm">{t(active ? "shell.preparing" : "shell.noOutput")}</span>
          </div>
        )}
        {commands.map((entry, index) => {
          const live = active && !entry.finishedAt
          const success = entry.finishedAt && entry.exitCode === 0 && !entry.error
          const elapsed = entry.durationMs ?? (live ? Math.max(0, clock - new Date(entry.startedAt).getTime()) : undefined)
          return (
            <article key={entry.id} className="overflow-hidden rounded-xl border border-slate-800 bg-[#0e1725]">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 px-3 py-2.5 text-[11px]">
                <div className="flex min-w-0 items-center gap-2 font-mono text-slate-400"><span className="text-slate-500">#{index + 1}</span><span className="truncate text-sky-300">{entry.target}</span>{entry.cwd && <span className="truncate" title={entry.cwd}>{entry.cwd}</span>}</div>
                <div className="flex items-center gap-2 font-mono">
                  {elapsed !== undefined && <span className="text-slate-400">{(elapsed / 1000).toFixed(1)}s</span>}
                  <span className={`flex items-center gap-1.5 rounded-md px-2 py-0.5 ${live ? "bg-emerald-400/10 text-emerald-300" : success ? "bg-emerald-400/10 text-emerald-300" : "bg-rose-400/10 text-rose-300"}`}>
                    {live ? <><LoaderCircle className="animate-spin" size={11} />{t("shell.running")}</> : entry.finishedAt ? <>exit {entry.exitCode ?? "—"}</> : t("shell.interrupted")}
                  </span>
                </div>
              </div>
              <div className="space-y-3 px-3 py-4 font-mono text-xs leading-relaxed sm:px-4">
                <div className="flex items-start gap-2"><ChevronRight size={15} className="mt-0.5 shrink-0 text-emerald-400" /><span className="min-w-0 whitespace-pre-wrap break-all font-medium text-emerald-200">{entry.command}</span></div>
                {entry.stdout && <pre className="whitespace-pre-wrap break-all text-slate-200">{cleanAnsi(entry.stdout)}</pre>}
                {entry.stderr && <div className="space-y-1"><div className="text-[10px] uppercase tracking-wider text-amber-400/90">stderr</div><pre className="whitespace-pre-wrap break-all text-amber-200">{cleanAnsi(entry.stderr)}</pre></div>}
                {entry.error && <pre className="whitespace-pre-wrap break-all text-rose-300">{entry.error}</pre>}
                {live ? <div className="flex items-center gap-2 text-slate-400"><span className="h-3.5 w-1.5 animate-pulse bg-emerald-300" />{!entry.stdout && !entry.stderr ? t("shell.awaitingOutput") : null}</div> : !entry.stdout && !entry.stderr && !entry.error ? <div className="text-slate-500">{t("shell.noOutput")}</div> : null}
              </div>
            </article>
          )
        })}
      </div>
      <div className="flex items-center justify-between gap-3 border-t border-slate-800 bg-[#101827] px-4 py-2.5 text-[11px] text-slate-400">
        <span>{t("shell.commandCount", { count: commands.length })}</span><span className="font-mono">{running ? t("shell.awaitingOutput") : active ? t("shell.ready") : t("shell.finished")}</span>
      </div>
    </div>
  )
}
