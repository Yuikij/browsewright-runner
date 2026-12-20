import { chromium as playwrightChromium } from "@playwright/test"
import { fail } from "../db/delivery.js"

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]", "::1"])
const MULTI_PART_TLDS = new Set(["com.cn", "net.cn", "org.cn", "gov.cn", "co.uk", "com.hk"])

export interface CaptureCdpStorageStateInput {
  cdpUrl: string
  targetUrl: string
  domains?: string[]
}

export interface CaptureCdpStorageStateResult {
  storageStateJson: string
  postLoginUrl?: string
  cookieCount: number
  originCount: number
  domains: string[]
}

export const inferRegistrableDomain = (rawUrl: string): string => {
  const hostname = new URL(rawUrl).hostname.toLowerCase().replace(/\.$/, "")
  const parts = hostname.split(".").filter(Boolean)
  if (parts.length <= 2) return hostname
  const lastTwo = parts.slice(-2).join(".")
  if (MULTI_PART_TLDS.has(lastTwo) && parts.length >= 3) {
    return parts.slice(-3).join(".")
  }
  return lastTwo
}

const normalizeDomain = (value: string) => value.trim().toLowerCase().replace(/^\.+/, "").replace(/\.+$/, "")

const matchesDomain = (hostOrCookieDomain: string, targetDomain: string): boolean => {
  const h = normalizeDomain(hostOrCookieDomain)
  const d = normalizeDomain(targetDomain)
  if (!h || !d) return false
  return h === d || h.endsWith("." + d)
}

export const validateLocalCdpUrl = (raw: string): string => {
  const trimmed = raw.trim()
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    fail(400, `CDP 地址格式无效：${trimmed}`)
  }
  if (!["http:", "https:", "ws:", "wss:"].includes(parsed.protocol)) {
    fail(400, `CDP 地址仅支持 http/https/ws/wss 协议：${trimmed}`)
  }
  if (!LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())) {
    fail(400, `出于安全考虑，仅允许连接本机回环 CDP 地址（127.0.0.1 / localhost / ::1）：${parsed.hostname}`)
  }
  return trimmed
}

/**
 * Connect to a locally running Chrome/Chromium instance over CDP, extract only
 * cookies + localStorage matching `domains` (or the targetUrl's base domain),
 * and disconnect cleanly WITHOUT closing the user's browser.
 */
export async function captureStorageStateFromCdp(
  input: CaptureCdpStorageStateInput,
): Promise<CaptureCdpStorageStateResult> {
  const cdpUrl = validateLocalCdpUrl(input.cdpUrl)
  const normalizedInputs = (input.domains ?? []).map(normalizeDomain).filter(Boolean)
  const effectiveDomains = Array.from(
    new Set(normalizedInputs.length > 0 ? normalizedInputs : [inferRegistrableDomain(input.targetUrl)]),
  )

  const browser = await playwrightChromium.connectOverCDP(cdpUrl, { timeout: 10_000 }).catch((error) => {
    fail(
      502,
      `无法连接到本机 Chrome CDP（${cdpUrl}）：${error instanceof Error ? error.message : String(error)}`,
    )
  })

  try {
    const cookieMap = new Map<string, Record<string, unknown>>()
    const originMap = new Map<string, { origin: string; localStorage: Array<{ name: string; value: string }> }>()
    let postLoginUrl: string | undefined

    for (const context of browser.contexts()) {
      const state = await context.storageState().catch(() => null)
      if (state) {
        for (const cookie of state.cookies ?? []) {
          if (!effectiveDomains.some((d) => matchesDomain(cookie.domain, d))) continue
          cookieMap.set(`${cookie.name}|${cookie.domain}|${cookie.path}`, cookie)
        }
        for (const originEntry of state.origins ?? []) {
          let host = ""
          try {
            host = new URL(originEntry.origin).hostname
          } catch {
            continue
          }
          if (!effectiveDomains.some((d) => matchesDomain(host, d))) continue
          originMap.set(originEntry.origin, originEntry)
        }
      }

      if (!postLoginUrl) {
        for (const page of context.pages()) {
          const url = page.url()
          if (!url || !/^https?:\/\//i.test(url)) continue
          try {
            const host = new URL(url).hostname
            if (effectiveDomains.some((d) => matchesDomain(host, d))) {
              postLoginUrl = url
              break
            }
          } catch {
            // ignore malformed page URLs
          }
        }
      }
    }

    const cookies = Array.from(cookieMap.values())
    const origins = Array.from(originMap.values())
    if (cookies.length === 0 && origins.length === 0) {
      fail(
        400,
        `在 ${cdpUrl} 中未找到匹配域名（${effectiveDomains.join(", ")}）的 Cookie 或 localStorage，请确认该浏览器已登录目标站点。`,
      )
    }

    return {
      storageStateJson: JSON.stringify({ cookies, origins }),
      postLoginUrl,
      cookieCount: cookies.length,
      originCount: origins.length,
      domains: effectiveDomains,
    }
  } finally {
    // For connectOverCDP(), browser.close() only disconnects the CDP session and leaves Chrome running.
    await browser.close().catch(() => undefined)
  }
}
