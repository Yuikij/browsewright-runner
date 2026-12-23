import { useRef, useState } from "react"
import { AgentAccess } from "./AgentAccess"
import { Check, Copy, Plug, X } from "lucide-react"
import { t } from "../../i18n"
import { Button } from "./ui/button"
import { copyTextToClipboard } from "../utils"

export function AgentSetup({ projectId }: { projectId?: string }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [copy, setCopy] = useState<"idle" | "done" | "manual">("idle")
  const [opened, setOpened] = useState(false)
  const [transport, setTransport] = useState<"http" | "stdio">("http")
  const [issuedToken, setIssuedToken] = useState<string | undefined>()
  const port = window.location.port
  const origin = window.location.origin
  const local = ["127.0.0.1", "localhost", "[::1]"].includes(window.location.hostname)
  const args = projectId ? ["mcp", "--project", projectId] : ["mcp"]

  const httpUrl = issuedToken
    ? `${origin}/mcp`
    : projectId
      ? `${origin}/mcp?projectId=${encodeURIComponent(projectId)}`
      : `${origin}/mcp`

  const httpConfig = JSON.stringify(
    {
      mcpServers: {
        browsewright: {
          url: httpUrl,
          ...(issuedToken
            ? { headers: { Authorization: `Bearer ${issuedToken}` } }
            : !local
              ? { headers: { Authorization: "Bearer <BROWSEWRIGHT_AGENT_TOKEN>" } }
              : {}),
        },
      },
    },
    null,
    2,
  )

  const stdioConfig = JSON.stringify(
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

  const activeConfig = transport === "http" ? httpConfig : stdioConfig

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
        onClose={() => {
          setOpened(false)
          setIssuedToken(undefined)
        }}
        aria-label={t("home.connect")}
        className="m-auto w-[min(92vw,560px)] rounded-2xl border bg-card p-6 text-foreground shadow-xl backdrop:bg-slate-950/40"
      >
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">{t("home.connect")}</h2>
          <button aria-label={t("common.close")} onClick={() => dialog.current?.close()}>
            <X size={20} />
          </button>
        </div>

        <div className="mt-4 inline-flex items-center gap-1 rounded-xl border bg-muted/60 p-1 text-xs">
          <button
            type="button"
            onClick={() => {
              setTransport("http")
              setCopy("idle")
            }}
            className={`rounded-lg px-3 py-1.5 font-medium transition cursor-pointer ${
              transport === "http" ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {t("home.transportHttp")}
          </button>
          <button
            type="button"
            onClick={() => {
              setTransport("stdio")
              setCopy("idle")
            }}
            className={`rounded-lg px-3 py-1.5 font-medium transition cursor-pointer ${
              transport === "stdio" ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {t("home.transportStdio")}
          </button>
        </div>

        <p className="my-3 text-sm text-muted-foreground">
          {t(transport === "http" ? "home.connectHttpIntro" : "home.connectIntro")}
        </p>
        <p className="my-3 text-sm">{t(projectId ? "home.workspaceHint" : "home.invokeHint")}</p>
        <pre className="mb-4 whitespace-pre-wrap break-all rounded-xl bg-muted p-4 text-xs">{activeConfig}</pre>
        <Button
          size="sm"
          onClick={async () => {
            setCopy((await copyTextToClipboard(activeConfig)) ? "done" : "manual")
          }}
        >
          {copy === "done" ? <Check size={14} /> : <Copy size={14} />}
          {t("home.copy." + copy)}
        </Button>
        <p className="mt-4 text-xs leading-relaxed text-muted-foreground">
          {t(transport === "http" ? "home.httpAuthHint" : "home.auth")}
        </p>
        <p className="mt-2 rounded-lg border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
          Standalone Browser MCP (Chrome DevTools + OAuth 2.1 + Live View):{" "}
          <code className="font-mono text-foreground">{origin}/mcp/browser</code> (manage pairing codes in Settings).
        </p>
        {opened && projectId && (
          <AgentAccess key={projectId} projectId={projectId} mode="workspace" onTokenChange={setIssuedToken} />
        )}
      </dialog>
    </>
  )
}
