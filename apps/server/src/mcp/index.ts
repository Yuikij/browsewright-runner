/**
 * Browsewright MCP server（stdio）。
 *
 * 模式：
 *   - 无参数 / --published PROJECT_ID  ：仅暴露已发布业务 API tools
 *   - --inspect / --operate / --propose PROJECT_ID ：受限运维工具
 *   - --project / --workspace PROJECT_ID ：单连接全闭环工作区模式（bw_* 工具 + 同项目已发布业务工具）
 */
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js"
import { baseUrl, authHeaders, serverName } from "./connection.js"
import { createBrowsewrightMcpServer, type McpMode } from "./server.js"

async function main() {
  const [modeArg, projectId, ...rest] = process.argv.slice(2)
  const allowedModes = ["--inspect", "--operate", "--propose", "--published", "--project", "--workspace"]
  if (modeArg !== undefined && (!allowedModes.includes(modeArg) || !projectId || rest.length)) {
    throw new Error(
      "Usage: browsewright-runner mcp [--project|--workspace|--inspect|--operate|--propose|--published PROJECT_ID]",
    )
  }
  const mode: McpMode =
    modeArg === "--project" || modeArg === "--workspace"
      ? "workspace"
      : modeArg === "--inspect"
        ? "inspect"
        : modeArg === "--operate"
          ? "operate"
          : modeArg === "--propose"
            ? "propose"
            : "published"
  if (modeArg === "--published" && !process.env.BROWSEWRIGHT_AGENT_TOKEN) {
    throw Error("Scoped business calls require BROWSEWRIGHT_AGENT_TOKEN")
  }

  const server = createBrowsewrightMcpServer({
    baseUrl,
    headers: authHeaders(),
    serverName,
    mode,
    projectId,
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
