import { execFile } from "node:child_process"
import { isAbsolute } from "node:path"
import type { CapabilitiesConfig, VisionCapabilityConfig, VisionProviderKind, VisionTestResult } from "@browsewright/shared"
import type { BrowsewrightDatabase } from "../db.js"
import { decryptStoredText, encryptStoredText } from "../db/secrets.js"

const SETTINGS_KEY = "capabilities"
const MAX_PIXELS = 2_000_000

interface StoredVisionConfig {
  provider: VisionProviderKind
  tesseractBin?: string
  baseUrl?: string
  model?: string
  apiKeyEncrypted?: string | null
}

interface StoredCapabilities {
  vision: StoredVisionConfig
}

const DEFAULT_STORED: StoredCapabilities = {
  vision: { provider: "disabled" },
}

const parseStored = (raw: string | null): StoredCapabilities => {
  if (!raw) return DEFAULT_STORED
  try {
    const parsed = JSON.parse(raw) as Partial<StoredCapabilities>
    const vision = parsed.vision
    const provider: VisionProviderKind =
      vision?.provider === "tesseract" || vision?.provider === "openai-compatible" ? vision.provider : "disabled"
    return {
      vision: {
        provider,
        tesseractBin: typeof vision?.tesseractBin === "string" && vision.tesseractBin.trim() ? vision.tesseractBin.trim() : undefined,
        baseUrl: typeof vision?.baseUrl === "string" && vision.baseUrl.trim() ? vision.baseUrl.trim() : undefined,
        model: typeof vision?.model === "string" && vision.model.trim() ? vision.model.trim() : undefined,
        apiKeyEncrypted: typeof vision?.apiKeyEncrypted === "string" ? vision.apiKeyEncrypted : null,
      },
    }
  } catch {
    return DEFAULT_STORED
  }
}

const decodeDataUrl = (dataUrl: string): Buffer => {
  const match = /^data:[^;]+;base64,(.+)$/s.exec(dataUrl)
  if (!match) throw new Error("VISION_INVALID_IMAGE: Expected base64 data URL.")
  return Buffer.from(match[1], "base64")
}

const runTesseractOnBuffer = async (command: string, png: Buffer, language = "eng"): Promise<string> => {
  if (png.length < 24 || png.readUInt32BE(16) * png.readUInt32BE(20) > MAX_PIXELS) {
    throw new Error("OCR_REGION_INVALID: Image exceeds 2M pixel limit.")
  }
  return await new Promise<string>((resolve, reject) => {
    const child = execFile(
      command,
      ["stdin", "stdout", "-l", language, "--psm", "6"],
      { timeout: 5000, maxBuffer: 65536, windowsHide: true },
      (err, stdout) => {
        if (err) reject(new Error("OCR_UNAVAILABLE: Check the local Tesseract executable and language pack."))
        else resolve(stdout.trim())
      },
    )
    child.stdin?.on("error", () => reject(new Error("OCR_INPUT_FAILED")))
    child.stdin?.end(png)
  })
}

const extractChatContent = (payload: unknown): string => {
  const content = (payload as { choices?: Array<{ message?: { content?: unknown } }> })?.choices?.[0]?.message?.content
  if (typeof content === "string") return content.trim()
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part === "object" && part && "text" in part ? String((part as { text: unknown }).text ?? "") : ""))
      .join("")
      .trim()
  }
  return ""
}

const normalizeBaseUrl = (url: string) => url.trim().replace(/\/+$/, "")

export class VisionService {
  constructor(private readonly db: BrowsewrightDatabase) {}

  private loadStored(): StoredCapabilities {
    return parseStored(this.db.getSetting(SETTINGS_KEY))
  }

  public getPublicConfig(): CapabilitiesConfig {
    const { vision } = this.loadStored()
    return {
      vision: {
        provider: vision.provider,
        tesseractBin: vision.tesseractBin,
        baseUrl: vision.baseUrl,
        model: vision.model,
        apiKeyConfigured: Boolean(vision.apiKeyEncrypted),
      },
    }
  }

  public saveConfig(input: VisionCapabilityConfig): CapabilitiesConfig {
    const existing = this.loadStored().vision
    const nextEncrypted =
      input.apiKey === undefined
        ? existing.apiKeyEncrypted ?? null
        : input.apiKey.trim() === ""
          ? null
          : encryptStoredText(input.apiKey.trim())

    const next: StoredCapabilities = {
      vision: {
        provider: input.provider,
        tesseractBin: input.tesseractBin?.trim() || undefined,
        baseUrl: input.baseUrl?.trim() ? normalizeBaseUrl(input.baseUrl) : undefined,
        model: input.model?.trim() || undefined,
        apiKeyEncrypted: nextEncrypted,
      },
    }
    this.db.setSetting(SETTINGS_KEY, JSON.stringify(next))
    return this.getPublicConfig()
  }

