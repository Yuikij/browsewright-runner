import type { FastifyInstance } from "fastify"
import { z } from "zod"
import type { ApiEnvelope, OpenTaskLinkResponse, TaskLink } from "@browsewright/shared"
import { store } from "../store.js"

const createBodySchema = z
  .object({
    label: z.string().max(200).optional(),
  })
  .optional()

export async function taskLinksRoutes(app: FastifyInstance) {
  app.post("/tasks/:taskId/links", async (request): Promise<ApiEnvelope<TaskLink>> => {
    const { taskId } = z.object({ taskId: z.string().min(1) }).parse(request.params)
    const body = createBodySchema.parse(request.body ?? undefined)
    return { data: store.createTaskLink(taskId, { label: body?.label }) }
  })

  app.post("/projects/:projectId/tasks/:taskId/links", async (request): Promise<ApiEnvelope<TaskLink>> => {
    const { projectId, taskId } = z
      .object({ projectId: z.string().min(1), taskId: z.string().min(1) })
      .parse(request.params)
    const body = createBodySchema.parse(request.body ?? undefined)
    return { data: store.createTaskLink(taskId, { projectId, label: body?.label }) }
  })

  app.get("/projects/:projectId/task-links/:linkId", async (request): Promise<ApiEnvelope<OpenTaskLinkResponse>> => {
    const { projectId, linkId } = z
      .object({ projectId: z.string().min(1), linkId: z.string().min(1) })
      .parse(request.params)
    return { data: store.getTaskLinkDetail(linkId, projectId) }
  })

  app.get("/task-links/:linkId", async (request): Promise<ApiEnvelope<OpenTaskLinkResponse>> => {
    const { linkId } = z.object({ linkId: z.string().min(1) }).parse(request.params)
    return { data: store.getTaskLinkDetail(linkId) }
  })

  app.post("/task-links/:linkId/open", async (request): Promise<ApiEnvelope<OpenTaskLinkResponse>> => {
    const { linkId } = z.object({ linkId: z.string().min(1) }).parse(request.params)
    return { data: await store.openTaskLink(linkId) }
  })

  app.post("/task-links/:linkId/rerun", async (request): Promise<ApiEnvelope<OpenTaskLinkResponse>> => {
    const { linkId } = z.object({ linkId: z.string().min(1) }).parse(request.params)
    return { data: await store.rerunTaskLink(linkId) }
  })
}
