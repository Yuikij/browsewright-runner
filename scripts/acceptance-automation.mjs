// Runs only against a child Runner with its own temporary database and local fixture.
import assert from "node:assert/strict"
import { spawn, execFileSync } from "node:child_process"
import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { once } from "node:events"
import { join } from "node:path"
import { createServer } from "node:net"
import { setTimeout as delay } from "node:timers/promises"
import { createRequire } from "node:module"
import { DatabaseSync } from "node:sqlite"
const require = createRequire(new URL("../apps/server/package.json", import.meta.url))
const { Client } = require("@modelcontextprotocol/sdk/client/index.js")
const { StdioClientTransport } = require("@modelcontextprotocol/sdk/client/stdio.js")
const { StreamableHTTPClientTransport } = require("@modelcontextprotocol/sdk/client/streamableHttp.js")

const probe = createServer().listen(0, "127.0.0.1")
await once(probe, "listening")
const port = probe.address().port
await new Promise((resolve) => probe.close(resolve))
const dir = await mkdtemp(join(tmpdir(), "bw-accept-"))
const base = "http://127.0.0.1:" + port
const env = {
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  PORT: String(port),
  NODE_ENV: "production",
  DATA_DIR: dir,
  APP_ORIGIN: base,
  BROWSEWRIGHT_BASE_URL: base,
  HEADLESS: "true",
}
if (process.env.BROWSEWRIGHT_TESSERACT_BIN) env.BROWSEWRIGHT_TESSERACT_BIN = process.env.BROWSEWRIGHT_TESSERACT_BIN
const clients = []
let server
async function start() {
  server = spawn(process.execPath, ["apps/server/dist/index.js"], { env, stdio: ["ignore", "ignore", "inherit"] })
  for (let i = 0; i < 100; i++) {
    if (server.exitCode !== null) throw Error("Local Runner failed to start")
    const ready = await fetch(base + "/api/ready")
      .then((r) => r.json())
      .catch(() => null)
    if (ready?.ready) return
    await delay(100)
  }
  throw Error("Readiness timeout")
}
async function stop() {
  if (server && server.exitCode === null && !server.signalCode) {
    const done = once(server, "exit")
    server.kill()
    await done
  }
}
async function api(path, body, status = 200) {
  const res = await fetch(
    base + "/api/" + path,
    body
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      : {},
  )
  const json = await res.json()
  assert.equal(res.status, status, JSON.stringify(json).slice(0, 600))
  return json.data ?? json
}
async function connect(...args) {
  const client = new Client({ name: "acceptance", version: "1" })
  await client.connect(
    new StdioClientTransport({ command: process.execPath, args: ["apps/server/dist/mcp/index.js", ...args], env }),
  )
  clients.push(client)
  return client
}
const call = async (client, name, args = {}) => {
  const result = await client.callTool({ name, arguments: args })
  assert(!result.isError, JSON.stringify(result.content))
  return result.structuredContent
}
try {
  const legacy = !!env.BROWSEWRIGHT_TESSERACT_BIN
  if (legacy) await writeFile(join(dir, "autovis.db"), "legacy sample")
  await start()
  assert.equal((await api("auth/session")).legacyDatabasePresent, legacy)
  if (legacy) assert.equal(await readFile(join(dir, "autovis.db"), "utf8"), "legacy sample")
  const { testWorkspace } = await import("./acceptance-workspace.mjs")
  const { projectId, caseId, taskId } = await testWorkspace(base, legacy)
  execFileSync(process.execPath, ["scripts/acceptance-smoke.mjs", "--base", base], { env })
  console.log("PASS existing read-only smoke checks")
  await api("examples/orders", { lang: "en" }, 409)
  const biz = await connect()
  assert.deepEqual(
    (await biz.listTools()).tools.map((t) => t.name),
    ["demo_orders"],
  )
  const onceOnly = (params = {}) =>
    fetch(base + "/api/test-cases/" + caseId + "/invoke", {
      method: "POST",
      headers: { "content-type": "application/json", "idempotency-key": "orders-day-1" },
      body: JSON.stringify({ params }),
    })
  const result = await (await onceOnly()).json()
  assert.equal((await (await onceOnly()).json()).runId, result.runId)
  assert.equal((await onceOnly({ other: true })).status, 409)
  console.log("PASS repeated HTTP requests return the same run and reject mismatched input")
  assert.deepEqual(result.result, { count: 3, total: 60 })
  const cards = (await api("outbox")).filter((card) => card.runId === result.runId)
  assert.equal(cards.length, 2)
  assert.deepEqual(await api("outbox?projectId=other"), [])
  assert.equal((await api("outbox?projectId=" + projectId)).length, 4)
  const csv = cards.find((c) => c.category === "CSV")
  assert.equal(await (await fetch(base + csv.reportUrl)).text(), "order,amount\r\nA01,12\r\nA02,18\r\nA03,30")
  const html = cards.find((c) => c.category === "HTML")
  assert.match(await (await fetch(base + html.reportUrl)).text(), /Total 60/)
  console.log("PASS API and two separately addressable outputs")
  await stop()
  const db = new DatabaseSync(join(dir, "browsewright.db"))
  db.exec(
    "DROP TABLE case_releases; DROP TABLE agent_grants; DROP TABLE agent_proposals; DROP TABLE ops_events; DROP TABLE plan_fires; DROP TABLE run_checks; ALTER TABLE runs DROP COLUMN api_result; DELETE FROM schema_migrations WHERE version>=12; PRAGMA user_version=11",
  )
  db.close()
  await start()
  assert.equal((await api("outbox")).length, 4)
  assert.deepEqual(await call(biz, "demo_orders"), { count: 3, total: 60 })
  const runId = (await api("outbox"))[0].runId
  await stop()
  await start()
  assert.deepEqual((await api("runs/" + runId)).apiResult, { count: 3, total: 60 })
  console.log("PASS v11 migration, stdio MCP business invocation and result after restart")
  const inspect = await connect("--inspect", projectId)
  const ops = await connect("--operate", projectId)
  assert(!(await inspect.listTools()).tools.some((t) => t.name === "bw_schedule"))
  assert((await inspect.callTool({ name: "bw_schedule", arguments: {} })).isError)
  const statusInfo = await call(inspect, "bw_status")
  assert(statusInfo.ready)
  assert.equal(statusInfo.visionProvider, "disabled")
  const capsDefault = await api("settings/capabilities")
  assert.equal(capsDefault.vision.provider, "disabled")
  const putCaps = async (vision) => {
    const res = await fetch(base + "/api/settings/capabilities", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ vision }),
    })
    assert.equal(res.status, 200)
    return (await res.json()).data
  }
  const capsSaved = await putCaps({
    provider: "openai-compatible",
    baseUrl: "http://127.0.0.1:11434/v1",
    model: "qwen2.5vl:3b",
    apiKey: "sk-test-secret-123",
  })
  assert.equal(capsSaved.vision.provider, "openai-compatible")
  assert.equal(capsSaved.vision.apiKeyConfigured, true)
  assert.equal(capsSaved.vision.apiKey, undefined)
  assert(!JSON.stringify(capsSaved).includes("sk-test-secret-123"))
  assert.equal((await api("ready")).visionProvider, "openai-compatible")
  assert.equal((await call(inspect, "bw_status")).visionProvider, "openai-compatible")
  // Verify local HTTP OCR provider end-to-end with a mock server
  const http = await import("node:http")
  const mockOcr = http.createServer((req, res) => {
    if (req.method === "GET" && req.url === "/health") {
      res.writeHead(200, { "content-type": "application/json" })
      res.end(JSON.stringify({ ok: true, engine: "mock-ppocr" }))
      return
    }
    if (req.method === "POST" && req.url === "/ocr") {
      let body = ""
      req.on("data", (c) => { body += c })
      req.on("end", () => {
        res.writeHead(200, { "content-type": "application/json" })
        res.end(JSON.stringify({ text: "128", score: 0.99, engine: "mock-ppocr" }))
      })
      return
    }
    res.writeHead(404)
    res.end()
  })
  await new Promise((resolve) => mockOcr.listen(0, "127.0.0.1", resolve))
  const mockOcrPort = mockOcr.address().port
  const mockOcrUrl = `http://127.0.0.1:${mockOcrPort}`
  try {
    const httpOcrSaved = await putCaps({ provider: "http-ocr", ocrUrl: mockOcrUrl })
    assert.equal(httpOcrSaved.vision.provider, "http-ocr")
    assert.equal(httpOcrSaved.vision.ocrUrl, mockOcrUrl)
    const readyHttpOcr = await api("ready")
    assert.equal(readyHttpOcr.visionProvider, "http-ocr")
    assert.equal(readyHttpOcr.localOcrConfigured, true)
    const testRes = await api("settings/vision/test", {})
    assert.equal(testRes.ok, true)
    assert.equal(testRes.provider, "http-ocr")
    const { createLocalOcr } = await import("../packages/runner/dist/local-ocr.js")
    const fakePng = Buffer.alloc(24)
    fakePng.writeUInt32BE(100, 16)
    fakePng.writeUInt32BE(40, 20)
    const fakePage = {
      locator: () => ({
        waitFor: async () => undefined,
        boundingBox: async () => ({ x: 0, y: 0, width: 100, height: 40 }),
        screenshot: async () => fakePng,
      }),
    }
    const ocrResult = await createLocalOcr(fakePage, undefined, { kind: "http-ocr", url: mockOcrUrl })({
      selector: "#captcha",
      format: "integer",
    })
    assert.equal(ocrResult.value, 128)
    assert.equal(ocrResult.source, "mock-ppocr")
    assert.equal(ocrResult.score, 0.99)
    console.log("PASS local HTTP OCR provider settings, /ready, /test, and createLocalOcr")
  } finally {
    await new Promise((resolve) => mockOcr.close(resolve))
  }
  await putCaps({ provider: "disabled", apiKey: "" })
  assert.equal((await call(inspect, "bw_status")).visionProvider, "disabled")
  console.log("PASS capabilities settings persist, redact apiKey, and surface visionProvider in ready/bw_status")
  // Verify when: "always" teardown runs even when a preceding step fails with onFailure: "stop"
  const mkCase = async (code, scriptCode) => {
    const tc = await api("projects/" + projectId + "/test-cases", {
      caseCode: code,
      purpose: code,
      steps: ["run"],
      expectedResult: "ok",
      testType: "smoke",
    })
    await api("test-cases/" + tc.id + "/scripts", { code: scriptCode })
    return tc
  }
  const failCase = await mkCase("TD_FAIL", "throw new Error('boom-main')")
  const skipCase = await mkCase("TD_SKIP", "result.setAll({ skipped: false })")
  const cleanCase = await mkCase("TD_CLEAN", "result.setAll({ cleaned: true })")
  const tdTask = await api("tasks", {
    projectId,
    name: "Teardown Check",
    items: [
      { caseId: failCase.id, onFailure: "stop" },
      { caseId: skipCase.id, when: "on_success" },
      { caseId: cleanCase.id, when: "always" },
    ],
  })
  const { taskRun: tdStart } = await api("tasks/" + tdTask.id + "/run", {})
  let tdDone
  for (let i = 0; i < 100; i++) {
    tdDone = (await api("tasks/" + tdTask.id + "/runs")).find((t) => t.id === tdStart.id)
    if (["passed", "failed", "cancelled", "interrupted"].includes(tdDone?.status)) break
    await delay(150)
  }
  assert.equal(tdDone.status, "failed")
  assert.equal(tdDone.failedCount, 1)
  assert.equal(tdDone.skippedCount, 1)
  assert.equal(tdDone.passedCount, 1)
  assert.equal(tdDone.runIds.length, 2)
  assert.equal((await api("runs/" + tdDone.runIds[0])).testCaseId, failCase.id)
  assert.equal((await api("runs/" + tdDone.runIds[1])).testCaseId, cleanCase.id)
  assert.equal((await api("runs/" + tdDone.runIds[1])).status, "passed")
  await fetch(base + "/api/tasks/" + tdTask.id, { method: "DELETE" })
  for (const tc of [failCase, skipCase, cleanCase]) {
    await fetch(base + "/api/test-cases/" + tc.id, { method: "DELETE" })
  }
  console.log("PASS when='always' teardown step executes after fail-fast stop while keeping taskRun failed")
  // Verify unified runs table has no task_runs sibling and stores both step & workflow rows.
  {
    const checkDb = new DatabaseSync(join(dir, "browsewright.db"), { readOnly: true })
    const tbls = checkDb.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name)
    assert(!tbls.includes("task_runs"), "task_runs table must be gone in v15")
    assert(checkDb.prepare("SELECT COUNT(*) AS c FROM runs WHERE run_type='step'").get().c > 0)
    assert(checkDb.prepare("SELECT COUNT(*) AS c FROM runs WHERE run_type='workflow'").get().c >= 1)
    checkDb.close()
  }
  // Verify 1-connection full-loop MCP (--project) + bw.* SDK + unified Automation API.
  const wsClient = await connect("--project", projectId)
  const wsToolNames = (await wsClient.listTools()).tools.map((t) => t.name)
  for (const expected of [
    "bw_status",
    "bw_sdk",
    "bw_list",
    "bw_get",
    "bw_save",
    "bw_delete",
    "bw_run",
    "bw_runs",
    "bw_diagnose",
    "bw_playwright",
    "bw_schedule",
    "bw_config",
    "demo_orders",
  ]) {
    assert(wsToolNames.includes(expected), "Missing tool on --project MCP: " + expected)
  }
  const sdk = await call(wsClient, "bw_sdk")
  assert(sdk.dts.includes("declare const bw:") && sdk.dts.includes("step<T>") && sdk.dts.includes("vision:"))
  const urlA = base + "/demo/orders.html?env=a"
  const urlB = base + "/demo/orders.html?env=b"
  const envA = (await call(wsClient, "bw_config", {
    target: "auth_profiles",
    action: "upsert",
    name: "env_a",
    url: urlA,
  })).authProfile
  const envB = (await call(wsClient, "bw_config", {
    target: "auth_profiles",
    action: "upsert",
    name: "env_b",
    url: urlB,
  })).authProfile
  await api("auth-profiles/" + envA.id + "/import", {
    projectId,
    storageStateJson: JSON.stringify({
      cookies: [{ name: "env", value: "a", domain: "127.0.0.1", path: "/" }],
      origins: [],
    }),
  })
  await api("auth-profiles/" + envB.id + "/import", {
    projectId,
    storageStateJson: JSON.stringify({
      cookies: [{ name: "env", value: "b", domain: "127.0.0.1", path: "/" }],
      origins: [],
    }),
  })
  const probeOpen = await call(wsClient, "bw_playwright", { url: base + "/demo/orders.html" })
  assert.equal(probeOpen.ok, true)
  assert.equal(probeOpen.active, true)
  assert(
    typeof probeOpen.snapshot === "string" &&
      probeOpen.snapshot.includes("Orders") &&
      probeOpen.snapshot.includes("Load orders"),
    "bw_playwright snapshot should include demo orders page",
  )
  const probeEval = await call(wsClient, "bw_playwright", {
    code: "await page.getByRole('button').click(); return await page.locator('tbody tr').count()",
  })
  assert.equal(probeEval.ok, true)
  assert.equal(probeEval.result, 3)
  assert(
    typeof probeEval.snapshot === "string" && probeEval.snapshot.includes("A01") && probeEval.snapshot.includes("A03"),
    "bw_playwright post-click snapshot should reveal order rows",
  )
  const probeClose = await call(wsClient, "bw_playwright", { close: true })
  assert.equal(probeClose.ok, true)
  assert.equal(probeClose.closed, true)
  console.log("PASS bw_playwright thin bridge open/snapshot, session reuse, raw code eval, and close")
  const authMeta = await call(wsClient, "bw_config", { target: "auth_profiles", action: "list" })
  assert(!JSON.stringify(authMeta).includes("storageStateJson"))
  assert(authMeta.authProfiles.length >= 2)
  // Verify per-step authProfileId override automatically switches bw.baseUrl
  const envCase = await call(wsClient, "bw_save", {
    kind: "script",
    name: "env_switch_echo",
    authProfileId: envA.id,
    code: `bw.result.setAll({ baseUrl: bw.baseUrl })`,
  })
  const envWorkflow = await call(wsClient, "bw_save", {
    kind: "workflow",
    name: "env_switch_wf",
    steps: [
      { caseId: envCase.id },
      { caseId: envCase.id, authProfileId: envB.id },
    ],
  })
  const envWfRun = await call(wsClient, "bw_run", { id: envWorkflow.id, wait: true, timeoutSec: 90 })
  assert.equal(envWfRun.status, "passed")
  assert.equal(envWfRun.passedCount, 2)
  const envRun1 = await api("runs/" + envWfRun.childRunIds[0])
  const envRun2 = await api("runs/" + envWfRun.childRunIds[1])
  assert.equal(envRun1.apiResult.baseUrl, urlA)
  assert.equal(envRun2.apiResult.baseUrl, urlB)
  await call(wsClient, "bw_delete", { id: envWorkflow.id })
  await call(wsClient, "bw_delete", { id: envCase.id })
  await call(wsClient, "bw_config", { target: "auth_profiles", action: "delete", id: envA.id })
  await call(wsClient, "bw_config", { target: "auth_profiles", action: "delete", id: envB.id })
  console.log("PASS 1:1 authProfile CRUD and workflow per-step authProfileId override auto-switches bw.baseUrl")
  const visGet = await call(wsClient, "bw_config", { target: "vision", action: "get" })
  assert.equal(visGet.vision.provider, "disabled")
  const savedAuto = await call(wsClient, "bw_save", {
    kind: "script",
    name: "bw_sdk_echo",
    description: "Stage 2 bw.* SDK test",
    code: `await bw.step("compute", async () => {
  const n = bw.params.get("n")
  const doubled = Number(n) * 2
  bw.result.setAll({ doubled, hasBaseUrl: Boolean(bw.baseUrl) })
  await bw.output("doubled", doubled)
})`,
    contract: {
      params: [{ name: "n", type: "number", required: true }],
      response: [
        { name: "doubled", type: "number", required: true },
        { name: "hasBaseUrl", type: "boolean", required: true },
      ],
    },
    apiEnabled: true,
  })
  assert.equal(savedAuto.kind, "script")
  const runAuto = await call(wsClient, "bw_run", { id: savedAuto.id, params: { n: 7 }, wait: true })
  assert.equal(runAuto.status, "passed")
  assert.deepEqual(runAuto.apiResult, { doubled: 14, hasBaseUrl: true })
  const runDetail = await call(wsClient, "bw_runs", { runId: runAuto.runId })
  assert.equal(runDetail.run.runType, "step")
  assert.equal(runDetail.run.status, "passed")
  const createdPlan = (await call(wsClient, "bw_schedule", {
    action: "create",
    automationId: savedAuto.id,
    kind: "cron",
    cronExpr: "0 9 * * *",
    enabled: true,
  })).plan
  const pausedPlan = (await call(wsClient, "bw_schedule", {
    action: "pause",
    id: createdPlan.id,
    expectedUpdatedAt: createdPlan.updatedAt,
  })).plan
  assert.equal(pausedPlan.enabled, false)
  await call(wsClient, "bw_schedule", { action: "delete", id: createdPlan.id })
  const publishedRel = await call(wsClient, "bw_config", {
    target: "release",
    action: "publish",
    automationId: savedAuto.id,
    expectedRevision: 0,
    runId: runAuto.runId,
  })
  assert.equal(publishedRel.revision, 1)
  assert.deepEqual(await call(wsClient, "demo_orders"), { count: 3, total: 60 })
  // Clean up temporary automation, its wrapper task, and temp targetUrl before bw_list total === 1 check.
  const allTasks = await api("projects/" + projectId + "/tasks")
  for (const t of allTasks) {
    if (t.items.length === 1 && t.items[0].caseId === savedAuto.id) {
      await fetch(base + "/api/tasks/" + t.id, { method: "DELETE" })
    }
  }
  await call(wsClient, "bw_delete", { id: savedAuto.id })
  const createdCol = await call(wsClient, "bw_collection", {
    action: "save",
    name: "核心回归集合",
    description: "Task collection acceptance",
    columns: [
      { key: "编号", label: "编号" },
      { key: "步骤", label: "步骤" },
      { key: "预期结果", label: "预期结果" },
    ],
  })
  assert.equal(createdCol.columns.length, 3)
  const withRows = await call(wsClient, "bw_collection", {
    action: "upsert_rows",
    id: createdCol.id,
    rows: [
      {
        taskId,
        cells: { 编号: "TC-001", 步骤: "1. 打开页面\n2. 校验订单", 预期结果: "共3条", 优先级: "P0" },
      },
      {
        taskId: null,
        cells: { 编号: "TC-002", 步骤: "待编写", 预期结果: "待定" },
      },
    ],
  })
  assert.equal(withRows.rows.length, 2)
  assert(withRows.columns.some((c) => c.key === "优先级"), "extra cell key should auto-register as column")
  const colRun = await call(wsClient, "bw_collection", {
    action: "run",
    id: createdCol.id,
    mode: "all",
    wait: true,
  })
  assert.equal(colRun.triggered.length, 1)
  assert.equal(colRun.triggered[0].status, "passed")
  assert.equal(colRun.skipped.length, 1)
  assert.equal(colRun.skipped[0].reason, "no_task")
  const colAfter = await call(wsClient, "bw_collection", { action: "get", id: createdCol.id })
  assert.equal(colAfter.rows[0].latest.status, "passed")
  assert.equal(colAfter.rows[0].latest.taskRunId, colRun.triggered[0].taskRunId)
  assert.equal(colAfter.rows[1].latest, null)
  const colDeleted = await call(wsClient, "bw_collection", { action: "delete", id: createdCol.id })
  assert.equal(colDeleted.deleted, true)
  const colListAfter = await call(wsClient, "bw_collection", { action: "list" })
  assert(!colListAfter.collections.some((c) => c.id === createdCol.id))
  console.log("PASS bw_collection CRUD, auto-column, sequential run, live latest hydration and delete")
  const noMediaWf = await call(wsClient, "bw_save", {
    kind: "workflow",
    name: "no_media_policy_check",
    steps: [{ caseId }],
    artifactPolicy: "none",
  })
  assert.equal(noMediaWf.artifactPolicy, "none")
  const noMediaRun = await call(wsClient, "bw_run", { id: noMediaWf.id, wait: true })
  assert.equal(noMediaRun.status, "passed")
  const noMediaChild = await api("runs/" + noMediaRun.childRunIds[0])
  assert(
    !noMediaChild.artifacts.some((a) => a.kind === "video" || a.kind === "trace"),
    "artifactPolicy='none' should skip saving video and trace artifacts",
  )
  await call(wsClient, "bw_delete", { id: noMediaWf.id })
  console.log("PASS artifactPolicy='none' skips video and trace artifacts")
  const shareWf = await call(wsClient, "bw_save", {
    kind: "workflow",
    name: "standalone_share_check",
    steps: [{ caseId }],
    artifactPolicy: "none",
  })
  assert(
    typeof shareWf.shareUrl === "string" && shareWf.shareUrl.endsWith("/t/" + shareWf.id),
    "workflow AutomationDetail should include shareUrl ending with /t/:id",
  )
  const runnerRequire = createRequire(new URL("../packages/runner/package.json", import.meta.url))
  const { chromium } = runnerRequire("playwright")
  const shareBrowser = await chromium.launch()
  try {
    const sharePage = await shareBrowser.newPage({ locale: "zh-CN", viewport: { width: 1280, height: 800 } })
    await sharePage.goto(shareWf.shareUrl)
    await sharePage.getByRole("heading", { name: "standalone_share_check" }).waitFor({ timeout: 15000 })
    assert.equal(await sharePage.locator("nav").count(), 0, "standalone view should not render workspace sidebar nav")
    await sharePage.getByText("成功", { exact: true }).first().waitFor({ timeout: 30000 })
    const firstRuns = await api("tasks/" + shareWf.id + "/runs")
    assert.equal(firstRuns.length, 1, "opening never-run /t/:taskId should auto-run exactly once")
    await sharePage.reload()
    await sharePage.getByRole("heading", { name: "standalone_share_check" }).waitFor({ timeout: 15000 })
    await sharePage.getByText("成功", { exact: true }).first().waitFor({ timeout: 10000 })
    await delay(1200)
    const secondRuns = await api("tasks/" + shareWf.id + "/runs")
    assert.equal(secondRuns.length, 1, "reloading already-run /t/:taskId must NOT auto-run again")

    // Unique per-instance /r/lnk_... links via bw_link
    const link1 = await call(wsClient, "bw_link", { action: "create", taskId: shareWf.id, label: "v2.3" })
    const link2 = await call(wsClient, "bw_link", { action: "create", taskId: shareWf.id, label: "v2.4" })
    assert.notEqual(link1.id, link2.id, "each bw_link create must mint a unique link id")
    assert.notEqual(link1.shareUrl, link2.shareUrl, "each bw_link create must mint a unique shareUrl")
    assert(link1.shareUrl.includes("/r/" + link1.id))
    assert.equal(link1.taskRunId, null)

    // First open of link1 auto-runs and permanently binds run #2
    await sharePage.goto(link1.shareUrl)
    await sharePage.getByRole("heading", { name: "standalone_share_check" }).waitFor({ timeout: 15000 })
    await sharePage.getByText("v2.3", { exact: true }).waitFor({ timeout: 10000 })
    await sharePage.getByText("成功", { exact: true }).first().waitFor({ timeout: 30000 })
    const afterLink1Runs = await api("tasks/" + shareWf.id + "/runs")
    assert.equal(afterLink1Runs.length, 2, "opening fresh link1 should trigger a new run")
    const link1After = await call(wsClient, "bw_link", { action: "get", id: link1.id })
    assert(link1After.link.taskRunId, "link1 must be bound to its taskRunId")

    // Reloading link1 must NOT trigger another run
    await sharePage.reload()
    await sharePage.getByText("成功", { exact: true }).first().waitFor({ timeout: 10000 })
    await delay(1000)
    assert.equal((await api("tasks/" + shareWf.id + "/runs")).length, 2, "reloading link1 must NOT re-run")

    // Opening link2 triggers a separate independent run #3 without affecting link1
    await sharePage.goto(link2.shareUrl)
    await sharePage.getByText("v2.4", { exact: true }).waitFor({ timeout: 10000 })
    await sharePage.getByText("成功", { exact: true }).first().waitFor({ timeout: 30000 })
    const afterLink2Runs = await api("tasks/" + shareWf.id + "/runs")
    assert.equal(afterLink2Runs.length, 3, "opening fresh link2 should trigger an independent run")
    const link1Check = await call(wsClient, "bw_link", { action: "get", id: link1.id })
    const link2Check = await call(wsClient, "bw_link", { action: "get", id: link2.id })
    assert.equal(link1Check.link.taskRunId, link1After.link.taskRunId, "link1 binding must stay immutable")
    assert.notEqual(link1Check.link.taskRunId, link2Check.link.taskRunId, "link1 and link2 must point to distinct runs")
  } finally {
    await shareBrowser.close()
  }
  await call(wsClient, "bw_delete", { id: shareWf.id })
  console.log("PASS standalone /t/:taskId and unique per-instance /r/:linkId isolation via bw_link")
  const httpWsClient = new Client({ name: "accept-http-ws", version: "1.0.0" })
  await httpWsClient.connect(new StreamableHTTPClientTransport(new URL(base + "/mcp?projectId=" + projectId)))
  clients.push(httpWsClient)
  const httpWsTools = (await httpWsClient.listTools()).tools.map((t) => t.name)
  for (const expected of ["bw_status", "bw_collection", "bw_link", "bw_playwright", "demo_orders"]) {
    assert(httpWsTools.includes(expected), "HTTP MCP workspace should expose " + expected)
  }
  const httpWsStatus = await call(httpWsClient, "bw_status")
  assert.equal(httpWsStatus.mode, "workspace")
  assert.equal(httpWsStatus.projectId, projectId)
  await httpWsClient.close()
  console.log("PASS unauthenticated local Streamable HTTP MCP (/mcp?projectId=...)")
  console.log("PASS 1-connection --project MCP full loop (bw_sdk/save/run/runs/schedule/config/release + demo_orders)")
  const list = await call(inspect, "bw_list")
  assert.equal(list.total, 1)
  const demoEntry = list.automations.find((a) => a.id === taskId)
  assert(demoEntry)
  const cli = execFileSync(process.execPath, ["apps/server/dist/mcp/cli.js", projectId, "list"], { env })
  assert.deepEqual(JSON.parse(cli), list)
  const schedule = (plan, action, dailyAt) =>
    call(ops, "bw_schedule", { id: plan.id, expectedUpdatedAt: plan.updatedAt, action, dailyAt })
  const plan = demoEntry.schedules[0]
  assert.equal(plan.enabled, false)
  const then = new Date(Date.now() + 3600000)
  const time = [then.getHours(), then.getMinutes()].map((n) => String(n).padStart(2, "0")).join(":")
  const preview = await schedule(plan, "preview", time)
  assert.equal(preview.upcomingIfEnabled.length, 3)
  assert.deepEqual(preview.plan, plan)
  const changed = (await schedule(plan, "reschedule", time)).plan
  const enabled = (await schedule(changed, "resume")).plan
  assert(enabled.enabled && enabled.nextFireAt)
  await assert.rejects(schedule(plan, "pause"), /409/)
  await api("projects/other/plans/" + plan.id, { expectedUpdatedAt: enabled.updatedAt, action: "pause" }, 404)
  const paused = (await schedule(enabled, "pause")).plan
  assert(!paused.enabled && !paused.nextFireAt)
  console.log("PASS MCP permissions, CLI parity, schedule preview, updates, conflict and pause")
  if (env.BROWSEWRIGHT_TESSERACT_BIN) {
    await api("test-cases/" + caseId + "/scripts", {
      code: `
      await page.setContent('<div id="total" style="background:white;color:black;font:64px Arial;padding:20px;width:160px">128</div>')
      const read = await ai.readText({selector:"#total",format:"integer"})
      result.setAll({count:read.value,total:60})`,
    })
    assert.deepEqual(await call(biz, "demo_orders"), { count: 128, total: 60 })
    console.log("PASS opt-in local OCR on an isolated browser element")
  } else {
    const { createLocalOcr } = await import("../packages/runner/dist/local-ocr.js")
    await assert.rejects(createLocalOcr({})({ selector: "#total" }), /OCR_DISABLED/)
    console.log("PASS OCR disabled without a provider")
  }
  await api("test-cases/" + caseId + "/scripts", { code: "result.setAll({count:3})" })
  const incomplete = await api("test-cases/" + caseId + "/invoke", { params: {} }, 502)
  assert.equal(incomplete.status, "invalid_output")
  assert(incomplete.runId && incomplete.errors.length)
  console.log("PASS incomplete business result reported as invalid_output")
  const { script } = await api("test-cases/" + caseId + "/scripts", {
    code: "await expect(page.locator('tbody tr')).toHaveCount(4, {timeout: 400})",
  })
  let { run } = await api("runs", { projectId, testCaseId: caseId, scriptId: script.id })
  for (let i = 0; i < 100 && run.status !== "failed"; i++) {
    await delay(150)
    run = await api("runs/" + run.id)
  }
  assert.equal(run.status, "failed")
  assert(run.artifacts.some((a) => a.kind === "trace"))
  const diag = await call(inspect, "bw_diagnose", { runId: run.id })
  assert.equal(diag.status, "failed")
  assert.equal(diag.steps[0].diagnosis.reason, "assertion")
  const wsDiag = await call(wsClient, "bw_diagnose", { runId: run.id })
  assert(
    typeof wsDiag.steps[0].ariaSnapshot === "string" && wsDiag.steps[0].ariaSnapshot.includes("Load orders"),
    "workspace bw_diagnose should include failure ariaSnapshot",
  )
  const { diagnose } = await import("../apps/server/dist/services/diagnosis.js")
  assert.equal((await diagnose({...run,logs:["执行失败: element(s) not found"]})).reason,"locator")
  const navigation = (status) => ({ ...run, steps: [{ navigation: { status, challenge: status === 403 } }] })
  assert.equal((await diagnose(navigation(403))).reason, "site_verification")
  assert.equal((await diagnose(navigation(466))).httpStatus, 466)
  assert.equal((await diagnose({ ...run, logs: ["执行失败: 登录用例 示例 缺少可执行脚本"] })).action, "check_login")
  console.log("PASS reason codes for assertion, verification, HTTP failure and missing login script")
  const failures = await call(inspect, "bw_list", { attentionOnly: true })
  assert.deepEqual(
    failures.automations.map((a) => a.latest.id),
    [run.id],
  )
  assert(diag.steps[0].evidence.includes("screenshot"))
  assert(!JSON.stringify(diag).includes("tbody"))
  await api("projects/other/diagnostics/" + run.id, undefined, 404)
  console.log("PASS failed QA assertion, archived evidence, scoped diagnostics")
  const project = "projects/" + projectId
  const releases = project + "/cases/" + caseId + "/releases"
  await api(releases, { expectedRevision: 0, runId: run.id }, 409)
  async function verifyCandidate(count) {
    const { script } = await api("test-cases/" + caseId + "/scripts", {
      code: "result.setAll({count:" + count + ",total:60})",
    })
    const { run } = await api("runs", { projectId, testCaseId: caseId, scriptId: script.id })
    for (let i = 0; i < 100; i++) {
      if ((await api("runs/" + run.id)).status === "passed") break
      await delay(150)
    }
    assert.equal((await api(releases)).verified, run.id)
    return run
  }
  const first = await verifyCandidate(1)
  await api(releases, { expectedRevision: 0, runId: first.id })
  const second = await verifyCandidate(2)
  assert.equal((await call(biz, "demo_orders")).count, 1)
  const { taskRun } = await api("tasks/" + taskId + "/run", {})
  let task
  for (let i = 0; i < 100; i++) {
    task = (await api("tasks/" + taskId + "/runs")).find((t) => t.id === taskRun.id)
    if (task.status === "passed") break
    await delay(150)
  }
  assert.equal(task.status, "passed")
  assert.equal((await api("runs/" + task.runIds[0])).scriptId, first.scriptId)
  await api(releases, { expectedRevision: 0, runId: second.id }, 409)
  await api(releases, { expectedRevision: 1, runId: second.id })
  assert.equal((await call(biz, "demo_orders")).count, 2)
  await api(releases, { expectedRevision: 2, restore: 1 })
  assert.equal((await call(biz, "demo_orders")).count, 1)
  assert.equal((await api(releases)).versions.length, 3)
  console.log("PASS failed publish rejected, verified revisions, task and API pins, stale release and rollback")
  const grants = project + "/access"
  const grantOrigin = "http://192.0.2.1:8787"
  const grantResponse = await fetch(base + "/api/" + grants, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: grantOrigin },
    body: JSON.stringify({ scope: "inspect" }),
  })
  assert.equal(grantResponse.status, 200)
  assert.equal(grantResponse.headers.get("access-control-allow-origin"), grantOrigin)
  const read = (await grantResponse.json()).data
  assert.equal(read.expiresAt, null)
  const propose = await api(grants, { scope: "propose" })
  const op = await api(grants, { scope: "operate" })
  const business = await api(grants, { scope: "published" })
  const wsGrant = await api(grants, { scope: "workspace" })
  await stop()
  const pDb = new DatabaseSync(join(dir, "browsewright.db"))
  const due = "2020-01-02T00:00:00.000Z"
  pDb.prepare("UPDATE schedule_triggers SET enabled=1,next_fire_at=? WHERE id=?").run(due, plan.id)
  const { Delivery } = await import("../apps/server/dist/db/delivery.js")
  const ledger = new Delivery(pDb)
  pDb.prepare("UPDATE agent_grants SET created_at=? WHERE id=?").run(due, read.id)
  assert.equal(ledger.resolve(read.token)?.id, read.id)
  const unknown = "2020-01-01T00:00:00.000Z"
  assert(ledger.claim(plan.id, unknown))
  assert(!ledger.claim(plan.id, unknown))
  pDb.close()
  await start()
  const incident = (await call(inspect, "bw_list", { attentionOnly: true })).automations.find((t) => t.id === taskId)
  assert.equal(incident.issues[0].target, due)
  assert.equal(incident.latest.id, task.id)
  assert.equal((await api(releases)).versions[0].revision, 3)
  await api(project + "/plans/" + plan.id + "/review", { through: due })
  assert.equal((await call(inspect, "bw_list", { attentionOnly: true })).total, 0)
  console.log("PASS overdue schedule retained without replay, reviewed and cleared")
  await stop()
  env.BROWSEWRIGHT_AUTH_ENABLED = "true"
  env.BROWSEWRIGHT_ADMIN_PASSWORD = crypto.randomUUID()
  await start()
  assert.equal((await fetch(base + html.reportUrl)).status, 401)
  assert.equal((await fetch(base + csv.reportUrl, { method: "HEAD" })).status, 401)
  const login = await fetch(base + "/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "admin", password: env.BROWSEWRIGHT_ADMIN_PASSWORD }),
  })
  assert.equal(login.status, 200)
  const cookie = login.headers.get("set-cookie").split(";")[0]
  const scoped = async (grant, path, body) =>
    fetch(base + "/api/" + path, {
      method: body ? "POST" : "GET",
      headers: { authorization: "Bearer " + grant.token, ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    })
  assert.equal((await scoped(read, project + "/automations")).status, 200)
  assert.equal((await scoped(read, "projects/other/automations")).status, 403)
  assert.equal((await scoped(read, project + "/plans/" + plan.id, {})).status, 403)
  assert.equal((await scoped(op, releases, { expectedRevision: 3, restore: 1 })).status, 403)
  assert.equal((await scoped(propose, "test-cases/" + caseId + "/scripts", { code: "42" })).status, 403)
  assert.equal((await scoped(op, "auth/session")).status, 403)
  assert.equal((await scoped(business, project + "/automations")).status, 403)
  assert.equal((await scoped(business, "test-cases/other/invoke", { params: {} })).status, 403)
  assert.equal((await scoped(business, "test-cases/" + caseId + "/invoke", { url: "https://evil.invalid" })).status, 403)
  assert.equal((await scoped(business, "test-cases/" + caseId + "/invoke", { authProfileId: "other" })).status, 403)
  assert.equal((await scoped(wsGrant, project + "/automations")).status, 200)
  assert.equal((await scoped(wsGrant, "projects/other/automations")).status, 403)
  assert.equal((await scoped(wsGrant, project + "/access")).status, 403)
  assert.equal((await scoped(wsGrant, "auth/session")).status, 403)
  env.BROWSEWRIGHT_AGENT_TOKEN = wsGrant.token
  const scopedWsClient = await connect("--project", projectId)
  assert.equal((await call(scopedWsClient, "bw_status")).mode, "workspace")
  env.BROWSEWRIGHT_AGENT_TOKEN = business.token
  const businessClient = await connect("--published", projectId)
  assert.deepEqual(
    (await businessClient.listTools()).tools.map((t) => t.name),
    ["demo_orders"],
  )
  assert.equal((await call(businessClient, "demo_orders")).count, 1)
  console.log("PASS scoped business credential and pinned MCP invocation")

  // Streamable HTTP MCP with auth enabled
  assert.equal(
    (await fetch(base + "/mcp", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).status,
    401,
  )
  assert.equal(
    (
      await fetch(base + "/projects/other/mcp", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: "Bearer " + wsGrant.token },
        body: "{}",
      })
    ).status,
    403,
  )
  const authHttpWs = new Client({ name: "accept-auth-http-ws", version: "1.0.0" })
  await authHttpWs.connect(
    new StreamableHTTPClientTransport(new URL(base + "/mcp"), {
      requestInit: { headers: { Authorization: "Bearer " + wsGrant.token } },
    }),
  )
  clients.push(authHttpWs)
  const authHttpWsStatus = await call(authHttpWs, "bw_status")
  assert.equal(authHttpWsStatus.mode, "workspace")
  assert.equal(authHttpWsStatus.projectId, projectId)
  await authHttpWs.close()

  const authHttpBiz = new Client({ name: "accept-auth-http-biz", version: "1.0.0" })
  await authHttpBiz.connect(
    new StreamableHTTPClientTransport(new URL(base + "/mcp"), {
      requestInit: { headers: { Authorization: "Bearer " + business.token } },
    }),
  )
  clients.push(authHttpBiz)
  assert.deepEqual(
    (await authHttpBiz.listTools()).tools.map((t) => t.name),
    ["demo_orders"],
  )
  assert.equal((await call(authHttpBiz, "demo_orders")).count, 1)
  await authHttpBiz.close()
  console.log("PASS authenticated Streamable HTTP MCP (/mcp): 401, cross-project 403, workspace and published scopes")
  env.BROWSEWRIGHT_AGENT_TOKEN = propose.token
  const writer = await connect("--propose", projectId)
  const proposed = await call(writer, "bw_propose", { caseId, summary: "Demo", code: "throw Error('not executed')" })
  assert.equal(proposed.status, "pending_review")
  env.BROWSEWRIGHT_AGENT_TOKEN = op.token
  const planner = await connect("--operate", projectId)
  const planAfter = (await call(planner, "bw_list")).automations[0].schedules[0]
  const planChange = await call(planner, "bw_schedule", {
    id: plan.id,
    action: "pause",
    expectedUpdatedAt: planAfter.updatedAt,
  })
  assert.equal(planChange.plan.enabled, false)
  const revisions = (await (await fetch(base + "/api/" + releases, { headers: { cookie } })).json()).data
  assert.equal(revisions.proposals[0].id, proposed.id)
  assert.equal(revisions.latestScriptId, second.scriptId)
  const logs = (await (await fetch(base + "/api/" + grants, { headers: { cookie } })).json()).data
  assert(logs.events.some((e) => e.actor === op.id && e.action === "schedule.pause"))
  assert(!JSON.stringify(logs).includes(op.token))
  assert.equal(
    (await fetch(base + "/api/" + grants + "/" + op.id, { method: "DELETE", headers: { cookie } })).status,
    200,
  )
  assert.equal((await scoped(op, project + "/automations")).status, 401)
  await assert.rejects(call(planner, "bw_list"), /401/)
  console.log("PASS server-scoped credentials, isolated suggestions, plan changes, audit and immediate revocation")
  const report = await fetch(base + html.reportUrl, { headers: { cookie } })
  assert.equal(report.status, 200)
  assert.match(report.headers.get("cache-control"), /no-store/)
  assert.match(report.headers.get("content-security-policy"), /sandbox/)
  assert.match(await report.text(), /Total 60/)
  console.log("PASS protected artifacts require a session when login is enabled")
} finally {
  await Promise.allSettled(clients.map((c) => c.close()))
  await stop()
  await rm(dir, { recursive: true, force: true })
}
