import type { FastifyInstance } from "fastify"
import { z } from "zod"
import type {
  ApiEnvelope,
  RunTaskCollectionResponse,
  TaskCollection,
  TaskCollectionDetail,
} from "@browsewright/shared"
import { store } from "../store.js"

const builtinColumnSchema = z.enum(["task", "status", "result", "evidence", "duration"])

const columnSchema = z.object({
  key: z.string(),
  label: z.string(),
  visible: z.boolean().optional(),
})

const rowInputSchema = z.object({
  id: z.string().optional(),
  taskId: z.string().nullable().optional(),
  position: z.number().int().min(0).optional(),
  cells: z.record(z.string(), z.unknown()).optional(),
})

export async function taskCollectionsRoutes(app: FastifyInstance) {
  app.get("/projects/:projectId/collections", async (request): Promise<ApiEnvelope<TaskCollection[]>> => {
    const { projectId } = z.object({ projectId: z.string().min(1) }).parse(request.params)
    return { data: store.listTaskCollections(projectId) }
  })

  app.post("/projects/:projectId/collections", async (request): Promise<ApiEnvelope<TaskCollectionDetail>> => {
    const { projectId } = z.object({ projectId: z.string().min(1) }).parse(request.params)
    const body = z
      .object({
        id: z.string().optional(),
        name: z.string().min(1),
        description: z.string().optional(),
        columns: z.array(columnSchema).optional(),
        hiddenBuiltins: z.array(builtinColumnSchema).optional(),
      })
      .parse(request.body)
    return { data: store.saveTaskCollection(projectId, body) }
  })

  app.get(
    "/projects/:projectId/collections/:collectionId",
    async (request): Promise<ApiEnvelope<TaskCollectionDetail>> => {
      const { projectId, collectionId } = z
        .object({ projectId: z.string().min(1), collectionId: z.string().min(1) })
        .parse(request.params)
      return { data: store.getTaskCollectionDetail(projectId, collectionId) }
    },
  )

  app.delete("/projects/:projectId/collections/:collectionId", async (request): Promise<ApiEnvelope<boolean>> => {
    const { projectId, collectionId } = z
      .object({ projectId: z.string().min(1), collectionId: z.string().min(1) })
      .parse(request.params)
    store.deleteTaskCollection(projectId, collectionId)
    return { data: true }
  })

  app.post(
    "/projects/:projectId/collections/:collectionId/rows",
    async (request): Promise<ApiEnvelope<TaskCollectionDetail>> => {
      const { projectId, collectionId } = z
        .object({ projectId: z.string().min(1), collectionId: z.string().min(1) })
        .parse(request.params)
      const body = z
        .object({
          rows: z.array(rowInputSchema),
          replaceAll: z.boolean().optional(),
        })
        .parse(request.body)
      return {
        data: store.upsertTaskCollectionRows(projectId, collectionId, {
          rows: body.rows.map((row) => ({
            id: row.id,
            taskId: row.taskId,
            position: row.position,
            cells: row.cells
              ? Object.fromEntries(
                  Object.entries(row.cells).map(([k, v]) => [k, v === null || v === undefined ? "" : String(v)]),
                )
              : undefined,
          })),
          replaceAll: body.replaceAll,
        }),
      }
    },
  )

  app.delete(
    "/projects/:projectId/collections/:collectionId/rows/:rowId",
    async (request): Promise<ApiEnvelope<TaskCollectionDetail>> => {
      const { projectId, collectionId, rowId } = z
        .object({
          projectId: z.string().min(1),
          collectionId: z.string().min(1),
          rowId: z.string().min(1),
        })
        .parse(request.params)
      return { data: store.deleteTaskCollectionRow(projectId, collectionId, rowId) }
    },
  )

  app.post(
    "/projects/:projectId/collections/:collectionId/reorder",
    async (request): Promise<ApiEnvelope<TaskCollectionDetail>> => {
      const { projectId, collectionId } = z
        .object({ projectId: z.string().min(1), collectionId: z.string().min(1) })
        .parse(request.params)
      const body = z.object({ rowIds: z.array(z.string().min(1)) }).parse(request.body)
      return { data: store.reorderTaskCollectionRows(projectId, collectionId, body.rowIds) }
    },
  )

  app.post(
    "/projects/:projectId/collections/:collectionId/run",
    async (request): Promise<ApiEnvelope<RunTaskCollectionResponse>> => {
      const { projectId, collectionId } = z
        .object({ projectId: z.string().min(1), collectionId: z.string().min(1) })
        .parse(request.params)
      const body = z
        .object({
          mode: z.enum(["all", "failed"]).optional(),
          rowIds: z.array(z.string().min(1)).optional(),
          wait: z.boolean().optional(),
          timeoutSec: z.number().int().min(1).max(600).optional(),
        })
        .parse(request.body ?? {})
      return { data: await store.runTaskCollection(projectId, collectionId, body) }
    },
  )

  app.post(
    "/projects/:projectId/collections/:collectionId/stop",
    async (request): Promise<ApiEnvelope<{ stopped: boolean }>> => {
      const { projectId, collectionId } = z
        .object({ projectId: z.string().min(1), collectionId: z.string().min(1) })
        .parse(request.params)
      return { data: store.stopTaskCollectionRun(projectId, collectionId) }
    },
  )
}
