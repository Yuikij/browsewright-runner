import { operations } from "./operations.js"
import { workspaceOperations } from "./workspace.js"
import { baseUrl, authHeaders } from "./connection.js"

const [projectId, command, params = "{}"] = process.argv.slice(2)
const opsCommands = ["status", "list", "diagnose", "schedule", "propose"]
const workspaceCommands = ["sdk", "get", "save", "delete", "run", "runs", "config"]
if (!projectId || ![...opsCommands, ...workspaceCommands].includes(command)) {
  console.error(
    "Usage: browsewright-runner ops PROJECT_ID status|list|diagnose|schedule|propose|sdk|get|save|delete|run|runs|config [JSON]",
  )
  process.exitCode = 2
} else {
  try {
    const parsed = JSON.parse(params)
    const result = workspaceCommands.includes(command)
      ? await workspaceOperations(baseUrl, authHeaders(), projectId).call("bw_" + command, parsed)
      : await operations(baseUrl, authHeaders(), projectId, command === "schedule", command === "propose").call(
          "bw_" + command,
          parsed,
        )
    console.log(JSON.stringify(result, null, 2))
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  }
}
