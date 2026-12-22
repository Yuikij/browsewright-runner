import { z } from "zod"
import type { AuthProfile, AutomationOverview } from "@browsewright/shared"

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
  authProfileId: z.string().nullable().optional(),
  url: z.string().optional(),
  onFailure: z.enum(["stop", "continue"]).optional(),
  when: z.enum(["on_success", "always"]).optional(),
  continueSession: z.boolean().optional(),
  stealth: z.boolean().optional(),
})

const visionConfigSchema = z.object({
  provider: z.enum(["disabled", "tesseract", "http-ocr", "openai-compatible"]),
  tesseractBin: z.string().optional(),
  ocrUrl: z.string().optional(),
  baseUrl: z.string().optional(),
  model: z.string().optional(),
  apiKey: z.string().optional(),
})

const collectionBuiltinColumnSchema = z.enum(["task", "status", "result", "evidence", "duration"])
const collectionColumnSchema = z.object({
  key: z.string(),
  label: z.string(),
  visible: z.boolean().optional(),
})
const collectionRowInputSchema = z.object({
  id: z.string().optional(),
  taskId: z.string().nullable().optional(),
  position: z.number().int().min(0).optional(),
  cells: z.record(z.string(), z.string()).optional(),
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
      url: z.string().nullable().optional(),
      needsStealth: z.boolean().optional(),
      authProfileId: z.string().nullable().optional(),
      contract: contractSchema.optional(),
      apiEnabled: z.boolean().optional(),
      steps: z.array(stepSchema).min(1).optional(),
      executionMode: taskModeSchema.optional(),
      artifactPolicy: z.enum(["always", "on_failure", "none"]).optional(),
    })
    .strict(),
  bw_delete: z.object({ id }).strict(),
  bw_run: z
    .object({
      id,
      params: z.record(z.string(), z.unknown()).optional(),
      url: z.string().optional(),
      authProfileId: z.string().nullable().optional(),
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
  bw_shell: z.object({
    command: z.string().min(1),
    host: z.string().min(1).optional(),
    cwd: z.string().min(1).optional(),
    timeoutMs: z.number().int().min(1).max(90_000).optional(),
  }).strict(),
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
      target: z.enum(["auth_profiles", "vision", "release", "ssh_hosts"]),
      action: z.enum(["list", "upsert", "delete", "get", "set", "test", "publish", "rollback", "import_cdp"]),
      id: z.string().optional(),
      name: z.string().optional(),
      description: z.string().optional(),
      url: z.string().optional(),
      needsStealth: z.boolean().optional(),
      usePersistentProfile: z.boolean().optional(),
      sourceCaseId: z.string().optional(),
      validationScript: z.string().nullable().optional(),
      vision: visionConfigSchema.optional(),
      sshHost: z.object({
        name: z.string().min(1),
        host: z.string().min(1),
        port: z.number().int().min(1).max(65535).default(22),
        username: z.string().min(1),
        password: z.string().min(1).describe("One-time SSH password; not persisted by Runner."),
      }).strict().optional(),
      automationId: id.optional(),
      expectedRevision: z.number().int().nonnegative().optional(),
      runId: id.optional(),
      restore: z.number().int().positive().optional(),
      cdpUrl: z.string().optional(),
      domains: z.array(z.string().min(1)).optional(),
      postLoginUrl: z.string().optional(),
    })
    .strict(),
  bw_collection: z
    .object({
      action: z.enum(["list", "get", "save", "delete", "upsert_rows", "delete_row", "reorder", "run", "stop"]),
      id: id.optional(),
      name: z.string().min(1).max(200).optional(),
      description: z.string().max(2000).optional(),
      columns: z.array(collectionColumnSchema).optional(),
      hiddenBuiltins: z.array(collectionBuiltinColumnSchema).optional(),
      rows: z.array(collectionRowInputSchema).optional(),
      replaceAll: z.boolean().optional(),
      rowId: id.optional(),
      rowIds: z.array(id).optional(),
      mode: z.enum(["all", "failed"]).optional(),
      wait: z.boolean().optional(),
      timeoutSec: z.number().int().min(1).max(600).optional(),
    })
    .strict(),
  bw_link: z
    .object({
      action: z.enum(["create", "get"]),
      taskId: id.optional(),
      label: z.string().max(200).optional(),
      id: id.optional(),
    })
    .strict(),
}

