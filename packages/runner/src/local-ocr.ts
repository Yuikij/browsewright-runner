import { execFile } from "node:child_process"
import { isAbsolute } from "node:path"
import type { Page } from "@playwright/test"

export type LocalOcrInput = { selector: string; language?: string; format?: "text" | "integer" | "number" }
export type LocalOcrConfig =
  | { kind: "tesseract"; bin: string }
  | { kind: "http-ocr"; url: string }
const MAX_PIXELS = 2_000_000

const parseNumericText = (raw: string): number | null => {
  const normalized = raw.replace(/[\s,]/g, "").trim()
  if (!/^-?\d+(?:\.\d+)?$/.test(normalized)) return null
  const value = Number(normalized)
  return Number.isFinite(value) ? value : null
}

const isHttpUrl = (raw?: string): string | undefined => {
  const trimmed = raw?.trim()
  if (!trimmed) return undefined
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return undefined
    return trimmed.replace(/\/+$/, "")
  } catch {
    return undefined
  }
}

const resolveOcrConfig = (override?: string | LocalOcrConfig): LocalOcrConfig | undefined => {
  if (typeof override === "string") {
    const bin = override.trim()
    return bin && isAbsolute(bin) ? { kind: "tesseract", bin } : undefined
  }
  if (override) {
    if (override.kind === "http-ocr") {
      const url = isHttpUrl(override.url)
      return url ? { kind: "http-ocr", url } : undefined
    }
    const bin = override.bin.trim()
    return bin && isAbsolute(bin) ? { kind: "tesseract", bin } : undefined
  }
  const envUrl = isHttpUrl(process.env.BROWSEWRIGHT_OCR_URL)
  if (envUrl) return { kind: "http-ocr", url: envUrl }
  const envBin = process.env.BROWSEWRIGHT_TESSERACT_BIN?.trim()
  if (envBin && isAbsolute(envBin)) return { kind: "tesseract", bin: envBin }
  return undefined
}

// The operator chooses the provider/executable. Scripts can supply a locator, never a path, URL or flags.
export function createLocalOcr(page: Page, signal?: AbortSignal, override?: string | LocalOcrConfig) {
  let attempts = 0
  return async ({ selector, language = "eng", format = "text" }: LocalOcrInput) => {
    const config = resolveOcrConfig(override)
    if (!config) {
      throw new Error("OCR_DISABLED: Configure local OCR in Settings, BROWSEWRIGHT_OCR_URL, or BROWSEWRIGHT_TESSERACT_BIN.")
    }
    if (
      !selector?.trim() ||
      !/^[a-zA-Z_]{2,24}(\+[a-zA-Z_]{2,24}){0,2}$/.test(language) ||
      !["integer", "number", "text"].includes(format)
    ) {
      throw new Error("OCR_INVALID_OPTIONS")
    }
    if (++attempts > 8) throw new Error("OCR_BUDGET_EXCEEDED")
    signal?.throwIfAborted()
    const started = Date.now()
    const region = page.locator(selector)
    await region.waitFor({ state: "visible", timeout: 3000 })
    const box = await region.boundingBox()
    if (!box || box.width * box.height > MAX_PIXELS) throw new Error("OCR_REGION_INVALID")
    const png = await region.screenshot({ type: "png", scale: "css", timeout: 3000 })
    if (png.readUInt32BE(16) * png.readUInt32BE(20) > MAX_PIXELS) throw new Error("OCR_REGION_INVALID")

    let text = ""
    let source = "tesseract"
    let score: number | undefined

    if (config.kind === "http-ocr") {
      const requestSignal = signal
        ? AbortSignal.any([signal, AbortSignal.timeout(10_000)])
        : AbortSignal.timeout(10_000)
      let response: Response
      try {
        response = await fetch(`${config.url}/ocr`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          signal: requestSignal,
          body: JSON.stringify({ imageBase64: png.toString("base64"), language, format }),
        })
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        throw new Error(`OCR_UNAVAILABLE: Local HTTP OCR request failed (${message}).`)
      }
      if (!response.ok) {
        const body = await response.text().catch(() => "")
        throw new Error(`OCR_UNAVAILABLE: Local HTTP OCR request failed (HTTP ${response.status} ${body.slice(0, 120)}).`)
      }
      const json = (await response.json()) as { text?: string; score?: number; engine?: string }
      text = typeof json.text === "string" ? json.text.trim() : ""
      source = typeof json.engine === "string" && json.engine.trim() ? json.engine.trim() : "http-ocr"
      score = typeof json.score === "number" && Number.isFinite(json.score) ? json.score : undefined
    } else {
      const psm = format === "text" ? "6" : "7"
      const args = ["stdin", "stdout", "-l", language, "--psm", psm]
      text = await new Promise<string>((resolve, reject) => {
        const child = execFile(
          config.bin,
          args,
          { timeout: 5000, maxBuffer: 65536, signal, windowsHide: true },
          (err, stdout) => {
            if (err) reject(new Error("OCR_UNAVAILABLE: Check the local executable, language pack and time limit."))
            else resolve(stdout.trim())
          },
        )
        child.stdin?.on("error", () => reject(new Error("OCR_INPUT_FAILED")))
        child.stdin?.end(png)
      })
    }

    if (!text) {
      throw new Error("OCR_UNVERIFIED: Check the selected region manually.")
    }
    const base = { source, elapsedMs: Date.now() - started, ...(score !== undefined ? { score } : {}) }
    if (format === "integer") {
      if (!/^\d+$/.test(text) || !Number.isSafeInteger(Number(text))) {
        throw new Error("OCR_UNVERIFIED: Check the selected region manually.")
      }
      return { value: Number(text), ...base }
    }
    if (format === "number") {
      const parsed = parseNumericText(text)
      if (parsed === null) {
        throw new Error("OCR_UNVERIFIED: Check the selected region manually.")
      }
      return { value: parsed, ...base }
    }
    return { value: text, ...base }
  }
}
