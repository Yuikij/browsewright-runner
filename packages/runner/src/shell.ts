import { exec, execFile, type ExecFileException } from "node:child_process"
import { hostname } from "node:os"
import { resolve as resolvePath } from "node:path"
import { managedSshArgs } from "./ssh-hosts.js"

export interface ShellOptions {
  /** Managed connection name, or an OpenSSH destination/alias from the Runner user's SSH config. */
  host?: string
  /** Working directory on the Runner (use cd in a remote command). */
  cwd?: string
  timeoutMs?: number
}

export interface ShellResult {
  target: string
  cwd?: string
  exitCode: number | null
  stdout: string
  stderr: string
  durationMs: number
  error?: string
}

export const isShellEnabled = () => process.env.BROWSEWRIGHT_SHELL_ENABLED === "true"

export async function executeShell(
  command: string,
  options: ShellOptions = {},
  signal?: AbortSignal,
  onOutput?: (stream: "stdout" | "stderr", chunk: string) => void,
): Promise<ShellResult> {
  if (!isShellEnabled()) {
    throw new Error("Shell execution is disabled. Set BROWSEWRIGHT_SHELL_ENABLED=true on the Runner.")
  }
  const { host, cwd, timeoutMs = 30_000 } = options
  if (host && cwd) throw new Error("For SSH commands, set the remote directory with cd in the command.")
  const startedAt = Date.now()
  const target = host ? `ssh:${host}` : `runner:${hostname()}`
  const workingDirectory = host ? undefined : resolvePath(cwd ?? process.cwd())
  const execOptions = { cwd: workingDirectory, timeout: timeoutMs, signal, killSignal: "SIGKILL" as const, maxBuffer: 64 * 1024 }
  const remoteArgs = host ? (await managedSshArgs(host) ?? ["-o", "BatchMode=yes", "--", host]) : undefined

  return new Promise((resolve) => {
    const complete = (error: ExecFileException | null, stdout: string, stderr: string) => {
      resolve({
        target,
        cwd: workingDirectory,
        exitCode: error ? (typeof error.code === "number" ? error.code : null) : 0,
        stdout,
        stderr,
        durationMs: Date.now() - startedAt,
        ...(error && typeof error.code !== "number" ? {
          error: error.killed && error.code == null && !signal?.aborted
            ? `Shell command timed out after ${timeoutMs}ms`
            : error.message,
        } : {}),
      })
    }
    const child = remoteArgs
      ? execFile("ssh", [...remoteArgs, command], execOptions, complete)
      : exec(command, execOptions, complete)
    if (onOutput) {
      child.stdout?.on("data", (chunk) => onOutput("stdout", String(chunk)))
      child.stderr?.on("data", (chunk) => onOutput("stderr", String(chunk)))
    }
  })
}
