import type { Grant } from "./db/delivery.js"
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify"
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto"

export type LlmScope = "shared" | "per_user"

export interface AuthUser {
  id: string
  username: string
  role: "admin" | "user"
}

export interface AuthSession {
  user: AuthUser | null
  authEnabled: boolean
  llmScope: LlmScope
}

export const authEnabled = ["1", "true", "yes", "on"].includes(
  (process.env.BROWSEWRIGHT_AUTH_ENABLED ?? "").toLowerCase(),
)
export const llmScope: LlmScope = process.env.BROWSEWRIGHT_LLM_SCOPE === "per_user" ? "per_user" : "shared"

export const sharedLlmOwnerKey = "shared"
export const llmOwnerForUser = (user?: AuthUser | null) =>
  authEnabled && llmScope === "per_user" && user ? `user:${user.id}` : sharedLlmOwnerKey

const cookieName = "browsewright_session"
const sessionTtlMs = 1000 * 60 * 60 * 24 * 14
const appOrigin = process.env.APP_ORIGIN ?? ""

export const hashPassword = (password: string) => {
  const salt = randomBytes(16).toString("hex")
  const hash = scryptSync(password, salt, 64).toString("hex")
  return `scrypt:${salt}:${hash}`
}

export const verifyPassword = (password: string, passwordHash: string) => {
  const [kind, salt, expected] = passwordHash.split(":")
  if (kind !== "scrypt" || !salt || !expected) return false
  const actual = scryptSync(password, salt, 64)
  const expectedBuffer = Buffer.from(expected, "hex")
  return expectedBuffer.length === actual.length && timingSafeEqual(actual, expectedBuffer)
}

const parseCookies = (header: string | undefined) => {
  const cookies = new Map<string, string>()
  for (const part of (header ?? "").split(";")) {
    const index = part.indexOf("=")
    if (index <= 0) continue
    cookies.set(part.slice(0, index).trim(), decodeURIComponent(part.slice(index + 1).trim()))
  }
  return cookies
}

export const getSessionToken = (request: FastifyRequest) => parseCookies(request.headers.cookie).get(cookieName)

const requestUsesHttps = (request?: FastifyRequest) => {
  if (appOrigin.toLowerCase().startsWith("https://")) {
    return true
  }

  const forwardedProto = request?.headers["x-forwarded-proto"]
  if (typeof forwardedProto === "string") {
    return forwardedProto.split(",").some((value) => value.trim().toLowerCase() === "https")
  }
  if (Array.isArray(forwardedProto)) {
    return forwardedProto.some((value) => value.trim().toLowerCase() === "https")
  }

  return false
}

const sessionCookieAttributes = (request?: FastifyRequest) =>
  `Path=/; HttpOnly; SameSite=Lax${requestUsesHttps(request) ? "; Secure" : ""}`

export const setSessionCookie = (reply: FastifyReply, token: string, request?: FastifyRequest) => {
  reply.header(
    "Set-Cookie",
    `${cookieName}=${encodeURIComponent(token)}; ${sessionCookieAttributes(request)}; Max-Age=${Math.floor(sessionTtlMs / 1000)}`,
  )
}

export const clearSessionCookie = (reply: FastifyReply, request?: FastifyRequest) => {
  reply.header("Set-Cookie", `${cookieName}=; ${sessionCookieAttributes(request)}; Max-Age=0`)
}

export const sessionExpiresAt = () => new Date(Date.now() + sessionTtlMs).toISOString()

export const getRequestUser = (request: FastifyRequest): AuthUser | null =>
  (request as FastifyRequest & { authUser?: AuthUser | null }).authUser ?? null

export const getRequestLlmOwnerKey = (request: FastifyRequest) => llmOwnerForUser(getRequestUser(request))

const isMcpRoute = (route?: string) =>
  route === "/mcp" || route === "/mcp/browser" || route === "/projects/:projectId/mcp"

const isBrowserLiveRoute = (urlPath: string) => urlPath.startsWith("/api/browser-live/")
const isOAuthRoute = (urlPath: string) => urlPath.startsWith("/.well-known/") || urlPath.startsWith("/oauth/")

