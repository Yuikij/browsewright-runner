import { execFile } from "node:child_process"
import { promisify } from "node:util"
import { join } from "node:path"
import type { ExecutionRun, FailureDiagnosis, NavigationEvidence } from "@browsewright/shared"
import { artifactsDir } from "./common.js"

const unzip = promisify(execFile)
// Older Playwright recordings have no navigation metadata. Read one bounded member in
// memory, only on demand. Never put trace contents, URLs or headers in an API response.
async function recordedNavigation(run: ExecutionRun): Promise<NavigationEvidence | undefined> {
  if (!/^[a-zA-Z0-9_-]+$/.test(run.id) || !run.artifacts.some((a) => a.kind === "trace" && a.name === "trace.zip"))
    return
  try {
    const { stdout } = await unzip("/usr/bin/unzip", ["-p", join(artifactsDir, run.id, "trace.zip"), "trace.network"], {
      maxBuffer: 2 * 1024 * 1024,
      timeout: 1500,
      encoding: "utf8",
    })
    let observed: NavigationEvidence | undefined
    const host = new URL(run.testBaseUrl).hostname.replace(/^www\./, "")
    for (const line of stdout.split("\n")) {
      if (!line) continue
      const snapshot = JSON.parse(line).snapshot
      const response = snapshot?.response
      if (!response?.content?.mimeType?.toLowerCase().startsWith("text/html")) continue
      if (new URL(snapshot.request.url).hostname.replace(/^www\./, "") !== host) continue
      if (snapshot._resourceType && snapshot._resourceType !== "document") continue
      if (!Number.isInteger(response.status)) continue
      const challenge = response.headers?.some(
        (h: { name: string; value: string }) => h.name.toLowerCase() === "cf-mitigated" && h.value === "challenge",
      )
      observed = { status: response.status, challenge: !!challenge }
    }
    return observed
  } catch {
    return undefined
  }
}

export async function diagnose(run: ExecutionRun): Promise<FailureDiagnosis | undefined> {
  if (run.status === "interrupted") return { reason: "interrupted", action: "review_result" }
  if (run.status === "awaiting_human") return { reason: "waiting", action: "open_run" }
  if (run.status !== "failed") return
  const failure =
    run.logs
      .slice()
      .reverse()
      .find((log) => log.includes("执行失败:")) ??
    run.steps.find((step) => step.status === "failed")?.log ??
    ""
  if (/登录用例 .*缺少可执行脚本/.test(failure)) return { reason: "missing_login_script", action: "check_login" }
  if (/刷新鉴权状态失败|登录用例不存在|无法定位登录态|Auth profile not found/.test(failure))
    return { reason: "login", action: "check_login" }
  if (/OCR_(DISABLED|UNAVAILABLE|UNVERIFIED|BUDGET_EXCEEDED|INPUT_FAILED|REGION_INVALID)/.test(failure))
    return { reason: "ocr", action: "check_case" }
  const navigation = run.steps.find((s) => s.navigation)?.navigation
  const evidence = navigation ?? (await recordedNavigation(run))
  if (evidence && evidence.status >= 400 && evidence.status <= 599) {
    const status = evidence.status
    const via = navigation ? ("navigation" as const) : ("trace" as const)
    if (evidence.challenge) return { reason: "site_verification", httpStatus: status, via, action: "open_run" }
    if (status === 401) return { reason: "login", httpStatus: status, via, action: "check_login" }
    return { reason: "http_error", httpStatus: status, via, action: "open_run" }
  }
  if (/ERR_|ENOTFOUND|ECONN|DNS_PROBE/.test(failure)) return { reason: "network", action: "open_run" }
  // Count and value mismatch traces also contain "waiting for locator".
  if (/\.toHaveCount\(|Received(?: string| value)?:|unexpected value/i.test(failure))
    return { reason: "assertion", action: "check_case" }
  if (/element\(s\) not found|waiting for (locator|getBy)|strict mode violation/.test(failure))
    return { reason: "locator", action: "check_case" }
  if (/expect\(|AssertionError|Expected:/.test(failure)) return { reason: "assertion", action: "check_case" }
  return { reason: "unknown", action: "open_run" }
}
