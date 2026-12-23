import { createHash, randomBytes, timingSafeEqual } from "node:crypto"
import type { DatabaseSync } from "node:sqlite"
import type { OAuthClientSummary, OAuthPairingCodeResponse } from "@browsewright/shared"

/**
 * OAuth 2.1 authorization-server state + one-time pairing codes for remote MCP clients
 * (adapted from chatcode's auth store). Tokens are persisted only as SHA-256 hashes.
 */

export const OAUTH_SCOPES = ["browser.mcp", "offline_access"] as const
export type OAuthScope = (typeof OAUTH_SCOPES)[number]

export const ACCESS_TTL_MS = 60 * 60 * 1000
export const REFRESH_TTL_MS = 30 * 24 * 60 * 60 * 1000
const CODE_TTL_MS = 5 * 60 * 1000
const PAIRING_TTL_MS = 5 * 60 * 1000
const PAIRING_ATTEMPTS = 5
const IP_RATE_LIMIT = 10
const IP_RATE_WINDOW_MS = 60 * 1000

export interface OAuthClientRecord {
  clientId: string
  clientName?: string
  redirectUris: string[]
  createdAt: string
}

export interface OAuthTokenRecord {
  kind: "access" | "refresh"
  clientId: string
  scopes: string[]
  expiresAt: number
}

export type OAuthPairingVerdict =
  | { ok: true; sessionId: string }
  | {
      ok: false
      reason: "invalid" | "expired" | "too_many_attempts" | "rate_limited" | "no_active_session"
      attemptsLeft?: number
    }

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex")
const newToken = (prefix: string) => `${prefix}_${randomBytes(32).toString("base64url")}`

export function base64UrlSha256(s: string): string {
  return createHash("sha256").update(s).digest("base64url")
}

export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"

export function generatePairingCode(): string {
  const out: string[] = []
  const maxByte = Math.floor(256 / ALPHABET.length) * ALPHABET.length
  while (out.length < 8) {
    for (const b of randomBytes(16)) {
      if (b < maxByte) {
        out.push(ALPHABET[b % ALPHABET.length])
        if (out.length === 8) break
      }
    }
  }
  return out.join("")
}

export const formatPairingCode = (raw: string) => `${raw.slice(0, 4)}-${raw.slice(4, 8)}`
export const normalizePairingCode = (s: string) => s.toUpperCase().replace(/[^A-Z2-9]/g, "")

export class OAuthService {
  constructor(private readonly db: DatabaseSync) {}

  registerClient(input: { clientName?: string; redirectUris: string[] }): OAuthClientRecord {
    const client: OAuthClientRecord = {
      clientId: `bw_client_${randomBytes(12).toString("base64url")}`,
      clientName: input.clientName,
      redirectUris: input.redirectUris,
      createdAt: new Date().toISOString(),
    }
    this.db
      .prepare(
        "INSERT INTO oauth_clients (client_id, client_name, redirect_uris_json, created_at) VALUES (?, ?, ?, ?)",
      )
      .run(
        client.clientId,
        client.clientName ?? null,
        JSON.stringify(client.redirectUris),
        client.createdAt,
      )
    return client
  }

  getClient(clientId: string): OAuthClientRecord | undefined {
    const row = this.db
      .prepare("SELECT * FROM oauth_clients WHERE client_id = ?")
      .get(clientId) as
      | { client_id: string; client_name: string | null; redirect_uris_json: string; created_at: string }
      | undefined
    if (!row) return undefined
    return {
      clientId: row.client_id,
      clientName: row.client_name ?? undefined,
      redirectUris: JSON.parse(row.redirect_uris_json) as string[],
      createdAt: row.created_at,
    }
  }

  listClients(): OAuthClientSummary[] {
    const now = Date.now()
    const rows = this.db
      .prepare("SELECT * FROM oauth_clients ORDER BY created_at DESC")
      .all() as Array<{
      client_id: string
      client_name: string | null
      redirect_uris_json: string
      created_at: string
    }>
    const countStmt = this.db.prepare(
      "SELECT COUNT(*) as cnt FROM oauth_tokens WHERE client_id = ? AND revoked = 0 AND expires_at >= ?",
    )
    return rows.map((row) => {
      const countRow = countStmt.get(row.client_id, now) as { cnt: number } | undefined
      return {
        clientId: row.client_id,
        clientName: row.client_name ?? undefined,
        redirectUris: JSON.parse(row.redirect_uris_json) as string[],
        createdAt: row.created_at,
        activeTokens: Number(countRow?.cnt ?? 0),
      }
    })
  }

