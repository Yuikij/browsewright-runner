import { useRef, useState } from "react"
import { request } from "../api"
import { t } from "../../i18n"
import { Button } from "./ui/button"
import { copyTextToClipboard, formatDateTime } from "../utils"
interface Access {
  grants: { id: string; scope: string; expiresAt: string | null }[]
  events: { action: string; subject: string; actor: string; createdAt: string }[]
}
export function AgentAccess({
  projectId,
  mode,
  onTokenChange,
}: {
  projectId: string
  mode: string
  onTokenChange?: (token: string | undefined) => void
}) {
  const url = "/api/projects/" + encodeURIComponent(projectId) + "/access"
  const [access, setAccess] = useState<Access>()
  const [secret, setSecret] = useState<{ id: string; token: string }>()
  const [error, setError] = useState("")
  const [copied, setCopied] = useState(false)
  const [manualCopy, setManualCopy] = useState(false)
  const tokenInput = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  async function update(action?: "issue" | "revoke", id?: string) {
    if (busy) return
    setBusy(true)
    setError("")
    try {
      if (action === "issue") {
        const result = await request<{ id: string; token: string }>(url, {
          method: "POST",
          body: JSON.stringify({ scope: mode }),
        })
        setSecret(result.data)
        onTokenChange?.(result.data.token)
        setCopied(false)
        setManualCopy(false)
      } else if (action === "revoke" && id) {
        await request(url + "/" + id, { method: "DELETE" })
        if (secret?.id === id) {
          setSecret(undefined)
          onTokenChange?.(undefined)
        }
      }
      setAccess((await request<Access>(url)).data)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <details
      className="mt-4 border-t pt-3 text-sm"
      onToggle={(e) => {
        if (e.currentTarget.open) void update()
      }}
    >
      <summary className="cursor-pointer font-medium">{t("access.title")}</summary>
      <p className="my-2 text-xs text-muted-foreground">{t("access.hint")}</p>
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      {access && !secret && (
        <Button size="sm" disabled={busy} onClick={() => void update("issue")}>
          {t("access.issue")}
        </Button>
      )}
      {secret && (
        <div className="rounded-lg border p-3">
          <p className="mb-2 text-xs">
            {t("access.once")} · {secret.id.slice(0, 8)}
          </p>
          <input
            ref={tokenInput}
            className="w-full rounded bg-muted px-2 py-1 font-mono text-xs"
            aria-label="BROWSEWRIGHT_AGENT_TOKEN"
            type={manualCopy ? "text" : "password"}
            readOnly
            value={secret.token}
            onFocus={(e) => e.target.select()}
          />
          <Button
            size="sm"
            className="mt-2"
            onClick={async () => {
              setError("")
              const ok = await copyTextToClipboard(secret.token)
              setCopied(ok)
              setManualCopy(!ok)
              if (!ok) {
                tokenInput.current?.focus()
                tokenInput.current?.select()
                setError(t("access.copy.manual"))
              }
            }}
          >
            {copied ? t("home.copy.done") : t("access.copy")}
          </Button>
        </div>
      )}
      {access?.grants.map((g) => (
        <div key={g.id} className="mt-3 flex items-center justify-between gap-2 border-t pt-2 text-xs">
          <div>
            {t("home." + g.scope)} · {g.id.slice(0, 8)}
            <p>
              {g.expiresAt ? `${t("access.expires")} ${formatDateTime(g.expiresAt)}` : t("access.permanent")}
            </p>
          </div>
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => void update("revoke", g.id)}>
            {t("access.revoke")}
          </Button>
        </div>
      ))}
      {access && (
        <details className="mt-3">
          <summary className="cursor-pointer">{t("access.events")}</summary>
          {access.events.map((e, i) => (
            <p className="mt-1 break-all border-t py-1 text-xs" key={i}>
              {formatDateTime(e.createdAt)} · {e.actor.slice(0, 8)} · {e.action} · {e.subject}
            </p>
          ))}
        </details>
      )}
    </details>
  )
}
