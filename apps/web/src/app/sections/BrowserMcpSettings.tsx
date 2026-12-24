import { useEffect, useState } from "react"
import type {
  BrowserMcpConfig,
  BrowserMcpStatus,
  OAuthClientSummary,
  OAuthPairingCodeResponse,
} from "@browsewright/shared"
import { Check, Copy, ExternalLink, Globe, KeyRound, Play, Save, Square, Trash2 } from "lucide-react"
import { lang } from "../../i18n"
import { request } from "../api"
import { copyTextToClipboard } from "../utils"
import { Button } from "../components/ui/button"
import { inputClassName } from "../components/ui/field"

const labelClassName = "text-xs font-medium text-muted-foreground"

export function BrowserMcpSettings() {
  const isEn = lang === "en"
  const [status, setStatus] = useState<BrowserMcpStatus | null>(null)
  const [config, setConfig] = useState<BrowserMcpConfig | null>(null)
  const [clients, setClients] = useState<OAuthClientSummary[]>([])
  const [pairing, setPairing] = useState<OAuthPairingCodeResponse | null>(null)
  const [countdownSec, setCountdownSec] = useState(0)
  const [copiedEndpoint, setCopiedEndpoint] = useState(false)
  const [saving, setSaving] = useState(false)
  const [busySession, setBusySession] = useState(false)
  const [message, setMessage] = useState("")
  const [error, setError] = useState("")

  const endpointUrl =
    typeof window !== "undefined" ? `${window.location.origin}/mcp/browser` : "/mcp/browser"

  const loadAll = async () => {
    try {
      const [statusRes, clientsRes] = await Promise.all([
        request<BrowserMcpStatus>("/api/browser-mcp/status"),
        request<OAuthClientSummary[]>("/api/browser-mcp/oauth-clients"),
      ])
      setStatus(statusRes.data)
      setConfig((prev) => prev ?? statusRes.data.config)
      setClients(clientsRes.data)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  useEffect(() => {
    void loadAll()
  }, [])

  useEffect(() => {
    if (!pairing) {
      setCountdownSec(0)
      return undefined
    }
    const tick = () => {
      const left = Math.max(0, Math.ceil((new Date(pairing.expiresAt).getTime() - Date.now()) / 1000))
      setCountdownSec(left)
      if (left === 0) setPairing(null)
    }
    tick()
    const timer = window.setInterval(tick, 1000)
    return () => window.clearInterval(timer)
  }, [pairing])

  const handleSave = async () => {
    if (!config) return
    setSaving(true)
    setError("")
    setMessage("")
    try {
      const res = await request<BrowserMcpConfig>("/api/browser-mcp/config", {
        method: "PUT",
        body: JSON.stringify(config),
      })
      setConfig(res.data)
      setMessage(isEn ? "Browser MCP settings saved." : "Browser MCP 配置已保存。")
      await loadAll()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  const handleStart = async () => {
    setBusySession(true)
    setError("")
    try {
      await request("/api/browser-mcp/start", { method: "POST" })
      await loadAll()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusySession(false)
    }
  }

  const handleStop = async () => {
    setBusySession(true)
    setError("")
    try {
      await request("/api/browser-mcp/stop", { method: "POST" })
      await loadAll()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusySession(false)
    }
  }

  const handleGeneratePairing = async () => {
    setError("")
    try {
      const res = await request<OAuthPairingCodeResponse>("/api/browser-mcp/pairing", {
        method: "POST",
      })
      setPairing(res.data)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const handleRevokeClient = async (clientId: string) => {
    setError("")
    try {
      await request(`/api/browser-mcp/oauth-clients/${encodeURIComponent(clientId)}`, {
        method: "DELETE",
      })
      await loadAll()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  return (
    <div className="space-y-4 rounded-xl border bg-card p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <Globe size={18} />
            {isEn ? "Browser MCP & Live View (OAuth 2.1)" : "Browser MCP 与实时画面（OAuth 2.1）"}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {isEn
              ? "Standalone Chrome DevTools MCP endpoint (/mcp/browser) with OAuth 2.1 pairing for ChatGPT/remote agents and shareable real-time live view URLs (/live/...)."
              : "独立的 Chrome DevTools MCP 端点（/mcp/browser），支持 OAuth 2.1 配对接入 ChatGPT 等远程 Agent，并提供可实时观看与接管操作的画面链接（/live/...）。"}
          </p>
        </div>
        {status && (
          <span
            className={`rounded-full px-2.5 py-1 text-xs font-medium ${
              status.state === "ready"
                ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                : status.state === "disabled"
                  ? "bg-muted text-muted-foreground"
                  : "bg-amber-500/15 text-amber-700 dark:text-amber-300"
            }`}
          >
            {status.state} · {status.toolCount} tools
          </span>
        )}
      </div>

      {/* Endpoint & Session */}
      <div className="grid gap-3 rounded-lg border bg-muted/30 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0 flex-1">
            <div className={labelClassName}>{isEn ? "MCP Endpoint URL" : "MCP 接入地址"}</div>
            <div className="mt-1 truncate font-mono text-xs">{endpointUrl}</div>
          </div>
          <Button
            size="sm"
            variant="secondary"
            onClick={async () => {
              const ok = await copyTextToClipboard(endpointUrl)
              if (ok) {
                setCopiedEndpoint(true)
                window.setTimeout(() => setCopiedEndpoint(false), 1800)
              }
            }}
          >
            {copiedEndpoint ? <Check size={14} /> : <Copy size={14} />}
            {copiedEndpoint ? (isEn ? "Copied" : "已复制") : isEn ? "Copy" : "复制"}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          {isEn
            ? "Expose this server via Cloudflare Tunnel or HTTPS reverse proxy, then add the URL above as a custom OAuth MCP connector in ChatGPT."
            : "通过 Cloudflare Tunnel 或 HTTPS 反向代理暴露本服务后，在 ChatGPT 等客户端中直接添加上方地址，客户端会自动触发 OAuth 2.1 配对流程。"}
        </p>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          {status?.liveSession ? (
            <>
              <Button
                size="sm"
                onClick={() => window.open(status.liveSession!.liveUrl, "_blank", "noopener,noreferrer")}
              >
                <ExternalLink size={14} />
                {isEn ? "Open Live View" : "打开实时画面"}
              </Button>
              <Button size="sm" variant="secondary" disabled={busySession} onClick={() => void handleStop()}>
                <Square size={14} />
                {isEn ? "Stop Session" : "停止会话"}
              </Button>
              <span className="text-xs text-muted-foreground">
                {status.liveSession.viewerCount} {isEn ? "watching" : "观看中"}
              </span>
              {status.liveSession.activeAuthProfile && (
                <span className="inline-flex items-center rounded-full border border-violet-500/30 bg-violet-500/10 px-2.5 py-0.5 text-xs font-medium text-violet-700 dark:text-violet-300">
                  {status.liveSession.activeAuthProfile.name}
                </span>
              )}
            </>
          ) : (
            <Button
              size="sm"
              variant="secondary"
              disabled={busySession || !config?.enabled}
              onClick={() => void handleStart()}
            >
              <Play size={14} />
              {isEn ? "Start Session" : "启动会话"}
            </Button>
          )}
        </div>
      </div>

      {/* OAuth Pairing */}
      <div className="space-y-3 rounded-lg border p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-medium">
            <KeyRound size={15} />
            <span>{isEn ? "OAuth Pairing & Connected Clients" : "OAuth 配对码与已授权客户端"}</span>
          </div>
          <Button size="sm" variant="secondary" onClick={() => void handleGeneratePairing()}>
            {isEn ? "Generate Pairing Code" : "生成配对码"}
          </Button>
        </div>

        {pairing && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-primary/10 px-4 py-3">
            <div>
              <div className="text-xs text-muted-foreground">
                {isEn ? "Enter this code on the OAuth consent page" : "在 OAuth 授权页输入此一次性配对码"}
              </div>
              <div className="mt-0.5 font-mono text-2xl font-bold tracking-widest">
                {pairing.formattedCode}
              </div>
            </div>
            <span className="text-xs font-medium text-muted-foreground">
              {countdownSec}s
            </span>
          </div>
        )}

        {clients.length > 0 && (
          <div className="space-y-1.5 pt-1">
            {clients.map((client) => (
              <div
                key={client.clientId}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/20 px-3 py-2 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-medium">
                    {client.clientName || client.clientId}
                    <span className="ml-2 text-muted-foreground">
                      ({client.activeTokens} {isEn ? "active tokens" : "个有效令牌"})
                    </span>
                  </div>
                  <div className="truncate font-mono text-[11px] text-muted-foreground">
                    {client.redirectUris.join(", ")}
                  </div>
                </div>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => void handleRevokeClient(client.clientId)}
                >
                  <Trash2 size={14} />
                  {isEn ? "Revoke" : "撤销"}
                </Button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Config Form */}
      {config && (
        <div className="grid gap-4 md:grid-cols-2">
          <label className="space-y-1.5">
            <span className={labelClassName}>{isEn ? "Browser Mode" : "浏览器模式"}</span>
            <select
              className={inputClassName}
              value={config.mode}
              onChange={(e) =>
                setConfig({ ...config, mode: e.target.value === "cdp" ? "cdp" : "managed" })
              }
            >
              <option value="managed">{isEn ? "Managed Chromium (recommended)" : "托管 Chromium（推荐）"}</option>
              <option value="cdp">{isEn ? "Attach external local CDP URL" : "连接外部本机 Chrome CDP"}</option>
            </select>
          </label>

          {config.mode === "cdp" ? (
            <label className="space-y-1.5">
              <span className={labelClassName}>CDP URL</span>
              <input
                className={inputClassName}
                placeholder="http://127.0.0.1:9222"
                value={config.cdpUrl ?? ""}
                onChange={(e) => setConfig({ ...config, cdpUrl: e.target.value })}
              />
            </label>
          ) : (
            <label className="space-y-1.5">
              <span className={labelClassName}>
                {isEn ? "Idle timeout (minutes, 0 = never)" : "空闲超时（分钟，0 为不关闭）"}
              </span>
              <input
                type="number"
                min={0}
                max={1440}
                className={inputClassName}
                value={config.idleTimeoutMinutes}
                onChange={(e) =>
                  setConfig({ ...config, idleTimeoutMinutes: Number(e.target.value) || 0 })
                }
              />
            </label>
          )}

          <div className="flex flex-col gap-2 text-sm md:col-span-2">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={config.enabled}
                onChange={(e) => setConfig({ ...config, enabled: e.target.checked })}
              />
              <span>{isEn ? "Enable Browser MCP endpoint" : "启用 Browser MCP 端点"}</span>
            </label>
            {config.mode === "managed" && (
              <>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={config.headless}
                    onChange={(e) => setConfig({ ...config, headless: e.target.checked })}
                  />
                  <span>{isEn ? "Headless mode" : "无头模式（Headless）"}</span>
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={config.stealth}
                    onChange={(e) => setConfig({ ...config, stealth: e.target.checked })}
                  />
                  <span>{isEn ? "Stealth real Chrome (headed)" : "反检测真 Chrome（有头）"}</span>
                </label>
              </>
            )}
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={config.redactNetworkHeaders}
                onChange={(e) =>
                  setConfig({ ...config, redactNetworkHeaders: e.target.checked })
                }
              />
              <span>
                {isEn
                  ? "Redact sensitive network headers (Cookie / Authorization)"
                  : "遮蔽敏感请求头（Cookie / Authorization）"}
              </span>
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={config.allowTakeover}
                onChange={(e) => setConfig({ ...config, allowTakeover: e.target.checked })}
              />
              <span>
                {isEn
                  ? "Allow interactive takeover from /live/..."
                  : "允许在实时画面（/live/...）中点击接管操作"}
              </span>
            </label>
          </div>
        </div>
      )}

      {(error || status?.lastError) && (
        <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error || status?.lastError}
        </p>
      )}
      {message && (
        <p className="rounded-lg bg-emerald-500/10 px-3 py-2 text-sm text-emerald-700 dark:text-emerald-300">
          {message}
        </p>
      )}

      <div className="pt-1">
        <Button disabled={saving || !config} onClick={() => void handleSave()}>
          <Save size={15} />
          {saving ? (isEn ? "Saving…" : "保存中…") : isEn ? "Save Browser MCP" : "保存配置"}
        </Button>
      </div>
    </div>
  )
}
