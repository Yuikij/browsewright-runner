import type { TaskLink } from "@browsewright/shared"
import { request } from "./api"
import { apiRoutes } from "./apiRoutes"
import { buildTaskLinkShareUrl, copyTextToClipboard } from "./utils"

/**
 * Mints a brand-new unique per-instance task link (`/r/lnk_xxxxxxxx`)
 * and copies its full URL to the clipboard.
 */
export async function mintAndCopyTaskLink(taskId: string, label?: string): Promise<string | null> {
  const res = await request<TaskLink>(apiRoutes.tasks.createLink(taskId), {
    method: "POST",
    body: JSON.stringify(label ? { label } : {}),
  })
  const url = buildTaskLinkShareUrl(res.data.id)
  const copied = await copyTextToClipboard(url)
  return copied ? url : url
}
