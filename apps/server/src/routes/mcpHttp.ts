import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify"
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js"
import { agentGrant, getRequestUser } from "../auth.js"
import { createBrowserMcpServer, createBrowsewrightMcpServer, type McpMode } from "../mcp/server.js"
import { store } from "../store.js"
import { isLoopbackRequest, resolvePublicOrigin } from "./oauth.js"

const methodNotAllowedBody = {
  jsonrpc: "2.0",
  error: {
    code: -32000,
    message: "Method not allowed in stateless Streamable HTTP MCP mode. Use POST.",
  },
  id: null,
}

export async function mcpHttpRoutes(
  app: FastifyInstance,
  options: { internalBaseUrl: string },
) {
  const handleBrowserMcp = async (request: FastifyRequest, reply: FastifyReply) => {
    const publicOrigin = resolvePublicOrigin(request)
    const sendAuthChallenge = (desc: string) => {
      reply.header(
        "WWW-Authenticate",
        `Bearer realm="browsewright", error="invalid_token", error_description="${desc}", resource_metadata="${publicOrigin}/.well-known/oauth-protected-resource/mcp/browser"`,
      )
      return reply.code(401).send({ error: "unauthorized", error_description: desc })
    }

    let principal = "local"
    const authHeader = request.headers.authorization ?? ""
    if (authHeader.toLowerCase().startsWith("bearer ")) {
      const token = authHeader.slice(7).trim()
      const oauthVerdict = store.oauth.verifyAccessToken(token)
      if (oauthVerdict.ok) {
        principal = `oauth:${oauthVerdict.record.clientId}`
      } else {
        const staticGrant = store.delivery.resolve(token)
        if (!staticGrant) {
          return sendAuthChallenge(`Token ${oauthVerdict.reason}`)
        }
        principal = `grant:${staticGrant.id}`
      }
    } else {
      const allowLocalUnauth = ["1", "true", "yes", "on"].includes(
        (process.env.BROWSEWRIGHT_BROWSER_MCP_ALLOW_UNAUTH_LOCAL ?? "").toLowerCase(),
      )
      const loopbackUser = isLoopbackRequest(request) ? getRequestUser(request) : null
      if (loopbackUser) {
        principal = `user:${loopbackUser.id}`
      } else if (allowLocalUnauth && isLoopbackRequest(request)) {
        principal = "local"
      } else {
        return sendAuthChallenge("Missing bearer token")
      }
    }

    if (request.method !== "POST") {
      reply.header("Allow", "POST")
      return reply.code(405).send(methodNotAllowedBody)
    }

    const server = createBrowserMcpServer({
      browserMcp: store.browserMcp,
      publicOrigin,
      principal,
    })
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    })

    reply.raw.on("close", () => {
      void transport.close().catch(() => undefined)
      void server.close().catch(() => undefined)
    })

    try {
      await server.connect(transport)
      reply.hijack()
      await transport.handleRequest(request.raw, reply.raw, request.body)
    } catch (error) {
      await transport.close().catch(() => undefined)
      await server.close().catch(() => undefined)
      if (!reply.raw.headersSent) {
        reply.raw.writeHead(500, { "content-type": "application/json" })
        reply.raw.end(
          JSON.stringify({
            jsonrpc: "2.0",
            error: {
              code: -32603,
              message: error instanceof Error ? error.message : "Internal MCP error",
            },
            id: null,
          }),
        )
      }
    }
  }

  const handleMcp = async (request: FastifyRequest, reply: FastifyReply) => {
    const params = (request.params ?? {}) as { projectId?: string }
    const query = (request.query ?? {}) as { projectId?: string; mode?: string }
    const requestedProjectId = params.projectId?.trim() || query.projectId?.trim() || undefined

    const grant = agentGrant(request)
    let mode: McpMode
    let projectId: string | undefined
    let internalHeaders: Record<string, string>

    if (grant) {
      if (requestedProjectId && requestedProjectId !== grant.projectId) {
        return reply.code(403).send({ message: "Outside agent grant" })
      }
      projectId = grant.projectId
      mode = grant.scope
      internalHeaders = request.headers.authorization
        ? { authorization: request.headers.authorization }
        : {}
    } else {
      projectId = requestedProjectId
      mode = query.mode === "published" || !projectId ? "published" : "workspace"
      internalHeaders = request.headers.cookie ? { cookie: request.headers.cookie } : {}
    }

    if (request.method !== "POST") {
      reply.header("Allow", "POST")
      return reply.code(405).send(methodNotAllowedBody)
    }

    const server = createBrowsewrightMcpServer({
      baseUrl: options.internalBaseUrl,
      headers: internalHeaders,
      mode,
      projectId,
    })
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
    })

    reply.raw.on("close", () => {
      void transport.close().catch(() => undefined)
      void server.close().catch(() => undefined)
    })

    try {
      await server.connect(transport)
      reply.hijack()
      await transport.handleRequest(request.raw, reply.raw, request.body)
    } catch (error) {
      await transport.close().catch(() => undefined)
      await server.close().catch(() => undefined)
      if (!reply.raw.headersSent) {
        reply.raw.writeHead(500, { "content-type": "application/json" })
        reply.raw.end(
          JSON.stringify({
            jsonrpc: "2.0",
            error: {
              code: -32603,
              message: error instanceof Error ? error.message : "Internal MCP error",
            },
            id: null,
          }),
        )
      }
    }
  }

  app.route({
    method: ["GET", "POST", "DELETE"],
    url: "/mcp/browser",
    handler: handleBrowserMcp,
  })

  app.route({
    method: ["GET", "POST", "DELETE"],
    url: "/mcp",
    handler: handleMcp,
  })

  app.route({
    method: ["GET", "POST", "DELETE"],
    url: "/projects/:projectId/mcp",
    handler: handleMcp,
  })
}
