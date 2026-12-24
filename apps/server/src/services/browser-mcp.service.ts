import { randomBytes } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { createServer as createNetServer } from "node:net"
import { dirname, join } from "node:path"
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js"
import {
  ErrorCode,
  McpError,
  ToolListChangedNotificationSchema,
} from "@modelcontextprotocol/sdk/types.js"
import { chromium as playwrightChromium, type Browser, type BrowserContext, type Frame, type Page } from "@playwright/test"
import {
  applyStorageStateToPersistentContext,
  createCdpLiveStreamer,
  waitForProfileDirFree,
  type LiveStreamController,
} from "@browsewright/runner"
import type {
  AuthProfile,
  BrowserMcpActionEntry,
  BrowserMcpConfig,
  BrowserMcpLiveSessionInfo,
  BrowserMcpPageInfo,
  BrowserMcpStatus,
} from "@browsewright/shared"
import { chromium, localNetworkAccessArgs, performanceArgs, resolveProxy } from "../browser.js"
import type { BrowsewrightDatabase } from "../db.js"
import { log } from "../log.js"
import { validateLocalCdpUrl } from "./cdp-import.js"
import {
  buildBrowserToolCatalog,
  LIST_AUTH_PROFILES_TOOL_NAME,
  LIVE_VIEW_TOOL_NAME,
  USE_AUTH_PROFILE_TOOL_NAME,
  type BrowserMcpTool,
  type UpstreamToolDescriptor,
} from "./browser-mcp-catalog.js"
import { BrowserMcpError, confineArguments } from "./browser-mcp-policy.js"
import { appOrigin, createId, dataDir, resolvePersistentProfileDir } from "./common.js"

const SETTING_KEY = "browser_mcp_config"
const WINDOW_SIZE = { width: 1440, height: 960 }
const START_TIMEOUT_MS = 60_000
const CALL_TIMEOUT_MS = 85_000
const MAX_RESULT_BYTES = 2_000_000
const MAX_IMAGE_BYTES = 1_500_000
const MAX_ACTIONS = 50
const LIVE_LINK_TOOLS = new Set(["new_page", "navigate_page", "list_pages"])

const nodeRequire = createRequire(import.meta.url)

export type BrowserMcpContent =
  | { type: "text"; text: string }
  | { type: "image"; data: string; mimeType: string }

export interface BrowserMcpCallResult {
  content: BrowserMcpContent[]
  isError: boolean
}

export interface BrowserMcpInteraction {
  type:
    | "navigate"
    | "click"
    | "dblclick"
    | "input"
    | "keydown"
    | "scroll"
    | "pointerdown"
    | "pointermove"
    | "pointerup"
    | "select_page"
  url?: string
  x?: number
  y?: number
  value?: string
  key?: string
  deltaY?: number
  pageId?: string
}

interface CacheFile {
  version: 2
  key: string
  tools: BrowserMcpTool[]
}

interface SessionRuntime {
  sessionId: string
  liveToken: string
  cdpUrl: string
  externalCdp: boolean
  authProfileId: string | null
  authProfileName: string | null
  userDataDir?: string
  browser: Browser | null
  context: BrowserContext
  activePage: Page | null
  screencast?: LiveStreamController
  pageIds: WeakMap<Page, string>
  nextPageNum: number
  client: Client
  transport: StdioClientTransport
  upstreamServer?: string
  upstreamPid?: number
  viewport: { width: number; height: number }
  activeUrl: string
  activeTitle: string
  recentActions: BrowserMcpActionEntry[]
  startedAt: string
  lastActivityAt: number
  publicOrigin: string
  liveLinkAnnounced: boolean
  status: "starting" | "live" | "stopped" | "error"
  error?: string
}

const isBlankUrl = (url: string | undefined): boolean =>
  !url || url === "about:blank" || url === "about:newtab" || url === "chrome://newtab/"

const allocateFreePort = async (): Promise<number> =>
  new Promise((resolve, reject) => {
    const srv = createNetServer()
    srv.unref()
    srv.once("error", reject)
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address()
      const port = typeof addr === "object" && addr ? addr.port : 0
      srv.close((err) => {
        if (err) reject(err)
        else resolve(port)
      })
    })
  })

const waitForCdpReady = async (cdpUrl: string, timeoutMs = 15_000): Promise<void> => {
  const endpoint = `${cdpUrl.replace(/\/+$/, "")}/json/version`
  const deadline = Date.now() + timeoutMs
  let lastErr: unknown
  while (Date.now() < deadline) {
    try {
      const res = await fetch(endpoint, { signal: AbortSignal.timeout(2_000) })
      if (res.ok) return
      lastErr = new Error(`HTTP ${res.status}`)
    } catch (err) {
      lastErr = err
    }
    await new Promise((r) => setTimeout(r, 200))
  }
  throw new BrowserMcpError(
    "BROWSER_UNAVAILABLE",
    `CDP endpoint ${cdpUrl} did not become ready within ${Math.round(timeoutMs / 1000)}s (${lastErr instanceof Error ? lastErr.message : String(lastErr)})`,
  )
}

const resolveChromeDevtoolsMcpEntry = (): { entryPath: string; version: string } => {
  const pkgPath = nodeRequire.resolve("chrome-devtools-mcp/package.json")
  const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as {
    version?: string
    bin?: string | Record<string, string>
  }
  const relBin =
    typeof pkg.bin === "string"
      ? pkg.bin
      : pkg.bin?.["chrome-devtools-mcp"] ?? "./out/Default/gen/src/bin/chrome-devtools-mcp.js"
  const entryPath = join(dirname(pkgPath), relBin)
  return { entryPath, version: pkg.version ?? "unknown" }
}

const defaultConfig = (): BrowserMcpConfig => ({
  enabled: true,
  mode: "managed",
  headless: process.env.HEADLESS !== "false",
  stealth: false,
  redactNetworkHeaders: true,
  allowTakeover: true,
  idleTimeoutMinutes: 30,
})

