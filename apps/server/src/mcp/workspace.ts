import { z } from "zod"
import type { AuthProfile, AutomationOverview, TargetUrl } from "@browsewright/shared"

const id = z
  .string()
  .min(1)
  .max(160)
  .regex(/^[a-zA-Z0-9_-]+$/)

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

const visionConfigSchema = z.object({
  provider: z.enum(["disabled", "tesseract", "openai-compatible"]),
  tesseractBin: z.string().optional(),
  baseUrl: z.string().optional(),
  model: z.string().optional(),
  apiKey: z.string().optional(),
})

const schema = {
  bw_status: z.object({}).strict(),
  bw_sdk: z.object({}).strict(),
  bw_list: z
    .object({
      attentionOnly: z.boolean().optional(),
      offset: z.number().int().min(0).optional(),
      limit: z.number().int().min(1).max(100).optional(),
    })
    .strict(),
  bw_get: z.object({ id }).strict(),
  bw_save: z
    .object({
      id: id.optional(),
      kind: z.enum(["script", "workflow"]),
      name: z.string().min(1).max(200),
      description: z.string().max(2000).optional(),
      code: z.string().max(256000).optional(),
      targetUrlId: z.string().nullable().optional(),
      authProfileId: z.string().nullable().optional(),
      contract: contractSchema.optional(),
      apiEnabled: z.boolean().optional(),
      steps: z.array(stepSchema).min(1).optional(),
      executionMode: taskModeSchema.optional(),
    })
    .strict(),
  bw_delete: z.object({ id }).strict(),
  bw_run: z
    .object({
      id,
      params: z.record(z.string(), z.unknown()).optional(),
      targetUrlId: z.string().optional(),
      wait: z.boolean().optional(),
      timeoutSec: z.number().int().min(1).max(180).optional(),
    })
    .strict(),
  bw_runs: z
    .object({
      runId: id.optional(),
      automationId: id.optional(),
      runType: z.enum(["step", "workflow"]).optional(),
      status: z.string().optional(),
      topLevelOnly: z.boolean().optional(),
      limit: z.number().int().min(1).max(200).optional(),
      offset: z.number().int().min(0).optional(),
    })
    .strict(),
  bw_diagnose: z
    .object({
      runId: id,
      includeSnapshot: z.boolean().optional(),
    })
    .strict(),
  bw_playwright: z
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
    .strict(),
  bw_schedule: z
    .object({
      action: z.enum(["create", "preview", "pause", "resume", "reschedule", "delete"]),
      id: id.optional(),
      automationId: id.optional(),
      name: z.string().optional(),
      kind: z.enum(["at", "cron"]).optional(),
      atTime: z.string().optional(),
      cronExpr: z.string().optional(),
      enabled: z.boolean().optional(),
      expectedUpdatedAt: z.string().optional(),
      dailyAt: z
        .string()
        .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
        .optional(),
    })
    .strict(),
  bw_config: z
    .object({
      target: z.enum(["target_urls", "auth_profiles", "vision", "release"]),
      action: z.enum(["list", "upsert", "delete", "get", "set", "test", "publish", "rollback", "import_cdp"]),
      id: z.string().optional(),
      label: z.string().optional(),
      url: z.string().optional(),
      needsStealth: z.boolean().optional(),
      vision: visionConfigSchema.optional(),
      automationId: id.optional(),
      expectedRevision: z.number().int().nonnegative().optional(),
      runId: id.optional(),
      restore: z.number().int().positive().optional(),
      targetUrlId: z.string().optional(),
      cdpUrl: z.string().optional(),
      domains: z.array(z.string().min(1)).optional(),
    })
    .strict(),
}

const descriptions: Record<keyof typeof schema, string> = {
  bw_status: "Check Runner readiness, visionProvider, schemaVersion, and workspace counts.",
  bw_sdk: "Get the concise TypeScript SDK declaration (page, expect, bw.*) and authoring guidelines.",
  bw_list: "List automations, latest run IDs and schedules for this workspace.",
  bw_get: "Get full automation details including script code, workflow steps, contract, schedules and releases.",
  bw_save: "Create or update a script or workflow automation. Use kind='script' with code, or kind='workflow' with steps (set when='always' for teardown).",
  bw_delete: "Delete a script or workflow automation by ID.",
  bw_run: "Execute an automation (defaults to wait=true). Returns status, apiResult, runtimeOutputs, artifacts, and failure diagnosis when failed.",
  bw_runs: "List recent unified runs (step/workflow) or inspect a single run with its child steps by passing runId.",
  bw_diagnose: "Read structured failure diagnosis for a run or workflow run (reason, httpStatus, next action, evidence types, and optional failure ariaSnapshot).",
  bw_playwright: "Thin ephemeral Playwright probe reusing workspace authProfiles. Navigate by url/targetUrlId and/or run raw Playwright TypeScript (page, context, expect, baseUrl), returning result plus ariaSnapshot(). Auto-closes after 3 min idle or before bw_run.",
  bw_schedule: "Create, preview, pause, resume, reschedule or delete schedules for automations.",
  bw_config: "Manage workspace target_urls, auth_profiles (list metadata or import_cdp from a local Chrome CDP port without exposing cookies), vision capability settings, and script releases (publish/rollback).",
}

