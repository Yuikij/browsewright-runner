import type { FastifyInstance } from "fastify"
import type {
  ApiEnvelope,
  AuthProfile,
  AuthProfileState,
  ImportAuthProfileStateRequest,
  UpdateAuthProfilePostLoginUrlRequest,
  UpsertAuthProfileRequest,
} from "@browsewright/shared"
import { store } from "../store.js"
import { wrapDeleteOperation } from "./errorHandlers.js"
import { buildStorageStateSummary, decorateAuthProfile, decorateAuthProfiles } from "../services/authProfile.utils.js"

export async function authProfilesRoutes(app: FastifyInstance) {
  app.get("/projects/:projectId/auth-profiles", async (request): Promise<ApiEnvelope<AuthProfile[]>> => {
    const { projectId } = request.params as { projectId: string }
    const profiles = await store.listAuthProfiles(projectId)
    return { data: decorateAuthProfiles(profiles) }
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
      "无法删除该登录态配置：该配置正在被其他资源引用。请先解除相关引用后再删除。"
    )
    return { data: undefined }
  })

  // 手动覆盖 / 清除"登录后 URL"：override 与 auto 互不影响，下次刷新只覆盖 auto。
  app.patch("/auth-profiles/:profileId/states/:targetUrlId/post-login-url", async (request, reply): Promise<ApiEnvelope<AuthProfileState>> => {
    const { profileId, targetUrlId } = request.params as { profileId: string; targetUrlId: string }
    const body = (request.body ?? {}) as UpdateAuthProfilePostLoginUrlRequest
    const state = await store.setAuthProfileStatePostLoginUrl(profileId, targetUrlId, body.postLoginUrl ?? null)
    reply.code(200)
    return {
      data: {
        ...state,
        storageStateSummary: buildStorageStateSummary(state.storageStateJson),
        postLoginUrl: state.postLoginUrlOverride ?? state.postLoginUrlAuto,
      },
    }
  })

  // 导入外部采集的登录态：把用户本机真浏览器（含 Chrome 插件）采集到的 storageState 直接写入。
  app.post("/auth-profiles/:profileId/states/import", async (request, reply): Promise<ApiEnvelope<AuthProfileState>> => {
    const { profileId } = request.params as { profileId: string }
    const body = (request.body ?? {}) as ImportAuthProfileStateRequest
    if (!body.projectId || !body.storageStateJson) {
      reply.code(400)
      throw new Error("缺少 projectId 或 storageStateJson")
    }
    const state = await store.importAuthProfileState(profileId, {
      projectId: body.projectId,
      targetUrlId: body.targetUrlId,
      storageStateJson: body.storageStateJson,
      postLoginUrl: body.postLoginUrl,
    })
    reply.code(200)
    return {
      data: {
        ...state,
        storageStateSummary: buildStorageStateSummary(state.storageStateJson),
        postLoginUrl: state.postLoginUrlOverride ?? state.postLoginUrlAuto,
      },
    }
  })

  // 手动刷新登录态：跑 sourceCase + 把 storageState 落到指定 targetUrl 行。
  app.post("/auth-profiles/:profileId/refresh-state", async (request, reply): Promise<ApiEnvelope<{ runId: string; targetUrlId: string; testBaseUrl: string }>> => {
    const { profileId } = request.params as { profileId: string }
    const body = (request.body ?? {}) as { targetUrlId?: string }
    if (!body.targetUrlId) {
      reply.code(400)
      throw new Error("缺少 targetUrlId")
    }
    const result = await store.startRefreshAuthProfileState(profileId, body.targetUrlId)
    reply.code(202)
    return { data: result }
  })
}
