import { useEffect, useState } from "react"
import type { CapabilitiesConfig, VisionProviderKind, VisionTestResult } from "@browsewright/shared"
import { Eye, FlaskConical, Save } from "lucide-react"
import { lang } from "../../i18n"
import { request } from "../api"
import { Button } from "../components/ui/button"
import { inputClassName } from "../components/ui/field"
import { SshHostsSettings } from "./SshHostsSettings"
import { BrowserMcpSettings } from "./BrowserMcpSettings"

const labelClassName = "text-xs font-medium text-muted-foreground"

const copy = () =>
  lang === "en"
    ? {
        title: "Vision Capability (Optional)",
        desc: "Configure an optional local OCR or OpenAI-compatible vision model (e.g. Ollama) for scripts calling bw.vision.ocr / bw.vision.analyze. Zero cost when disabled.",
        provider: "Provider",
        disabled: "Disabled (no remote calls)",
        tesseract: "Local Tesseract OCR",
        httpOcr: "Local HTTP OCR (PP-OCR)",
        openai: "OpenAI-compatible Vision API (Ollama / VLM)",
        tesseractBin: "Tesseract binary path (absolute)",
        tesseractHint: "Leave empty to fall back to BROWSEWRIGHT_TESSERACT_BIN environment variable.",
        ocrUrl: "Local HTTP OCR URL",
        ocrUrlHint: "Leave empty to fall back to BROWSEWRIGHT_OCR_URL environment variable (e.g. http://127.0.0.1:9898).",
        baseUrl: "Base URL",
        baseUrlHint: "Ollama example: http://127.0.0.1:11434/v1",
        model: "Model",
        modelHint: "Example: qwen2.5vl:3b or gpt-4o-mini",
        apiKey: "API Key (optional for local Ollama)",
        apiKeySaved: "Saved (leave empty to keep unchanged)",
        apiKeyClear: "Clear saved key",
        save: "Save settings",
        saving: "Saving…",
        saved: "Capabilities settings saved.",
        test: "Test Vision",
        testing: "Testing…",
      }
    : {
        title: "视觉识别能力（可选插件槽）",
        desc: "为脚本里的 bw.vision.ocr / bw.vision.analyze（兼容 ai.readText / ai.analyzeImage）配置本机 Tesseract OCR 或兼容 OpenAI 协议的视觉模型（如本机 Ollama）。默认关闭，不产生任何远程调用。",
        provider: "提供方",
        disabled: "关闭（零远程调用）",
        tesseract: "本机 Tesseract OCR",
        httpOcr: "本地 HTTP OCR 服务（PP-OCR）",
        openai: "OpenAI 兼容视觉接口（Ollama / VLM）",
        tesseractBin: "Tesseract 可执行文件绝对路径",
        tesseractHint: "留空时回退读取环境变量 BROWSEWRIGHT_TESSERACT_BIN。",
        ocrUrl: "本地 HTTP OCR 服务地址",
        ocrUrlHint: "留空时回退读取环境变量 BROWSEWRIGHT_OCR_URL（如 http://127.0.0.1:9898）。",
        baseUrl: "接口 Base URL",
        baseUrlHint: "本机 Ollama 示例：http://127.0.0.1:11434/v1",
        model: "模型名称",
        modelHint: "示例：qwen2.5vl:3b 或 gpt-4o-mini",
        apiKey: "API Key（本机 Ollama 可留空）",
        apiKeySaved: "已配置（留空保持不变）",
        apiKeyClear: "清除已保存密钥",
        save: "保存配置",
        saving: "保存中…",
        saved: "能力配置已保存。",
        test: "测试视觉",
        testing: "测试中…",
      }

