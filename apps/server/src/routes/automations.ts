import type { FastifyInstance } from "fastify"
import { z } from "zod"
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

export async function automationRoutes(app: FastifyInstance) {
  app.get<{ Params: { projectId: string } }>("/projects/:projectId/automations", async ({ params }, reply) => {
    if (!(await store.getProject(params.projectId))) return reply.code(404).send({ message: "Workspace not found" })
    return { data: store.automationOverview(params.projectId) }
  })

  app.get<{ Params: { projectId: string; id: string } }>(
    "/projects/:projectId/diagnostics/:id",
    async ({ params }, reply) => {
      const { projectId, id } = params
      const task = await store.getTaskRun(id)
      const run = task ? undefined : await store.getRun(id)
      const record = task ?? run
      if (!record || record.projectId !== projectId) return reply.code(404).send({ message: "Run not found" })
      const children = task ? await Promise.all(task.runIds.map((runId) => store.getRun(runId))) : [run]
      const steps = []
      for (const child of children) {
        if (!child || child.projectId !== projectId) continue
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
        })
      }
      return { data: { id, status: record.status, startedAt: record.startedAt, finishedAt: record.finishedAt, steps } }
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
