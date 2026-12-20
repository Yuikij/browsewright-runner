import { readFile } from "node:fs/promises"
import { join } from "node:path"
import type { FastifyInstance } from "fastify"
import { z } from "zod"
import { BW_SCRIPT_SDK_DTS, type CaseContract, type UpsertAutomationRequest } from "@browsewright/shared"
import { artifactsDir } from "../services/common.js"
import { diagnose } from "../services/diagnosis.js"
import { actor } from "../auth.js"
import { store } from "../store.js"
import { computeNextCronFireTime, parseCronExpression } from "../services/scheduler.service.js"

const change = z
  .object({
    action: z.enum(["preview", "pause", "resume", "reschedule"]),
    expectedUpdatedAt: z.string().min(1),
    dailyAt: z
      .string()
      .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
      .optional(),
  })
  .strict()

const contractFieldTypes = ["string", "number", "integer", "boolean", "array", "object"] as const
const contractFieldSchema = z.object({
  name: z.string().min(1),
  type: z.enum(contractFieldTypes),
  description: z.string().optional(),
  required: z.boolean().optional(),
  default: z.unknown().optional(),
  format: z.string().optional(),
  items: z.object({ type: z.enum(contractFieldTypes) }).optional(),
  enum: z.array(z.union([z.string(), z.number()])).optional(),
})
const contractSchema = z.object({
  params: z.array(contractFieldSchema).default([]),
  response: z.array(contractFieldSchema).default([]),
  requiresAuthProfileId: z.string().optional(),
  requiresAssets: z.boolean().optional(),
  maxConcurrency: z.number().int().min(1).optional(),
  version: z.number().optional(),
})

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

const stepSchema = z.object({
  caseId: z.string().min(1),
  targetUrlId: z.string().optional(),
  onFailure: z.enum(["stop", "continue"]).optional(),
  when: z.enum(["on_success", "always"]).optional(),
  continueSession: z.boolean().optional(),
  stealth: z.boolean().optional(),
})

const upsertAutomationSchema = z.object({
  id: z.string().min(1).optional(),
  kind: z.enum(["script", "workflow"]),
  name: z.string().min(1),
  description: z.string().optional(),
  code: z.string().optional(),
  targetUrlId: z.string().nullable().optional(),
  authProfileId: z.string().nullable().optional(),
  contract: contractSchema.optional(),
  apiEnabled: z.boolean().optional(),
  steps: z.array(stepSchema).min(1).optional(),
  executionMode: taskModeSchema.optional(),
})

