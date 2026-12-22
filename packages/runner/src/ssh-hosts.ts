import { execFile, type ExecFileException } from "node:child_process"
import { mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises"
import { join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"
import type { SshHost } from "@browsewright/shared"

const run = promisify(execFile)
const sshDir = () => resolve(process.env.DATA_DIR ?? fileURLToPath(new URL("../../../data", import.meta.url)), "ssh-hosts")
export const sshNamePattern = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/
const profileDir = (name: string) => join(sshDir(), name)
const pending = new Set<string>()

async function readHost(name: string): Promise<SshHost | undefined> {
  if (!sshNamePattern.test(name)) return undefined
  try {
    return JSON.parse(await readFile(join(profileDir(name), "host.json"), "utf8")) as SshHost
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined
    throw error
  }
}

export async function listSshHosts(): Promise<SshHost[]> {
  const names = await readdir(sshDir()).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return []
    throw error
  })
  const hosts = await Promise.all(names.map(readHost))
  return hosts.filter((host): host is SshHost => Boolean(host))
}

function sshArgs(host: SshHost, authenticateWithPassword = false): string[] {
  const dir = profileDir(host.name)
  return [
    "-F", "none", "-o", "ConnectTimeout=10",
    "-o", `UserKnownHostsFile="${join(dir, "known_hosts")}"`,
    "-o", "GlobalKnownHostsFile=none",
    "-o", `StrictHostKeyChecking=${authenticateWithPassword ? "accept-new" : "yes"}`,
    "-p", String(host.port), "-l", host.username,
    ...(authenticateWithPassword
      ? ["-o", "BatchMode=no", "-o", "PreferredAuthentications=password,keyboard-interactive", "-o", "PubkeyAuthentication=no", "-o", "NumberOfPasswordPrompts=1"]
      : ["-o", "BatchMode=yes", "-o", "IdentitiesOnly=yes", "-i", join(dir, "id_ed25519")]),
    "--", host.host,
  ]
}

export async function managedSshArgs(name: string): Promise<string[] | undefined> {
  const host = await readHost(name)
  return host && sshArgs(host)
}

/** Password is only passed to sshpass for the first login. The persisted profile contains no password. */
export async function initializeSshHost(host: SshHost, password: string): Promise<SshHost> {
  if (!sshNamePattern.test(host.name)) throw new Error("Invalid SSH connection name")
  if (pending.has(host.name)) throw new Error("This SSH connection is already being initialized")
  pending.add(host.name)
  try {
    const existing = await readHost(host.name)
    if (existing && (existing.host !== host.host || existing.port !== host.port || existing.username !== host.username)) {
      throw new Error("This connection name already refers to another SSH destination")
    }
    const dir = profileDir(host.name)
    await mkdir(dir, { recursive: true, mode: 0o700 })
    const identity = join(dir, "id_ed25519")
    const publicKey = await readFile(`${identity}.pub`, "utf8").catch(async (error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error
      await run("ssh-keygen", ["-t", "ed25519", "-N", "", "-C", `browsewright:${host.name}`, "-f", identity], { timeout: 10_000 })
      return readFile(`${identity}.pub`, "utf8")
    })
    const key = publicKey.trim()
    // Key was generated locally with a simple, validated comment. The remote command is idempotent.
    const install = `umask 077; mkdir -p "$HOME/.ssh" && touch "$HOME/.ssh/authorized_keys" && chmod 700 "$HOME/.ssh" && chmod 600 "$HOME/.ssh/authorized_keys" && (grep -qxF '${key}' "$HOME/.ssh/authorized_keys" || printf '%s\\n' '${key}' >> "$HOME/.ssh/authorized_keys")`
    try {
      await run("sshpass", ["-e", "ssh", ...sshArgs(host, true), install], {
        env: { ...process.env, SSHPASS: password }, timeout: 30_000, killSignal: "SIGKILL", maxBuffer: 64 * 1024,
      })
    } catch (error) {
      const failure = error as ExecFileException & { stderr?: string }
      if (failure.code === "ENOENT") throw new Error("sshpass is required for password-based SSH initialization on the Runner")
      if (failure.code === 5) throw new Error("SSH authentication failed. Check the username and password and whether password login is enabled on the device.")
      throw new Error((failure.stderr?.trim() || failure.message).replaceAll(password, "[redacted]"))
    }
    await run("ssh", [...sshArgs(host), "true"], { timeout: 15_000, killSignal: "SIGKILL" })
    await writeFile(join(dir, "host.json.tmp"), JSON.stringify(host), { mode: 0o600 })
    await rename(join(dir, "host.json.tmp"), join(dir, "host.json"))
    return host
  } finally {
    pending.delete(host.name)
  }
}
