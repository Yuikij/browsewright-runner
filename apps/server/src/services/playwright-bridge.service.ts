import { mkdir } from "node:fs/promises"
import * as ts from "typescript"
import { expect, type Browser, type BrowserContext, type Page } from "@playwright/test"
import {
  applyStorageStateToPersistentContext,
  launchPersistentReplayContext,
  launchReplayBrowser,
  waitForProfileDirFree,
  waitForSpaContent,
} from "@browsewright/runner"
import type { BrowsewrightDatabase } from "../db.js"
import { resolvePersistentProfileDir } from "./common.js"

const IDLE_TTL_MS = 180_000
const DEFAULT_TIMEOUT_SEC = 30
const MAX_TIMEOUT_SEC = 90
const DEFAULT_SNAPSHOT_CHARS = 16_000
const MAX_SNAPSHOT_CHARS = 40_000
const MAX_RESULT_CHARS = 16_000
const MAX_CONSOLE_ERRORS = 10

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor as new (
  ...args: string[]
) => (...fnArgs: unknown[]) => Promise<unknown>

export interface PlaywrightBridgeInput {
  url?: string
  targetUrlId?: string
  authProfileId?: string
  code?: string
  selector?: string
  snapshot?: boolean
  maxSnapshotChars?: number
  timeoutSec?: number
  stealth?: boolean
  close?: boolean
}

export interface PlaywrightBridgeResult {
  ok: boolean
  active: boolean
  closed: boolean
  closedCount?: number
  authProfileId?: string | null
  url?: string
  title?: string
  result?: unknown
  error?: string
  snapshot?: string
  snapshotTruncated?: boolean
  consoleErrors?: string[]
}

interface ProbeSlot {
  key: string
  projectId: string
  authProfileId: string | null
  userDataDir?: string
  browser: Browser | null
  context: BrowserContext
  page: Page
  persistent: boolean
  idleTimer?: ReturnType<typeof setTimeout>
}

const httpError = (statusCode: number, message: string) =>
  Object.assign(new Error(message), { statusCode })

const serializeResult = (value: unknown): unknown => {
  if (value === undefined) return undefined
  try {
    const json = JSON.stringify(value)
    if (json === undefined) return String(value)
    if (json.length > MAX_RESULT_CHARS) {
      return `${json.slice(0, MAX_RESULT_CHARS)}\n... [truncated]`
    }
    return JSON.parse(json) as unknown
  } catch {
    const text = String(value)
    return text.length > MAX_RESULT_CHARS ? `${text.slice(0, MAX_RESULT_CHARS)}\n... [truncated]` : text
  }
}

const isSlotAlive = (slot: ProbeSlot): boolean => {
  if (slot.browser && !slot.browser.isConnected()) return false
  try {
    slot.context.pages()
    return true
  } catch {
    return false
  }
}

/**
 * 极薄的内存态 Playwright 桥接服务：
 * - 不落库、不进 UI、不维护沙盒会话/资产；
 * - 复用现有浏览器启动器与持久登录态目录，并默认返回 `ariaSnapshot()`；
 * - 同一槽位空闲 3 分钟自动关闭，且在正式 `bw_run` / 登录态导入 / 手动登录沙盒前自动释放锁。
 */
export class PlaywrightBridgeService {
  private readonly slots = new Map<string, ProbeSlot>()
  private readonly slotQueues = new Map<string, Promise<unknown>>()

  constructor(private readonly db: BrowsewrightDatabase) {}

  private runSerialized<T>(key: string, task: () => Promise<T>): Promise<T> {
    const prev = this.slotQueues.get(key) ?? Promise.resolve()
    const next = prev.catch(() => undefined).then(task)
    const guarded = next.finally(() => {
      if (this.slotQueues.get(key) === guarded) {
        this.slotQueues.delete(key)
      }
    })
    this.slotQueues.set(key, guarded)
    return next
  }

  private scheduleIdleClose(slot: ProbeSlot): void {
    if (slot.idleTimer) clearTimeout(slot.idleTimer)
    slot.idleTimer = setTimeout(() => {
      void this.closeSlot(slot.key)
    }, IDLE_TTL_MS)
    slot.idleTimer.unref?.()
  }

  private async closeSlot(key: string): Promise<boolean> {
    const slot = this.slots.get(key)
    if (!slot) return false
    this.slots.delete(key)
    if (slot.idleTimer) clearTimeout(slot.idleTimer)
    await slot.context.close().catch(() => undefined)
    if (!slot.persistent) {
      await slot.browser?.close().catch(() => undefined)
    }
    return true
  }

  public async releaseForAuthProfile(authProfileId: string): Promise<void> {
    const key = `auth:${authProfileId}`
    await this.runSerialized(key, () => this.closeSlot(key))
  }

  public async releaseByUserDataDir(userDataDir: string): Promise<void> {
    const keys = Array.from(this.slots.values())
      .filter((slot) => slot.userDataDir === userDataDir)
      .map((slot) => slot.key)
    await Promise.all(keys.map((key) => this.runSerialized(key, () => this.closeSlot(key))))
  }

