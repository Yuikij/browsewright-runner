/**
 * Browsewright MCP server（stdio）。
 *
 * 模式：
 *   - 无参数 / --published PROJECT_ID  ：仅暴露已发布业务 API tools
 *   - --inspect / --operate / --propose PROJECT_ID ：受限运维工具
 *   - --project / --workspace PROJECT_ID ：单连接全闭环工作区模式（11 个 bw_* 工具 + 同项目已发布业务工具）
 */
import { Server } from "@modelcontextprotocol/sdk/server/index.js"
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js"
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js"
import { baseUrl, authHeaders, serverName } from "./connection.js"
import { operations } from "./operations.js"
import { workspaceOperations } from "./workspace.js"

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
  return payload.data ?? (payload as InvokeResult)
}

async function main() {
  const [mode, projectId, ...rest] = process.argv.slice(2)
  const allowedModes = ["--inspect", "--operate", "--propose", "--published", "--project", "--workspace"]
  if (mode !== undefined && (!allowedModes.includes(mode) || !projectId || rest.length)) {
    throw new Error(
      "Usage: browsewright-runner mcp [--project|--workspace|--inspect|--operate|--propose|--published PROJECT_ID]",
    )
  }
  const published = mode === "--published"
  if (published && !process.env.BROWSEWRIGHT_AGENT_TOKEN) {
    throw Error("Scoped business calls require BROWSEWRIGHT_AGENT_TOKEN")
  }
  const workspace =
    mode === "--project" || mode === "--workspace"
      ? workspaceOperations(baseUrl, authHeaders(), projectId)
      : undefined
  const manager =
    mode && !published && !workspace
      ? operations(baseUrl, authHeaders(), projectId, mode === "--operate", mode === "--propose")
      : undefined

  const server = new Server({ name: serverName, version: "0.2.0" }, { capabilities: { tools: {} } })

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    if (manager) return { tools: manager.tools }
    const bizTools = (await fetchTools(projectId))
      .filter((tool) => !workspace || !tool.name.startsWith("bw_"))
      .map((tool) => ({
        name: tool.name,
        description: tool.description,
        inputSchema: tool.inputSchema,
      }))
    if (workspace) {
      return { tools: [...workspace.tools, ...bizTools] }
    }
    return { tools: bizTools }
  })

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const toolName = request.params.name
    const args = (request.params.arguments ?? {}) as Record<string, unknown>
    if (workspace && toolName.startsWith("bw_")) {
      try {
        const payload = await workspace.call(toolName, args)
        return { content: [{ type: "text" as const, text: JSON.stringify(payload) }], structuredContent: payload }
      } catch (error) {
        return {
          isError: true,
          content: [{ type: "text" as const, text: error instanceof Error ? error.message : "Workspace tool failed" }],
        }
      }
    }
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
  process.stderr.write(`[browsewright-mcp] connected, base=${baseUrl}\n`)
}

main().catch((error) => {
  process.stderr.write(
    `[browsewright-mcp] fatal: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`,
  )
  process.exit(1)
})
