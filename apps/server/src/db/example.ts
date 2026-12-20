import type { DatabaseSync } from "node:sqlite"
import { randomUUID } from "node:crypto"
import { upsertProject } from "./repositories/projects.js"
import { upsertTestCase } from "./repositories/testCases.js"
import { insertScript } from "./repositories/scripts.js"
import { upsertTask } from "./repositories/tasks.js"
import { upsertScheduleTrigger } from "./repositories/scheduleTriggers.js"

// A real browser exercise, isolated from the user's accounts, sites and model providers.
const code = String.raw`
await page.getByRole("button").click()
await expect(page.locator("tbody tr")).toHaveCount(3)
const rows = await page.locator("tbody tr").evaluateAll(items =>
  items.map(row => Array.from(row.cells, cell => cell.textContent.trim())))
expect(rows).toEqual([["A01", "12"], ["A02", "18"], ["A03", "30"]])
const total = rows.reduce((sum, row) => sum + Number(row[1]), 0)
expect(total).toBe(60)
const csv = await report.text("orders.csv", ["order,amount", ...rows.map(row => row.join(","))].join("\r\n"))
const summary = await report.html("Orders", "<h1>Orders · Demo</h1><p>3 orders · Total " + total + "</p>")
await outputs.add("Orders.csv", {reportUrl: csv}, {category:"CSV", summary:"A01 · A02 · A03"})
await outputs.add("Orders · Demo", {reportUrl: summary}, {category:"HTML", summary:"12 + 18 + 30 = " + total})
result.setAll({count: rows.length, total})
`.trim()

export function createExample(db: DatabaseSync, english: boolean) {
  const projectId = "project_" + randomUUID()
  const caseId = "case_" + randomUUID()
  const taskId = "task_" + randomUUID()
  const name = english ? "Order summary · Example" : "订单日报 · 示例"
  const description = english
    ? "Check three local orders and export CSV and HTML"
    : "核对三笔本机示例订单，生成 CSV 和 HTML 汇总"
  db.exec("BEGIN IMMEDIATE")
  try {
    if (db.prepare("SELECT 1 FROM projects LIMIT 1").get()) {
      throw Object.assign(new Error("A workspace already exists. Refresh to continue."), { statusCode: 409 })
    }
    const testBaseUrl = "http://127.0.0.1:" + Number(process.env.PORT ?? 8787) + "/demo/orders.html"
    upsertProject(db, {
      id: projectId,
      name: english ? "Demo workspace" : "示例工作区",
      description,
      testBaseUrl,
      version: "1",
    })
    upsertTestCase(db, {
      id: caseId,
      projectId,
      caseCode: "demo_orders",
      purpose: description,
      dependencyCaseIds: [],
      steps: [description],
      expectedResult: "3 orders / 60",
      testType: "smoke",
      contract: { params: [], response: ["count", "total"].map((name) => ({ name, type: "integer", required: true })) },
      apiEnabled: true,
      apiIntended: true,
    })
    insertScript(db, {
      id: "script_" + randomUUID(),
      testCaseId: caseId,
      version: 1,
      source: "manual",
      provider: "manual-editor",
      prompt: "",
      code,
      createdAt: new Date().toISOString(),
    })
    upsertTask(db, { id: taskId, projectId, name, items: [{ caseId }], executionMode: { kind: "oneshot" } })
    upsertScheduleTrigger(db, {
      id: "trigger_" + randomUUID(),
      projectId,
      taskId,
      name,
      kind: "cron",
      cronExpr: "0 9 * * *",
      enabled: false,
    })
    db.exec("COMMIT")
    return { projectId, taskId, caseId }
  } catch (err) {
    db.exec("ROLLBACK")
    throw err
  }
}
