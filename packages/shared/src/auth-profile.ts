import type { Identifier } from "./core.js"
import type { LiveViewportState } from "./run.js"

/**
 * 解析 storageState JSON 后得到的概要信息（仅用于 UI 展示，不用于回放）。
 * 后端在 `getAuthProfile` 接口返回时基于 storageStateJson 动态计算。
 */
export interface StorageStateCookieInfo {
  name: string
  domain: string
  path?: string
  expires?: number
  sameSite?: string
  secure?: boolean
  httpOnly?: boolean
}

export interface StorageStateOriginInfo {
  origin: string
  localStorageKeys: string[]
}

export interface StorageStateSummary {
  cookieCount: number
  originCount: number
  cookies: StorageStateCookieInfo[]
  origins: StorageStateOriginInfo[]
}

export interface AuthProfile {
  id: Identifier
  projectId: Identifier
  name: string
  description?: string
  /** 该登录态绑定的站点/环境 URL（1:1）。脚本或工作流步骤使用该登录态时，默认以它为 baseUrl。 */
  url: string
  /** 该身份回放/执行时是否默认使用反检测有头模式（真实 Chrome）。默认 false。 */
  needsStealth?: boolean
  /** 可选登录用例：配置后可自动运行刷新登录态；使用 CDP / 手动登录采集时可留空。 */
  sourceCaseId?: Identifier
  validationScriptId?: Identifier
  /** 失效校验脚本（仅在非持久 profile 模式下运行）。 */
  validationScript?: string
  validationScriptGeneratedAt?: string
  /** Playwright storageState JSON（加密落盘，对外接口按需脱敏）。 */
  storageStateJson?: string
  storageStateSummary?: StorageStateSummary
  lastRefreshedAt?: string
  /** 上一次采集/刷新结束时浏览器停留的 URL（自动记录）。 */
  postLoginUrlAuto?: string
  /** 用户手动覆盖的"登录后 URL"（优先级高于 postLoginUrlAuto）。 */
  postLoginUrlOverride?: string
  /** 后端计算的生效值：postLoginUrlOverride ?? postLoginUrlAuto ?? url。 */
  postLoginUrl?: string
  /**
   * 前置登录态（多选）：手动登录沙盒启动时，先把这些 profile 已保存的 storageState
   * （cookies + localStorage）注入浏览器，再打开目标站。
   */
  prerequisiteAuthProfileIds?: Identifier[]
  /**
   * 持久 profile 模式（默认开）：回放与登录沙盒共用磁盘上的固定 userDataDir，
   * cookie/缓存/指纹/cf_clearance 跨运行保留。
   */
  usePersistentProfile?: boolean
  createdAt: string
  updatedAt: string
}

export type AuthLoginSandboxStatus =
  | "starting"
  | "live"
  | "saving"
  | "saved"
  | "cancelled"
  | "error"

/**
 * 复杂登录沙盒会话：用户在服务端浏览器里"亲手登录"，登录成功后把 storageState
 * 直接写入 AuthProfile。会话仅存于内存（进程级），不落 DB，关闭即销毁。
 */
export interface AuthLoginSandboxSession {
  id: Identifier
  projectId: Identifier
  authProfileId: Identifier
  targetUrl: string
  status: AuthLoginSandboxStatus
  currentUrl?: string
  pageTitle?: string
  liveViewport?: LiveViewportState
  /** 保存登录态后的 storageState 概要（cookie / origin 数量等）。 */
  savedSummary?: StorageStateSummary
  /** 保存时浏览器停留的 URL，会写入 auth_profiles.post_login_url_auto。 */
  postLoginUrl?: string
  /** 启动时注入的前置登录态统计（未配置前置或全部无 state 时缺省）。 */
  prerequisiteInjection?: {
    profileNames: string[]
    cookieCount: number
    originCount: number
  }
  error?: string
  startedAt: string
  finishedAt?: string
}