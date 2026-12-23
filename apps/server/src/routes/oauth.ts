import { randomBytes } from "node:crypto"
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify"
import { getRequestUser } from "../auth.js"
import { base64UrlSha256, OAUTH_SCOPES, safeEqual } from "../services/oauth.service.js"
import { store } from "../store.js"

interface PendingAuth {
  id: string
  clientId: string
  clientName?: string
  redirectUri: string
  scopes: string[]
  state?: string
  codeChallenge: string
  resource?: string
  expiresAt: number
}

const LOOPBACK_NAMES = new Set(["localhost", "127.0.0.1", "::1", "[::1]"])

const firstHeaderValue = (value: string | string[] | undefined): string | undefined => {
  if (typeof value === "string") return value.split(",")[0]?.trim() || undefined
  if (Array.isArray(value)) return value[0]?.split(",")[0]?.trim() || undefined
  return undefined
}

const stripPort = (host: string): string => {
  const lower = host.toLowerCase().trim()
  if (lower.startsWith("[")) {
    const end = lower.indexOf("]")
    return end >= 0 ? lower.slice(0, end + 1) : lower
  }
  return lower.replace(/:\d+$/, "")
}

export function resolvePublicOrigin(request: FastifyRequest): string {
  const forwardedProto = firstHeaderValue(request.headers["x-forwarded-proto"])
  const forwardedHost = firstHeaderValue(request.headers["x-forwarded-host"])
  const rawHost = forwardedHost || firstHeaderValue(request.headers.host) || ""
  const hostName = rawHost ? stripPort(rawHost) : ""

  if (forwardedProto || (hostName && !LOOPBACK_NAMES.has(hostName))) {
    const proto = forwardedProto || request.protocol || "http"
    const host = rawHost || "localhost"
    return `${proto}://${host}`.replace(/\/+$/, "")
  }

  const configured = process.env.APP_ORIGIN?.trim()
  if (configured) {
    return configured.replace(/\/+$/, "")
  }

  return `http://${rawHost || "localhost:8787"}`.replace(/\/+$/, "")
}

export function isLoopbackRequest(request: FastifyRequest): boolean {
  const rawIp = (request.ip || request.socket.remoteAddress || "").toLowerCase()
  const isLoopbackIp =
    rawIp === "127.0.0.1" || rawIp === "::1" || rawIp === "::ffff:127.0.0.1"
  if (!isLoopbackIp) return false
  if (request.headers["x-forwarded-for"] || request.headers["x-forwarded-host"] || request.headers["cf-connecting-ip"]) {
    return false
  }
  return true
}

const setSecurityHeaders = (reply: FastifyReply) => {
  reply.header("Cache-Control", "no-store")
  reply.header("X-Content-Type-Options", "nosniff")
  reply.header("Referrer-Policy", "no-referrer")
  reply.header("X-Frame-Options", "DENY")
}

const redirectAllowed = (raw: string): boolean => {
  try {
    const u = new URL(raw)
    return (
      u.protocol === "https:" ||
      (u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1"))
    )
  } catch {
    return false
  }
}

const filterScopes = (raw: string | undefined): string[] => {
  const requested = (raw ?? "").split(/\s+/).filter(Boolean)
  const allowed = requested.filter((s) => (OAUTH_SCOPES as readonly string[]).includes(s))
  // ChatGPT's connector dialog sometimes sends custom scope tokens; fall back to full browser set.
  return allowed.length ? allowed : [...OAUTH_SCOPES]
}

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!)

const simplePage = (title: string, body: string) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Browsewright — ${esc(title)}</title></head><body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;padding:40px;max-width:520px;margin:0 auto;color:#1d1d1f"><h1>${esc(title)}</h1><p>${esc(body)}</p></body></html>`