  revokeClientTokens(clientId: string): boolean {
    const existing = this.getClient(clientId)
    if (!existing) return false
    this.db.prepare("UPDATE oauth_tokens SET revoked = 1 WHERE client_id = ?").run(clientId)
    this.db.prepare("DELETE FROM oauth_codes WHERE client_id = ?").run(clientId)
    this.db.prepare("DELETE FROM oauth_clients WHERE client_id = ?").run(clientId)
    return true
  }

  createAuthorizationCode(input: {
    clientId: string
    redirectUri: string
    codeChallenge: string
    scopes: string[]
    resource?: string
  }): string {
    const code = newToken("bw_code")
    this.db
      .prepare(
        "INSERT INTO oauth_codes (code_hash, client_id, redirect_uri, code_challenge, scopes_json, resource, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      )
      .run(
        sha256(code),
        input.clientId,
        input.redirectUri,
        input.codeChallenge,
        JSON.stringify(input.scopes),
        input.resource ?? null,
        Date.now() + CODE_TTL_MS,
      )
    return code
  }

  consumeAuthorizationCode(
    code: string,
  ): { clientId: string; redirectUri: string; codeChallenge: string; scopes: string[] } | undefined {
    const hash = sha256(code)
    const row = this.db.prepare("SELECT * FROM oauth_codes WHERE code_hash = ?").get(hash) as
      | {
          client_id: string
          redirect_uri: string
          code_challenge: string
          scopes_json: string
          expires_at: number
        }
      | undefined
    this.db.prepare("DELETE FROM oauth_codes WHERE code_hash = ? OR expires_at < ?").run(hash, Date.now())
    if (!row || row.expires_at < Date.now()) return undefined
    return {
      clientId: row.client_id,
      redirectUri: row.redirect_uri,
      codeChallenge: row.code_challenge,
      scopes: JSON.parse(row.scopes_json) as string[],
    }
  }

  issueTokens(input: {
    clientId: string
    scopes: string[]
  }): { accessToken: string; refreshToken?: string; expiresIn: number; scopes: string[] } {
    const now = Date.now()
    const accessToken = newToken("bw_at")
    const insert = this.db.prepare(
      "INSERT INTO oauth_tokens (token_hash, kind, client_id, scopes_json, issued_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)",
    )
    insert.run(
      sha256(accessToken),
      "access",
      input.clientId,
      JSON.stringify(input.scopes),
      now,
      now + ACCESS_TTL_MS,
    )
    let refreshToken: string | undefined
    if (input.scopes.includes("offline_access")) {
      refreshToken = newToken("bw_rt")
      insert.run(
        sha256(refreshToken),
        "refresh",
        input.clientId,
        JSON.stringify(input.scopes),
        now,
        now + REFRESH_TTL_MS,
      )
    }
    this.db.prepare("DELETE FROM oauth_tokens WHERE expires_at < ? OR revoked = 1").run(now)
    return {
      accessToken,
      refreshToken,
      expiresIn: Math.floor(ACCESS_TTL_MS / 1000),
      scopes: input.scopes,
    }
  }

  verifyAccessToken(
    token: string,
  ):
    | { ok: true; record: OAuthTokenRecord }
    | { ok: false; reason: "unknown" | "expired" | "revoked" | "wrong_kind" } {
    const row = this.lookup(token)
    if (!row) return { ok: false, reason: "unknown" }
    if (row.revoked) return { ok: false, reason: "revoked" }
    if (row.kind !== "access") return { ok: false, reason: "wrong_kind" }
    if (row.expiresAt < Date.now()) return { ok: false, reason: "expired" }
    return { ok: true, record: row }
  }

  refresh(
    refreshToken: string,
    clientId: string,
  ): { ok: true; tokens: ReturnType<OAuthService["issueTokens"]> } | { ok: false; reason: "invalid_grant" } {
    const row = this.lookup(refreshToken)
    if (!row || row.kind !== "refresh" || row.revoked || row.expiresAt < Date.now() || row.clientId !== clientId) {
      return { ok: false, reason: "invalid_grant" }
    }
    this.revokeToken(refreshToken)
    return { ok: true, tokens: this.issueTokens({ clientId, scopes: row.scopes }) }
  }

  revokeToken(token: string): void {
    this.db.prepare("UPDATE oauth_tokens SET revoked = 1 WHERE token_hash = ?").run(sha256(token))
  }

  private lookup(token: string): (OAuthTokenRecord & { revoked: boolean }) | undefined {
    const row = this.db
      .prepare("SELECT * FROM oauth_tokens WHERE token_hash = ?")
      .get(sha256(token)) as
      | { kind: string; client_id: string; scopes_json: string; expires_at: number; revoked: number }
      | undefined
    if (!row) return undefined
    return {
      kind: row.kind as OAuthTokenRecord["kind"],
      clientId: row.client_id,
      scopes: JSON.parse(row.scopes_json) as string[],
      expiresAt: row.expires_at,
      revoked: row.revoked === 1,
    }
  }

  createPairing(): OAuthPairingCodeResponse {
    const now = Date.now()
    this.db.prepare("UPDATE oauth_pairing SET used = 1 WHERE used = 0").run()
    const code = generatePairingCode()
    const id = randomBytes(8).toString("hex")
    const expiresAtMs = now + PAIRING_TTL_MS
    this.db
      .prepare(
        "INSERT INTO oauth_pairing (id, code_hash, created_at, expires_at, attempts_left) VALUES (?, ?, ?, ?, ?)",
      )
      .run(id, sha256(code), now, expiresAtMs, PAIRING_ATTEMPTS)
    return {
      id,
      code,
      formattedCode: formatPairingCode(code),
      expiresAt: new Date(expiresAtMs).toISOString(),
    }
  }

  activePairing(): { id: string; expiresAt: number; attemptsLeft: number } | undefined {
    const row = this.db
      .prepare(
        "SELECT id, expires_at, attempts_left FROM oauth_pairing WHERE used = 0 ORDER BY created_at DESC LIMIT 1",
      )
      .get() as { id: string; expires_at: number; attempts_left: number } | undefined
    if (!row || row.expires_at < Date.now()) return undefined
    return { id: row.id, expiresAt: row.expires_at, attemptsLeft: row.attempts_left }
  }

  verifyPairing(input: string, ip: string): OAuthPairingVerdict {
    const now = Date.now()
    const hit = this.db
      .prepare("SELECT count, reset_at FROM oauth_pairing_ip_hits WHERE ip = ?")
      .get(ip) as { count: number; reset_at: number } | undefined
    if (hit && hit.reset_at > now && hit.count >= IP_RATE_LIMIT) {
      return { ok: false, reason: "rate_limited" }
    }
    if (!hit || hit.reset_at <= now) {
      this.db
        .prepare("INSERT OR REPLACE INTO oauth_pairing_ip_hits (ip, count, reset_at) VALUES (?, 1, ?)")
        .run(ip, now + IP_RATE_WINDOW_MS)
    } else {
      this.db.prepare("UPDATE oauth_pairing_ip_hits SET count = count + 1 WHERE ip = ?").run(ip)
    }

    const row = this.db
      .prepare("SELECT * FROM oauth_pairing WHERE used = 0 ORDER BY created_at DESC LIMIT 1")
      .get() as { id: string; code_hash: string; expires_at: number; attempts_left: number } | undefined
    if (!row) return { ok: false, reason: "no_active_session" }
    if (row.expires_at < now) {
      this.db.prepare("UPDATE oauth_pairing SET used = 1 WHERE id = ?").run(row.id)
      return { ok: false, reason: "expired" }
    }
    const code = normalizePairingCode(input)
    if (code.length === 8 && safeEqual(sha256(code), row.code_hash)) {
      this.db.prepare("UPDATE oauth_pairing SET used = 1 WHERE id = ?").run(row.id)
      return { ok: true, sessionId: row.id }
    }
    const left = row.attempts_left - 1
    if (left <= 0) {
      this.db.prepare("UPDATE oauth_pairing SET used = 1, attempts_left = 0 WHERE id = ?").run(row.id)
      return { ok: false, reason: "too_many_attempts" }
    }
    this.db.prepare("UPDATE oauth_pairing SET attempts_left = ? WHERE id = ?").run(left, row.id)
    return { ok: false, reason: "invalid", attemptsLeft: left }
  }
}
