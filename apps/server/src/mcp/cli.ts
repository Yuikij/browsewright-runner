import { operations } from "./operations.js"
import { baseUrl, authHeaders } from "./connection.js"

const [projectId, command, params = "{}"] = process.argv.slice(2)
if (!projectId || !["status", "list", "diagnose", "schedule", "propose"].includes(command)) {
  console.error("Usage: browsewright-runner ops PROJECT_ID status|list|diagnose|schedule|propose [JSON]")
  process.exitCode = 2
} else {
  try {
    const ops = operations(baseUrl, authHeaders(), projectId, command === "schedule", command === "propose")
    const result = await ops.call("bw_" + command, JSON.parse(params))
    console.log(JSON.stringify(result, null, 2))
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  }
}
