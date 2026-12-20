import type { FastifyInstance } from "fastify"
import type {
  ApiEnvelope,
  AuthProfile,
  ImportAuthProfileStateRequest,
  UpdateAuthProfilePostLoginUrlRequest,
  UpsertAuthProfileRequest,
} from "@browsewright/shared"
import { store } from "../store.js"
import { wrapDeleteOperation } from "./errorHandlers.js"
import { decorateAuthProfile, decorateAuthProfiles } from "../services/authProfile.utils.js"

const redactAuthProfile = (profile: AuthProfile) => {
  const { storageStateJson: _secret, ...safe } = decorateAuthProfile(profile)!
  return { ...safe, hasSession: Boolean(profile.storageStateJson) }
}

export async function authProfilesRoutes(app: FastifyInstance) {
  app.get("/projects/:projectId/auth-profiles", async (request): Promise<ApiEnvelope<AuthProfile[]>> => {
    const { projectId } = request.params as { projectId: string }
    const profiles = await store.listAuthProfiles(projectId)
    return { data: decorateAuthProfiles(profiles) }
  })

  app.post("/projects/:projectId/auth-profiles", async (request) => {
    const { projectId } = request.params as { projectId: string }
    const body = (request.body ?? {}) as Omit<UpsertAuthProfileRequest, "projectId">
    const saved = await store.saveAuthProfile({ ...body, projectId })
    return { data: redactAuthProfile(saved) }
  })

  app.delete("/projects/:projectId/auth-profiles/:profileId", async (request, reply) => {
    const { projectId, profileId } = request.params as { projectId: string; profileId: string }
    const existing = await store.getAuthProfile(profileId)
    if (!existing || existing.projectId !== projectId) {
      reply.code(404)
      return { message: "Auth profile not found" }
    }
    await wrapDeleteOperation(
      () => store.deleteAuthProfile(profileId),
      "无法删除该登录态配置：该配置正在被其他资源引用。请先解除相关引用后再删除。",
    )
    return { data: true }
  })

  app.get("/auth-profiles/:profileId", async (request): Promise<ApiEnvelope<AuthProfile | null>> => {
    const { profileId } = request.params as { profileId: string }
    const profile = await store.getAuthProfile(profileId)
    return { data: decorateAuthProfile(profile) ?? null }
  })

  app.post("/auth-profiles", async (request): Promise<ApiEnvelope<AuthProfile>> => {
    const profile = await store.saveAuthProfile(request.body as UpsertAuthProfileRequest)
    return { data: decorateAuthProfile(profile)! }
  })

  app.delete("/auth-profiles/:profileId", async (request): Promise<ApiEnvelope<void>> => {
    const { profileId } = request.params as { profileId: string }
    await wrapDeleteOperation(
      () => store.deleteAuthProfile(profileId),
      "无法删除该登录态配置：该配置正在被其他资源引用。请先解除相关引用后再删除。",
    )
    return { data: undefined }
  })

  // 手动覆盖 / 清除"登录后 URL"：override 与 auto 互不影响，下次刷新只覆盖 auto。
  app.patch("/auth-profiles/:profileId/post-login-url", async (request): Promise<ApiEnvelope<AuthProfile>> => {
    const { profileId } = request.params as { profileId: string }
    const body = (request.body ?? {}) as UpdateAuthProfilePostLoginUrlRequest
    const updated = await store.setAuthProfilePostLoginUrl(profileId, body.postLoginUrl ?? null)
    return { data: decorateAuthProfile(updated)! }
  })

  // 导入外部采集的登录态（storageState JSON）。
  const handleImport = async (request: { params: unknown; body: unknown }, reply: { code: (n: number) => void }) => {
    const { profileId } = request.params as { profileId: string }
    const body = (request.body ?? {}) as ImportAuthProfileStateRequest
    if (!body.projectId || !body.storageStateJson) {
      reply.code(400)
      throw new Error("缺少 projectId 或 storageStateJson")
    }
    const updated = await store.importAuthProfileState(profileId, {
      projectId: body.projectId,
      storageStateJson: body.storageStateJson,
      url: body.url,
      postLoginUrl: body.postLoginUrl,
    })
    reply.code(200)
    return { data: decorateAuthProfile(updated)! }
  }
  app.post("/auth-profiles/:profileId/import", handleImport)
  app.post("/auth-profiles/:profileId/states/import", handleImport)

  // 从本机已开启 CDP 调试端口的 Chrome/Chromium 一键采集指定域名登录态并加密落库（绝不向调用方回传原始 Cookie）。
  const handleImportCdp = async (request: { params: unknown; body: unknown }, reply: { code: (n: number) => void }) => {
    const { profileId } = request.params as { profileId: string }
    const body = (request.body ?? {}) as {
      projectId?: string
      cdpUrl?: string
      domains?: string[]
      url?: string
      postLoginUrl?: string
    }
    if (!body.projectId) {
      reply.code(400)
      throw new Error("缺少 projectId")
    }
    const imported = await store.importAuthProfileStateFromCdp(profileId, {
      projectId: body.projectId,
      cdpUrl: body.cdpUrl,
      domains: body.domains,
      url: body.url,
      postLoginUrl: body.postLoginUrl,
    })
    reply.code(200)
    return {
      data: {
        ...redactAuthProfile(imported.profile),
        postLoginUrl: imported.postLoginUrl,
        cookieCount: imported.cookieCount,
        originCount: imported.originCount,
        domains: imported.domains,
      },
    }
  }
  app.post("/auth-profiles/:profileId/import-cdp", handleImportCdp)
  app.post("/auth-profiles/:profileId/states/import-cdp", handleImportCdp)

  // 项目作用域版本（供 workspace 授权域与 MCP bw_config 调用；仅返回脱敏计数摘要）。
  app.post("/projects/:projectId/auth-profiles/:profileId/import-cdp", async (request, reply) => {
    const { projectId, profileId } = request.params as { projectId: string; profileId: string }
    const body = (request.body ?? {}) as {
      cdpUrl?: string
      domains?: string[]
      url?: string
      postLoginUrl?: string
    }
    const imported = await store.importAuthProfileStateFromCdp(profileId, {
      projectId,
      cdpUrl: body.cdpUrl,
      domains: body.domains,
      url: body.url,
      postLoginUrl: body.postLoginUrl,
    })
    reply.code(200)
    return {
      data: {
        profileId,
        url: imported.profile.url,
        cookieCount: imported.cookieCount,
        originCount: imported.originCount,
        domains: imported.domains,
        lastRefreshedAt: imported.profile.lastRefreshedAt,
        postLoginUrl: imported.postLoginUrl,
      },
    }
  })

  // 手动刷新登录态：运行配置的 sourceCase 并写回 AuthProfile。
  app.post(
    "/auth-profiles/:profileId/refresh-state",
    async (request, reply): Promise<ApiEnvelope<{ runId: string; testBaseUrl: string }>> => {
      const { profileId } = request.params as { profileId: string }
      const result = await store.startRefreshAuthProfileState(profileId)
      reply.code(202)
      return { data: result }
    },
  )
}