const describeTarget = (args: Record<string, unknown>): string | undefined => {
  if (typeof args.url === "string" && args.url.trim()) {
    try {
      const u = new URL(args.url.trim())
      return u.host || u.protocol
    } catch {
      return args.url.trim().slice(0, 60)
    }
  }
  if (typeof args.uid === "string" && args.uid.trim()) {
    return `uid:${args.uid.trim().slice(0, 24)}`
  }
  if (args.pageId !== undefined) {
    return `page:${String(args.pageId)}`
  }
  return undefined
}

const shapeResult = (raw: unknown): BrowserMcpCallResult => {
  const res = raw as { content?: unknown; isError?: unknown }
  const blocks = Array.isArray(res?.content) ? (res.content as Array<Record<string, unknown>>) : []
  const content: BrowserMcpContent[] = []
  let usedBytes = 0

  for (const block of blocks) {
    if (block.type === "text" && typeof block.text === "string") {
      let text = block.text
      const room = Math.max(0, MAX_RESULT_BYTES - usedBytes)
      if (Buffer.byteLength(text) > room) {
        text = `${Buffer.from(text).subarray(0, room).toString("utf8")}\n[truncated: output exceeded ${MAX_RESULT_BYTES} bytes]`
      }
      usedBytes += Buffer.byteLength(text)
      content.push({ type: "text", text })
    } else if (block.type === "image" && typeof block.data === "string" && typeof block.mimeType === "string") {
      const approxBytes = Math.floor((block.data.length * 3) / 4)
      if (approxBytes <= MAX_IMAGE_BYTES) {
        content.push({ type: "image", data: block.data, mimeType: block.mimeType })
      } else {
        content.push({
          type: "text",
          text: `[screenshot omitted: ${approxBytes} bytes exceeded ${MAX_IMAGE_BYTES}-byte limit; try a smaller viewport or jpeg/webp format]`,
        })
      }
    } else if (
      block.type === "resource" &&
      typeof (block.resource as { text?: unknown } | undefined)?.text === "string"
    ) {
      content.push({ type: "text", text: (block.resource as { text: string }).text })
    }
  }

  if (content.length === 0) {
    content.push({ type: "text", text: "(the browser tool returned no content)" })
  }
  return { content, isError: res?.isError === true }
}

/**
 * Standalone Chrome DevTools MCP service with a managed Chromium instance (or external CDP),
 * on-demand CDP screencast live view (/live/:token), and optional interactive takeover.
 */
export class BrowserMcpService {
  private readonly scratchDir = join(dataDir, "browser-mcp-scratch")
  private readonly profileDir = join(dataDir, "browser-mcp-profile")
  private readonly cacheFile = join(dataDir, "browser-mcp-tools-cache.json")

  private session: SessionRuntime | null = null
  private starting: Promise<SessionRuntime> | null = null
  private lifecycleQueue: Promise<unknown> = Promise.resolve()
  private toolsCache: BrowserMcpTool[] | null = null
  private lastError?: string
  private generation = 0
  private lastPublicOrigin = appOrigin.replace(/\/+$/, "")

  /** Optional hook to release competing browser bridges (e.g. PlaywrightBridge) before opening a persistent auth profile dir. */
  public beforeLaunchAuthProfile?: (info: { authProfileId: string; userDataDir: string }) => Promise<void>

  private readonly liveSubscribers = new Map<string, Set<(chunk: Uint8Array) => void>>()
  private readonly eventSubscribers = new Map<
    string,
    Set<(event: { type: "state"; data: BrowserMcpLiveSessionInfo } | { type: "ended" }) => void>
  >()

  constructor(private readonly db: BrowsewrightDatabase) {
    mkdirSync(this.scratchDir, { recursive: true })
    const timer = setInterval(() => this.reapIdleIfNeeded(), 60_000)
    timer.unref?.()
  }

  private runLifecycle<T>(task: () => Promise<T>): Promise<T> {
    const next = this.lifecycleQueue.catch(() => undefined).then(task)
    this.lifecycleQueue = next.catch(() => undefined)
    return next
  }

  public async releaseForAuthProfile(authProfileId: string): Promise<void> {
    if (this.session?.authProfileId === authProfileId) {
      await this.stop()
    }
  }

  public async releaseByUserDataDir(userDataDir: string): Promise<void> {
    if (this.session?.userDataDir && this.session.userDataDir === userDataDir) {
      await this.stop()
    }
  }

  // ---- Config -------------------------------------------------------------

  public getConfig(): BrowserMcpConfig {
    const fallback = defaultConfig()
    const raw = this.db.getSetting(SETTING_KEY)
    if (!raw) return fallback
    try {
      const parsed = JSON.parse(raw) as Partial<BrowserMcpConfig>
      return {
        enabled: typeof parsed.enabled === "boolean" ? parsed.enabled : fallback.enabled,
        mode: parsed.mode === "cdp" ? "cdp" : "managed",
        cdpUrl: typeof parsed.cdpUrl === "string" && parsed.cdpUrl.trim() ? parsed.cdpUrl.trim() : undefined,
        headless: typeof parsed.headless === "boolean" ? parsed.headless : fallback.headless,
        stealth: typeof parsed.stealth === "boolean" ? parsed.stealth : fallback.stealth,
        redactNetworkHeaders:
          typeof parsed.redactNetworkHeaders === "boolean"
            ? parsed.redactNetworkHeaders
            : fallback.redactNetworkHeaders,
        allowTakeover:
          typeof parsed.allowTakeover === "boolean" ? parsed.allowTakeover : fallback.allowTakeover,
        idleTimeoutMinutes:
          typeof parsed.idleTimeoutMinutes === "number" && Number.isFinite(parsed.idleTimeoutMinutes)
            ? Math.max(0, Math.min(24 * 60, Math.floor(parsed.idleTimeoutMinutes)))
            : fallback.idleTimeoutMinutes,
      }
    } catch {
      return fallback
    }
  }

