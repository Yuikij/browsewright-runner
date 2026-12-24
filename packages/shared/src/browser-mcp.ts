export interface BrowserMcpConfig {
  enabled: boolean
  mode: "managed" | "cdp"
  cdpUrl?: string
  headless: boolean
  stealth: boolean
  redactNetworkHeaders: boolean
  allowTakeover: boolean
  idleTimeoutMinutes: number
}

export interface BrowserMcpPageInfo {
  id: string
  index: number
  url: string
  title: string
  active: boolean
}

export interface BrowserMcpActionEntry {
  id: string
  tool: string
  target?: string
  status: "running" | "ok" | "error"
  startedAt: string
  durationMs?: number
  error?: string
}

export interface BrowserMcpLiveSessionInfo {
  sessionId: string
  liveToken: string
  liveUrl: string
  status: "starting" | "live" | "stopped" | "error"
  activeUrl: string
  activeTitle: string
  viewport: { width: number; height: number }
  pages: BrowserMcpPageInfo[]
  allowTakeover: boolean
  viewerCount: number
  activeAuthProfile?: { id: string; name: string } | null
  recentActions: BrowserMcpActionEntry[]
  startedAt: string
  lastActivityAt: string
  error?: string
}

export interface BrowserMcpStatus {
  config: BrowserMcpConfig
  state: "disabled" | "stopped" | "starting" | "ready" | "error"
  upstreamServer?: string
  upstreamPid?: number
  toolCount: number
  liveSession: BrowserMcpLiveSessionInfo | null
  lastError?: string
}

export interface OAuthPairingCodeResponse {
  id: string
  code: string
  formattedCode: string
  expiresAt: string
}

export interface OAuthClientSummary {
  clientId: string
  clientName?: string
  redirectUris: string[]
  createdAt: string
  activeTokens: number
}