  public async closeAll(): Promise<void> {
    const keys = Array.from(this.slots.keys())
    await Promise.all(keys.map((key) => this.runSerialized(key, () => this.closeSlot(key))))
  }

  private async launchSlot(
    key: string,
    projectId: string,
    authProfileId: string | null,
    targetUrlId: string | undefined,
    stealth: boolean,
  ): Promise<ProbeSlot> {
    const headless = process.env.HEADLESS !== "false"
    const authProfile = authProfileId ? this.db.getAuthProfile(authProfileId) : undefined
    const stateRow = authProfile
      ? ((targetUrlId ? this.db.getAuthProfileState(authProfile.id, targetUrlId) : undefined) ?? authProfile.states[0])
      : undefined

    let browser: Browser | null = null
    let context: BrowserContext
    let page: Page
    let userDataDir: string | undefined
    let persistent = false

    if (authProfile && authProfile.usePersistentProfile !== false) {
      persistent = true
      userDataDir = resolvePersistentProfileDir(authProfile.id)
      await mkdir(userDataDir, { recursive: true })
      await waitForProfileDirFree(userDataDir)
      context = await launchPersistentReplayContext(userDataDir, { stealth, headless })
      try {
        await applyStorageStateToPersistentContext(context, userDataDir, stateRow?.storageStateJson)
        const restored = context.pages()
        page = restored[0] ?? (await context.newPage())
        for (const stale of restored.slice(1)) {
          await stale.close().catch(() => undefined)
        }
      } catch (error) {
        await context.close().catch(() => undefined)
        throw error
      }
    } else if (authProfile) {
      browser = await launchReplayBrowser({ stealth, headless })
      try {
        context = await browser.newContext({
          viewport: stealth ? null : { width: 1440, height: 960 },
          ignoreHTTPSErrors: true,
          storageState: stateRow?.storageStateJson ? JSON.parse(stateRow.storageStateJson) : undefined,
        })
        page = await context.newPage()
      } catch (error) {
        await browser.close().catch(() => undefined)
        throw error
      }
    } else {
      browser = await launchReplayBrowser({ stealth, headless })
      try {
        context = await browser.newContext({
          viewport: stealth ? null : { width: 1440, height: 960 },
          ignoreHTTPSErrors: true,
        })
        page = await context.newPage()
      } catch (error) {
        await browser.close().catch(() => undefined)
        throw error
      }
    }

    const slot: ProbeSlot = {
      key,
      projectId,
      authProfileId,
      userDataDir,
      browser,
      context,
      page,
      persistent,
    }
    this.slots.set(key, slot)
    this.scheduleIdleClose(slot)
    return slot
  }

