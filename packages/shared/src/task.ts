import type { Identifier } from "./core.js"
import type { TaskRun } from "./run.js"

export type TaskRunStatus =
  | "queued"
  | "running"
  | "paused"
  | "cancelling"
  | "cancelled"
  | "interrupted"
  | "passed"
  | "failed"
export type TaskRunVerificationStatus = "passed" | "failed"
export type ScheduleTriggerKind = "at" | "cron"
export type TaskKind = "run" | "task-run" | "recorder"
export type TaskControlAction = "pause" | "resume" | "cancel"
export type TaskItemFailurePolicy = "stop" | "continue"
export type TaskItemWhen = "on_success" | "always"
export type TaskArtifactPolicy = "always" | "on_failure" | "none"

/**
 * 任务（Task）是可持久化、可编辑的编排实体，取代了原先"测试集 + 调度触发器"的双重概念。
 * - `items`：有序的用例列表，每项可指定自己的初始 URL（缺省回落项目主域名）。
 * - `executionMode`：oneshot / polling / deadline，控制一次触发如何展开为真实执行。
 * - 触发器（ScheduleTrigger）通过 taskId 绑定到任务上，只负责"什么时候触发"。
 */
export interface Task {
  id: Identifier
  projectId: Identifier
  name: string
  description?: string
  items: TaskItem[]
  executionMode?: TaskModeConfig
  artifactPolicy?: TaskArtifactPolicy
  lastRunId?: Identifier
  lastStatus?: TaskRunStatus
  lastRunAt?: string
  createdAt: string
  updatedAt: string
}

/** 任务编排中的一项：一条用例 + 可选登录态覆盖（切登录态自动联动其 URL）与可选 URL 覆盖。 */
export interface TaskItem {
  caseId: Identifier
  /**
   * 本步骤使用的登录态覆盖：
   * - `undefined`（默认）：继承脚本自身的 authProfileId；
   * - `null`：显式不使用登录态；
   * - `"auth_..."`：使用指定登录态，若未显式填 `url`，bw.baseUrl 自动切到该登录态的 url。
   */
  authProfileId?: Identifier | null
  /** 可选 URL 覆盖（最高优先级，仅在本步骤需要指定与登录态/脚本不同的地址时填写）。 */
  url?: string
  /** 该用例失败后的编排行为：stop=终止后续普通步骤；continue=记录失败但继续执行后续步骤。默认 stop。 */
  onFailure?: TaskItemFailurePolicy
  /**
   * 何时执行该步骤：
   * - `on_success`（默认）：前面主链未中止时执行；
   * - `always`：即使前面步骤失败中止了主链，仍继续执行（用于 ToB 后置清理 / teardown）。
   * 显式取消任务（cancel）仍会跳过后续步骤。
   */
  when?: TaskItemWhen
  /**
   * 续用上一个用例的会话：以上一用例结束时的登录态（storage state）与停留页面作为本用例的起点，
   * 并继承执行链中已产出的 outputs。仅当上一用例执行通过时生效；首个用例忽略该配置。
   */
  continueSession?: boolean
  /**
   * 本用例是否使用反检测有头模式（真实 Chrome）的覆盖开关：
   * - `undefined`（默认）：继承所用登录态/脚本的 needsStealth；
   * - `true` / `false`：强制开 / 关。
   * 最终仍受 STEALTH_REPLAY / STEALTH_ALWAYS 环境变量钳制。
   */
  stealth?: boolean
}

/**
 * 任务执行模式。控制一次"触发"如何展开为一组真实的脚本执行：
 * - `oneshot`：默认；只跑一次，遇错即终止。
 * - `polling`：到点起一次后，按 intervalMs 循环重跑，直到达到 stopOn 条件或达到 maxAttempts。适用于秒杀、抢票"反复刷新直到成功"。
 * - `deadline`：一种"调度执行策略"，不自带时间。目标时刻来自绑定的触发器（At 的 atTime / Cron 的下一次触发）；
 *   调度器在目标时刻前用系统估算的预热提前量提前启动任务（浏览器实例化 + 登录态 + 首页 + 前置预热），
 *   runner 在目标脚本正文前自动 `schedule.waitUntil(目标时刻)` 卡点执行。预热提前量与脚本超时窗口都由系统决定，无需用户配置。
 *   手动"立即执行"没有目标时刻，则退化为普通预热执行（不卡点）。
 */
export type TaskModeConfig =
  | { kind: "oneshot" }
  | {
      kind: "polling"
      /** 两次 attempt 之间的间隔毫秒数。 */
      intervalMs: number
      /** 最多重试次数（含首次）。 */
      maxAttempts: number
      /** 何时停止：success = 出现一次成功就停；exhausted = 跑满 maxAttempts。 */
      stopOn?: "success" | "exhausted"
      /** 单次 attempt 的脚本超时；默认沿用 runner 默认 5 分钟。 */
      attemptTimeoutMs?: number
    }
  | { kind: "deadline" }

export interface ScheduleTrigger {
  id: Identifier
  projectId: Identifier
  /** 触发的任务；任务自带执行模式、有序用例与每项初始 URL，触发器只负责"什么时候触发"。 */
  taskId: Identifier
  name: string
  kind: ScheduleTriggerKind
  /** kind=at 时为目标 ISO 时刻；cron 时忽略。 */
  atTime?: string
  /** kind=cron 时为标准 5 字段表达式（分 时 日 月 周）；at 时忽略。 */
  cronExpr?: string
  enabled: boolean
  lastFiredAt?: string
  nextFireAt?: string
  createdAt: string
  updatedAt: string
}

/**
 * 每次「复制直达链接」签发的独立运行实例链接（`/r/:linkId`）：
 * - 签发时不立即创建空运行记录；
 * - 首次打开链接时原子触发一次 TaskRun 并永久绑定；
 * - 后续再打开永远展示这一次的结果/录屏/截图，除非显式点击「重新运行」。
 */
export interface TaskLink {
  id: Identifier
  projectId: Identifier
  taskId: Identifier
  taskRunId?: Identifier | null
  label?: string
  shareUrl?: string
  createdAt: string
  triggeredAt?: string | null
}

export interface OpenTaskLinkResponse {
  link: TaskLink
  task: Task
  taskRun: TaskRun | null
  autoStarted: boolean
}
