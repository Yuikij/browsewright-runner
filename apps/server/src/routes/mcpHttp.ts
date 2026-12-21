import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify"
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js"
import { agentGrant } from "../auth.js"
import { createBrowsewrightMcpServer, type McpMode } from "../mcp/server.js"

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
    url: "/mcp",
    handler: handleMcp,
  })

  app.route({
    method: ["GET", "POST", "DELETE"],
    url: "/projects/:projectId/mcp",
    handler: handleMcp,
  })
}
