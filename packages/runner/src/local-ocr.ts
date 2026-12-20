import { execFile } from "node:child_process"
import { isAbsolute } from "node:path"
import type { Page } from "@playwright/test"

export type LocalOcrInput = { selector: string; language?: string; format?: "text" | "integer" | "number" }
const MAX_PIXELS = 2_000_000

const parseNumericText = (raw: string): number | null => {
  const normalized = raw.replace(/[\s,]/g, "").trim()
  if (!/^-?\d+(?:\.\d+)?$/.test(normalized)) return null
  const value = Number(normalized)
  return Number.isFinite(value) ? value : null
}

// The operator chooses the executable. Scripts can supply a locator, never a path or flags.
export function createLocalOcr(page: Page, signal?: AbortSignal, overrideBin?: string) {
  let attempts = 0
  return async ({ selector, language = "eng", format = "text" }: LocalOcrInput) => {
    const command = overrideBin?.trim() || process.env.BROWSEWRIGHT_TESSERACT_BIN
    if (!command || !isAbsolute(command)) {
      throw new Error("OCR_DISABLED: Configure a local Tesseract binary path in Settings or BROWSEWRIGHT_TESSERACT_BIN.")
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
    const psm = format === "text" ? "6" : "7"
    const args = ["stdin", "stdout", "-l", language, "--psm", psm]
    const text = await new Promise<string>((resolve, reject) => {
      const child = execFile(
        command,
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
    if (!text) {
      throw new Error("OCR_UNVERIFIED: Check the selected region manually.")
    }
    if (format === "integer") {
      if (!/^\d+$/.test(text) || !Number.isSafeInteger(Number(text))) {
        throw new Error("OCR_UNVERIFIED: Check the selected region manually.")
      }
      return { value: Number(text), source: "tesseract", elapsedMs: Date.now() - started }
    }
    if (format === "number") {
      const parsed = parseNumericText(text)
      if (parsed === null) {
        throw new Error("OCR_UNVERIFIED: Check the selected region manually.")
      }
      return { value: parsed, source: "tesseract", elapsedMs: Date.now() - started }
    }
    return { value: text, source: "tesseract", elapsedMs: Date.now() - started }
  }
}