export async function automationRoutes(app: FastifyInstance) {
  app.get("/sdk/script-dts", async () => ({
    data: { dts: BW_SCRIPT_SDK_DTS },
  }))

  app.get<{ Params: { projectId: string } }>("/projects/:projectId/automations", async ({ params }, reply) => {
    if (!(await store.getProject(params.projectId))) return reply.code(404).send({ message: "Workspace not found" })
    return { data: store.automationOverview(params.projectId) }
  })

  app.get<{ Params: { projectId: string; id: string } }>(
    "/projects/:projectId/automations/:id",
    async ({ params }, reply) => {
      if (!(await store.getProject(params.projectId))) return reply.code(404).send({ message: "Workspace not found" })
      const detail = store.getAutomation(params.projectId, params.id)
      if (!detail) return reply.code(404).send({ message: "Automation not found" })
      return { data: detail }
    },
  )

  app.post<{ Params: { projectId: string } }>("/projects/:projectId/automations", async (request, reply) => {
    const parsed = upsertAutomationSchema.safeParse(request.body)
    if (!parsed.success) {
      return reply.code(400).send({ message: "Invalid automation payload", errors: parsed.error.issues })
    }
    const input: UpsertAutomationRequest = {
      ...parsed.data,
      contract: parsed.data.contract as CaseContract | undefined,
    }
    const saved = await store.saveAutomation(request.params.projectId, input)
    store.delivery.event(request.params.projectId, actor(request), "automation.save", saved.id)
    return { data: saved }
  })

  app.delete<{ Params: { projectId: string; id: string } }>(
    "/projects/:projectId/automations/:id",
    async (request) => {
      const removed = await store.deleteAutomation(request.params.projectId, request.params.id)
      store.delivery.event(request.params.projectId, actor(request), "automation.delete", request.params.id)
      return { data: removed }
    },
  )

  app.post<{ Params: { projectId: string; id: string } }>(
    "/projects/:projectId/automations/:id/run",
    async (request) => {
      const body = z
        .object({
          params: z.record(z.string(), z.unknown()).optional(),
          targetUrlId: z.string().optional(),
          wait: z.boolean().optional(),
          timeoutSec: z.number().int().min(1).max(180).optional(),
        })
        .parse(request.body ?? {})
      const result = await store.runAutomation(request.params.projectId, request.params.id, {
        params: body.params,
        targetUrlId: body.targetUrlId,
        wait: body.wait,
        timeoutMs: body.timeoutSec ? body.timeoutSec * 1000 : undefined,
      })
      return { data: result }
    },
  )

  app.post<{ Params: { projectId: string; id: string } }>(
    "/projects/:projectId/automations/:id/schedules",
    async (request) => {
      const body = z
        .object({
          name: z.string().optional(),
          kind: z.enum(["at", "cron"]),
          atTime: z.string().optional(),
          cronExpr: z.string().optional(),
          enabled: z.boolean().optional(),
        })
        .parse(request.body)
      const created = store.createScheduleForAutomation(request.params.projectId, request.params.id, body)
      store.delivery.event(request.params.projectId, actor(request), "schedule.create", created.id)
      return { data: created }
    },
  )

  app.post<{ Params: { projectId: string } }>("/projects/:projectId/playwright", async (request) => {
    const body = z
      .object({
        url: z.string().max(4000).optional(),
        targetUrlId: z.string().max(160).optional(),
        authProfileId: z.string().max(160).optional(),
        code: z.string().max(64_000).optional(),
        selector: z.string().max(500).optional(),
        snapshot: z.boolean().optional(),
        maxSnapshotChars: z.number().int().min(500).max(40_000).optional(),
        timeoutSec: z.number().int().min(1).max(90).optional(),
        stealth: z.boolean().optional(),
        close: z.boolean().optional(),
      })
      .strict()
      .parse(request.body ?? {})
    const result = await store.runPlaywrightBridge(request.params.projectId, body)
    return { data: result }
  })

  app.get<{ Params: { projectId: string; id: string }; Querystring: { includeSnapshot?: string } }>(
    "/projects/:projectId/diagnostics/:id",
    async ({ params, query }, reply) => {
      const { projectId, id } = params
      const includeSnapshot = query.includeSnapshot === "true"
      const found = store.getUnifiedRunWithChildren(id)
      if (!found || found.run.projectId !== projectId) return reply.code(404).send({ message: "Run not found" })
      const { run: record } = found
      const childIds =
        record.runType === "workflow"
          ? (record.summary?.runIds ?? found.children.map((c) => c.id))
          : [record.id]
      const steps = []
      for (const childId of childIds) {
        const child = await store.getRun(childId)
        if (!child || child.projectId !== projectId) continue
        let ariaSnapshot: string | undefined
        if (includeSnapshot && /^[a-zA-Z0-9_-]+$/.test(child.id)) {
          const raw = await readFile(join(artifactsDir, child.id, "99-failure-aria.txt"), "utf8").catch(() => undefined)
          if (raw) {
            ariaSnapshot = raw.length > 12_000 ? `${raw.slice(0, 12_000)}\n... [truncated]` : raw
          }
        }
        steps.push({
          runId: child.id,
          caseId: child.testCaseId,
          targetUrlId: child.targetUrlId,
          status: child.status,
          phase: child.orchestrationPhase,
          failure: child.steps.find((step) => step.status === "failed")?.kind,
          waitingFor: child.pendingHumanHandoff?.reason,
          evidence: child.artifacts.map((artifact) => artifact.kind),
          diagnosis: await diagnose(child),
          ...(ariaSnapshot !== undefined ? { ariaSnapshot } : {}),
        })
      }
      return { data: { id, status: record.status, startedAt: record.startedAt, finishedAt: record.finishedAt, steps } }
    },
  )

  app.get<{ Params: { projectId: string } }>("/projects/:projectId/unified-runs", async (request, reply) => {
    const { projectId } = request.params
    if (!(await store.getProject(projectId))) return reply.code(404).send({ message: "Workspace not found" })
    const query = z
      .object({
        automationId: z.string().optional(),
        runType: z.enum(["step", "workflow"]).optional(),
        status: z.string().optional(),
        topLevelOnly: z.enum(["true", "false"]).optional(),
        limit: z.coerce.number().int().min(1).max(200).optional(),
        offset: z.coerce.number().int().min(0).optional(),
      })
      .parse(request.query)
    const runs = store.listUnifiedRuns(projectId, {
      automationId: query.automationId,
      runType: query.runType,
      status: query.status,
      topLevelOnly: query.topLevelOnly === "true",
      limit: query.limit,
      offset: query.offset,
    })
    return { data: runs }
  })

  app.get<{ Params: { projectId: string; runId: string } }>(
    "/projects/:projectId/unified-runs/:runId",
    async ({ params }, reply) => {
      const found = store.getUnifiedRunWithChildren(params.runId)
      if (!found || found.run.projectId !== params.projectId) {
        return reply.code(404).send({ message: "Run not found" })
      }
      return { data: found }
    },
  )

  app.patch<{ Params: { projectId: string; id: string } }>(
    "/projects/:projectId/target-urls/:id",
    async (request, reply) => {
      const list = await store.listTargetUrls(request.params.projectId)
      if (!list.some((item) => item.id === request.params.id)) {
        return reply.code(404).send({ message: "Target URL not found" })
      }
      const body = z
        .object({
          label: z.string().optional(),
          url: z.string().optional(),
          needsStealth: z.boolean().optional(),
        })
        .parse(request.body ?? {})
      return { data: await store.updateTargetUrl(request.params.id, body) }
    },
  )

  app.delete<{ Params: { projectId: string; id: string } }>(
    "/projects/:projectId/target-urls/:id",
    async ({ params }, reply) => {
      const list = await store.listTargetUrls(params.projectId)
      if (!list.some((item) => item.id === params.id)) {
        return reply.code(404).send({ message: "Target URL not found" })
      }
      await store.deleteTargetUrl(params.id)
      return { data: true }
    },
  )

  app.delete<{ Params: { projectId: string; id: string } }>(
    "/projects/:projectId/plans/:id",
    async (request, reply) => {
      const { projectId, id } = request.params
      const plan = store.listScheduleTriggers(projectId).find((item) => item.id === id)
      if (!plan) return reply.code(404).send({ message: "Plan not found" })
      store.deleteScheduleTrigger(id)
      store.delivery.event(projectId, actor(request), "schedule.delete", id)
      return { data: true }
    },
  )

  // Only existing schedules can be changed. Never accept a new project, task or script here.
  app.post<{ Params: { projectId: string; id: string } }>("/projects/:projectId/plans/:id", async (request, reply) => {
    const parsed = change.safeParse(request.body)
    if (!parsed.success) return reply.code(400).send({ message: "Invalid plan change" })
    const { projectId, id } = request.params
    const { action, expectedUpdatedAt, dailyAt } = parsed.data
    const plan = store.listScheduleTriggers(projectId).find((item) => item.id === id)
    if (!plan || !store.hasTaskInProject(plan.taskId, projectId))
      return reply.code(404).send({ message: "Plan not found" })
    if (plan.updatedAt !== expectedUpdatedAt)
      return reply.code(409).send({ message: "Plan changed. Refresh before editing." })
    if (
      (action === "reschedule" && !dailyAt) ||
      (dailyAt && (plan.kind !== "cron" || !["preview", "reschedule"].includes(action)))
    ) {
      return reply.code(400).send({ message: "Use dailyAt only to preview or replace a recurring plan" })
    }
    const [hour, minute] = (dailyAt ?? "").split(":").map(Number)
    const cronExpr = dailyAt ? [minute, hour, "* * *"].join(" ") : plan.cronExpr
    const upcoming: string[] = []
    if (action !== "pause") {
      if (plan.kind === "cron") {
        const cron = parseCronExpression(cronExpr ?? "")
        let cursor = new Date()
        for (let i = 0; i < 3; i++) {
          const next = computeNextCronFireTime(cron, cursor)
          if (!next) break
          upcoming.push(next.toISOString())
          cursor = next
        }
      } else if (plan.atTime && Date.parse(plan.atTime) > Date.now()) upcoming.push(plan.atTime)
      if (!upcoming.length) return reply.code(400).send({ message: "No future trigger time" })
    }
    if (action !== "preview") {
      const enabled = action === "reschedule" ? plan.enabled : action === "resume"
      if (enabled !== plan.enabled || cronExpr !== plan.cronExpr) {
        store.saveScheduleTrigger({ ...plan, enabled, cronExpr })
        store.delivery.event(projectId, actor(request), "schedule." + action, id + (dailyAt ? "@" + dailyAt : ""))
      }
    }
    const current = store.listScheduleTriggers(projectId).find((item) => item.id === id)
    return {
      data: {
        plan: current,
        preview: action === "preview",
        upcomingIfEnabled: upcoming,
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      },
    }
  })
}