  public async saveConfig(patch: Partial<BrowserMcpConfig>): Promise<BrowserMcpConfig> {
    const current = this.getConfig()
    const next: BrowserMcpConfig = {
      ...current,
      ...patch,
      cdpUrl: patch.cdpUrl !== undefined ? patch.cdpUrl?.trim() || undefined : current.cdpUrl,
      idleTimeoutMinutes:
        patch.idleTimeoutMinutes !== undefined
          ? Math.max(0, Math.min(24 * 60, Math.floor(patch.idleTimeoutMinutes)))
          : current.idleTimeoutMinutes,
    }
    if (next.mode === "cdp" && next.cdpUrl) {
      validateLocalCdpUrl(next.cdpUrl)
    }
    this.db.setSetting(SETTING_KEY, JSON.stringify(next))

    const restartRequired =
      !next.enabled ||
      next.mode !== current.mode ||
      next.cdpUrl !== current.cdpUrl ||
      next.headless !== current.headless ||
      next.stealth !== current.stealth ||
      next.redactNetworkHeaders !== current.redactNetworkHeaders

    if (restartRequired && this.session) {
      await this.stop()
    } else if (this.session) {
      this.broadcastState(this.session)
    }
    this.toolsCache = null
    return next
  }

  public getStatus(publicOrigin?: string): BrowserMcpStatus {
    const cfg = this.getConfig()
    const origin = (publicOrigin || this.lastPublicOrigin || appOrigin).replace(/\/+$/, "")
    const state: BrowserMcpStatus["state"] = !cfg.enabled
      ? "disabled"
      : this.session && this.session.status === "live"
        ? "ready"
        : this.starting
          ? "starting"
          : this.lastError
            ? "error"
            : "stopped"
    const tools = this.toolsCache ?? this.readCache(cfg) ?? []
    return {
      config: cfg,
      state,
      upstreamServer: this.session?.upstreamServer,
      upstreamPid: this.session?.upstreamPid,
      toolCount: tools.length,
      liveSession: this.session ? this.buildLiveInfo(this.session, origin) : null,
      lastError: state === "ready" ? undefined : this.lastError,
    }
  }

  // ---- Tool catalog & execution ------------------------------------------

  public async listTools(): Promise<BrowserMcpTool[]> {
    const cfg = this.requireEnabled()
    if (this.toolsCache) return this.toolsCache
    const cached = this.readCache(cfg)
    if (cached) {
      this.toolsCache = cached
      return cached
    }
    const session = await this.ensureSession()
    await this.refreshTools(session, cfg)
    return this.toolsCache ?? buildBrowserToolCatalog(this.scratchDir, [])
  }

