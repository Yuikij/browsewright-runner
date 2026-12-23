import type { FastifyInstance } from "fastify"
import { z } from "zod"
import type {
  ApiEnvelope,
  BrowserMcpConfig,
  BrowserMcpLiveSessionInfo,
  BrowserMcpStatus,
  OAuthClientSummary,
  OAuthPairingCodeResponse,
} from "@browsewright/shared"
import type { BrowserMcpInteraction } from "../services/browser-mcp.service.js"
import { store } from "../store.js"
import { resolvePublicOrigin } from "./oauth.js"

const interactionSchema = z.object({
  type: z.enum([
    "navigate",
    "click",
    "dblclick",
    "input",
    "keydown",
    "scroll",
    "pointerdown",
    "pointermove",
    "pointerup",
    "select_page",
  ]),
  url: z.string().max(4000).optional(),
  x: z.number().optional(),
  y: z.number().optional(),
  value: z.string().max(2000).optional(),
  key: z.string().max(64).optional(),
  deltaY: z.number().optional(),
  pageId: z.string().max(64).optional(),
})

const configPatchSchema = z
  .object({
    enabled: z.boolean().optional(),
    mode: z.enum(["managed", "cdp"]).optional(),
    cdpUrl: z.string().max(500).optional(),
    headless: z.boolean().optional(),
    stealth: z.boolean().optional(),
    redactNetworkHeaders: z.boolean().optional(),
    allowTakeover: z.boolean().optional(),
    idleTimeoutMinutes: z.number().int().min(0).max(1440).optional(),
  })
  .strict()

export async function browserLiveRoutes(app: FastifyInstance) {
  // ---- Public capability-token endpoints (/api/browser-live/:token) -------

  app.get("/browser-live/:token", async (request, reply): Promise<ApiEnvelope<BrowserMcpLiveSessionInfo> | { message: string }> => {
    const { token } = z.object({ token: z.string().min(1) }).parse(request.params)
    const info = store.browserMcp.getLiveSessionByToken(token, resolvePublicOrigin(request))
    if (!info) {
      reply.code(404)
      return { message: "Live browser session not found or ended" }
    }
    return { data: info }
  })

  app.get("/browser-live/:token/stream", { websocket: true }, (socket, request) => {
    const { token } = z.object({ token: z.string().min(1) }).parse(request.params)
    const unsubscribe = store.browserMcp.subscribeLiveStream(token, (chunk) => {
      if (socket.readyState === socket.OPEN) {
        socket.send(chunk)
      }
    })
    socket.on("close", () => {
      unsubscribe()
    })
  })

  app.get("/browser-live/:token/events", { websocket: true }, (socket, request) => {
    const { token } = z.object({ token: z.string().min(1) }).parse(request.params)
    const publicOrigin = resolvePublicOrigin(request)
    const unsubscribe = store.browserMcp.subscribeLiveEvents(
      token,
      (event) => {
        if (socket.readyState === socket.OPEN) {
          socket.send(JSON.stringify(event))
        }
      },
      publicOrigin,
    )
    socket.on("close", () => {
      unsubscribe()
    })
  })

  app.get("/browser-live/:token/control", { websocket: true }, (socket, request) => {
    const { token } = z.object({ token: z.string().min(1) }).parse(request.params)
    const publicOrigin = resolvePublicOrigin(request)
    let closed = false
    let queue = Promise.resolve()

    const send = (payload: unknown) => {
      if (!closed && socket.readyState === socket.OPEN) {
        socket.send(JSON.stringify(payload))
      }
    }

    socket.on("message", (raw: unknown) => {
      let interaction: BrowserMcpInteraction
      try {
        const text = typeof raw === "string" ? raw : Buffer.isBuffer(raw) ? raw.toString("utf8") : String(raw)
        interaction = interactionSchema.parse(JSON.parse(text)) as BrowserMcpInteraction
      } catch (error) {
        send({ type: "error", message: error instanceof Error ? error.message : String(error) })
        return
      }

      const shouldEcho = interaction.type !== "pointermove"
      queue = queue
        .catch(() => undefined)
        .then(async () => {
          const info = await store.browserMcp.interactByLiveToken(token, interaction, publicOrigin)
          if (shouldEcho) {
            send({ type: "state", data: info })
          }
        })
        .catch((error) => {
          send({ type: "error", message: error instanceof Error ? error.message : String(error) })
        })
    })

    socket.on("close", () => {
      closed = true
    })
  })

  // ---- Admin / Settings endpoints (/api/browser-mcp/*) --------------------

  app.get("/browser-mcp/status", async (request): Promise<ApiEnvelope<BrowserMcpStatus>> => {
    return { data: store.browserMcp.getStatus(resolvePublicOrigin(request)) }
  })

  app.put("/browser-mcp/config", async (request, reply): Promise<ApiEnvelope<BrowserMcpConfig> | { message: string }> => {
    const parsed = configPatchSchema.safeParse(request.body)
    if (!parsed.success) {
      reply.code(400)
      return { message: "Invalid Browser MCP configuration" }
    }
    return { data: await store.browserMcp.saveConfig(parsed.data) }
  })

  app.post("/browser-mcp/start", async (request): Promise<ApiEnvelope<BrowserMcpLiveSessionInfo>> => {
    return { data: await store.browserMcp.startSessionManual(resolvePublicOrigin(request)) }
  })

  app.post("/browser-mcp/stop", async (): Promise<ApiEnvelope<{ stopped: boolean }>> => {
    await store.browserMcp.stop()
    return { data: { stopped: true } }
  })

  app.post("/browser-mcp/pairing", async (): Promise<ApiEnvelope<OAuthPairingCodeResponse>> => {
    return { data: store.oauth.createPairing() }
  })

  app.get("/browser-mcp/oauth-clients", async (): Promise<ApiEnvelope<OAuthClientSummary[]>> => {
    return { data: store.oauth.listClients() }
  })

  app.delete("/browser-mcp/oauth-clients/:clientId", async (request, reply): Promise<ApiEnvelope<{ revoked: boolean }>> => {
    const { clientId } = z.object({ clientId: z.string().min(1) }).parse(request.params)
    const revoked = store.oauth.revokeClientTokens(clientId)
    if (!revoked) {
      reply.code(404)
    }
    return { data: { revoked } }
  })
}
