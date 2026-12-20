import { useRef, useState } from "react"
import { AgentAccess } from "./AgentAccess"
import { Check, Copy, Plug, X } from "lucide-react"
import { t } from "../../i18n"
import { Button } from "./ui/button"

export function AgentSetup({ projectId }: { projectId?: string }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [mode, setMode] = useState(projectId ? "workspace" : "invoke")
  const [copy, setCopy] = useState<"idle" | "done" | "manual">("idle")
  const [opened, setOpened] = useState(false)
  const port = window.location.port
  const local = ["127.0.0.1", "localhost", "[::1]"].includes(window.location.hostname)
  const args =
    mode === "invoke"
      ? ["mcp"]
      : mode === "workspace"
        ? ["mcp", "--project", projectId]
        : ["mcp", "--" + mode, projectId]
  const config = JSON.stringify(
    {
      mcpServers: {
        browsewright: {
          command: "browsewright-runner",
          args,
          ...(local && port && port !== "8787" && !import.meta.env.DEV
            ? { env: { BROWSEWRIGHT_BASE_URL: "http://127.0.0.1:" + port } }
            : {}),
        },
      },
    },
    null,
    2,
  )
  return (
    <>
      <Button
        variant="ghost"
        onClick={() => {
          setCopy("idle")
          setOpened(true)
          dialog.current?.showModal()
        }}
      >
        <Plug size={16} />
        {t("home.connect")}
      </Button>
      <dialog
        ref={dialog}
        onClose={() => setOpened(false)}
        aria-label={t("home.connect")}
        className="m-auto w-[min(92vw,540px)] rounded-2xl border bg-card p-6 text-foreground shadow-xl backdrop:bg-slate-950/40"
      >
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">{t("home.connect")}</h2>
          <button aria-label={t("common.close")} onClick={() => dialog.current?.close()}>
            <X size={20} />
          </button>
        </div>
        <p className="my-4 text-sm text-muted-foreground">{t("home.connectIntro")}</p>
        {projectId ? (
          <label className="block space-y-2 text-sm font-medium">
            {t("home.mode")}
            <select
              className="block w-full rounded-lg border bg-background p-2"
              value={mode}
              onChange={(e) => {
                setMode(e.target.value)
                setCopy("idle")
              }}
            >
              {["workspace", "inspect", "operate", "propose", "published", "invoke"].map((id) => (
                <option key={id} value={id}>
                  {t("home." + id)}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <p className="my-3 text-sm">{t("home." + mode + "Hint")}</p>
        <pre className="mb-4 whitespace-pre-wrap break-all rounded-xl bg-muted p-4 text-xs">{config}</pre>
        <Button
          size="sm"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(config)
              setCopy("done")
            } catch {
              setCopy("manual")
            }
          }}
        >
          {copy === "done" ? <Check size={14} /> : <Copy size={14} />}
          {t("home.copy." + copy)}
        </Button>
        <p className="mt-4 text-xs leading-relaxed text-muted-foreground">{t("home.auth")}</p>
        {opened && projectId && mode !== "invoke" && (
          <AgentAccess key={projectId + mode} projectId={projectId} mode={mode} />
        )}
      </dialog>
    </>
  )
}