const readOnlyTools = new Set(["bw_status", "bw_sdk", "bw_list", "bw_get", "bw_runs", "bw_diagnose"])

export function workspaceOperations(baseUrl: string, headers: Record<string, string>, projectId: string) {
  const base = new URL(baseUrl)
  if (!["localhost", "127.0.0.1", "[::1]"].includes(base.hostname) || !["http:", "https:"].includes(base.protocol)) {
    throw new Error("Workspace mode requires a local Runner")
  }
  const project = "/projects/" + id.parse(projectId)

  const tools = Object.entries(schema).map(([name, shape]) => {
    const { $schema, ...inputSchema } = z.toJSONSchema(shape)
    return {
      name,
      description: descriptions[name as keyof typeof schema],
      inputSchema,
      annotations: { readOnlyHint: readOnlyTools.has(name) },
    }
  })

  async function api(path: string, method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE" = "GET", body?: object) {
    const response = await fetch(baseUrl + "/api" + path, {
      redirect: "error",
      signal: AbortSignal.timeout(185_000),
      headers: { ...headers, ...(body ? { "content-type": "application/json" } : {}) },
      method,
      body: body ? JSON.stringify(body) : undefined,
    })
    const json = (await response.json()) as { data?: unknown; message?: string }
    if (!response.ok) throw new Error("Runner " + response.status + ": " + (json.message ?? "Request failed"))
    return json.data ?? json
  }

  async function call(name: string, args: unknown): Promise<Record<string, unknown>> {
    switch (name) {
      case "bw_status": {
        schema.bw_status.parse(args)
        const { ready, localOcrConfigured, visionProvider, schedulerStartedAt, schemaVersion } = (await api(
          "/ready",
        )) as Record<string, unknown>
        const overview = (await api(project + "/automations")) as AutomationOverview
        const targetUrls = (await api(project + "/target-urls")) as TargetUrl[]
        return {
          projectId,
          ready,
          localOcrConfigured,
          visionProvider,
          schedulerStartedAt,
          schemaVersion,
          mode: "workspace",
          timeZone: overview.timeZone,
          counts: {
            automations: overview.automations.length,
            attention: overview.automations.filter((a) => a.needsAttention).length,
            targetUrls: targetUrls.length,
          },
        }
      }
      case "bw_sdk": {
        schema.bw_sdk.parse(args)
        const data = (await api("/sdk/script-dts")) as { dts: string }
        return {
          dts: data.dts,
          guidelines: [
            "Use bw_playwright to inspect a live page's ariaSnapshot and test Playwright locators (optionally with authProfileId) before saving with bw_save.",
            "Prefer bw.* helpers (bw.baseUrl, bw.step, bw.params, bw.result, bw.output, bw.vision, bw.retry, bw.loop, bw.risk, bw.report) alongside Playwright page and expect.",
            "Keep scripts idempotent and use explicit assertions so bw_diagnose can classify failures.",
            "For ToB teardown in workflows, model cleanup as a regular script step with when: 'always'.",
          ],
        }
      }
      case "bw_list": {
        const { attentionOnly, offset = 0, limit = 25 } = schema.bw_list.parse(args)
        const { automations, timeZone } = (await api(project + "/automations")) as AutomationOverview
        const items = automations.filter((item) => !attentionOnly || item.needsAttention)
        return { projectId, timeZone, total: items.length, automations: items.slice(offset, offset + limit) }
      }
      case "bw_get": {
        const { id: autoId } = schema.bw_get.parse(args)
        return (await api(project + "/automations/" + autoId)) as Record<string, unknown>
      }
      case "bw_save": {
        const body = schema.bw_save.parse(args)
        return (await api(project + "/automations", "POST", body)) as Record<string, unknown>
      }
      case "bw_delete": {
        const { id: autoId } = schema.bw_delete.parse(args)
        const deleted = await api(project + "/automations/" + autoId, "DELETE")
        return { deleted: Boolean(deleted), id: autoId }
      }
      case "bw_run": {
        const { id: autoId, ...body } = schema.bw_run.parse(args)
        return (await api(project + "/automations/" + autoId + "/run", "POST", body)) as Record<string, unknown>
      }
      case "bw_runs": {
        const input = schema.bw_runs.parse(args)
        if (input.runId) {
          return (await api(project + "/unified-runs/" + input.runId)) as Record<string, unknown>
        }
        const qs = new URLSearchParams()
        if (input.automationId) qs.set("automationId", input.automationId)
        if (input.runType) qs.set("runType", input.runType)
        if (input.status) qs.set("status", input.status)
        if (input.topLevelOnly !== undefined) qs.set("topLevelOnly", String(input.topLevelOnly))
        if (input.limit !== undefined) qs.set("limit", String(input.limit))
        if (input.offset !== undefined) qs.set("offset", String(input.offset))
        const suffix = qs.toString() ? "?" + qs.toString() : ""
        const runs = await api(project + "/unified-runs" + suffix)
        return { projectId, runs }
      }
      case "bw_diagnose": {
        const { runId, includeSnapshot } = schema.bw_diagnose.parse(args)
        const qs = includeSnapshot === false ? "" : "?includeSnapshot=true"
        return (await api(project + "/diagnostics/" + runId + qs)) as Record<string, unknown>
      }
      case "bw_playwright": {
        const body = schema.bw_playwright.parse(args)
        return (await api(project + "/playwright", "POST", body)) as Record<string, unknown>
      }
      case "bw_schedule": {
        const input = schema.bw_schedule.parse(args)
        if (input.action === "create") {
          if (!input.automationId || !input.kind) {
            throw new Error("schedule create requires automationId and kind ('cron' | 'at')")
          }
          const created = await api(project + "/automations/" + input.automationId + "/schedules", "POST", {
            name: input.name,
            kind: input.kind,
            atTime: input.atTime,
            cronExpr: input.cronExpr,
            enabled: input.enabled,
          })
          return { plan: created }
        }
        if (!input.id) throw new Error("schedule " + input.action + " requires id")
        if (input.action === "delete") {
          const deleted = await api(project + "/plans/" + input.id, "DELETE")
          return { deleted: Boolean(deleted), id: input.id }
        }
        if (!input.expectedUpdatedAt) {
          throw new Error("schedule " + input.action + " requires expectedUpdatedAt")
        }
        return (await api(project + "/plans/" + input.id, "POST", {
          action: input.action,
          expectedUpdatedAt: input.expectedUpdatedAt,
          dailyAt: input.dailyAt,
        })) as Record<string, unknown>
      }
      case "bw_config": {
        const input = schema.bw_config.parse(args)
        if (input.target === "target_urls") {
          if (input.action === "list") {
            return { targetUrls: await api(project + "/target-urls") }
          }
          if (input.action === "upsert") {
            if (input.id) {
              return {
                targetUrl: await api(project + "/target-urls/" + encodeURIComponent(input.id), "PATCH", {
                  label: input.label,
                  url: input.url,
                  needsStealth: input.needsStealth,
                }),
              }
            }
            if (!input.label || !input.url) throw new Error("target_urls upsert create requires label and url")
            return {
              targetUrl: await api(project + "/target-urls", "POST", {
                label: input.label,
                url: input.url,
                needsStealth: input.needsStealth,
              }),
            }
          }
          if (input.action === "delete") {
            if (!input.id) throw new Error("target_urls delete requires id")
            await api(project + "/target-urls/" + encodeURIComponent(input.id), "DELETE")
            return { deleted: true, id: input.id }
          }
          throw new Error("Unsupported action for target_urls: " + input.action)
        }
        if (input.target === "auth_profiles") {
          if (input.action === "import_cdp") {
            if (!input.id) throw new Error("auth_profiles import_cdp requires id (authProfileId)")
            return (await api(project + "/auth-profiles/" + encodeURIComponent(input.id) + "/import-cdp", "POST", {
              targetUrlId: input.targetUrlId,
              cdpUrl: input.cdpUrl,
              domains: input.domains,
            })) as Record<string, unknown>
          }
          if (input.action !== "list") throw new Error("auth_profiles supports action='list' or 'import_cdp'")
          const profiles = (await api(project + "/auth-profiles")) as AuthProfile[]
          // Never expose cookies or storageStateJson through MCP.
          return {
            authProfiles: profiles.map((p) => ({
              id: p.id,
              name: p.name,
              description: p.description,
              usePersistentProfile: p.usePersistentProfile,
              states: (p.states ?? []).map((s) => ({
                targetUrlId: s.targetUrlId,
                hasSession: Boolean(s.storageStateJson),
                lastRefreshedAt: s.lastRefreshedAt,
                postLoginUrlAuto: s.postLoginUrlAuto,
                postLoginUrlOverride: s.postLoginUrlOverride,
              })),
            })),
          }
        }
        if (input.target === "vision") {
          if (input.action === "get") {
            return (await api("/settings/capabilities")) as Record<string, unknown>
          }
          if (input.action === "set") {
            if (!input.vision) throw new Error("vision set requires vision object")
            return (await api("/settings/capabilities", "PUT", { vision: input.vision })) as Record<string, unknown>
          }
          if (input.action === "test") {
            return (await api("/settings/vision/test", "POST", {})) as Record<string, unknown>
          }
          throw new Error("Unsupported action for vision: " + input.action)
        }
        if (input.target === "release") {
          if (!input.automationId || input.expectedRevision === undefined) {
            throw new Error("release requires automationId and expectedRevision")
          }
          const body =
            input.action === "publish"
              ? { expectedRevision: input.expectedRevision, runId: input.runId }
              : input.action === "rollback"
                ? { expectedRevision: input.expectedRevision, restore: input.restore }
                : undefined
          if (!body) throw new Error("release supports action='publish' or 'rollback'")
          return (await api(project + "/cases/" + input.automationId + "/releases", "POST", body)) as Record<
            string,
            unknown
          >
        }
        throw new Error("Unknown config target")
      }
      default:
        throw new Error("Unknown workspace tool: " + name)
    }
  }

  return { tools, call }
}