export function SettingsSection() {
  const c = copy()
  const [provider, setProvider] = useState<VisionProviderKind>("disabled")
  const [tesseractBin, setTesseractBin] = useState("")
  const [ocrUrl, setOcrUrl] = useState("")
  const [baseUrl, setBaseUrl] = useState("")
  const [model, setModel] = useState("")
  const [apiKey, setApiKey] = useState("")
  const [apiKeyConfigured, setApiKeyConfigured] = useState(false)
  const [clearKey, setClearKey] = useState(false)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [message, setMessage] = useState("")
  const [error, setError] = useState("")
  const [testResult, setTestResult] = useState<VisionTestResult | null>(null)

  const applyConfig = (data: CapabilitiesConfig) => {
    setProvider(data.vision.provider)
    setTesseractBin(data.vision.tesseractBin ?? "")
    setOcrUrl(data.vision.ocrUrl ?? "")
    setBaseUrl(data.vision.baseUrl ?? "")
    setModel(data.vision.model ?? "")
    setApiKeyConfigured(Boolean(data.vision.apiKeyConfigured))
    setApiKey("")
    setClearKey(false)
  }

  useEffect(() => {
    let active = true
    request<CapabilitiesConfig>("/api/settings/capabilities")
      .then((res) => {
        if (active) applyConfig(res.data)
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : String(err))
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [])

  const handleSave = async () => {
    setSaving(true)
    setError("")
    setMessage("")
    try {
      const visionPayload: CapabilitiesConfig["vision"] = {
        provider,
        tesseractBin: tesseractBin.trim() || undefined,
        ocrUrl: ocrUrl.trim() || undefined,
        baseUrl: baseUrl.trim() || undefined,
        model: model.trim() || undefined,
      }
      if (clearKey) {
        visionPayload.apiKey = ""
      } else if (apiKey.trim()) {
        visionPayload.apiKey = apiKey.trim()
      }
      const res = await request<CapabilitiesConfig>("/api/settings/capabilities", {
        method: "PUT",
        body: JSON.stringify({ vision: visionPayload }),
      })
      applyConfig(res.data)
      setMessage(c.saved)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  const handleTest = async () => {
    setTesting(true)
    setTestResult(null)
    setError("")
    try {
      const res = await request<VisionTestResult>("/api/settings/vision/test", { method: "POST" })
      setTestResult(res.data)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setTesting(false)
    }
  }

  return (
    <div className="max-w-2xl space-y-6">
      <div className="rounded-2xl border bg-card p-6 shadow-sm">
        <div className="flex items-start gap-3">
          <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
            <Eye size={18} />
          </div>
          <div>
            <h3 className="text-base font-semibold">{c.title}</h3>
            <p className="mt-1 text-sm text-muted-foreground">{c.desc}</p>
          </div>
        </div>

        {loading ? (
          <p className="mt-6 text-sm text-muted-foreground">…</p>
        ) : (
          <div className="mt-6 space-y-4">
            <label className="block space-y-1.5">
              <span className={labelClassName}>{c.provider}</span>
              <select
                className={inputClassName}
                value={provider}
                onChange={(e) => setProvider(e.target.value as VisionProviderKind)}
              >
                <option value="disabled">{c.disabled}</option>
                <option value="http-ocr">{c.httpOcr}</option>
                <option value="tesseract">{c.tesseract}</option>
                <option value="openai-compatible">{c.openai}</option>
              </select>
            </label>

            {provider === "http-ocr" && (
              <label className="block space-y-1.5">
                <span className={labelClassName}>{c.ocrUrl}</span>
                <input
                  className={inputClassName}
                  placeholder="http://127.0.0.1:9898"
                  value={ocrUrl}
                  onChange={(e) => setOcrUrl(e.target.value)}
                />
                <p className="text-xs text-muted-foreground">{c.ocrUrlHint}</p>
              </label>
            )}

            {provider === "tesseract" && (
              <label className="block space-y-1.5">
                <span className={labelClassName}>{c.tesseractBin}</span>
                <input
                  className={inputClassName}
                  placeholder="/opt/homebrew/bin/tesseract"
                  value={tesseractBin}
                  onChange={(e) => setTesseractBin(e.target.value)}
                />
                <p className="text-xs text-muted-foreground">{c.tesseractHint}</p>
              </label>
            )}

            {provider === "openai-compatible" && (
              <>
                <label className="block space-y-1.5">
                  <span className={labelClassName}>{c.baseUrl}</span>
                  <input
                    className={inputClassName}
                    placeholder="http://127.0.0.1:11434/v1"
                    value={baseUrl}
                    onChange={(e) => setBaseUrl(e.target.value)}
                  />
                  <p className="text-xs text-muted-foreground">{c.baseUrlHint}</p>
                </label>
                <label className="block space-y-1.5">
                  <span className={labelClassName}>{c.model}</span>
                  <input
                    className={inputClassName}
                    placeholder="qwen2.5vl:3b"
                    value={model}
                    onChange={(e) => setModel(e.target.value)}
                  />
                  <p className="text-xs text-muted-foreground">{c.modelHint}</p>
                </label>
                <label className="block space-y-1.5">
                  <span className={labelClassName}>{c.apiKey}</span>
                  <input
                    type="password"
                    className={inputClassName}
                    placeholder={apiKeyConfigured && !clearKey ? c.apiKeySaved : ""}
                    value={apiKey}
                    onChange={(e) => {
                      setApiKey(e.target.value)
                      if (e.target.value) setClearKey(false)
                    }}
                  />
                  {apiKeyConfigured && (
                    <label className="flex items-center gap-2 pt-1 text-xs text-muted-foreground">
                      <input
                        type="checkbox"
                        checked={clearKey}
                        onChange={(e) => setClearKey(e.target.checked)}
                      />
                      {c.apiKeyClear}
                    </label>
                  )}
                </label>
              </>
            )}

            {error && (
              <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
                {error}
              </p>
            )}
            {message && (
              <p className="rounded-lg bg-emerald-500/10 px-3 py-2 text-sm text-emerald-700 dark:text-emerald-300">
                {message}
              </p>
            )}
            {testResult && (
              <p
                className={
                  "rounded-lg px-3 py-2 text-sm " +
                  (testResult.ok
                    ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                    : "bg-amber-500/10 text-amber-800 dark:text-amber-300")
                }
              >
                {testResult.ok ? "OK" : "FAIL"} · {testResult.provider}: {testResult.detail}
              </p>
            )}

            <div className="flex flex-wrap gap-2 pt-2">
              <Button disabled={saving} onClick={() => void handleSave()}>
                <Save size={15} />
                {saving ? c.saving : c.save}
              </Button>
              <Button variant="secondary" disabled={testing} onClick={() => void handleTest()}>
                <FlaskConical size={15} />
                {testing ? c.testing : c.test}
              </Button>
            </div>
          </div>
        )}
      </div>
      <BrowserMcpSettings />
      <SshHostsSettings />
    </div>
  )
}
