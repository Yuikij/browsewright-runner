/**
 * Browsewright MCP server（stdio）。
 *
 * 把每个「已开启 API + 有契约 + 有脚本」的用例映射成一个 MCP tool：
 *   - tools/list  ← GET  /api/mcp/tools           （契约的 params JSON Schema 即 inputSchema）
 *   - tools/call  ← POST /api/test-cases/:id/invoke（入参/出参均按契约校验）
 *
 * 这是一个独立进程，由 MCP 客户端（Cursor / Claude Desktop 等）以 stdio 方式拉起，
 * 通过 HTTP 调用正在运行的 Browsewright server，因此不直接依赖 DB / 浏览器。
 *
 * 环境变量：
 *   BROWSEWRIGHT_BASE_URL  Browsewright server 基址（默认 http://127.0.0.1:8787）
 *   BROWSEWRIGHT_TOKEN     可选；当 server 开启鉴权时，作为 browsewright_session cookie 传入
 *   BROWSEWRIGHT_MCP_NAME  可选；MCP server 名称（默认 browsewright）
 */
import { Server } from "@modelcontextprotocol/sdk/server/index.js"
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js"
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js"
import { baseUrl, authHeaders, serverName } from "./connection.js"
import { operations } from "./operations.js"

interface McpToolDescriptor {
  testCaseId: string
  projectId: string
  name: string
  description: string
  inputSchema: { type: "object"; properties?: Record<string, unknown>; required?: string[] }
}

interface InvokeResult {
  ok: boolean
  runId?: string
  status: string
  result?: Record<string, unknown>
  errors?: string[]
}

async function fetchTools(project?: string): Promise<McpToolDescriptor[]> {
  const response = await fetch(`${baseUrl}/api/mcp/tools`, { redirect: "error", headers: { ...authHeaders() } })
  if (!response.ok) {
    throw new Error(`拉取工具列表失败：HTTP ${response.status}`)
  }
  const payload = (await response.json()) as { data?: McpToolDescriptor[] }
  return (payload.data ?? []).filter((tool) => !project || tool.projectId === project)
}

async function invokeTool(testCaseId: string, params: Record<string, unknown>): Promise<InvokeResult> {
  const response = await fetch(`${baseUrl}/api/test-cases/${encodeURIComponent(testCaseId)}/invoke`, {
    method: "POST",
    redirect: "error",
    headers: { "content-type": "application/json", ...authHeaders() },
    body: JSON.stringify({ params }),
  })
  const payload = (await response.json()) as { data?: InvokeResult } & Partial<InvokeResult>
  // invoke 路由成功时走 ApiEnvelope（{ data }），失败时直接返回 InvokeCaseResponse。
  return payload.data ?? (payload as InvokeResult)
}

async function main() {
  // The legacy no-argument endpoint continues to expose only published business tools.
  const [mode, projectId, ...rest] = process.argv.slice(2)
  if (
    mode !== undefined &&
    (!["--inspect", "--operate", "--propose", "--published"].includes(mode) || !projectId || rest.length)
  ) {
    throw new Error("Usage: browsewright-runner mcp [--inspect|--operate|--propose|--published PROJECT_ID]")
  }
  const published = mode === "--published"
  if (published && !process.env.BROWSEWRIGHT_AGENT_TOKEN)
    throw Error("Scoped business calls require BROWSEWRIGHT_AGENT_TOKEN")
  const manager =
    mode && !published
      ? operations(baseUrl, authHeaders(), projectId, mode === "--operate", mode === "--propose")
      : undefined
  const server = new Server({ name: serverName, version: "0.1.0" }, { capabilities: { tools: {} } })

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    if (manager) return { tools: manager.tools }
    const tools = await fetchTools(projectId)
    return {
      tools: tools.map((tool) => ({
        name: tool.name,
        description: tool.description,
        inputSchema: tool.inputSchema,
      })),
    }
  })

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const toolName = request.params.name
    const args = (request.params.arguments ?? {}) as Record<string, unknown>
    if (manager) {
      try {
        const payload = await manager.call(toolName, args)
        return { content: [{ type: "text" as const, text: JSON.stringify(payload) }], structuredContent: payload }
      } catch (error) {
        return {
          isError: true,
          content: [{ type: "text" as const, text: error instanceof Error ? error.message : "Management failed" }],
        }
      }
    }
    const tools = await fetchTools(projectId)
    const tool = tools.find((item) => item.name === toolName)
    if (!tool) {
      return { content: [{ type: "text" as const, text: `未找到工具：${toolName}` }], isError: true }
    }
    let result: InvokeResult
    try {
      result = await invokeTool(tool.testCaseId, args)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return { content: [{ type: "text" as const, text: `调用失败：${message}` }], isError: true }
    }
    if (!result.ok) {
      const detail = result.errors?.join("; ") || result.status
      return {
        content: [
          { type: "text" as const, text: `调用未完成（${result.status} · ${result.runId ?? "—"}）：${detail}` },
        ],
        isError: true,
      }
    }
    const payload = result.result ?? {}
    return {
      content: [{ type: "text" as const, text: JSON.stringify(payload, null, 2) }],
      structuredContent: payload,
    }
  })

  const transport = new StdioServerTransport()
  await server.connect(transport)
  // stdio 模式下不要往 stdout 打印任何非协议内容；日志走 stderr。
  process.stderr.write(`[browsewright-mcp] connected, base=${baseUrl}\n`)
}

main().catch((error) => {
  process.stderr.write(
    `[browsewright-mcp] fatal: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`,
  )
  process.exit(1)
})