const descriptions: Record<keyof typeof schema, string> = {
  bw_status: "Check Runner readiness, visionProvider, shellEnabled, schemaVersion, and workspace counts.",
  bw_sdk: "Get the concise TypeScript SDK declaration (page, expect, bw.*) and authoring guidelines.",
  bw_list: "List automations, latest run IDs and schedules for this workspace.",
  bw_get: "Get full automation details including script code, workflow steps, contract, schedules and releases.",
  bw_save: "Create or update a script or workflow automation. Use kind='script' with code, or kind='workflow' with steps (set when='always' for teardown).",
  bw_delete: "Delete a script or workflow automation by ID.",
  bw_run: "Execute an automation (defaults to wait=true). Returns status, apiResult, runtimeOutputs, artifacts, and failure diagnosis when failed.",
  bw_runs: "List recent unified runs (step/workflow) or inspect a single run with its child steps by passing runId.",
  bw_diagnose: "Read structured failure diagnosis for a run or workflow run (reason, httpStatus, next action, evidence types, and optional failure ariaSnapshot).",
  bw_playwright: "Thin ephemeral Playwright probe reusing workspace authProfiles. Navigate by url (or authProfile's url) and/or run raw Playwright TypeScript (page, context, expect, baseUrl), returning result plus ariaSnapshot(). Auto-closes after 3 min idle or before bw_run.",
  bw_shell: "Run a one-off command on the Runner or via SSH (host is a configured connection name or OpenSSH destination/alias). Returns exitCode, stdout, stderr and duration. Requires Shell enabled on the Runner. Use bw.shell in saved scripts for replay.",
  bw_schedule: "Create, preview, pause, resume, reschedule or delete schedules for automations.",
  bw_config: "Manage workspace auth_profiles, vision capability settings, and script releases. For target='ssh_hosts', use action='list' to discover connections or action='upsert' with sshHost {name, host, port?, username, password} to install a Runner SSH key and verify key-based login. The password is not persisted.",
  bw_collection: "Manage task collections (table views where 1 row = 1 optional Task with collection-owned custom string columns and live built-in execution columns). External Agents can sync Excel/sheets via list/get/save/delete/upsert_rows/delete_row/reorder/run/stop.",
  bw_link: "Create or inspect unique per-instance runnable share links (/r/lnk_...). Each create returns a brand-new URL; opening it the first time auto-runs the task once and permanently locks that run's result/video to the link (ideal for filling Excel test sheets). Use action='get' with id to inspect its bound run status.",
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
        const { ready, localOcrConfigured, visionProvider, shellEnabled, schedulerStartedAt, schemaVersion } = (await api(
          "/ready",
        )) as Record<string, unknown>
        const overview = (await api(project + "/automations")) as AutomationOverview
        const authProfiles = (await api(project + "/auth-profiles")) as AuthProfile[]
        const collections = (await api(project + "/collections")) as unknown[]
        return {
          projectId,
          ready,
          localOcrConfigured,
          visionProvider,
          shellEnabled,
          schedulerStartedAt,
          schemaVersion,
          mode: "workspace",
          timeZone: overview.timeZone,
          counts: {
            automations: overview.automations.length,
            attention: overview.automations.filter((a) => a.needsAttention).length,
            authProfiles: authProfiles.length,
            collections: collections.length,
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
            "Use bw_config(target: 'ssh_hosts', action: 'list') to find SSH connections, or action: 'upsert' with sshHost and a one-time password to initialize one. Use bw_shell to inspect services, connectivity and logs. Save repeatable checks with bw.shell in a script (url: 'about:blank', authProfileId: null for shell-only steps), assert exitCode and/or stdout explicitly, and use when: 'always' for diagnostic/cleanup steps.",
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
      case "bw_shell": {
        const body = schema.bw_shell.parse(args)
        return (await api(project + "/shell", "POST", body)) as Record<string, unknown>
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
        if (input.target === "ssh_hosts") {
          if (input.action === "list") return (await api("/settings/ssh-hosts")) as Record<string, unknown>
          if (input.action === "upsert" && input.sshHost) {
            return (await api("/settings/ssh-hosts", "POST", input.sshHost)) as Record<string, unknown>
          }
          throw new Error("ssh_hosts supports action='list' or action='upsert' with sshHost")
        }
        if (input.target === "auth_profiles") {
          if (input.action === "upsert") {
            if (!input.id && !input.name) throw new Error("auth_profiles upsert create requires name")
            return {
              authProfile: await api(project + "/auth-profiles", "POST", {
                id: input.id,
                name: input.name,
                description: input.description,
                url: input.url,
                needsStealth: input.needsStealth,
                usePersistentProfile: input.usePersistentProfile,
                sourceCaseId: input.sourceCaseId,
                validationScript: input.validationScript,
              }),
            }
          }
          if (input.action === "delete") {
            if (!input.id) throw new Error("auth_profiles delete requires id")
            await api(project + "/auth-profiles/" + encodeURIComponent(input.id), "DELETE")
            return { deleted: true, id: input.id }
          }
          if (input.action === "import_cdp") {
            if (!input.id) throw new Error("auth_profiles import_cdp requires id (authProfileId)")
            return (await api(project + "/auth-profiles/" + encodeURIComponent(input.id) + "/import-cdp", "POST", {
              cdpUrl: input.cdpUrl,
              domains: input.domains,
              url: input.url,
              postLoginUrl: input.postLoginUrl,
            })) as Record<string, unknown>
          }
          if (input.action !== "list") {
            throw new Error("auth_profiles supports action='list', 'upsert', 'delete', or 'import_cdp'")
          }
          const profiles = (await api(project + "/auth-profiles")) as AuthProfile[]
          // Never expose cookies or storageStateJson through MCP.
          return {
            authProfiles: profiles.map((p) => ({
              id: p.id,
              name: p.name,
              description: p.description,
              url: p.url,
              needsStealth: Boolean(p.needsStealth),
              sourceCaseId: p.sourceCaseId,
              usePersistentProfile: p.usePersistentProfile,
              hasSession: Boolean(p.storageStateJson),
              lastRefreshedAt: p.lastRefreshedAt,
              postLoginUrlAuto: p.postLoginUrlAuto,
              postLoginUrlOverride: p.postLoginUrlOverride,
              postLoginUrl: p.postLoginUrl,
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
      case "bw_collection": {
        const input = schema.bw_collection.parse(args)
        const baseCollections = project + "/collections"
        if (input.action === "list") {
          return { projectId, collections: await api(baseCollections) }
        }
        if (input.action === "save") {
          if (!input.name) throw new Error("collection save requires name")
          return (await api(baseCollections, "POST", {
            id: input.id,
            name: input.name,
            description: input.description,
            columns: input.columns,
            hiddenBuiltins: input.hiddenBuiltins,
          })) as Record<string, unknown>
        }
        if (!input.id) throw new Error(`collection ${input.action} requires id`)
        const itemPath = baseCollections + "/" + encodeURIComponent(input.id)
        if (input.action === "get") {
          return (await api(itemPath)) as Record<string, unknown>
        }
        if (input.action === "delete") {
          await api(itemPath, "DELETE")
          return { deleted: true, id: input.id }
        }
        if (input.action === "upsert_rows") {
          if (!input.rows) throw new Error("collection upsert_rows requires rows")
          return (await api(itemPath + "/rows", "POST", {
            rows: input.rows,
            replaceAll: input.replaceAll,
          })) as Record<string, unknown>
        }
        if (input.action === "delete_row") {
          if (!input.rowId) throw new Error("collection delete_row requires rowId")
          return (await api(itemPath + "/rows/" + encodeURIComponent(input.rowId), "DELETE")) as Record<string, unknown>
        }
        if (input.action === "reorder") {
          if (!input.rowIds) throw new Error("collection reorder requires rowIds")
          return (await api(itemPath + "/reorder", "POST", { rowIds: input.rowIds })) as Record<string, unknown>
        }
        if (input.action === "run") {
          return (await api(itemPath + "/run", "POST", {
            mode: input.mode,
            rowIds: input.rowIds,
            wait: input.wait ?? true,
            timeoutSec: input.timeoutSec,
          })) as Record<string, unknown>
        }
        if (input.action === "stop") {
          return (await api(itemPath + "/stop", "POST", {})) as Record<string, unknown>
        }
        throw new Error("Unsupported collection action")
      }
      case "bw_link": {
        const input = schema.bw_link.parse(args)
        if (input.action === "create") {
          if (!input.taskId) throw new Error("bw_link create requires taskId")
          return (await api(project + "/tasks/" + encodeURIComponent(input.taskId) + "/links", "POST", {
            label: input.label,
          })) as Record<string, unknown>
        }
        if (!input.id) throw new Error("bw_link get requires id (lnk_...)")
        return (await api(project + "/task-links/" + encodeURIComponent(input.id))) as Record<string, unknown>
      }
      default:
        throw new Error("Unknown workspace tool: " + name)
    }
  }

  return { tools, call }
}
