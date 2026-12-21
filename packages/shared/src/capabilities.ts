export type VisionProviderKind = "disabled" | "tesseract" | "http-ocr" | "openai-compatible"

export interface VisionCapabilityConfig {
  provider: VisionProviderKind
  /** Absolute path to local tesseract binary when provider === "tesseract". Falls back to BROWSEWRIGHT_TESSERACT_BIN env. */
  tesseractBin?: string
  /** Local HTTP OCR base URL when provider === "http-ocr" (e.g. http://127.0.0.1:9898). Falls back to BROWSEWRIGHT_OCR_URL env. */
  ocrUrl?: string
  /** OpenAI-compatible base URL (supports local Ollama e.g. http://127.0.0.1:11434/v1, LM Studio, or cloud VLM). */
  baseUrl?: string
  /** Model name for openai-compatible provider (e.g. qwen2.5vl:3b, gpt-4o-mini). */
  model?: string
  /** Write-only input when saving; never returned in plaintext from GET. */
  apiKey?: string
  apiKeyConfigured?: boolean
}

export interface CapabilitiesConfig {
  vision: VisionCapabilityConfig
}

export interface VisionTestResult {
  ok: boolean
  provider: VisionProviderKind
  detail: string
}
