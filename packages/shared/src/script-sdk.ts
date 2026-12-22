/**
 * Concise ambient TypeScript declaration for Browsewright automation scripts.
 * Exposed via GET /api/sdk/script-dts and MCP `bw_sdk` so external coding agents
 * can author clean scripts using `page`, `expect`, and `bw.*` without guessing globals.
 */
export const BW_SCRIPT_SDK_DTS = `// Browsewright Script SDK (available globals: page, expect, bw)
declare const page: import("@playwright/test").Page
declare const expect: typeof import("@playwright/test").expect

interface BwOcrOptions {
  selector: string
  language?: string
  format?: "text" | "integer" | "number"
}
interface BwOcrResult {
  value: string | number
  source: string
  elapsedMs: number
  score?: number
}
interface BwVisionAnalyzeOptions {
  prompt: string
  selector?: string
  imageSelector?: string
}

declare const bw: {
  /** Base URL resolved for this run (step url, authProfile url, script url, or workspace default). */
  readonly baseUrl: string
  /** Record a named business step with automatic start/pass/fail screenshots. */
  step<T>(title: string, fn: () => Promise<T>): Promise<T>
  step<T>(title: string, purpose: string, fn: () => Promise<T>): Promise<T>
  /** Validated external API / MCP invocation parameters. */
  params: { get<T = unknown>(name: string): T; all(): Record<string, unknown> }
  /** Structured response returned to API / MCP callers (validated against contract.response). */
  result: { set(key: string, value: unknown): void; setAll(values: Record<string, unknown>): void }
  /** Emit a human-facing output item (shows up in Outbox and passes down workflow chains). */
  output(description: string, value: unknown, meta?: { category?: string; attention?: boolean; title?: string; summary?: string; reportUrl?: string; [k: string]: unknown }): Promise<unknown>
  /** Read an output emitted by an earlier step in the same workflow chain. */
  input(options?: { from?: string; description?: string }): Promise<any>
  /** Save long-form report artifacts accessible via /artifacts/{runId}/{name}. */
  report: { html(title: string, html: string): Promise<string>; text(name: string, content: string): Promise<string> }
  /** Optional pluggable Vision capability (disabled / tesseract / http-ocr / openai-compatible). */
  vision: {
    ocr(options: BwOcrOptions): Promise<BwOcrResult>
    analyze(options: BwVisionAnalyzeOptions): Promise<string>
    withRetry(options: BwVisionAnalyzeOptions & { maxRetries?: number; validate?: (text: string) => boolean | Promise<boolean>; retry?: (attempt: number, lastText: string) => Promise<void> | void; fallback?: () => Promise<string> | string }): Promise<string>
  }
  /** Pause and request human input (CAPTCHA, OTP, confirmation). */
  human: { input(options: { reason: "captcha" | "otp" | "manual_confirmation" | "custom"; instruction: string; inputLabel?: string; placeholder?: string; confirmText?: string; imageSelector?: string }): Promise<string> }
  /** Retry helper (skips RISK_CONTROL_BLOCKED by default). */
  retry<T>(fn: (attempt: number) => Promise<T> | T, options?: { times?: number; backoffMs?: number; backoffFactor?: number; description?: string; shouldRetry?: (error: unknown, attempt: number) => boolean | Promise<boolean> }): Promise<T>
  /** Polling / deadline loop helpers that honor pause & cancel. */
  loop: {
    until<T>(predicate: () => Promise<T | false | null | undefined> | T | false | null | undefined, options: { intervalMs: number; timeoutMs?: number; maxRounds?: number; description?: string; logEveryRound?: number }): Promise<T>
    forDuration<T>(ms: number, fn: () => Promise<T | false | null | undefined> | T | false | null | undefined, options?: { intervalMs?: number; description?: string; logEveryRound?: number }): Promise<T | undefined>
    times<T>(n: number, fn: (round: number) => Promise<T | false | null | undefined> | T | false | null | undefined, options?: { intervalMs?: number; description?: string; logEveryRound?: number }): Promise<T | undefined>
  }
  waitUntil(target: string | number | Date, options?: { pollMs?: number; logEverySec?: number }): Promise<void>
  risk: { check(): Promise<{ blocked: boolean; kind?: string; reason?: string }>; blocked(): Promise<boolean>; assertClear(label?: string): Promise<void> }
  http: { get(url: string, options?: { headers?: Record<string, string>; params?: Record<string, string> }): Promise<any>; post(url: string, options?: { headers?: Record<string, string>; data?: any }): Promise<any> }
  /** Run a command on the Runner or through a configured SSH host name / OpenSSH alias; assert exitCode/stdout explicitly. Requires BROWSEWRIGHT_SHELL_ENABLED=true. cwd is local only. */
  shell(command: string, options?: { host?: string; cwd?: string; timeoutMs?: number }): Promise<{ target: string; cwd?: string; exitCode: number | null; stdout: string; stderr: string; durationMs: number; error?: string }>
  files: { download(url: string, fileName?: string): Promise<string> }
  temp: { store<T>(description: string, key: string, body: () => Promise<T> | T): Promise<T>; get<T = unknown>(key: string): Promise<T> }
  guard: { ownedData<T>(record: unknown, action: () => Promise<T> | T): Promise<T> }
  tables: { insert: Function; find: Function; findOne: Function; exists: Function; update: Function; upsert: Function; delete: Function }
  knowledge: { write: Function; read: Function; exists: Function; mkdir: Function; list: Function; saveAsset: Function; remove: Function }
}
`
