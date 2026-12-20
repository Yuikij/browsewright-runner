import type { FastifyInstance } from "fastify"
import type { ApiEnvelope, OutboxItem } from "@browsewright/shared"
import { store } from "../store.js"

export async function outboxRoutes(app: FastifyInstance) {
  app.get("/outbox", async (request): Promise<ApiEnvelope<OutboxItem[]>> => {
    const { limit, projectId } = request.query as { limit?: string; projectId?: string }
    if (projectId !== undefined && (typeof projectId !== "string" || !projectId)) return { data: [] }
    return { data: store.getOutbox(Number(limit) || 60, projectId) }
  })
}
