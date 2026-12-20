import type { FastifyInstance } from "fastify"
import { z } from "zod"
import type {
  ApiEnvelope,
  ExecutionRun,
  Module,
  Project,
  RecorderSession,
  Task,
  TaskRun,
  TestCase,
  UpsertModuleRequest,
  UpsertProjectRequest,
  UpsertTestCaseRequest,
} from "@browsewright/shared"
import { store } from "../store.js"
import { wrapDeleteOperation } from "./errorHandlers.js"

export async function projectsRoutes(app: FastifyInstance) {
  app.post("/examples/orders", async (request) => {
    const { lang } = z.object({ lang: z.enum(["zh","en"]) }).parse(request.body)
    return { data: store.createExample(lang === "en") }
  })

  app.get("/projects", async (): Promise<ApiEnvelope<Project[]>> => ({
    data: await store.listProjects(),
  }))

  app.get("/projects/:projectId", async (request, reply): Promise<ApiEnvelope<Project> | { message: string }> => {
    const params = z.object({ projectId: z.string() }).parse(request.params)
    const project = await store.getProject(params.projectId)
    if (!project) {
      reply.code(404)
      return { message: "Project not found" }
    }
  
    return { data: project }
  })

  app.post("/projects", async (request): Promise<ApiEnvelope<Project | undefined>> => {
    const body = z
      .object({
        id: z.string().optional(),
        name: z.string().min(1),
        description: z.string().min(1),
        testBaseUrl: z.string().default(""),
        version: z.string().default(""),
      })
      .parse(request.body) as UpsertProjectRequest
  
    return { data: await store.saveProject(body) }
  })

  app.delete("/projects/:projectId", async (request, reply): Promise<ApiEnvelope<boolean>> => {
    const params = z.object({ projectId: z.string() }).parse(request.params)
    await wrapDeleteOperation(
      () => store.deleteProject(params.projectId),
      "无法删除该项目：项目下还有测试用例、任务或其他资源。请先清理项目内容后再删除。"
    )
    return { data: true }
  })

  app.delete("/projects/:projectId/runs", async (request, reply): Promise<ApiEnvelope<boolean>> => {
    const params = z.object({ projectId: z.string() }).parse(request.params)
    await store.clearRuns(params.projectId)
    return { data: true }
  })

  app.get("/projects/:projectId/test-cases", async (request): Promise<ApiEnvelope<TestCase[]>> => {
    const params = z.object({ projectId: z.string() }).parse(request.params)
    return { data: await store.listTestCases(params.projectId) }
  })

  app.get("/projects/:projectId/tasks", async (request): Promise<ApiEnvelope<Task[]>> => {
    const params = z.object({ projectId: z.string() }).parse(request.params)
    return { data: await store.listTasks(params.projectId) }
  })

  app.get("/projects/:projectId/modules", async (request): Promise<ApiEnvelope<Module[]>> => {
    const params = z.object({ projectId: z.string() }).parse(request.params)
    return { data: await store.listModules(params.projectId) }
  })

  app.post("/projects/:projectId/modules", async (request): Promise<ApiEnvelope<Module | undefined>> => {
    const params = z.object({ projectId: z.string() }).parse(request.params)
    const body = z
      .object({
        id: z.string().optional(),
        name: z.string().min(1),
        description: z.string().default(""),
      })
      .parse(request.body)
    const module = await store.saveModule({ ...body, projectId: params.projectId })
    return { data: module }
  })

  app.get("/projects/:projectId/runs", async (request): Promise<ApiEnvelope<ExecutionRun[]>> => {
    const params = z.object({ projectId: z.string() }).parse(request.params)
    return { data: await store.listRuns(params.projectId) }
  })

  app.get("/projects/:projectId/task-runs", async (request): Promise<ApiEnvelope<TaskRun[]>> => {
    const params = z.object({ projectId: z.string() }).parse(request.params)
    return { data: await store.listTaskRuns(params.projectId) }
  })

  app.get("/projects/:projectId/recorder-sessions", async (request): Promise<ApiEnvelope<RecorderSession[]>> => {
    const params = z.object({ projectId: z.string() }).parse(request.params)
    return { data: await store.listRecorderSessions(params.projectId) }
  })

  // ----- TargetUrls (项目网址管理) -----
  app.get("/projects/:projectId/target-urls", async (request) => {
    const params = z.object({ projectId: z.string() }).parse(request.params)
    return { data: await store.listTargetUrls(params.projectId) }
  })

  app.post("/projects/:projectId/target-urls", async (request) => {
    const params = z.object({ projectId: z.string() }).parse(request.params)
    const body = z.object({ label: z.string().min(1), url: z.string().min(1), needsStealth: z.boolean().optional() }).parse(request.body)
    return { data: await store.createTargetUrl({ projectId: params.projectId, label: body.label, url: body.url, needsStealth: body.needsStealth }) }
  })

  app.patch("/target-urls/:targetUrlId", async (request) => {
    const params = z.object({ targetUrlId: z.string() }).parse(request.params)
    const body = z.object({ label: z.string().optional(), url: z.string().optional(), needsStealth: z.boolean().optional() }).parse(request.body)
    return { data: await store.updateTargetUrl(params.targetUrlId, body) }
  })

  app.delete("/target-urls/:targetUrlId", async (request) => {
    const params = z.object({ targetUrlId: z.string() }).parse(request.params)
    await wrapDeleteOperation(
      () => store.deleteTargetUrl(params.targetUrlId),
      "无法删除该目标URL：该URL正在被其他资源引用（如测试用例、登录态配置等）。请先解除相关引用后再删除。"
    )
    return { data: true }
  })

  app.post("/projects/:projectId/test-cases", async (request): Promise<ApiEnvelope<TestCase | undefined>> => {
    const params = z.object({ projectId: z.string() }).parse(request.params)
    const body = z
      .object({
        id: z.string().optional(),
        caseCode: z.string().optional().default(""),
        moduleName: z.string().optional(),
        moduleId: z.string().optional(),
        purpose: z.string().optional().default(""),
        dependencyCaseIds: z.array(z.string()).default([]),
        authProfileId: z.string().optional(),
        steps: z.array(z.string().min(1)).min(1),
        expectedResult: z.string().min(1),
        testType: z.enum(["functional", "regression", "smoke"]),
        bugId: z.string().optional(),
        note: z.string().optional(),
        aiScript: z.string().optional(),
      })
      .parse(request.body) as Omit<UpsertTestCaseRequest, "projectId">
  
    return { data: await store.saveTestCase({ ...body, projectId: params.projectId }) }
  })

}
