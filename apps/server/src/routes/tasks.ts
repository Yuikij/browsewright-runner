import type { FastifyInstance } from "fastify"
import { z } from "zod"
import type {
  ApiEnvelope,
  StartTaskRunResponse,
  Task,
  TaskRun,
  UpsertTaskRequest,
} from "@browsewright/shared"
import { store } from "../store.js"
import { wrapDeleteOperation } from "./errorHandlers.js"

const taskModeSchema = z.union([
  z.object({ kind: z.literal("oneshot") }),
  z.object({
    kind: z.literal("polling"),
    intervalMs: z.number().int().min(0),
    maxAttempts: z.number().int().min(1),
    stopOn: z.enum(["success", "exhausted"]).optional(),
    attemptTimeoutMs: z.number().int().min(1000).optional(),
  }),
  z.object({ kind: z.literal("deadline") }),
])

const taskItemSchema = z.object({
  caseId: z.string().min(1),
  authProfileId: z.string().nullable().optional(),
  url: z.string().optional(),
  onFailure: z.enum(["stop", "continue"]).optional(),
  when: z.enum(["on_success", "always"]).optional(),
  continueSession: z.boolean().optional(),
  stealth: z.boolean().optional(),
})

export async function tasksRoutes(app: FastifyInstance) {
  app.get("/tasks", async (request): Promise<ApiEnvelope<Task[]>> => {
    const query = z.object({ projectId: z.string().min(1) }).parse(request.query)
    return { data: await store.listTasks(query.projectId) }
  })

  app.get("/tasks/:taskId", async (request, reply): Promise<ApiEnvelope<Task> | void> => {
    const params = z.object({ taskId: z.string() }).parse(request.params)
    const task = await store.getTask(params.taskId)
    if (!task) {
      reply.code(404)
      return { message: "Task not found" } as any
    }
    return { data: task }
  })

  app.post("/tasks", async (request): Promise<ApiEnvelope<Task | undefined>> => {
    const body = z
      .object({
        id: z.string().optional(),
        projectId: z.string().min(1),
        name: z.string().min(1),
        description: z.string().optional(),
        items: z.array(taskItemSchema).min(1),
        executionMode: taskModeSchema.optional(),
        artifactPolicy: z.enum(["always", "on_failure", "none"]).optional(),
      })
      .parse(request.body) as UpsertTaskRequest

    return { data: await store.saveTask(body) }
  })

  app.delete("/tasks/:taskId", async (request): Promise<ApiEnvelope<boolean>> => {
    const params = z.object({ taskId: z.string() }).parse(request.params)
    await wrapDeleteOperation(
      () => store.deleteTask(params.taskId),
      "无法删除该任务：该任务还有关联的执行记录或定时触发器。请先清理相关数据后再删除。"
    )
    return { data: true }
  })

  app.get("/tasks/:taskId/runs", async (request): Promise<ApiEnvelope<TaskRun[]>> => {
    const params = z.object({ taskId: z.string() }).parse(request.params)
    return { data: await store.listTaskRunsForTask(params.taskId) }
  })

  app.post("/tasks/:taskId/run", async (request): Promise<ApiEnvelope<StartTaskRunResponse>> => {
    const params = z.object({ taskId: z.string() }).parse(request.params)
    const task = await store.getTask(params.taskId)
    if (!task) {
      throw new Error("Task not found")
    }
    const body = z
      .object({
        taskMode: taskModeSchema.optional(),
      })
      .parse(request.body ?? {})

    return {
      data: {
        taskRun: await store.startTaskRun({
          projectId: task.projectId,
          taskId: task.id,
          taskMode: body.taskMode,
        }),
      },
    }
  })
}