  public getEffectiveTesseractBin(): string | undefined {
    const configured = this.loadStored().vision.tesseractBin
    if (configured && isAbsolute(configured)) return configured
    const fromEnv = process.env.BROWSEWRIGHT_TESSERACT_BIN?.trim()
    return fromEnv && isAbsolute(fromEnv) ? fromEnv : undefined
  }

  public isLocalOcrConfigured(): boolean {
    return Boolean(this.getEffectiveTesseractBin())
  }

  public async analyzeImage(input: { dataUrl: string; mimeType: string; prompt: string }): Promise<string> {
    const { vision } = this.loadStored()
    if (vision.provider === "disabled") {
      throw new Error("VISION_DISABLED: Enable a vision provider in Settings to use image analysis.")
    }

    if (vision.provider === "tesseract") {
      const bin = this.getEffectiveTesseractBin()
      if (!bin) {
        throw new Error("OCR_DISABLED: Set an absolute Tesseract binary path in Settings or BROWSEWRIGHT_TESSERACT_BIN.")
      }
      const buffer = decodeDataUrl(input.dataUrl)
      return await runTesseractOnBuffer(bin, buffer)
    }

    const baseUrl = vision.baseUrl ? normalizeBaseUrl(vision.baseUrl) : ""
    if (!baseUrl) {
      throw new Error("VISION_MISCONFIGURED: Set baseUrl in Settings for openai-compatible vision provider.")
    }
    const model = vision.model?.trim()
    if (!model) {
      throw new Error("VISION_MISCONFIGURED: Set model in Settings for openai-compatible vision provider.")
    }
    const apiKey = decryptStoredText(vision.apiKeyEncrypted)
    const headers: Record<string, string> = { "content-type": "application/json" }
    if (apiKey) headers.authorization = `Bearer ${apiKey}`

    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers,
      signal: AbortSignal.timeout(20_000),
      body: JSON.stringify({
        model,
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: input.prompt },
              { type: "image_url", image_url: { url: input.dataUrl } },
            ],
          },
        ],
      }),
    })
    if (!response.ok) {
      const errText = await response.text().catch(() => "")
      throw new Error(`VISION_PROVIDER_ERROR: HTTP ${response.status} ${errText.slice(0, 200)}`.trim())
    }
    const json = await response.json()
    return extractChatContent(json)
  }

  public async testVision(): Promise<VisionTestResult> {
    const { vision } = this.loadStored()
    if (vision.provider === "disabled") {
      return { ok: false, provider: "disabled", detail: "Vision provider is disabled" }
    }
    if (vision.provider === "tesseract") {
      const bin = this.getEffectiveTesseractBin()
      if (!bin) {
        return { ok: false, provider: "tesseract", detail: "Tesseract binary path is not configured or not absolute." }
      }
      return await new Promise<VisionTestResult>((resolve) => {
        execFile(bin, ["--version"], { timeout: 3000, windowsHide: true }, (err, stdout, stderr) => {
          if (err) {
            resolve({ ok: false, provider: "tesseract", detail: err.message })
          } else {
            const firstLine = `${stdout}\n${stderr}`.trim().split("\n")[0] || "OK"
            resolve({ ok: true, provider: "tesseract", detail: firstLine })
          }
        })
      })
    }

    const baseUrl = vision.baseUrl ? normalizeBaseUrl(vision.baseUrl) : ""
    if (!baseUrl) {
      return { ok: false, provider: "openai-compatible", detail: "baseUrl is required." }
    }
    const apiKey = decryptStoredText(vision.apiKeyEncrypted)
    const headers: Record<string, string> = {}
    if (apiKey) headers.authorization = `Bearer ${apiKey}`

    try {
      const response = await fetch(`${baseUrl}/models`, {
        method: "GET",
        headers,
        signal: AbortSignal.timeout(5_000),
      })
      if (!response.ok) {
        return { ok: false, provider: "openai-compatible", detail: `HTTP ${response.status} from ${baseUrl}/models` }
      }
      return {
        ok: true,
        provider: "openai-compatible",
        detail: `Connected to ${baseUrl}${vision.model ? ` (model: ${vision.model})` : ""}`,
      }
    } catch (error) {
      return {
        ok: false,
        provider: "openai-compatible",
        detail: error instanceof Error ? error.message : String(error),
      }
    }
  }
}
