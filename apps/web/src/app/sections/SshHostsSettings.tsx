import { useEffect, useState, type FormEvent } from "react"
import type { SshHost, SshHostList } from "@browsewright/shared"
import { Terminal } from "lucide-react"
import { lang } from "../../i18n"
import { request } from "../api"
import { Button } from "../components/ui/button"
import { inputClassName } from "../components/ui/field"

export function SshHostsSettings() {
  const zh = lang === "zh"
  const [config, setConfig] = useState<SshHostList>()
  const [name, setName] = useState("")
  const [host, setHost] = useState("")
  const [port, setPort] = useState("22")
  const [username, setUsername] = useState("")
  const [password, setPassword] = useState("")
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState("")
  const [error, setError] = useState("")

  useEffect(() => {
    request<SshHostList>("/api/settings/ssh-hosts")
      .then(({ data }) => setConfig(data))
      .catch((err: Error) => setError(err.message))
  }, [])

  const initialize = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setSaving(true)
    setMessage("")
    setError("")
    const connectionName = name.trim() || `${host.trim()}${port === "22" ? "" : `-${port}`}`.replace(/:/g, "-")
    const body = { name: connectionName, host: host.trim(), port: Number(port), username: username.trim(), password }
    setPassword("")
    try {
      const { data } = await request<SshHost>("/api/settings/ssh-hosts", {
        method: "POST", body: JSON.stringify(body), timeoutMs: 60_000,
      })
      setConfig((current) => ({ enabled: true, hosts: [...(current?.hosts ?? []).filter((item) => item.name !== data.name), data] }))
      setMessage(zh ? `${data.name} 已通过免密登录验证。` : `${data.name} is ready for key-based login.`)
      setName("")
      setHost("")
      setPort("22")
      setUsername("")
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  const labelClassName = "block space-y-1.5 text-xs font-medium text-muted-foreground"
  return (
    <div className="rounded-2xl border bg-card p-6 shadow-sm">
      <div className="flex items-start gap-3">
        <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary"><Terminal size={18} /></div>
        <div>
          <h3 className="text-base font-semibold">{zh ? "SSH 主机连接" : "SSH host connections"}</h3>
          <p className="mt-1 text-sm text-muted-foreground">{zh ? "输入一次设备密码，自动安装 Runner 公钥并验证免密登录。密码不保存。" : "Enter the device password once to install the Runner's key and verify login. The password is not stored."}</p>
        </div>
      </div>

      {config?.hosts.length ? (
        <div className="mt-5 divide-y rounded-lg border">
          {config.hosts.map((item) => (
            <div key={item.name} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{item.name}</p>
                <p className="truncate text-xs text-muted-foreground">{item.username}@{item.host}:{item.port}</p>
              </div>
              <Button variant="secondary" size="sm" disabled={saving} onClick={() => {
                setName(item.name)
                setHost(item.host)
                setPort(String(item.port))
                setUsername(item.username)
                setPassword("")
              }}>{zh ? "重新初始化" : "Reinitialize"}</Button>
            </div>
          ))}
        </div>
      ) : null}

      {config && !config.enabled ? (
        <p className="mt-5 text-sm text-muted-foreground">{zh ? "请在 Runner 环境中设置 BROWSEWRIGHT_SHELL_ENABLED=true 后重启。" : "Set BROWSEWRIGHT_SHELL_ENABLED=true in the Runner environment and restart."}</p>
      ) : null}
      {config?.enabled ? (
        <form className="mt-5 space-y-4" onSubmit={(event) => void initialize(event)}>
          <label className={labelClassName}>
            <span>{zh ? "连接名称（可选）" : "Connection name (optional)"}</span>
            <input className={inputClassName} value={name} onChange={(event) => setName(event.target.value)} placeholder="cms223" disabled={saving} />
          </label>
          <div className="grid grid-cols-[minmax(0,1fr)_5rem] gap-3">
            <label className={labelClassName}>
              <span>{zh ? "主机地址" : "Host address"}</span>
              <input required className={inputClassName} value={host} onChange={(event) => setHost(event.target.value)} placeholder="192.168.1.223" disabled={saving} />
            </label>
            <label className={labelClassName}>
              <span>{zh ? "端口" : "Port"}</span>
              <input required type="number" min={1} max={65535} className={inputClassName} value={port} onChange={(event) => setPort(event.target.value)} disabled={saving} />
            </label>
          </div>
          <label className={labelClassName}>
            <span>{zh ? "SSH 用户名" : "SSH username"}</span>
            <input required className={inputClassName} value={username} onChange={(event) => setUsername(event.target.value)} autoComplete="off" disabled={saving} />
          </label>
          <label className={labelClassName}>
            <span>{zh ? "SSH 密码" : "SSH password"}</span>
            <input required type="password" className={inputClassName} value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="off" disabled={saving} />
          </label>
          <Button type="submit" disabled={saving}>{saving ? (zh ? "连接中…" : "Connecting…") : (zh ? "连接并初始化" : "Connect and initialize")}</Button>
        </form>
      ) : null}
      {error && <p role="alert" className="mt-4 rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}
      {message && <p role="status" className="mt-4 rounded-lg bg-emerald-500/10 px-3 py-2 text-sm text-emerald-700 dark:text-emerald-300">{message}</p>}
      {config?.hosts.length ? <p className="mt-4 text-xs text-muted-foreground">{zh ? "脚本调用示例" : "Script example"} <code className="font-mono">bw.shell("hostname", &#123; host: "{config.hosts[0].name}" &#125;)</code></p> : null}
    </div>
  )
}
