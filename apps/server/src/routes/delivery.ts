import type { FastifyInstance, FastifyRequest } from "fastify"
import { z } from "zod"
import { actor, agentGrant, authEnabled, getRequestUser } from "../auth.js"
import { store } from "../store.js"
import { fail } from "../db/delivery.js"

type Route = { Params: { projectId: string; caseId: string; id: string } }
const parse = <T>(schema: z.ZodType<T>, value: unknown) => {
  const parsed = schema.safeParse(value)
  if (!parsed.success) fail(400, "Invalid request")
  return parsed.data
}
function owner(request: FastifyRequest) {
  if (authEnabled && getRequestUser(request)?.role !== "admin") fail(403, "Administrator required")
  return actor(request)
}
function ownerOrWorkspace(request: FastifyRequest) {
  const grant = agentGrant(request)
  if (grant?.scope === "workspace") return grant.id
  return owner(request)
}
const revision = z.number().int().nonnegative()
export async function deliveryRoutes(app: FastifyInstance) {
  const d = store.delivery
  const base = "/projects/:projectId"
  const cases = base + "/cases/:caseId"
  app.addHook("preHandler", async (req, reply) => {
    if (!(await store.getProject((req.params as Route["Params"]).projectId))) fail(404, "Project not found")
    reply.header("cache-control", "private, no-store")
    const origin = req.headers.origin
    if (
      origin &&
      origin !== process.env.APP_ORIGIN &&
      !/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(origin)
    )
      fail(403, "Origin not allowed")
  })
  app.get<Route>(base + "/access", async (req) => {
    owner(req)
    return { data: d.access(req.params.projectId) }
  })
  app.post<Route>(base + "/access", async (req) => {
    const { scope } = parse(
      z.object({ scope: z.enum(["inspect", "operate", "propose", "published", "workspace"]) }).strict(),
      req.body,
    )
    return { data: d.issue(req.params.projectId, scope, owner(req)) }
  })
  app.delete<Route>(base + "/access/:id", async (req) => {
    d.revoke(req.params.projectId, req.params.id, owner(req))
    return { data: true }
  })
  app.get<Route>(cases + "/releases", async (req) => {
    const { projectId, caseId } = req.params
    return { data: d.versions(projectId, caseId) }
  })
  app.post<Route>(cases + "/releases", async (req) => {
    const { projectId, caseId } = req.params
    const change = parse(
      z.union([
        z.object({ expectedRevision: revision, runId: z.string().min(1) }).strict(),
        z.object({ expectedRevision: revision, restore: revision.positive() }).strict(),
      ]),
      req.body,
    )
    return { data: d.publish(projectId, caseId, ownerOrWorkspace(req), change) }
  })
  app.post<Route>(cases + "/proposals", async (req) => {
    const { projectId, caseId } = req.params
    const { code, summary } = parse(
      z.object({ code: z.string().trim().min(1).max(64000), summary: z.string().trim().min(1).max(240) }).strict(),
      req.body,
    )
    return { data: d.propose(projectId, caseId, actor(req), code, summary) }
  })
  app.delete<Route>(cases + "/proposals/:id", async (req) => {
    d.dismiss(req.params.projectId, req.params.caseId, req.params.id, owner(req))
    return { data: true }
  })
  app.post<Route>(base + "/plans/:id/review", async (req) => {
    const { through } = parse(z.object({ through: z.iso.datetime() }).strict(), req.body)
    d.review(req.params.projectId, req.params.id, through, actor(req))
    const plan = store.listScheduleTriggers(req.params.projectId).find((s) => s.id === req.params.id)
    if (plan?.kind === "at" && plan.enabled && !plan.nextFireAt && Date.parse(plan.atTime ?? "") <= Date.now())
      store.saveScheduleTrigger({ ...plan, enabled: false })
    return { data: true }
  })
}
