import { existsSync, lstatSync, mkdirSync, realpathSync, statSync } from "node:fs"
import { dirname, relative, resolve, sep } from "node:path"
import { fileURLToPath } from "node:url"

export class BrowserMcpError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(`${code}: ${message}`)
    this.name = "BrowserMcpError"
  }
}

/** Path parameters whose file the browser reads. Every other path-like parameter is an output. */
const READ_PARAMS = new Set(["filePaths", "sourcePath"])

interface PathParam {
  key: string
  list: boolean
  read: boolean
}

const denied = (key: string, why: string) => new BrowserMcpError("BROWSER_DENIED", `${key}: ${why}`)

function typeIncludes(def: unknown, type: string): boolean {
  const t = (def as { type?: unknown } | undefined)?.type
  return t === type || (Array.isArray(t) && t.includes(type))
}

const normCase = (p: string) => (process.platform === "win32" ? p.toLowerCase() : p)
const inside = (root: string, target: string) => {
  const r = normCase(root)
  const t = normCase(target)
  return t === r || t.startsWith(r + sep)
}

export function pathParams(schema: unknown): PathParam[] {
  const props = (schema as { properties?: Record<string, unknown> } | undefined)?.properties ?? {}
  const out: PathParam[] = []
  for (const [key, def] of Object.entries(props)) {
    if (!/path/i.test(key)) continue
    const list = typeIncludes(def, "array")
    const itemsAreStrings = list && typeIncludes((def as { items?: unknown }).items, "string")
    if (typeIncludes(def, "string") || itemsAreStrings) {
      out.push({ key, list, read: READ_PARAMS.has(key) })
    }
  }
  return out
}

export function urlParams(schema: unknown): string[] {
  const props = (schema as { properties?: Record<string, unknown> } | undefined)?.properties ?? {}
  return Object.entries(props)
    .filter(([key, def]) => key === "url" && typeIncludes(def, "string"))
    .map(([key]) => key)
}

export function pathNotes(scratchDir: string, schema: unknown): string {
  const params = pathParams(schema)
  const notes: string[] = []
  if (params.some((p) => !p.read)) {
    notes.push(`Files are written only inside ${scratchDir}; relative paths resolve there.`)
  }
  if (params.some((p) => p.read)) {
    notes.push(`Readable local files are restricted to ${scratchDir}.`)
  }
  if (urlParams(schema).length) {
    notes.push("file: URLs are restricted to the browser scratch directory.")
  }
  return notes.join(" ")
}

function ensureScratchRoot(scratchDir: string): string {
  mkdirSync(scratchDir, { recursive: true, mode: 0o700 })
  return realpathSync(scratchDir)
}

function writablePath(scratchDir: string, key: string, raw: string): string {
  if (!raw.trim()) throw denied(key, "empty path")
  const root = ensureScratchRoot(scratchDir)
  const lexical = resolve(scratchDir)
  let target = resolve(scratchDir, raw)
  if (inside(lexical, target)) target = resolve(root, relative(lexical, target))
  if (!inside(root, target)) {
    throw denied(
      key,
      `output must stay inside ${scratchDir} (got ${raw}); pass a relative file name, or omit it to get the data inline`,
    )
  }
  let probe = dirname(target)
  while (!existsSync(probe)) {
    const parent = dirname(probe)
    if (parent === probe) break
    probe = parent
  }
  if (!existsSync(probe) || !inside(root, realpathSync(probe))) {
    throw denied(key, `${raw} resolves outside the scratch directory`)
  }
  mkdirSync(dirname(target), { recursive: true, mode: 0o700 })
  if (existsSync(target) && lstatSync(target).isSymbolicLink()) {
    throw denied(key, `${raw} is a symlink; refusing to write through it`)
  }
  return target
}

function checkReadableFile(scratchDir: string, key: string, path: string, shown: string): string {
  const root = ensureScratchRoot(scratchDir)
  let real: string
  try {
    real = realpathSync(path)
  } catch {
    throw denied(key, `${shown} does not exist`)
  }
  if (!statSync(real).isFile()) throw denied(key, `${shown} is not a regular file`)
  if (!inside(root, real)) {
    throw denied(key, `${shown} must be inside ${scratchDir}`)
  }
  return real
}

function readablePath(scratchDir: string, key: string, raw: string): string {
  if (!raw.trim()) throw denied(key, "empty path")
  return checkReadableFile(scratchDir, key, resolve(scratchDir, raw), raw)
}

export function checkUrl(scratchDir: string, key: string, raw: string): void {
  let url: URL
  try {
    url = new URL(raw.trim())
  } catch {
    return
  }
  if (url.protocol === "view-source:") {
    return checkUrl(scratchDir, key, url.pathname + url.search)
  }
  if (url.protocol !== "file:") return
  let path: string
  try {
    path = fileURLToPath(url)
  } catch {
    throw denied(key, "not a valid file: URL")
  }
  try {
    if (statSync(path).isDirectory()) {
      throw denied(key, `${raw} is a directory; open a specific file instead`)
    }
  } catch (err) {
    if (err instanceof BrowserMcpError) throw err
  }
  checkReadableFile(scratchDir, key, path, raw)
}

export function confineArguments(
  scratchDir: string,
  schema: unknown,
  args: Record<string, unknown>,
): Record<string, unknown> {
  const out = { ...args }
  for (const key of urlParams(schema)) {
    const value = out[key]
    if (typeof value === "string") checkUrl(scratchDir, key, value)
  }
  for (const param of pathParams(schema)) {
    const value = out[param.key]
    if (value === undefined || value === null) continue
    if (!param.list && Array.isArray(value)) {
      throw new BrowserMcpError("BAD_REQUEST", `${param.key} must be a single path, not a list`)
    }
    const values: unknown[] = Array.isArray(value) ? value : [value]
    const mapped = values.map((v) => {
      if (typeof v !== "string") {
        throw new BrowserMcpError("BAD_REQUEST", `${param.key} must contain path strings`)
      }
      return param.read
        ? readablePath(scratchDir, param.key, v)
        : writablePath(scratchDir, param.key, v)
    })
    out[param.key] = param.list ? mapped : mapped[0]
  }
  return out
}
