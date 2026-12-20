import type { FastifyInstance } from "fastify"
import { z } from "zod"
import type {
  ApiEnvelope,
  ConflictTaskResponse,
  ExecutionRun,
  StartRunRequest,
  StartRunResponse,
  StartVerificationRequest,
  StartVerificationResponse,
  TaskRun,
} from "@browsewright/shared"
import { store } from "../store.js"
import { createSseStream } from "../sse.js"
import { buildTaskConflictResponse, isTaskConflictError } from "./conflicts.js"

const RUN_TERMINAL_STATUSES = new Set<ExecutionRun["status"]>(["passed", "failed", "cancelled", "interrupted"])
const TASK_RUN_TERMINAL_STATUSES = new Set<TaskRun["status"]>(["passed", "failed", "cancelled", "interrupted"])

type RunStartupConflictResponse = ConflictTaskResponse & {
  run?: ExecutionRun
}

const withRunConflict = async (conflictId: string, base: ConflictTaskResponse): Promise<RunStartupConflictResponse> => ({
  ...base,
  run: (await store.getRun(conflictId)) ?? undefined,
})

export async function runsRoutes(app: FastifyInstance) {
  app.post("/runs", async (request, reply): Promise<ApiEnvelope<StartRunResponse | RunStartupConflictResponse> | void> => {
    const body = z
      .object({
        projectId: z.string(),
        testCaseId: z.string(),
        scriptId: z.string(),
        url: z.string().optional(),
        authProfileId: z.string().nullable().optional(),
        kind: z.enum(["execution", "verification", "temporary"]).optional(),
        taskRunId: z.string().optional(),
        batchOrder: z.number().int().optional(),
      })
      .parse(request.body) as StartRunRequest

    try {
      return {
        data: {
          run: await store.startRun(body),
        },
      }
    } catch (err) {
      if (isTaskConflictError(err) && err.conflictId) {
        reply.code(409)
        return {
          data: await withRunConflict(err.conflictId, buildTaskConflictResponse(err)),
        }
      }
      throw err
    }
  })

  app.post("/verifications", async (request, reply): Promise<ApiEnvelope<StartVerificationResponse | RunStartupConflictResponse> | void> => {
    const body = z
      .object({
        projectId: z.string(),
        testCaseId: z.string(),
        scriptId: z.string(),
        url: z.string().optional(),
        authProfileId: z.string().nullable().optional(),
      })
      .parse(request.body) as StartVerificationRequest

    try {
      return {
        data: {
          run: await store.startVerification(body),
        },
      }
    } catch (err) {
      if (isTaskConflictError(err) && err.conflictId) {
        reply.code(409)
        return {
          data: await withRunConflict(err.conflictId, buildTaskConflictResponse(err)),
        }
      }
      throw err
    }
  })

  app.get("/runs/:runId", async (request, reply) => {
    const params = z
      .object({
        runId: z.string(),
      })
      .parse(request.params)
  
    const run = await store.getRun(params.runId)
    if (!run) {
      reply.code(404)
      return {
        message: "Run not found",
      }
    }
  
    return {
      data: run,
    }
  })

  app.delete("/runs/:runId", async (request, reply): Promise<ApiEnvelope<boolean> | { message: string }> => {
    const params = z.object({ runId: z.string() }).parse(request.params)
    const result = await store.deleteRun(params.runId)
    if (result === "not_found") {
      reply.code(404)
      return { message: "Run not found" }
    }
    if (result === "active") {
      reply.code(409)
      return { message: "运行尚未结束，请先停止任务后再删除记录。" }
    }
    return { data: true }
  })

  app.delete("/runs/:runId/artifacts", async (request, reply): Promise<ApiEnvelope<ExecutionRun> | { message: string }> => {
    const params = z.object({ runId: z.string() }).parse(request.params)
    const result = await store.deleteRunArtifacts(params.runId)
    if (result === "not_found") {
      reply.code(404)
      return { message: "Run not found" }
    }
    if (result === "active") {
      reply.code(409)
      return { message: "运行尚未结束，无法删除产物。" }
    }
    return { data: result }
  })

  app.get("/runs/:runId/stream", async (request, reply) => {
    const params = z
      .object({
        runId: z.string(),
      })
      .parse(request.params)
  
    const run = await store.getRun(params.runId)
    if (!run) {
      reply.code(404)
      return {
        message: "Run not found",
      }
    }
  
    return createSseStream({
      streamName: "run",
      request,
      reply,
      initialData: run,
      subscribe: (listener) => store.subscribe(run.id, listener),
      isDone: (nextRun) => RUN_TERMINAL_STATUSES.has(nextRun.status),
    })
  })

  app.get("/runs/:runId/live", { websocket: true }, (socket, request) => {
    const params = z.object({ runId: z.string() }).parse(request.params)
    const unsubscribe = store.subscribeLiveViewport(params.runId, (chunk) => {
      if (socket.readyState === socket.OPEN) {
        socket.send(chunk)
      }
    })
  
    socket.on("close", () => {
      unsubscribe()
    })
  })

  app.post("/runs/:runId/human-input", async (request): Promise<ApiEnvelope<ExecutionRun>> => {
    const params = z.object({ runId: z.string() }).parse(request.params)
    const body = z.object({ handoffId: z.string().min(1), value: z.string() }).parse(request.body)
  
    return {
      data: await store.submitRunHumanInput(params.runId, body.handoffId, body.value),
    }
  })

  app.get("/task-runs/:taskRunId", async (request, reply) => {
    const params = z.object({ taskRunId: z.string() }).parse(request.params)
    const taskRun = await store.getTaskRun(params.taskRunId)
    if (!taskRun) {
      reply.code(404)
      return { message: "Task run not found" }
    }
    return { data: taskRun }
  })

  app.get("/task-runs/:taskRunId/stream", async (request, reply) => {
    const params = z.object({ taskRunId: z.string() }).parse(request.params)
    const taskRun = await store.getTaskRun(params.taskRunId)
    if (!taskRun) {
      reply.code(404)
      return { message: "Task run not found" }
    }
  
    return createSseStream({
      streamName: "task-run",
      request,
      reply,
      initialData: taskRun,
      subscribe: (listener) => store.subscribeTaskRun(params.taskRunId, listener),
      isDone: (nextTaskRun) => TASK_RUN_TERMINAL_STATUSES.has(nextTaskRun.status),
    })
  })

  app.post("/runs/:runId/pause", async (request, reply) => {
    const params = z.object({ runId: z.string() }).parse(request.params)
    const ok = store.pauseRun(params.runId)
    if (!ok) {
      reply.code(409)
      return { message: "Run not pausable" }
    }
    return { data: { kind: "run", id: params.runId, status: "paused" } }
  })

  app.post("/runs/:runId/resume", async (request, reply) => {
    const params = z.object({ runId: z.string() }).parse(request.params)
    const ok = store.resumeRun(params.runId)
    if (!ok) {
      reply.code(409)
      return { message: "Run not resumable" }
    }
    return { data: { kind: "run", id: params.runId, status: "running" } }
  })

  app.post("/runs/:runId/cancel", async (request, reply) => {
    const params = z.object({ runId: z.string() }).parse(request.params)
    const ok = store.cancelRun(params.runId)
    if (!ok) {
      reply.code(409)
      return { message: "Run not cancellable" }
    }
    return { data: { kind: "run", id: params.runId, status: "cancelling" } }
  })

  app.post("/task-runs/:taskRunId/pause", async (request, reply) => {
    const params = z.object({ taskRunId: z.string() }).parse(request.params)
    const ok = store.pauseTaskRun(params.taskRunId)
    if (!ok) {
      reply.code(409)
      return { message: "Task run not pausable" }
    }
    return { data: { kind: "task-run", id: params.taskRunId, status: "paused" } }
  })

  app.post("/task-runs/:taskRunId/resume", async (request, reply) => {
    const params = z.object({ taskRunId: z.string() }).parse(request.params)
    const ok = store.resumeTaskRun(params.taskRunId)
    if (!ok) {
      reply.code(409)
      return { message: "Task run not resumable" }
    }
    return { data: { kind: "task-run", id: params.taskRunId, status: "running" } }
  })

  app.post("/task-runs/:taskRunId/cancel", async (request, reply) => {
    const params = z.object({ taskRunId: z.string() }).parse(request.params)
    const ok = store.cancelTaskRun(params.taskRunId)
    if (!ok) {
      reply.code(409)
      return { message: "Task run not cancellable" }
    }
    return { data: { kind: "task-run", id: params.taskRunId, status: "cancelling" } }
  })

  app.get("/projects/:projectId/active-tasks", async (request) => {
    const params = z.object({ projectId: z.string() }).parse(request.params)
    return { data: store.getActiveTasksForProject(params.projectId) }
  })

}
