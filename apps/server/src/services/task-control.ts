import type { TaskControlAction, TaskKind } from "@browsewright/shared"

export type TaskControllerState = "running" | "paused" | "cancelling"

export interface TaskController {
  readonly kind: TaskKind
  readonly id: string
  readonly projectId?: string
  readonly testCaseId?: string
  readonly signal: AbortSignal
  state: TaskControllerState
  waitIfPaused(): Promise<void>
  pause(): boolean
  resume(): boolean
  cancel(reason?: string): boolean
  onCancel(handler: () => void | Promise<void>): void
  onPauseChange(handler: (paused: boolean) => void): () => void
}

export interface CreateTaskControllerOptions {
  kind: TaskKind
  id: string
  projectId?: string
  testCaseId?: string
  applyAction?: (action: TaskControlAction) => boolean | Promise<boolean>
}

interface ManagedTaskController {
  controller: TaskController
  applyAction?: (action: TaskControlAction) => boolean | Promise<boolean>
}

function makeController(opts: CreateTaskControllerOptions): TaskController {
  const abortController = new AbortController()
  let state: TaskControllerState = "running"
  let pausePromise: Promise<void> | null = null
  let pauseResolver: (() => void) | null = null
  const cancelHandlers: Array<() => void | Promise<void>> = []
  const pauseListeners = new Set<(paused: boolean) => void>()

  const notifyPause = (paused: boolean) => {
    for (const listener of pauseListeners) {
      try {
        listener(paused)
      } catch {
        // listener errors should not affect the controller
      }
    }
  }

  return {
    kind: opts.kind,
    id: opts.id,
    projectId: opts.projectId,
    testCaseId: opts.testCaseId,
    signal: abortController.signal,
    get state() {
      return state
    },
    set state(value: TaskControllerState) {
      state = value
    },
    async waitIfPaused() {
      if (abortController.signal.aborted) {
        throw new Error("Task cancelled")
      }
      if (pausePromise) {
        await pausePromise
      }
      if (abortController.signal.aborted) {
        throw new Error("Task cancelled")
      }
    },
    pause() {
      if (state !== "running") return false
      state = "paused"
      pausePromise = new Promise<void>((resolve) => {
        pauseResolver = resolve
      })
      notifyPause(true)
      return true
    },
    resume() {
      if (state !== "paused") return false
      state = "running"
      const resolver = pauseResolver
      pauseResolver = null
      pausePromise = null
      notifyPause(false)
      resolver?.()
      return true
    },
    cancel(reason?: string) {
      if (abortController.signal.aborted) return false
      state = "cancelling"
      abortController.abort(reason ? new Error(reason) : undefined)
      const resolver = pauseResolver
      pauseResolver = null
      pausePromise = null
      resolver?.()
      for (const handler of cancelHandlers) {
        try {
          const ret = handler()
          if (ret && typeof (ret as Promise<unknown>).then === "function") {
            void (ret as Promise<unknown>).catch(() => undefined)
          }
        } catch {
          // ignore
        }
      }
      return true
    },
    onCancel(handler) {
      cancelHandlers.push(handler)
    },
    onPauseChange(handler) {
      pauseListeners.add(handler)
      return () => {
        pauseListeners.delete(handler)
      }
    },
  }
}

export class TaskControlRegistry {
  private readonly controllers = new Map<string, ManagedTaskController>()

  public create(opts: CreateTaskControllerOptions): TaskController {
    if (this.controllers.has(opts.id)) {
      const error = new Error("该任务已有一个正在运行的实例。请先取消进行中的任务后重试。") as Error & { code?: string }
      error.code = "TASK_LEASE_CONFLICT"
      throw error
    }
    const ctrl = makeController(opts)
    this.controllers.set(ctrl.id, { controller: ctrl, applyAction: opts.applyAction })
    return ctrl
  }

  public get(id: string): TaskController | undefined {
    return this.controllers.get(id)?.controller
  }

  public has(id: string): boolean {
    return this.controllers.has(id)
  }

  public async pause(id: string): Promise<boolean> {
    const managed = this.controllers.get(id)
    if (!managed) return false
    return managed.applyAction ? await managed.applyAction("pause") : managed.controller.pause()
  }

  public async resume(id: string): Promise<boolean> {
    const managed = this.controllers.get(id)
    if (!managed) return false
    return managed.applyAction ? await managed.applyAction("resume") : managed.controller.resume()
  }

  public async cancel(id: string, reason?: string): Promise<boolean> {
    const managed = this.controllers.get(id)
    if (!managed) return false
    return managed.applyAction ? await managed.applyAction("cancel") : managed.controller.cancel(reason)
  }

  public delete(id: string): void {
    this.controllers.delete(id)
  }

  public unregister(id: string): void {
    this.controllers.delete(id)
  }

  public list(): TaskController[] {
    return Array.from(this.controllers.values()).map((item) => item.controller)
  }

  public listByKind(kind: TaskKind): TaskController[] {
    return this.list().filter((ctrl) => ctrl.kind === kind)
  }

  public findActiveForCase(kind: TaskKind, testCaseId: string): TaskController | undefined {
    return this.list().find((ctrl) => ctrl.kind === kind && ctrl.testCaseId === testCaseId)
  }
}
