export const baseUrl = (process.env.BROWSEWRIGHT_BASE_URL ?? "http://127.0.0.1:8787").replace(/\/$/, "")
const agentToken = process.env.BROWSEWRIGHT_AGENT_TOKEN
const token = process.env.BROWSEWRIGHT_TOKEN
export const serverName = process.env.BROWSEWRIGHT_MCP_NAME ?? "browsewright"

export const authHeaders = (): Record<string, string> => {
  if (agentToken !== undefined) {
    if (!/^bw_[A-Za-z0-9_-]{43}$/.test(agentToken)) throw Error("Invalid BROWSEWRIGHT_AGENT_TOKEN")
    const url = new URL(baseUrl)
    if (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
      throw Error("Agent credentials require a local Runner")
    return { authorization: "Bearer " + agentToken }
  }
  return token ? { cookie: `browsewright_session=${encodeURIComponent(token)}` } : {}
}
