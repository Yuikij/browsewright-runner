import { BrowsewrightDatabase } from "../db.js"
import { knowledgeService } from "../knowledge.js"
import { createId, removeArtifactDirs } from "./common.js"
import { type SuiteService } from "./suite.service.js"
import {
  type AuthProfile,
  type TestCase,
  type UpsertAuthProfileRequest,
  type UpsertModuleRequest,
  type UpsertProjectRequest,
  type UpsertTestCaseRequest,
} from "@browsewright/shared"

export class ProjectService {
  constructor(
    private readonly db: BrowsewrightDatabase,
    private readonly suiteService: SuiteService,
  ) {}

  public async saveProject(input: UpsertProjectRequest) {
    return this.db.upsertProject({
      ...input,
      id: input.id ?? createId("project"),
    })
  }

  public async deleteProject(projectId: string) {
    await knowledgeService.removeProject(projectId)
    const artifactIds = this.db.deleteProject(projectId)
    await removeArtifactDirs(artifactIds)
  }

  public async clearRuns(projectId: string) {
    const deletedRunIds = this.db.clearRuns(projectId)
    await removeArtifactDirs(deletedRunIds)
  }

  public async saveTestCase(input: UpsertTestCaseRequest) {
    let caseCode = input.caseCode
    if (!caseCode || !caseCode.trim()) {
      const existing = this.db.listTestCases(input.projectId)
      caseCode = `CASE_${String(existing.length + 1).padStart(3, "0")}`
    }

    const normalizedDependencyCaseIds = this.suiteService.normalizeDependencyCaseIds(input.dependencyCaseIds)

    if (normalizedDependencyCaseIds.length > 0) {
      const draftCase: TestCase = {
        id: input.id ?? createId("case_draft"),
        projectId: input.projectId,
        caseCode,
        moduleName: input.moduleName,
        moduleId: input.moduleId,
        purpose: input.purpose ?? "",
        dependencyCaseIds: normalizedDependencyCaseIds,
        authProfileId: input.authProfileId,
        url: input.url,
        needsStealth: input.needsStealth,
        steps: input.steps,
        expectedResult: input.expectedResult,
        testType: input.testType,
        bugId: input.bugId,
        note: input.note,
        aiScript: input.aiScript,
      }
      this.suiteService.buildPreconditionPlan(draftCase)
    }

    return this.db.upsertTestCase({
      ...input,
      dependencyCaseIds: normalizedDependencyCaseIds,
      caseCode,
      id: input.id ?? createId("case"),
    })
  }

  public async deleteTestCase(testCaseId: string) {
    const targetCase = this.db.getTestCase(testCaseId)
    if (!targetCase) {
      throw new Error("Test case not found")
    }

    const dependentCases = this.db.listDependentTestCasesForCase(testCaseId)
    if (dependentCases.length > 0) {
      throw new Error(`该测试用例已被以下用例作为依赖用例引用，无法删除：${dependentCases.map((item) => item.caseCode).join(", ")}`)
    }

    const authProfiles = this.db.listAuthProfiles(targetCase.projectId)
    const referencingProfiles = authProfiles.filter((profile) => profile.sourceCaseId === testCaseId)
    if (referencingProfiles.length > 0) {
      throw new Error(`该测试用例被以下登录态配置引用，无法删除：${referencingProfiles.map((item) => item.name).join(", ")}。请先删除相关登录态配置或修改其源用例。`)
    }

    const artifactIds = this.db.deleteTestCase(testCaseId)
    await removeArtifactDirs(artifactIds)
  }

  public async listModules(projectId: string) {
    return this.db.listModules(projectId)
  }

  public async saveModule(input: UpsertModuleRequest) {
    return this.db.upsertModule({
      ...input,
      id: input.id ?? createId("mod"),
    })
  }

  public async deleteModule(moduleId: string) {
    this.db.deleteModule(moduleId)
  }

  public async getDashboard(projectId?: string, recorderSessions: import("@browsewright/shared").RecorderSession[] = []) {
    const projects = this.db.listProjects()
    const activeProjectId = projectId ?? projects[0]?.id
    return {
      projects,
      modules: activeProjectId ? this.db.listModules(activeProjectId) : [],
      tasks: activeProjectId ? this.db.listTasks(activeProjectId) : [],
      testCases: activeProjectId ? this.db.listTestCases(activeProjectId) : [],
      authProfiles: activeProjectId ? this.db.listAuthProfiles(activeProjectId) : [],
      scripts: activeProjectId
        ? this.db
            .listTestCases(activeProjectId)
            .flatMap((item) => this.db.listScriptsForTestCase(item.id))
        : [],
      runs: activeProjectId ? this.db.listRuns(activeProjectId) : [],
      taskRuns: activeProjectId ? this.db.listTaskRuns(activeProjectId) : [],
      recorderSessions,
    }
  }

  public async saveAuthProfile(input: UpsertAuthProfileRequest) {
    const existing = input.id ? this.db.getAuthProfile(input.id) : undefined
    const id = input.id ?? createId("auth_profile")
    const sourceCaseId = input.sourceCaseId !== undefined
      ? (input.sourceCaseId?.trim() || undefined)
      : existing?.sourceCaseId
    if (sourceCaseId) {
      const tc = this.db.getTestCase(sourceCaseId)
      if (!tc || tc.projectId !== input.projectId) {
        throw Object.assign(new Error("指定的登录脚本用例不存在或不属于当前工作区。"), { statusCode: 400 })
      }
    }
    const projectProfileIds = new Set(this.db.listAuthProfiles(input.projectId).map((profile) => profile.id))
    const prerequisiteAuthProfileIds = (input.prerequisiteAuthProfileIds ?? existing?.prerequisiteAuthProfileIds ?? [])
      .filter((profileId, index, list) => profileId !== id && projectProfileIds.has(profileId) && list.indexOf(profileId) === index)
    const hasValidationScriptInput = input.validationScript !== undefined
    const trimmedValidationScript = hasValidationScriptInput ? (input.validationScript?.trim() || undefined) : undefined
    return this.db.upsertAuthProfile({
      id,
      projectId: input.projectId,
      name: input.name,
      description: input.description !== undefined ? input.description : existing?.description,
      url: input.url !== undefined ? input.url.trim() : (existing?.url ?? ""),
      needsStealth: input.needsStealth !== undefined ? Boolean(input.needsStealth) : (existing?.needsStealth ?? false),
      sourceCaseId,
      validationScriptId: input.validationScriptId !== undefined ? input.validationScriptId : existing?.validationScriptId,
      validationScript: hasValidationScriptInput ? trimmedValidationScript : existing?.validationScript,
      validationScriptGeneratedAt: hasValidationScriptInput
        ? (trimmedValidationScript ? new Date().toISOString() : undefined)
        : existing?.validationScriptGeneratedAt,
      storageStateJson: existing?.storageStateJson,
      lastRefreshedAt: existing?.lastRefreshedAt,
      postLoginUrlAuto: existing?.postLoginUrlAuto,
      postLoginUrlOverride: existing?.postLoginUrlOverride,
      usePersistentProfile: input.usePersistentProfile ?? existing?.usePersistentProfile ?? true,
      prerequisiteAuthProfileIds,
      createdAt: existing?.createdAt ?? new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    } as AuthProfile)
  }
}
