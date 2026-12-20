import { z } from "zod"
import type { AutomationOverview } from "@browsewright/shared"

const id = z
  .string()
  .min(1)
  .max(160)
  .regex(/^[a-zA-Z0-9_-]+$/)
const action = z.enum(["preview", "pause", "resume", "reschedule"])
const schema = {
  bw_status: z.object({}).strict(),
  bw_list: z
    .object({
      attentionOnly: z.boolean().optional(),
      offset: z.number().int().min(0).optional(),
      limit: z.number().int().min(1).max(100).optional(),
    })
    .strict(),
  bw_diagnose: z.object({ runId: id }).strict(),
  bw_propose: z
    .object({ caseId: id, summary: z.string().min(1).max(240), code: z.string().min(1).max(64000) })
    .strict(),
  bw_schedule: z
    .object({
      id,
      action,
      expectedUpdatedAt: z.string().min(1),
      dailyAt: z
        .string()
        .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
        .optional(),
    })
    .strict(),
}

const descriptions = {
  bw_status: "Check this Runner's readiness, workspace and management mode.",
  bw_list:
    "List automations, latest run IDs and plans for this workspace. Use attentionOnly to review failures or missed schedules.",
  bw_diagnose:
    "Read failure reason, HTTP status when available, next action and evidence types. For site_verification stop and ask the user to review. No raw logs or secrets.",
  bw_propose: "Submit an inert script suggestion for human review. Cannot execute, change scripts or publish.",
  bw_schedule:
    "Preview, pause, resume or reschedule an existing plan. Use its updatedAt as expectedUpdatedAt. Reschedule replaces the cron with a daily time HH:mm in Runner time and preserves enabled state. Preview first. Does not stop an active run.",
}

export function operations(
  baseUrl: string,
  headers: Record<string, string>,
  projectId: string,
  writable: boolean,
  propose = false,
) {
  const base = new URL(baseUrl)
  if (!["localhost", "127.0.0.1", "[::1]"].includes(base.hostname) || !["http:", "https:"].includes(base.protocol)) {
    throw new Error("Management mode requires a local Runner")
  }
  const project = "/projects/" + id.parse(projectId)
  const tools = Object.entries(schema).flatMap(([name, shape]) => {
    if ((name === "bw_schedule" && !writable) || (name === "bw_propose" && !propose)) return []
    const { $schema, ...inputSchema } = z.toJSONSchema(shape)
    return [
      {
        name,
        description: descriptions[name as keyof typeof schema],
        inputSchema,
        annotations: { readOnlyHint: name !== "bw_schedule" && name !== "bw_propose" },
      },
    ]
  })

  async function api(path: string, body?: object) {
    const response = await fetch(baseUrl + "/api" + path, {
      redirect: "error",
      signal: AbortSignal.timeout(15000),
      headers: { ...headers, "content-type": "application/json" },
      method: body ? "POST" : "GET",
      body: body ? JSON.stringify(body) : undefined,
    })
    const json = (await response.json()) as { data?: unknown; message?: string }
    if (!response.ok) throw new Error("Runner " + response.status + ": " + (json.message ?? "Request failed"))
    return json.data ?? json
  }
  async function call(name: string, args: unknown) {
    switch (name) {
      case "bw_status": {
        schema.bw_status.parse(args)
        const { ready, localOcrConfigured, visionProvider, schedulerStartedAt, schemaVersion } = (await api("/ready")) as Record<
          string,
          unknown
        >
        return { projectId, ready, localOcrConfigured, visionProvider, schedulerStartedAt, schemaVersion, scheduleAccess: writable }
      }
      case "bw_list": {
        const { attentionOnly, offset = 0, limit = 25 } = schema.bw_list.parse(args)
        const { automations, timeZone } = (await api(project + "/automations")) as AutomationOverview
        const items = automations.filter((item) => !attentionOnly || item.needsAttention)
        return { projectId, timeZone, total: items.length, automations: items.slice(offset, offset + limit) }
      }
      case "bw_diagnose": {
        const { runId } = schema.bw_diagnose.parse(args)
        return (await api(project + "/diagnostics/" + runId)) as Record<string, unknown>
      }
      case "bw_propose": {
        if (!propose) throw new Error("Proposal mode required")
        const { caseId, ...body } = schema.bw_propose.parse(args)
        return (await api(project + "/cases/" + caseId + "/proposals", body)) as Record<string, unknown>
      }
      case "bw_schedule": {
        if (!writable) throw new Error("Read-only mode")
        const { id, ...body } = schema.bw_schedule.parse(args)
        return (await api(project + "/plans/" + id, body)) as Record<string, unknown>
      }
      default:
        throw new Error("Unknown management tool")
    }
  }
  return { tools, call }
}
