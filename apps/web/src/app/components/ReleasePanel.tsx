import { useEffect, useState } from "react"
import { t } from "../../i18n"
import { request } from "../api"
import { Button } from "./ui/button"
import { formatDateTime } from "../utils"

type Versions = {
  verified: string | null
  latestScriptId: string | null
  versions: Array<{
    revision: number
    scriptId: string
    runId: string
    createdAt: string
    sourceRevision: number | null
  }>
  proposals: Array<{ id: string; baseId: string | null; summary: string; code: string; createdAt: string }>
}
export function ReleasePanel({
  projectId,
  caseId,
  scriptId,
}: {
  projectId: string
  caseId: string
  scriptId?: string
}) {
  const path = "/api/projects/" + encodeURIComponent(projectId) + "/cases/" + encodeURIComponent(caseId)
  const [data, setData] = useState<Versions>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [tick, refresh] = useState(0)
  const current = data?.versions[0]
  useEffect(() => {
    let active = true
    request<Versions>(path + "/releases")
      .then((r) => {
        if (active) setData(r.data)
      })
      .catch((e) => {
        if (active) setError(e.message)
      })
    return () => {
      active = false
    }
  }, [path, tick, scriptId])
  async function change(body: { runId: string } | { restore: number } | { dismiss: string }) {
    if (!data || busy) return
    if (!("dismiss" in body) && !window.confirm(t("release.confirm"))) return
    setBusy(true)
    setError("")
    try {
      if ("dismiss" in body)
        await request(path + "/proposals/" + encodeURIComponent(body.dismiss), { method: "DELETE" })
      else
        await request(path + "/releases", {
          method: "POST",
          body: JSON.stringify({ expectedRevision: current?.revision ?? 0, ...body }),
        })
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
      refresh((n) => n + 1)
    }
  }
  return (
    <details
      className="rounded-xl border bg-card p-3 text-sm"
      onToggle={(e) => {
        if (e.currentTarget.open) refresh((n) => n + 1)
      }}
    >
      <summary className="cursor-pointer font-medium">
        {t("release.title")} · {current ? t("release.pinned", { n: current.revision }) : t("release.latest")}
        {!!data?.proposals.length && (
          <span className="ml-2 text-amber-600">{t("release.pending", { n: data.proposals.length })}</span>
        )}
      </summary>
      <p className="my-3 text-muted-foreground">{t("release.hint")}</p>
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        {data?.verified && data.latestScriptId === scriptId ? (
          <Button
            size="sm"
            disabled={busy || current?.runId === data.verified}
            onClick={() => void change({ runId: data.verified! })}
          >
            {t("release.publish")}
          </Button>
        ) : (
          <span>{t("release.verify")}</span>
        )}
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => refresh((n) => n + 1)}>
          {t("outbox.refresh")}
        </Button>
      </div>
      {data?.versions.map((v) => (
        <div key={v.revision} className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t pt-2">
          <span className="break-all">
            V{v.revision} {v.sourceRevision ? "← V" + v.sourceRevision : ""} · {formatDateTime(v.createdAt)} ·{" "}
            {v.scriptId}
          </span>
          {current === v ? (
            <strong>{t("release.active")}</strong>
          ) : (
            <Button variant="secondary" disabled={busy} size="sm" onClick={() => void change({ restore: v.revision })}>
              {t("release.restore")}
            </Button>
          )}
        </div>
      ))}
      {data?.proposals.map((p) => (
        <details key={p.id} className="mt-3 rounded-lg border p-3">
          <summary className="cursor-pointer break-words">
            {t("release.proposal")} · {p.summary}
          </summary>
          <p className="my-2 text-muted-foreground">{t("release.review")}</p>
          {p.baseId !== data.latestScriptId && <p className="text-amber-600">{t("release.outdated")}</p>}
          <pre className="mb-3 max-h-64 overflow-auto whitespace-pre-wrap break-all bg-muted p-2">{p.code}</pre>
          <Button variant="secondary" size="sm" disabled={busy} onClick={() => void change({ dismiss: p.id })}>
            {t("release.dismiss")}
          </Button>
        </details>
      ))}
    </details>
  )
}