  public async callTool(
    name: string,
    args: Record<string, unknown>,
    opts: { publicOrigin?: string; principal?: string },
  ): Promise<BrowserMcpCallResult> {
    const cfg = this.requireEnabled()
    if (opts.publicOrigin) {
      this.lastPublicOrigin = opts.publicOrigin.replace(/\/+$/, "")
    }
    const effectiveOrigin = (opts.publicOrigin || this.lastPublicOrigin || appOrigin).replace(/\/+$/, "")

    // list_auth_profiles does NOT require launching Chromium
    if (name === LIST_AUTH_PROFILES_TOOL_NAME) {
      const projectIdFilter = typeof args.projectId === "string" && args.projectId.trim() ? args.projectId.trim() : undefined
      const queryFilter = typeof args.query === "string" && args.query.trim() ? args.query.trim().toLowerCase() : undefined
      const projectNames = new Map(this.db.listProjects().map((p) => [p.id, p.name]))
      const profiles = this.db
        .listAllAuthProfiles()
        .filter((p) => {
          if (projectIdFilter && p.projectId !== projectIdFilter) return false
          if (queryFilter) {
            const hay = `${p.name} ${p.description ?? ""} ${p.url ?? ""} ${p.postLoginUrl ?? ""}`.toLowerCase()
            if (!hay.includes(queryFilter)) return false
          }
          return true
        })
        .map((p) => ({
          id: p.id,
          name: p.name,
          description: p.description ?? undefined,
          projectId: p.projectId,
          projectName: projectNames.get(p.projectId) ?? undefined,
          url: p.url,
          postLoginUrl: p.postLoginUrl ?? p.postLoginUrlOverride ?? p.postLoginUrlAuto ?? p.url,
          hasSavedState: Boolean(p.storageStateJson),
          usePersistentProfile: p.usePersistentProfile !== false,
          needsStealth: Boolean(p.needsStealth),
          lastRefreshedAt: p.lastRefreshedAt ?? undefined,
        }))

      const activeAuthProfile = this.session?.authProfileId
        ? { id: this.session.authProfileId, name: this.session.authProfileName ?? this.session.authProfileId }
        : null

      return {
        isError: false,
        content: [
          {
            type: "text",
            text: JSON.stringify({ activeAuthProfile, profiles }, null, 2),
          },
        ],
      }
    }

    // use_auth_profile switches Chromium profile while keeping the same Live View token/streams alive
    if (name === USE_AUTH_PROFILE_TOOL_NAME) {
      return this.handleUseAuthProfile(args, cfg, effectiveOrigin)
    }

    const session = await this.ensureSession(effectiveOrigin)
    session.publicOrigin = effectiveOrigin
    session.lastActivityAt = Date.now()
    const liveUrl = `${effectiveOrigin}/live/${session.liveToken}`

    if (name === LIVE_VIEW_TOOL_NAME) {
      await this.syncPages(session)
      session.liveLinkAnnounced = true
      const info = this.buildLiveInfo(session, effectiveOrigin)
      return {
        isError: false,
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                liveUrl: info.liveUrl,
                sessionId: info.sessionId,
                status: info.status,
                activeUrl: info.activeUrl,
                activeTitle: info.activeTitle,
                activeAuthProfile: info.activeAuthProfile ?? null,
                pages: info.pages,
                allowTakeover: info.allowTakeover,
              },
              null,
              2,
            ),
          },
        ],
      }
    }

    const catalog = await this.listTools()
    const tool = catalog.find((t) => t.name === name)
    if (!tool) {
      return {
        isError: true,
        content: [{ type: "text", text: `BROWSER_UNKNOWN_TOOL: Unknown browser tool "${name}".` }],
      }
    }

    const action: BrowserMcpActionEntry = {
      id: createId("bact"),
      tool: name,
      target: describeTarget(args),
      status: "running",
      startedAt: new Date().toISOString(),
    }
    this.pushAction(session, action)
    const startedMs = Date.now()

    try {
      const safeArgs = confineArguments(this.scratchDir, tool.inputSchema, args)
      const raw = await session.client.callTool(
        { name, arguments: safeArgs },
        undefined,
        { timeout: CALL_TIMEOUT_MS, maxTotalTimeout: CALL_TIMEOUT_MS },
      )
      const result = shapeResult(raw)
      action.durationMs = Date.now() - startedMs
      action.status = result.isError ? "error" : "ok"
      if (result.isError) {
        const firstText = result.content.find((c) => c.type === "text")
        action.error = firstText?.type === "text" ? firstText.text.slice(0, 200) : "Tool error"
      }

      await this.syncPages(session, name === "select_page" ? args.pageId : undefined)
      session.lastActivityAt = Date.now()
      this.broadcastState(session)

      const shouldAppendLiveUrl =
        !session.liveLinkAnnounced || LIVE_LINK_TOOLS.has(name)
      if (shouldAppendLiveUrl) {
        session.liveLinkAnnounced = true
        result.content.push({
          type: "text",
          text: `\n[Browsewright Live View: ${liveUrl}]`,
        })
      }
      return result
    } catch (err) {
      const message =
        err instanceof BrowserMcpError
          ? err.message
          : err instanceof McpError && err.code === ErrorCode.RequestTimeout
            ? `BROWSER_TIMEOUT: Tool "${name}" timed out after ${Math.round(CALL_TIMEOUT_MS / 1000)}s.`
            : err instanceof McpError && err.code === ErrorCode.ConnectionClosed
              ? `BROWSER_DISCONNECTED: Upstream browser connection closed during "${name}".`
              : err instanceof Error
                ? err.message
                : String(err)
      action.durationMs = Date.now() - startedMs
      action.status = "error"
      action.error = message.slice(0, 200)
      this.broadcastState(session)
      return {
        isError: true,
        content: [{ type: "text", text: message }],
      }
    }
  }

  private async handleUseAuthProfile(
    args: Record<string, unknown>,
    cfg: BrowserMcpConfig,
    effectiveOrigin: string,
  ): Promise<BrowserMcpCallResult> {
    if (cfg.mode === "cdp") {
      return {
        isError: true,
        content: [
          {
            type: "text",
            text: 'BROWSER_PROFILE_UNSUPPORTED: Switching auth profiles requires Managed Chromium mode (mode="managed").',
          },
        ],
      }
    }

    let targetProfile: AuthProfile | null = null
    const rawId = args.authProfileId
    const rawName = typeof args.name === "string" ? args.name.trim() : ""

    if (
      rawId === null ||
      rawId === "" ||
      (!rawId && (rawName.toLowerCase() === "default" || rawName.toLowerCase() === "none"))
    ) {
      targetProfile = null
    } else if (typeof rawId === "string" && rawId.trim()) {
      const found = this.db.getAuthProfile(rawId.trim())
      if (!found) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `AUTH_PROFILE_NOT_FOUND: No saved auth profile with id "${rawId.trim()}". Call list_auth_profiles to see available profiles.`,
            },
          ],
        }
      }
      targetProfile = found
    } else if (rawName) {
      const all = this.db.listAllAuthProfiles()
      const lower = rawName.toLowerCase()
      const exact = all.filter((p) => p.name.toLowerCase() === lower)
      const matches = exact.length > 0 ? exact : all.filter((p) => p.name.toLowerCase().includes(lower))
      if (matches.length === 0) {
        const available = all.map((p) => `${p.name} (${p.id})`).join(", ") || "(none)"
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `AUTH_PROFILE_NOT_FOUND: No saved auth profile matching "${rawName}". Available: ${available}`,
            },
          ],
        }
      }
      if (matches.length > 1) {
        const candidates = matches.map((p) => `${p.name} (${p.id})`).join(", ")
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `AUTH_PROFILE_AMBIGUOUS: Multiple profiles match "${rawName}". Specify authProfileId. Candidates: ${candidates}`,
            },
          ],
        }
      }
      targetProfile = matches[0]
    } else {
      return {
        isError: true,
        content: [
          {
            type: "text",
            text: "INVALID_ARGUMENTS: Provide authProfileId (string or null to reset) or name.",
          },
        ],
      }
    }

    const shouldNavigate = args.navigate !== false

    return this.runLifecycle(async () => {
      const existing = this.session
      const preservedToken = existing?.liveToken
      const preservedActions = existing ? [...existing.recentActions] : []
      const preservedStartedAt = existing?.startedAt
      const targetLabel = targetProfile ? targetProfile.name : "default"

      const action: BrowserMcpActionEntry = {
        id: createId("bact"),
        tool: USE_AUTH_PROFILE_TOOL_NAME,
        target: targetLabel,
        status: "running",
        startedAt: new Date().toISOString(),
      }
      preservedActions.unshift(action)
      if (preservedActions.length > MAX_ACTIONS) preservedActions.length = MAX_ACTIONS
      const startedMs = Date.now()

      if (existing) {
        // Bump generation BEFORE tearing down so existing.client.onclose does not schedule a stale stop()
        this.generation++
        // Keep liveToken, liveSubscribers, and eventSubscribers intact so connected viewers never drop!
        existing.status = "starting"
        existing.authProfileId = targetProfile?.id ?? null
        existing.authProfileName = targetProfile?.name ?? null
        existing.recentActions = preservedActions
        this.broadcastState(existing)
        await this.teardownSessionRuntime(existing)
        this.session = null
      }

      try {
        const nextSession = await this.startSession({
          authProfile: targetProfile,
          preserveLiveToken: preservedToken,
          preserveActions: preservedActions,
          preserveStartedAt: preservedStartedAt,
          publicOrigin: effectiveOrigin,
          navigateUrl: shouldNavigate
            ? targetProfile?.postLoginUrl || targetProfile?.postLoginUrlOverride || targetProfile?.postLoginUrlAuto || targetProfile?.url
            : undefined,
        })
        nextSession.liveLinkAnnounced = true
        action.durationMs = Date.now() - startedMs
        action.status = "ok"
        this.broadcastState(nextSession)

        const liveUrl = `${effectiveOrigin}/live/${nextSession.liveToken}`
        const activeAuthProfile = nextSession.authProfileId
          ? { id: nextSession.authProfileId, name: nextSession.authProfileName ?? nextSession.authProfileId }
          : null
        return {
          isError: false,
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
                  ok: true,
                  activeAuthProfile,
                  url: nextSession.activeUrl,
                  title: nextSession.activeTitle,
                  liveUrl,
                  note: "Switched browser profile. Previous pageId values were reset; call list_pages to get current page IDs.",
                },
                null,
                2,
              ),
            },
            {
              type: "text",
              text: `\n[Browsewright Live View: ${liveUrl}]`,
            },
          ],
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        if (preservedToken) {
          this.broadcastEnded(preservedToken)
          this.liveSubscribers.delete(preservedToken)
          this.eventSubscribers.delete(preservedToken)
        }
        return {
          isError: true,
          content: [{ type: "text", text: message }],
        }
      }
    })
  }

  // ---- Lifecycle ----------------------------------------------------------

  public async ensureSession(publicOrigin?: string): Promise<SessionRuntime> {
    this.requireEnabled()
    if (publicOrigin) this.lastPublicOrigin = publicOrigin.replace(/\/+$/, "")
    if (this.session && this.isSessionAlive(this.session)) {
      this.session.lastActivityAt = Date.now()
      return this.session
    }
    return this.runLifecycle(async () => {
      if (this.session && this.isSessionAlive(this.session)) {
        this.session.lastActivityAt = Date.now()
        return this.session
      }
      if (this.session) {
        const stale = this.session
        this.session = null
        await this.teardownSessionRuntime(stale)
        this.broadcastEnded(stale.liveToken)
        this.liveSubscribers.delete(stale.liveToken)
        this.eventSubscribers.delete(stale.liveToken)
      }
      const promise = this.startSession({ publicOrigin: this.lastPublicOrigin }).finally(() => {
        if (this.starting === promise) this.starting = null
      })
      this.starting = promise
      return promise
    })
  }

  public async startSessionManual(publicOrigin?: string): Promise<BrowserMcpLiveSessionInfo> {
    const origin = (publicOrigin || this.lastPublicOrigin || appOrigin).replace(/\/+$/, "")
    const session = await this.ensureSession(origin)
    return this.buildLiveInfo(session, origin)
  }

  private async teardownSessionRuntime(current: SessionRuntime): Promise<void> {
    current.status = "stopped"
    await current.screencast?.stop().catch(() => undefined)
    await current.client.close().catch(() => undefined)
    await current.transport.close().catch(() => undefined)

    if (current.externalCdp) {
      await current.browser?.close().catch(() => undefined)
    } else {
      await current.context.close().catch(() => undefined)
      await current.browser?.close().catch(() => undefined)
    }
  }

  public async stop(): Promise<void> {
    return this.runLifecycle(async () => {
      this.generation++
      const current = this.session
      this.session = null
      if (!current) return

      const token = current.liveToken
      this.broadcastEnded(token)
      this.liveSubscribers.delete(token)
      this.eventSubscribers.delete(token)
      await this.teardownSessionRuntime(current)
    })
  }

  private async startSession(opts?: {
    authProfile?: AuthProfile | null
    preserveLiveToken?: string
    preserveActions?: BrowserMcpActionEntry[]
    preserveStartedAt?: string
    publicOrigin?: string
    navigateUrl?: string
  }): Promise<SessionRuntime> {
    const cfg = this.requireEnabled()
    const gen = ++this.generation
    this.lastError = undefined
    mkdirSync(this.scratchDir, { recursive: true })

    const targetProfile = opts?.authProfile ?? null
    const liveToken = opts?.preserveLiveToken || `live_${randomBytes(24).toString("base64url")}`

    let browser: Browser | null = null
    let context: BrowserContext | undefined
    let cdpUrl: string
    let externalCdp = false
    let userDataDir: string | undefined

    try {
      if (cfg.mode === "cdp") {
        if (!cfg.cdpUrl) {
          throw new BrowserMcpError("BROWSER_CONFIG", "External CDP mode requires cdpUrl.")
        }
        cdpUrl = validateLocalCdpUrl(cfg.cdpUrl)
        externalCdp = true
        await waitForCdpReady(cdpUrl, 10_000)
        browser = await playwrightChromium.connectOverCDP(cdpUrl, { timeout: 15_000 })
        context = browser.contexts()[0] ?? (await browser.newContext())
      } else {
        if (targetProfile) {
          if (targetProfile.usePersistentProfile !== false) {
            userDataDir = resolvePersistentProfileDir(targetProfile.id)
            mkdirSync(userDataDir, { recursive: true })
            await this.beforeLaunchAuthProfile?.({ authProfileId: targetProfile.id, userDataDir })
            await waitForProfileDirFree(userDataDir)
          } else {
            userDataDir = join(dataDir, "browser-mcp-ephemeral", targetProfile.id)
            rmSync(userDataDir, { recursive: true, force: true })
            mkdirSync(userDataDir, { recursive: true })
          }
        } else {
          userDataDir = this.profileDir
          mkdirSync(userDataDir, { recursive: true })
        }

        const port = await allocateFreePort()
        cdpUrl = `http://127.0.0.1:${port}`
        const proxy = resolveProxy()
        const useStealth = Boolean(cfg.stealth || targetProfile?.needsStealth)
        const launchArgs = [
          `--remote-debugging-port=${port}`,
          "--remote-debugging-address=127.0.0.1",
          `--window-size=${WINDOW_SIZE.width},${WINDOW_SIZE.height}`,
          ...localNetworkAccessArgs(),
          ...performanceArgs(),
        ]
        const channel = useStealth ? (process.env.BROWSER_CHANNEL ?? "chrome").trim() : undefined
        const launchOptions = {
          headless: useStealth ? false : cfg.headless,
          viewport: useStealth ? null : WINDOW_SIZE,
          ignoreHTTPSErrors: true,
          args: launchArgs,
          ...(proxy ? { proxy } : {}),
        }
        try {
          context = await chromium.launchPersistentContext(
            userDataDir,
            channel ? { ...launchOptions, channel } : launchOptions,
          )
        } catch (err) {
          if (!channel) throw err
          log.warn("browser_mcp.channel_launch_fallback", { channel, error: err })
          context = await chromium.launchPersistentContext(userDataDir, launchOptions)
        }

        if (targetProfile) {
          await applyStorageStateToPersistentContext(context, userDataDir, targetProfile.storageStateJson)
        }

        await waitForCdpReady(cdpUrl, 15_000)
      }

      const pages = context.pages().filter((p) => !p.isClosed())
      const activePage = pages[0] ?? (await context.newPage())
      for (const stale of pages.slice(1)) {
        // Leave user's existing tabs untouched in external CDP mode
        if (!externalCdp) await stale.close().catch(() => undefined)
      }

      if (opts?.navigateUrl?.trim()) {
        try {
          await activePage.goto(opts.navigateUrl.trim(), { waitUntil: "domcontentloaded", timeout: 30_000 })
        } catch (navErr) {
          if (!(navErr instanceof Error && navErr.message.includes("interrupted by another navigation"))) {
            log.warn("browser_mcp.profile_nav_failed", { url: opts.navigateUrl, error: navErr })
          }
        }
      }

      const { entryPath } = resolveChromeDevtoolsMcpEntry()
      const mcpArgs = [
        entryPath,
        "--browserUrl",
        cdpUrl,
        "--no-usage-statistics",
        "--no-file-navigations",
        "--workspace",
        this.scratchDir,
        ...(cfg.redactNetworkHeaders ? ["--redactNetworkHeaders"] : []),
      ]

      const transport = new StdioClientTransport({
        command: process.execPath,
        args: mcpArgs,
        cwd: this.scratchDir,
        env: {
          ...process.env,
          CHROME_DEVTOOLS_MCP_NO_USAGE_STATISTICS: "1",
        } as Record<string, string>,
        stderr: "pipe",
      })
      let stderrTail = ""
      transport.stderr?.on("data", (chunk: Buffer) => {
        stderrTail = (stderrTail + chunk.toString("utf8")).slice(-2000)
      })

      const client = new Client({ name: "browsewright-browser-mcp", version: "0.2.0" }, { capabilities: {} })
      const session: SessionRuntime = {
        sessionId: createId("bmcp"),
        liveToken,
        cdpUrl,
        externalCdp,
        authProfileId: targetProfile?.id ?? null,
        authProfileName: targetProfile?.name ?? null,
        userDataDir,
        browser,
        context,
        activePage,
        pageIds: new WeakMap(),
        nextPageNum: 1,
        client,
        transport,
        viewport: { ...WINDOW_SIZE },
        activeUrl: activePage.url(),
        activeTitle: "",
        recentActions: opts?.preserveActions ?? [],
        startedAt: opts?.preserveStartedAt ?? new Date().toISOString(),
        lastActivityAt: Date.now(),
        publicOrigin: opts?.publicOrigin || this.lastPublicOrigin,
        liveLinkAnnounced: Boolean(opts?.preserveLiveToken),
        status: "starting",
      }
      this.ensurePageId(session, activePage)

      client.setNotificationHandler(ToolListChangedNotificationSchema, () => {
        void this.refreshTools(session, cfg).catch((err) => {
          log.warn("browser_mcp.tool_refresh_failed", { error: err })
        })
      })
      client.onclose = () => {
        if (this.generation !== gen || this.session !== session) return
        log.warn("browser_mcp.upstream_closed", { sessionId: session.sessionId })
        void this.stop()
      }

      try {
        await client.connect(transport, { timeout: START_TIMEOUT_MS })
        await this.refreshTools(session, cfg)
      } catch (err) {
        await client.close().catch(() => undefined)
        await transport.close().catch(() => undefined)
        throw new BrowserMcpError(
          "BROWSER_UNAVAILABLE",
          `Failed to start chrome-devtools-mcp: ${err instanceof Error ? err.message : String(err)}${stderrTail ? `\n${stderrTail}` : ""}`,
        )
      }

      if (this.generation !== gen) {
        await client.close().catch(() => undefined)
        await transport.close().catch(() => undefined)
        if (!externalCdp) await context.close().catch(() => undefined)
        await browser?.close().catch(() => undefined)
        throw new BrowserMcpError("BROWSER_STOPPED", "Browser MCP session stopped while starting.")
      }

      const info = client.getServerVersion()
      session.upstreamServer = info ? `${info.name} ${info.version}` : "chrome-devtools-mcp"
      session.upstreamPid = transport.pid ?? undefined

      this.attachContextListeners(session)
      session.screencast = await createCdpLiveStreamer(
        activePage,
        (event) => {
          if (event.type === "chunk" && event.chunk) {
            if (event.width && event.height) {
              session.viewport = { width: event.width, height: event.height }
            }
            const subs = this.liveSubscribers.get(session.liveToken)
            if (subs) {
              for (const fn of subs) fn(event.chunk)
            }
          }
        },
        { gateOnDemand: true },
      )

      const measured = await this.measureViewport(activePage)
      session.viewport = measured
      session.activeUrl = activePage.url()
      session.activeTitle = await activePage.title().catch(() => "")
      session.status = "live"
      this.session = session

      if ((this.liveSubscribers.get(session.liveToken)?.size ?? 0) > 0) {
        session.screencast?.setDemand(true)
      }

      log.info("browser_mcp.started", {
        sessionId: session.sessionId,
        mode: cfg.mode,
        authProfileId: session.authProfileId,
        cdpUrl,
        pid: session.upstreamPid,
        tools: this.toolsCache?.length ?? 0,
      })
      return session
    } catch (err) {
      if (externalCdp) {
        await browser?.close().catch(() => undefined)
      } else {
        await context?.close().catch(() => undefined)
      }
      this.lastError = err instanceof Error ? err.message : String(err)
      throw err
    }
  }

  private isSessionAlive(session: SessionRuntime): boolean {
    if (session.browser && !session.browser.isConnected()) return false
    try {
      session.context.pages()
      return session.status === "live"
    } catch {
      return false
    }
  }

  private reapIdleIfNeeded(): void {
    const session = this.session
    if (!session) return
    const cfg = this.getConfig()
    if (cfg.idleTimeoutMinutes <= 0) return
    if ((this.liveSubscribers.get(session.liveToken)?.size ?? 0) > 0) return
    const idleMs = Date.now() - session.lastActivityAt
    if (idleMs >= cfg.idleTimeoutMinutes * 60_000) {
      log.info("browser_mcp.idle_reap", { sessionId: session.sessionId, idleMs })
      void this.stop()
    }
  }

  private requireEnabled(): BrowserMcpConfig {
    const cfg = this.getConfig()
    if (!cfg.enabled) {
      if (this.session) void this.stop()
      throw new BrowserMcpError(
        "BROWSER_DISABLED",
        "Browser MCP is disabled. Enable it in Browsewright Settings → Browser MCP.",
      )
    }
    return cfg
  }

  // ---- Page tracking & Screencast binding --------------------------------

  private ensurePageId(session: SessionRuntime, page: Page): string {
    let id = session.pageIds.get(page)
    if (!id) {
      id = String(session.nextPageNum++)
      session.pageIds.set(page, id)
    }
    return id
  }

  private attachContextListeners(session: SessionRuntime): void {
    const watchPage = (page: Page) => {
      this.ensurePageId(session, page)
      page.on("close", () => {
        if (this.session !== session) return
        const remaining = session.context.pages().filter((p) => p !== page && !p.isClosed())
        if (remaining.length === 0) {
          session.activePage = null
          this.broadcastState(session)
          return
        }
        if (session.activePage === page) {
          void this.bindActivePage(session, remaining[remaining.length - 1])
        } else {
          this.broadcastState(session)
        }
      })
      page.on("framenavigated", (frame: Frame) => {
        if (this.session !== session || frame !== page.mainFrame()) return
        if (page === session.activePage) {
          session.activeUrl = page.url()
          void page
            .title()
            .then((title) => {
              session.activeTitle = title
              this.broadcastState(session)
            })
            .catch(() => this.broadcastState(session))
        } else if (!isBlankUrl(page.url())) {
          this.broadcastState(session)
        }
      })
    }

    for (const p of session.context.pages()) {
      watchPage(p)
    }
    session.context.on("page", (opened) => {
      if (this.session !== session) return
      watchPage(opened)
      void (async () => {
        await opened.waitForLoadState("domcontentloaded", { timeout: 10_000 }).catch(() => undefined)
        if (!opened.isClosed() && !isBlankUrl(opened.url())) {
          await this.bindActivePage(session, opened)
        } else {
          this.broadcastState(session)
        }
      })()
    })
  }

  private async bindActivePage(session: SessionRuntime, page: Page): Promise<void> {
    if (this.session !== session || page.isClosed()) return
    session.activePage = page
    await page.bringToFront().catch(() => undefined)
    if (session.screencast) {
      await session.screencast.rebind(page).catch(() => undefined)
    }
    session.viewport = await this.measureViewport(page)
    session.activeUrl = page.url()
    session.activeTitle = await page.title().catch(() => "")
    this.broadcastState(session)
  }

  private async syncPages(session: SessionRuntime, requestedPageId?: unknown): Promise<void> {
    const pages = session.context.pages().filter((p) => !p.isClosed())
    if (pages.length === 0) return

    let target: Page | undefined
    if (requestedPageId !== undefined) {
      const targetId = String(requestedPageId)
      target = pages.find((p) => session.pageIds.get(p) === targetId)
      if (!target) {
        const idx = Number(requestedPageId)
        if (Number.isInteger(idx) && idx >= 1 && idx <= pages.length) {
          target = pages[idx - 1]
        }
      }
    }
    if (!target) {
      if (session.activePage && !session.activePage.isClosed()) {
        target = session.activePage
      } else {
        target = pages[pages.length - 1]
      }
    }

    if (target !== session.activePage) {
      await this.bindActivePage(session, target)
    } else {
      session.viewport = await this.measureViewport(target)
      session.activeUrl = target.url()
      session.activeTitle = await target.title().catch(() => session.activeTitle)
    }
  }

  private async measureViewport(page: Page): Promise<{ width: number; height: number }> {
    const dims = await page
      .evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }))
      .catch(() => null)
    if (dims && dims.width > 0 && dims.height > 0) return dims
    return { ...WINDOW_SIZE }
  }

  // ---- Live View subscriptions & Takeover --------------------------------

  public getLiveSessionByToken(token: string, publicOrigin?: string): BrowserMcpLiveSessionInfo | null {
    const session = this.session
    if (!session || session.liveToken !== token) return null
    return this.buildLiveInfo(session, publicOrigin || session.publicOrigin || this.lastPublicOrigin)
  }

  public subscribeLiveStream(token: string, listener: (chunk: Uint8Array) => void): () => void {
    const session = this.session
    if (!session || session.liveToken !== token) return () => undefined

    const set = this.liveSubscribers.get(token) ?? new Set<(chunk: Uint8Array) => void>()
    set.add(listener)
    this.liveSubscribers.set(token, set)
    session.lastActivityAt = Date.now()
    if (set.size === 1) {
      session.screencast?.setDemand(true)
      this.broadcastState(session)
    }

    return () => {
      set.delete(listener)
      if (set.size === 0) {
        this.liveSubscribers.delete(token)
        if (this.session?.liveToken === token) {
          this.session.screencast?.setDemand(false)
          this.broadcastState(this.session)
        }
      }
    }
  }

  public subscribeLiveEvents(
    token: string,
    listener: (event: { type: "state"; data: BrowserMcpLiveSessionInfo } | { type: "ended" }) => void,
    publicOrigin?: string,
  ): () => void {
    const session = this.session
    if (!session || session.liveToken !== token) {
      listener({ type: "ended" })
      return () => undefined
    }

    const set =
      this.eventSubscribers.get(token) ??
      new Set<(event: { type: "state"; data: BrowserMcpLiveSessionInfo } | { type: "ended" }) => void>()
    set.add(listener)
    this.eventSubscribers.set(token, set)
    listener({
      type: "state",
      data: this.buildLiveInfo(session, publicOrigin || session.publicOrigin || this.lastPublicOrigin),
    })

    return () => {
      set.delete(listener)
      if (set.size === 0) {
        this.eventSubscribers.delete(token)
      }
    }
  }

  public async interactByLiveToken(
    token: string,
    interaction: BrowserMcpInteraction,
    publicOrigin?: string,
  ): Promise<BrowserMcpLiveSessionInfo> {
    const session = this.session
    if (!session || session.liveToken !== token) {
      throw new BrowserMcpError("NOT_FOUND", "Live browser session not found or ended.")
    }
    const cfg = this.getConfig()
    if (!cfg.allowTakeover) {
      throw new BrowserMcpError("FORBIDDEN", "Interactive takeover is disabled for this Browser MCP session.")
    }
    session.lastActivityAt = Date.now()

    if (interaction.type === "select_page" && interaction.pageId) {
      await this.syncPages(session, interaction.pageId)
      return this.buildLiveInfo(session, publicOrigin || session.publicOrigin || this.lastPublicOrigin)
    }

    const pages = session.context.pages().filter((p) => !p.isClosed())
    const page = session.activePage && !session.activePage.isClosed() ? session.activePage : pages[0]
    if (!page) {
      throw new BrowserMcpError("NOT_FOUND", "No active browser tab available.")
    }

    switch (interaction.type) {
      case "navigate":
        if (interaction.url?.trim()) {
          await page.goto(interaction.url.trim(), { waitUntil: "domcontentloaded", timeout: 30_000 })
          session.viewport = await this.measureViewport(page)
        }
        break
      case "click":
      case "dblclick":
        await page.mouse.click(interaction.x ?? 0, interaction.y ?? 0, {
          clickCount: interaction.type === "dblclick" ? 2 : 1,
        })
        break
      case "pointerdown":
        await page.mouse.move(interaction.x ?? 0, interaction.y ?? 0)
        await page.mouse.down()
        break
      case "pointermove":
        await page.mouse.move(interaction.x ?? 0, interaction.y ?? 0)
        break
      case "pointerup":
        if (interaction.x != null && interaction.y != null) {
          await page.mouse.move(interaction.x, interaction.y)
        }
        await page.mouse.up()
        break
      case "scroll":
        await page.mouse.wheel(0, interaction.deltaY ?? 0)
        break
      case "keydown":
        if (interaction.key) await page.keyboard.press(interaction.key)
        break
      case "input":
        if (interaction.value != null) await page.keyboard.type(interaction.value)
        break
    }

    session.activeUrl = page.url()
    session.activeTitle = await page.title().catch(() => session.activeTitle)
    const info = this.buildLiveInfo(session, publicOrigin || session.publicOrigin || this.lastPublicOrigin)
    this.broadcastState(session)
    return info
  }

  private buildLiveInfo(session: SessionRuntime, origin: string): BrowserMcpLiveSessionInfo {
    const cleanOrigin = origin.replace(/\/+$/, "")
    const pages: BrowserMcpPageInfo[] = session.context
      .pages()
      .filter((p) => !p.isClosed())
      .map((p, index) => ({
        id: this.ensurePageId(session, p),
        index: index + 1,
        url: p.url(),
        title: p === session.activePage ? session.activeTitle : "",
        active: p === session.activePage,
      }))
    return {
      sessionId: session.sessionId,
      liveToken: session.liveToken,
      liveUrl: `${cleanOrigin}/live/${session.liveToken}`,
      status: session.status,
      activeUrl: session.activeUrl,
      activeTitle: session.activeTitle,
      viewport: { ...session.viewport },
      pages,
      allowTakeover: this.getConfig().allowTakeover,
      viewerCount: this.liveSubscribers.get(session.liveToken)?.size ?? 0,
      activeAuthProfile: session.authProfileId
        ? { id: session.authProfileId, name: session.authProfileName ?? session.authProfileId }
        : null,
      recentActions: [...session.recentActions],
      startedAt: session.startedAt,
      lastActivityAt: new Date(session.lastActivityAt).toISOString(),
      error: session.error,
    }
  }

  private pushAction(session: SessionRuntime, entry: BrowserMcpActionEntry): void {
    session.recentActions.unshift(entry)
    if (session.recentActions.length > MAX_ACTIONS) {
      session.recentActions.length = MAX_ACTIONS
    }
    this.broadcastState(session)
  }

  private broadcastState(session: SessionRuntime): void {
    const subs = this.eventSubscribers.get(session.liveToken)
    if (!subs || subs.size === 0) return
    const info = this.buildLiveInfo(session, session.publicOrigin || this.lastPublicOrigin)
    for (const fn of subs) {
      fn({ type: "state", data: info })
    }
  }

  private broadcastEnded(token: string): void {
    const subs = this.eventSubscribers.get(token)
    if (!subs) return
    for (const fn of subs) {
      fn({ type: "ended" })
    }
  }

  // ---- Tool cache ---------------------------------------------------------

  private async refreshTools(session: SessionRuntime, cfg: BrowserMcpConfig): Promise<void> {
    const upstream: UpstreamToolDescriptor[] = []
    let cursor: string | undefined
    do {
      const page = await session.client.listTools(cursor ? { cursor } : undefined, { timeout: 30_000 })
      upstream.push(...(page.tools as unknown as UpstreamToolDescriptor[]))
      cursor = page.nextCursor
    } while (cursor)
    const catalog = buildBrowserToolCatalog(this.scratchDir, upstream)
    this.toolsCache = catalog
    this.writeCache(cfg, catalog)
  }

  private cacheKey(cfg: BrowserMcpConfig): string {
    const { version } = resolveChromeDevtoolsMcpEntry()
    return JSON.stringify([version, this.scratchDir, cfg.redactNetworkHeaders])
  }

  private readCache(cfg: BrowserMcpConfig): BrowserMcpTool[] | null {
    try {
      if (!existsSync(this.cacheFile)) return null
      const parsed = JSON.parse(readFileSync(this.cacheFile, "utf8")) as CacheFile
      if (parsed.version === 2 && parsed.key === this.cacheKey(cfg) && Array.isArray(parsed.tools)) {
        return parsed.tools
      }
    } catch {
      // ignore corrupted cache
    }
    return null
  }

  private writeCache(cfg: BrowserMcpConfig, tools: BrowserMcpTool[]): void {
    try {
      const tmp = `${this.cacheFile}.${process.pid}.tmp`
      writeFileSync(
        tmp,
        JSON.stringify({ version: 2, key: this.cacheKey(cfg), tools } satisfies CacheFile),
        "utf8",
      )
      renameSync(tmp, this.cacheFile)
    } catch {
      // non-fatal
    }
  }
}