const consentPage = (opts: {
  requestId: string
  clientName?: string
  redirectUri: string
  activePairing: boolean
  loggedInUser?: string | null
  error?: string
}) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Browsewright — Connect Browser MCP</title>
<style>
  :root{color-scheme:light dark}
  body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;background:#f5f5f7;color:#1d1d1f;padding:16px;box-sizing:border-box}
  @media(prefers-color-scheme:dark){body{background:#0f1115;color:#eef1f6}.card{background:#181b22!important;border-color:#2a2f3a!important}.hint{color:#9aa3b2!important}}
  .card{background:#fff;border:1px solid #e5e7eb;border-radius:16px;padding:32px;max-width:440px;width:100%;box-shadow:0 12px 32px rgba(0,0,0,.08)}
  h1{font-size:20px;margin:0 0 6px}
  .sub{color:#6b7280;font-size:14px;margin:0 0 18px;line-height:1.45}
  ul{font-size:13px;color:#4b5563;padding-left:18px;margin:0 0 18px;line-height:1.55}
  @media(prefers-color-scheme:dark){ul,.sub{color:#b0b8c5}}
  input[type=text]{width:100%;box-sizing:border-box;font-size:22px;letter-spacing:4px;text-align:center;text-transform:uppercase;padding:12px;border:1.5px solid #cbd5e1;border-radius:10px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;background:transparent;color:inherit}
  button{width:100%;margin-top:14px;padding:12px;font-size:15px;font-weight:600;border:0;border-radius:10px;background:#2563eb;color:#fff;cursor:pointer}
  button.secondary{background:#10b981;margin-top:0;margin-bottom:14px}
  button:hover{opacity:.94}
  .divider{display:flex;align-items:center;gap:10px;margin:14px 0;color:#94a3b8;font-size:12px}
  .divider::before,.divider::after{content:"";flex:1;height:1px;background:#e2e8f0}
  @media(prefers-color-scheme:dark){.divider::before,.divider::after{background:#2d3340}}
  .error{color:#dc2626;font-size:13px;margin:10px 0 0}
  .hint{color:#6b7280;font-size:12px;margin-top:14px;line-height:1.45}
  .redir{word-break:break-all;font-family:ui-monospace,monospace;font-size:11px}
</style></head><body><div class="card">
<h1>Browsewright Browser</h1>
<p class="sub"><strong>${esc(opts.clientName || "An MCP client")}</strong> is requesting access to your Browser MCP endpoint. It will be able to:</p>
<ul>
  <li>Open pages, read snapshots/screenshots, click, type, and run DevTools diagnostics in the managed browser (or attached CDP Chrome).</li>
  <li>Generate a live view link (<code>/live/...</code>) so you can watch and optionally take over the browser in real time.</li>
  <li>Stay connected between sessions using rotating refresh tokens.</li>
</ul>
<p class="hint">Redirect URI: <span class="redir">${esc(opts.redirectUri)}</span></p>
${
  opts.loggedInUser
    ? `<form method="POST" action="/oauth/authorize">
        <input type="hidden" name="request_id" value="${esc(opts.requestId)}">
        <input type="hidden" name="approve_session" value="1">
        <button class="secondary" type="submit">Approve as ${esc(opts.loggedInUser)}</button>
      </form>
      <div class="divider">or enter pairing code</div>`
    : ""
}
<form method="POST" action="/oauth/authorize">
  <input type="hidden" name="request_id" value="${esc(opts.requestId)}">
  <input type="text" name="pairing_code" placeholder="XXXX-XXXX" autocomplete="one-time-code" ${opts.loggedInUser ? "" : "autofocus"} maxlength="9" required>
  ${opts.error ? `<p class="error" role="alert">${esc(opts.error)}</p>` : ""}
  <button type="submit">Connect with Pairing Code</button>
</form>
<p class="hint">${
  opts.activePairing
    ? "Enter the 8-character pairing code shown in Browsewright Settings → Browser MCP."
    : "No pairing code is active right now. Open Browsewright Settings → Browser MCP and click Generate Pairing Code."
}</p>
</div></body></html>`

export async function oauthRoutes(app: FastifyInstance) {
  const pending = new Map<string, PendingAuth>()

  const prunePending = () => {
    const now = Date.now()
    for (const [id, item] of pending) {
      if (item.expiresAt < now) pending.delete(id)
    }
  }

  const sendAuthServerMetadata = async (request: FastifyRequest, reply: FastifyReply) => {
    setSecurityHeaders(reply)
    const base = resolvePublicOrigin(request)
    return {
      issuer: base,
      authorization_endpoint: `${base}/oauth/authorize`,
      token_endpoint: `${base}/oauth/token`,
      registration_endpoint: `${base}/oauth/register`,
      revocation_endpoint: `${base}/oauth/revoke`,
      response_types_supported: ["code"],
      response_modes_supported: ["query"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
      scopes_supported: [...OAUTH_SCOPES],
    }
  }

  const sendProtectedResourceMetadata = async (request: FastifyRequest, reply: FastifyReply) => {
    setSecurityHeaders(reply)
    const base = resolvePublicOrigin(request)
    return {
      resource: `${base}/mcp/browser`,
      authorization_servers: [base],
      scopes_supported: [...OAUTH_SCOPES],
      bearer_methods_supported: ["header"],
      resource_name: "Browsewright Browser",
    }
  }

  app.get("/.well-known/oauth-authorization-server", sendAuthServerMetadata)
  app.get("/.well-known/oauth-authorization-server/*", sendAuthServerMetadata)
  app.get("/.well-known/openid-configuration", sendAuthServerMetadata)
  app.get("/.well-known/openid-configuration/*", sendAuthServerMetadata)
  app.get("/.well-known/oauth-protected-resource", sendProtectedResourceMetadata)
  app.get("/.well-known/oauth-protected-resource/*", sendProtectedResourceMetadata)

  app.post("/oauth/register", async (request, reply) => {
    setSecurityHeaders(reply)
    const body = (request.body ?? {}) as { client_name?: unknown; redirect_uris?: unknown }
    const uris = Array.isArray(body.redirect_uris) ? body.redirect_uris : []
    if (uris.length === 0 || !uris.every((u) => typeof u === "string" && redirectAllowed(u))) {
      return reply.code(400).send({
        error: "invalid_redirect_uri",
        error_description: "redirect_uris must be https (or http://localhost)",
      })
    }
    const clientName =
      typeof body.client_name === "string" && body.client_name.trim()
        ? body.client_name.trim().slice(0, 200)
        : undefined
    const client = store.oauth.registerClient({
      clientName,
      redirectUris: uris as string[],
    })
    return reply.code(201).send({
      client_id: client.clientId,
      client_name: client.clientName,
      redirect_uris: client.redirectUris,
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
    })
  })

  app.get("/oauth/authorize", async (request, reply) => {
    setSecurityHeaders(reply)
    prunePending()
    const q = (request.query ?? {}) as Record<string, string | undefined>
    const client = q.client_id ? store.oauth.getClient(q.client_id) : undefined
    if (!client) {
      return reply
        .code(400)
        .type("text/html; charset=utf-8")
        .send(simplePage("Unknown client", "Please reconnect from your MCP client."))
    }
    const redirectUri = q.redirect_uri ?? ""
    if (!client.redirectUris.includes(redirectUri)) {
      return reply
        .code(400)
        .type("text/html; charset=utf-8")
        .send(simplePage("Invalid redirect_uri", "The redirect_uri does not match this client registration."))
    }
    const redirectError = (error: string, description: string) => {
      const u = new URL(redirectUri)
      u.searchParams.set("error", error)
      u.searchParams.set("error_description", description)
      if (q.state) u.searchParams.set("state", q.state)
      return reply.redirect(u.toString())
    }
    if (q.response_type !== "code") return redirectError("unsupported_response_type", "only code")
    if (!q.code_challenge || q.code_challenge_method !== "S256") {
      return redirectError("invalid_request", "PKCE S256 required")
    }

    const item: PendingAuth = {
      id: randomBytes(16).toString("hex"),
      clientId: client.clientId,
      clientName: client.clientName,
      redirectUri,
      scopes: filterScopes(q.scope),
      state: q.state,
      codeChallenge: q.code_challenge,
      resource: q.resource,
      expiresAt: Date.now() + 10 * 60_000,
    }
    pending.set(item.id, item)
    const user = getRequestUser(request)
    return reply
      .code(200)
      .type("text/html; charset=utf-8")
      .send(
        consentPage({
          requestId: item.id,
          clientName: item.clientName,
          redirectUri: item.redirectUri,
          activePairing: store.oauth.activePairing() !== undefined,
          loggedInUser: user?.username ?? null,
        }),
      )
  })

  app.post("/oauth/authorize", async (request, reply) => {
    setSecurityHeaders(reply)
    prunePending()
    const body = (request.body ?? {}) as Record<string, string | undefined>
    const item = body.request_id ? pending.get(body.request_id) : undefined
    if (!item) {
      return reply
        .code(400)
        .type("text/html; charset=utf-8")
        .send(simplePage("Expired", "This authorization request has expired. Please reconnect."))
    }

    const user = getRequestUser(request)
    const approvedBySession = body.approve_session === "1" && Boolean(user)

    if (!approvedBySession) {
      const ip = request.ip || request.socket.remoteAddress || "?"
      const verdict = store.oauth.verifyPairing(body.pairing_code ?? "", ip)
      if (!verdict.ok) {
        const msg: Record<string, string> = {
          invalid: `Incorrect pairing code.${verdict.attemptsLeft !== undefined ? ` ${verdict.attemptsLeft} attempts left.` : ""}`,
          expired: "This pairing code has expired. Generate a new one in Browsewright Settings.",
          too_many_attempts: "Too many incorrect attempts. Generate a new pairing code in Settings.",
          rate_limited: "Too many attempts. Please wait a minute.",
          no_active_session: "No active pairing code. Generate one in Browsewright Settings → Browser MCP.",
        }
        return reply
          .code(verdict.reason === "invalid" ? 401 : 410)
          .type("text/html; charset=utf-8")
          .send(
            consentPage({
              requestId: item.id,
              clientName: item.clientName,
              redirectUri: item.redirectUri,
              activePairing: store.oauth.activePairing() !== undefined,
              loggedInUser: user?.username ?? null,
              error: msg[verdict.reason],
            }),
          )
      }
    }

    pending.delete(item.id)
    const code = store.oauth.createAuthorizationCode({
      clientId: item.clientId,
      redirectUri: item.redirectUri,
      codeChallenge: item.codeChallenge,
      scopes: item.scopes,
      resource: item.resource,
    })
    const u = new URL(item.redirectUri)
    u.searchParams.set("code", code)
    if (item.state) u.searchParams.set("state", item.state)
    return reply.redirect(u.toString())
  })

  app.post("/oauth/token", async (request, reply) => {
    setSecurityHeaders(reply)
    const body = (request.body ?? {}) as Record<string, string | undefined>
    if (body.grant_type === "authorization_code") {
      const { code, code_verifier: verifier, client_id: clientId, redirect_uri: redirectUri } = body
      if (!code || !verifier || !clientId) {
        return reply.code(400).send({ error: "invalid_request" })
      }
      const rec = store.oauth.consumeAuthorizationCode(code)
      if (!rec || rec.clientId !== clientId) {
        return reply.code(400).send({ error: "invalid_grant" })
      }
      if (redirectUri && redirectUri !== rec.redirectUri) {
        return reply.code(400).send({ error: "invalid_grant", error_description: "redirect_uri mismatch" })
      }
      if (!safeEqual(base64UrlSha256(verifier), rec.codeChallenge)) {
        return reply.code(400).send({ error: "invalid_grant", error_description: "PKCE verification failed" })
      }
      const tokens = store.oauth.issueTokens({ clientId, scopes: rec.scopes })
      return reply.code(200).send({
        access_token: tokens.accessToken,
        token_type: "Bearer",
        expires_in: tokens.expiresIn,
        ...(tokens.refreshToken ? { refresh_token: tokens.refreshToken } : {}),
        scope: tokens.scopes.join(" "),
      })
    }

    if (body.grant_type === "refresh_token") {
      const { refresh_token: rt, client_id: clientId } = body
      if (!rt || !clientId) {
        return reply.code(400).send({ error: "invalid_request" })
      }
      const res = store.oauth.refresh(rt, clientId)
      if (!res.ok) {
        return reply.code(400).send({ error: res.reason })
      }
      return reply.code(200).send({
        access_token: res.tokens.accessToken,
        token_type: "Bearer",
        expires_in: res.tokens.expiresIn,
        ...(res.tokens.refreshToken ? { refresh_token: res.tokens.refreshToken } : {}),
        scope: res.tokens.scopes.join(" "),
      })
    }

    return reply.code(400).send({ error: "unsupported_grant_type" })
  })

  app.post("/oauth/revoke", async (request, reply) => {
    setSecurityHeaders(reply)
    const body = (request.body ?? {}) as Record<string, string | undefined>
    if (body.token) store.oauth.revokeToken(body.token)
    return reply.code(200).send({})
  })
}