const isPublicApi = (url: string) =>
  url === "/api/auth/session" ||
  url === "/api/auth/login" ||
  url === "/api/auth/logout" ||
  url === "/api/health" ||
  url === "/api/ready" ||
  url === "/api/metrics"

const agents = new WeakMap<FastifyRequest, Grant>()
export const agentGrant = (req: FastifyRequest) => agents.get(req)
export const actor = (req: FastifyRequest) => agents.get(req)?.id ?? getRequestUser(req)?.id ?? "local"
export const registerAuthHook = (
  app: FastifyInstance,
  resolveUser: (token: string | undefined) => AuthUser | null,
  resolveGrant: (token: string) => Grant | undefined,
) => {
  app.addHook("preHandler", async (request, reply) => {
    const header = request.headers.authorization
    const route = request.routeOptions.url
    if (route === "/mcp/browser") {
      // /mcp/browser handles OAuth 2.1 tokens, static agent grants, and RFC 9728 WWW-Authenticate challenges itself.
      const user = resolveUser(getSessionToken(request))
      ;(request as FastifyRequest & { authUser?: AuthUser | null }).authUser = user
      return
    }
    if (header?.startsWith("Bearer ")) {
      const grant = resolveGrant(header.slice(7))
      if (!grant) return reply.code(401).send({ message: "Expired or revoked grant" })
      const project = (request.params as { projectId?: string }).projectId
      if (isMcpRoute(route)) {
        if (project && project !== grant.projectId) {
          return reply.code(403).send({ message: "Outside agent grant" })
        }
        agents.set(request, grant)
        return
      }
      if (grant.scope === "published") {
        if (
          (request.method === "GET" && route === "/api/mcp/tools") ||
          (request.method === "POST" && route === "/api/test-cases/:testCaseId/invoke")
        ) {
          agents.set(request, grant)
          return
        }
        return reply.code(403).send({ message: "Published calls only" })
      }
      if (grant.scope === "workspace") {
        const globalAllowed =
          (request.method === "GET" &&
            ["/api/ready", "/api/sdk/script-dts", "/api/mcp/tools", "/api/settings/capabilities", "/api/settings/ssh-hosts"].includes(route ?? "")) ||
          (request.method === "PUT" && route === "/api/settings/capabilities") ||
          (request.method === "POST" && route === "/api/settings/vision/test") ||
          (request.method === "POST" && route === "/api/settings/ssh-hosts") ||
          (request.method === "POST" && route === "/api/test-cases/:testCaseId/invoke")
        const isAccessRoute =
          route === "/api/projects/:projectId/access" || route === "/api/projects/:projectId/access/:id"
        const projectAllowed =
          Boolean(route?.startsWith("/api/projects/:projectId/")) && project === grant.projectId && !isAccessRoute
        if (!globalAllowed && !projectAllowed) {
          return reply.code(403).send({ message: "Outside workspace agent grant" })
        }
        agents.set(request, grant)
        return
      }
      const read =
        request.method === "GET" &&
        ["/api/projects/:projectId/automations", "/api/projects/:projectId/diagnostics/:id"].includes(route ?? "")
      const schedule =
        request.method === "POST" && grant.scope === "operate" && route === "/api/projects/:projectId/plans/:id"
      const propose =
        request.method === "POST" &&
        grant.scope === "propose" &&
        route === "/api/projects/:projectId/cases/:caseId/proposals"
      if (
        !(request.method === "GET" && route === "/api/ready") &&
        (project !== grant.projectId || !(read || schedule || propose))
      ) {
        return reply.code(403).send({ message: "Outside agent grant" })
      }
      agents.set(request, grant)
      return
    }
    const user = resolveUser(getSessionToken(request))
    ;(request as FastifyRequest & { authUser?: AuthUser | null }).authUser = user

    if (!authEnabled) return
    const url = request.raw.url ?? ""
    const urlPath = url.split("?")[0] ?? url
    if (
      request.routeOptions.url !== "/artifacts/*" &&
      !isMcpRoute(request.routeOptions.url) &&
      !isBrowserLiveRoute(urlPath) &&
      !isOAuthRoute(urlPath) &&
      (!url.startsWith("/api/") || isPublicApi(urlPath))
    )
      return
    if (user) return

    return reply.code(401).send({ message: "Authentication required" })
  })
}