  public async execute(projectId: string, input: PlaywrightBridgeInput): Promise<PlaywrightBridgeResult> {
    if (!this.db.getProject(projectId)) {
      throw httpError(404, "Workspace not found")
    }

    const authProfileId = input.authProfileId?.trim() || undefined
    if (authProfileId) {
      const profile = this.db.getAuthProfile(authProfileId)
      if (!profile) throw httpError(404, "Auth profile not found")
      if (profile.projectId !== projectId) {
        throw httpError(403, "Auth profile does not belong to this workspace")
      }
    }

    if (input.close === true) {
      if (authProfileId) {
        const key = `auth:${authProfileId}`
        const closed = await this.runSerialized(key, () => this.closeSlot(key))
        return { ok: true, active: false, closed: true, closedCount: closed ? 1 : 0, authProfileId }
      }
      if (!input.url?.trim() && !input.code?.trim()) {
        const projectKeys = Array.from(this.slots.values())
          .filter((slot) => slot.projectId === projectId)
          .map((slot) => slot.key)
        const results = await Promise.all(projectKeys.map((k) => this.runSerialized(k, () => this.closeSlot(k))))
        const closedCount = results.filter(Boolean).length
        return { ok: true, active: false, closed: true, closedCount, authProfileId: null }
      }
      const key = `project:${projectId}`
      const closed = await this.runSerialized(key, () => this.closeSlot(key))
      return { ok: true, active: false, closed: true, closedCount: closed ? 1 : 0, authProfileId: null }
    }

    if (input.targetUrlId) {
      const explicitTarget = this.db.getTargetUrl(input.targetUrlId)
      if (!explicitTarget || explicitTarget.projectId !== projectId) {
        throw httpError(404, "Target URL not found in this workspace")
      }
    }

    const resolvedTarget = this.db.resolveTargetUrl(projectId, input.targetUrlId)
    const targetUrlObj = resolvedTarget?.id ? this.db.getTargetUrl(resolvedTarget.id) : undefined
    const authProfile = authProfileId ? this.db.getAuthProfile(authProfileId) : undefined
    const stateRow = authProfile
      ? ((resolvedTarget?.id ? this.db.getAuthProfileState(authProfile.id, resolvedTarget.id) : undefined) ??
        authProfile.states[0])
      : undefined
    const stealth = input.stealth ?? targetUrlObj?.needsStealth ?? false
    const key = authProfileId ? `auth:${authProfileId}` : `project:${projectId}`

    return this.runSerialized(key, async () => {
      let slot = this.slots.get(key)
      let newlyCreated = false
      if (slot && !isSlotAlive(slot)) {
        await this.closeSlot(key)
        slot = undefined
      }

      const explicitUrl = input.url?.trim() || undefined
      const code = input.code?.trim() || undefined
      const baseUrl =
        explicitUrl || resolvedTarget?.url || stateRow?.postLoginUrlOverride || stateRow?.postLoginUrlAuto || ""

      if (!slot && !explicitUrl && !code && !baseUrl) {
        throw httpError(400, "Provide url, targetUrlId, or code")
      }

      if (!slot) {
        slot = await this.launchSlot(key, projectId, authProfileId ?? null, resolvedTarget?.id, stealth)
        newlyCreated = true
      } else {
        this.scheduleIdleClose(slot)
        if (slot.page.isClosed()) {
          const openPages = slot.context.pages().filter((p) => !p.isClosed())
          slot.page = openPages[openPages.length - 1] ?? (await slot.context.newPage())
        }
      }

      const page = slot.page
      const timeoutMs = Math.min(Math.max(1_000, (input.timeoutSec ?? DEFAULT_TIMEOUT_SEC) * 1000), MAX_TIMEOUT_SEC * 1000)
      page.setDefaultTimeout(timeoutMs)

      const consoleErrors: string[] = []
      const onConsole = (msg: { type: () => string; text: () => string }) => {
        if (msg.type() === "error" && consoleErrors.length < MAX_CONSOLE_ERRORS) {
          consoleErrors.push(msg.text().slice(0, 500))
        }
      }
      const onPageError = (err: Error) => {
        if (consoleErrors.length < MAX_CONSOLE_ERRORS) {
          consoleErrors.push(err.message.slice(0, 500))
        }
      }
      page.on("console", onConsole)
      page.on("pageerror", onPageError)

      let ok = true
      let error: string | undefined
      let result: unknown

      try {
        const navUrl = explicitUrl ?? (newlyCreated && baseUrl ? baseUrl : undefined)
        if (navUrl) {
          try {
            await page.goto(navUrl, { waitUntil: "domcontentloaded", timeout: timeoutMs })
          } catch (navErr) {
            if (!(navErr instanceof Error && navErr.message.includes("interrupted by another navigation"))) {
              throw navErr
            }
            await page.waitForLoadState("domcontentloaded", { timeout: timeoutMs }).catch(() => undefined)
          }
          await waitForSpaContent(page, Math.min(timeoutMs, 8_000))
        }

        if (code) {
          const transpiled = ts.transpileModule(code, {
            compilerOptions: {
              target: ts.ScriptTarget.ES2022,
              module: ts.ModuleKind.ESNext,
            },
          }).outputText
          const fn = new AsyncFunction("page", "context", "expect", "baseUrl", transpiled)
          let timer: ReturnType<typeof setTimeout> | undefined
          try {
            const raw = await Promise.race([
              fn(page, slot.context, expect, baseUrl),
              new Promise<never>((_, reject) => {
                timer = setTimeout(
                  () => reject(new Error(`bw_playwright timed out after ${Math.round(timeoutMs / 1000)}s`)),
                  timeoutMs,
                )
              }),
            ])
            result = serializeResult(raw)
          } finally {
            if (timer) clearTimeout(timer)
          }
        }
      } catch (err) {
        ok = false
        error = err instanceof Error ? err.message : String(err)
      } finally {
        page.off("console", onConsole)
        page.off("pageerror", onPageError)
        this.scheduleIdleClose(slot)
      }

      const activePage = page.isClosed()
        ? slot.context.pages().filter((p) => !p.isClosed()).at(-1)
        : page
      if (activePage) slot.page = activePage

      let snapshot: string | undefined
      let snapshotTruncated = false
      if (input.snapshot !== false && activePage) {
        const rawSnapshot = await activePage
          .locator(input.selector?.trim() || "body")
          .first()
          .ariaSnapshot({ timeout: 5_000 })
          .catch(() => undefined)
        if (rawSnapshot !== undefined) {
          const limit = Math.min(Math.max(500, input.maxSnapshotChars ?? DEFAULT_SNAPSHOT_CHARS), MAX_SNAPSHOT_CHARS)
          if (rawSnapshot.length > limit) {
            snapshot = `${rawSnapshot.slice(0, limit)}\n... [truncated]`
            snapshotTruncated = true
          } else {
            snapshot = rawSnapshot
          }
        }
      }

      const url = activePage ? activePage.url() : undefined
      const title = activePage ? await activePage.title().catch(() => undefined) : undefined

      return {
        ok,
        active: true,
        closed: false,
        authProfileId: authProfileId ?? null,
        url,
        title,
        result,
        error,
        snapshot,
        snapshotTruncated: snapshot !== undefined ? snapshotTruncated : undefined,
        consoleErrors: consoleErrors.length > 0 ? consoleErrors : undefined,
      }
    })
  }
}
