import type { ExecutionRun, OutboxItem } from "@browsewright/shared"

/**
 * 把若干 run 的 runtimeOutputs 摊平成「产出收件箱」卡片，按时间倒序取前 limit 条。
 * 纯函数，不依赖 DB/IO，便于单测。分类/需关注/标题/摘要由脚本经 outputs.add 的 meta 提供。
 */
export const buildOutboxItems = (runs: ExecutionRun[], limit = 60): OutboxItem[] => {
  const items: OutboxItem[] = []
  for (const run of runs) {
    const reports = run.artifacts.filter((a) => a.kind === "report")
    const screenshotUrl = run.artifacts.filter((a) => a.kind === "screenshot").at(-1)?.url
    const linked = new Set<string>()
    for (const o of run.runtimeOutputs ?? []) {
      // A chained run inherits earlier outputs. Only the producer owns the card.
      if (o.runId !== run.id) continue
      const reference =
        o.value && typeof o.value === "object" && "reportUrl" in o.value ? o.value.reportUrl : o.meta?.reportUrl
      const url = reference ?? (typeof o.value === "string" && o.value.startsWith("/artifacts/") ? o.value : undefined)
      const reportUrl =
        url === undefined && reports.length === 1 ? reports[0].url : reports.find((report) => report.url === url)?.url
      if (reportUrl) linked.add(reportUrl)
      items.push({
        id: o.id,
        runId: o.runId,
        createdAt: o.createdAt,
        category: o.category?.trim() || "其他",
        attention: o.attention === true,
        title: o.title?.trim() || o.description,
        summary: o.summary?.trim() || undefined,
        source: o.caseName || o.caseCode || undefined,
        reportUrl,
        screenshotUrl,
      })
    }
    // report.html() is also useful without an accompanying outputs.add().
    if (run.status === "passed") {
      for (const report of reports) {
        if (linked.has(report.url)) continue
        items.push({
          id: run.id + "/" + report.name,
          runId: run.id,
          reportUrl: report.url,
          screenshotUrl,
          category: "报告",
          title: report.name,
          attention: false,
          createdAt: run.finishedAt ?? run.startedAt,
        })
      }
    }
  }
  items.sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0))
  return items.slice(0, Math.max(1, limit))
}
