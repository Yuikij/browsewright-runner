import { Delivery } from "./db/delivery.js"
import { automationOverview } from "./db/overview.js"
import { existsSync, mkdirSync } from "node:fs"
import { join } from "node:path"
import { randomBytes } from "node:crypto"
import { DatabaseSync } from "node:sqlite"

import {
  clearRuns,
  deleteRunById,
  deleteModule,
  deleteProject,
  deleteScript,
  deleteSetting,
  deleteTestCase,
  deleteTask,
  getProject,
  getRun,
  getScript,
  getSetting,
  getTaskRun,
  getTestCase,
  getTask,
  insertScript,
  listActiveRunsForProject,
  listActiveTaskRunsForProject,
  listAllRuns,
  listAllTaskRuns,
  listDependentTestCasesForCase,
  listModules,
  listProjects,
  listRuns,
  listScriptsForTestCase,
  listTaskRuns,
  listTaskRunsForTask,
  listTestCases,
  listTasks,
  listUnifiedRuns,
  getUnifiedRunWithChildren,
  type ListUnifiedRunsOptions,
  setSetting,
  updateTestCaseContract,
  setTestCaseApiEnabled,
  setTestCaseApiIntended,
  updateTestCaseVerification,
  updateTaskLastRun,
  upsertModule,
  upsertProject,
  upsertRun,
  upsertTaskRun,
  upsertTestCase,
  upsertTask,
  listTaskCollections,
  getTaskCollection,
  upsertTaskCollection,
  deleteTaskCollection,
  listTaskCollectionRows,
  getTaskCollectionRow,
  upsertTaskCollectionRows,
  deleteTaskCollectionRow,
  reorderTaskCollectionRows,
  createTaskLink,
  getTaskLink,
  listTaskLinksForTask,
  bindTaskLinkRun,
  AuthProfileRepository,
  DataTableRepository,
  listScheduleTriggers,
  listScheduleTriggersForTask,
  listAllScheduleTriggers,
  getScheduleTrigger,
  upsertScheduleTrigger,
  deleteScheduleTrigger,
  updateScheduleTriggerFiredAt,
  updateScheduleTriggerNextFireAt,
  setScheduleTriggerEnabled,
  countUsers,
  createUserSession,
  deleteExpiredUserSessions,
  deleteUserSession,
  findUserBySessionToken,
  findUserByUsername,
  upsertUser,
} from "./db/repositories.js"
import { runMigrations } from "./db/migrations.js"
import type {
  AuthProfile,
  DataColumnType,
  DataTable,
  DataTableRow,
  DataTableRowPage,
  DataTableScriptApi,
  ExecutionRun,
  Module,
  Project,
  ScheduleTrigger,
  ScriptArtifact,
  Task,
  TaskCollection,
  TaskCollectionRow,
  TaskLink,
  TaskRun,
  TestCase,
  UpsertModuleRequest,
  UpsertProjectRequest,
  UpsertScheduleTriggerRequest,
  UpsertTaskCollectionRequest,
  UpsertTaskCollectionRowInput,
  UpsertTestCaseRequest,
  UpsertTaskRequest,
} from "@browsewright/shared"

import { authEnabled, hashPassword, sessionExpiresAt, verifyPassword, type AuthUser } from "./auth.js"
import { createExample } from "./db/example.js"
import { bootstrapDatabase } from "./db/bootstrap.js"

export class BrowsewrightDatabase {
  private readonly db: DatabaseSync
  readonly delivery:Delivery
  private readonly stateFile: string

  private readonly authProfilesRepo: AuthProfileRepository
  private readonly dataTablesRepo: DataTableRepository

  constructor(private readonly dataDir: string, appOrigin: string) {
    mkdirSync(dataDir, { recursive: true })
    this.stateFile = join(dataDir, "state.json")
    const databaseFile = join(dataDir, "browsewright.db")
    const databaseExisted = existsSync(databaseFile)
    this.db = new DatabaseSync(databaseFile)
    this.db.exec("PRAGMA journal_mode = WAL")
    this.db.exec("PRAGMA foreign_keys = ON")
    runMigrations(this.db, { databaseFile, databaseExisted })
    this.delivery=new Delivery(this.db)
    bootstrapDatabase(this.db, this.stateFile, appOrigin)
    this.ensureConfiguredUsers()
    this.authProfilesRepo = new AuthProfileRepository(this.db)
    this.dataTablesRepo = new DataTableRepository(this.db)
  }

  private ensureConfiguredUsers() {
    if (!authEnabled) return
    const nowTime = new Date().toISOString()
    const users: Array<{ username: string; password: string; role: AuthUser["role"] }> = []
    const adminUser = process.env.BROWSEWRIGHT_ADMIN_USER?.trim() || "admin"
    const adminPassword = process.env.BROWSEWRIGHT_ADMIN_PASSWORD?.trim()
    if (adminPassword) {
      users.push({ username: adminUser, password: adminPassword, role: "admin" })
    }

    for (const entry of (process.env.BROWSEWRIGHT_USERS ?? "").split(",")) {
      const [username, password, role] = entry.split(":").map((part) => part?.trim())
      if (!username || !password) continue
      users.push({ username, password, role: role === "admin" ? "admin" : "user" })
    }

    if (users.length === 0 && countUsers(this.db) === 0) {
      throw new Error("BROWSEWRIGHT_AUTH_ENABLED=true requires BROWSEWRIGHT_ADMIN_PASSWORD or BROWSEWRIGHT_USERS")
    }

    for (const user of users) {
      upsertUser(this.db, {
        id: `user_${Buffer.from(user.username).toString("hex").slice(0, 24)}`,
        username: user.username,
        passwordHash: hashPassword(user.password),
        role: user.role,
        now: nowTime,
      })
    }
  }

  automationOverview(projectId: string) { return automationOverview(this.db, projectId) }
  createExample(english: boolean) { return createExample(this.db, english) }
  getRawDb(): DatabaseSync { return this.db }

  listProjects(): Project[] {
    return listProjects(this.db)
  }

  getProject(projectId: string): Project | undefined {
    return getProject(this.db, projectId)
  }

  getSetting(key: string): string | null {
    return getSetting(this.db, key)
  }

  setSetting(key: string, value: string): void {
    setSetting(this.db, key, value)
  }

  deleteSetting(key: string): void {
    deleteSetting(this.db, key)
  }

  listAuthProfiles(projectId: string): AuthProfile[] {
    return this.authProfilesRepo.listByProjectId(projectId)
  }

  listAllAuthProfiles(): AuthProfile[] {
    return this.authProfilesRepo.listAll()
  }

  getAuthProfile(profileId: string): AuthProfile | undefined {
    return this.authProfilesRepo.getById(profileId) ?? undefined
  }

  upsertAuthProfile(input: AuthProfile): AuthProfile {
    return this.authProfilesRepo.upsert(input)
  }

  upsertAuthProfileState(
    profileId: string,
    storageStateJson: string | null,
    postLoginUrlAuto: string | null = null,
    urlOverride?: string,
  ) {
    return this.authProfilesRepo.updateState(profileId, storageStateJson, postLoginUrlAuto, urlOverride)
  }

  setAuthProfilePostLoginUrlOverride(profileId: string, overrideUrl: string | null) {
    return this.authProfilesRepo.setPostLoginUrlOverride(profileId, overrideUrl)
  }

  updateAuthProfileValidationScript(id: string, code: string) {
    this.authProfilesRepo.updateValidationScript(id, code)
  }

  deleteAuthProfile(id: string) {
    this.authProfilesRepo.delete(id)
  }

  // -- DataTable（项目级数据表）--

  listDataTables(projectId: string): DataTable[] {
    return this.dataTablesRepo.listByProject(projectId)
  }

  getDataTable(tableId: string): DataTable | undefined {
    return this.dataTablesRepo.getTable(tableId) ?? undefined
  }

  createDataTable(input: { projectId: string; name: string; description?: string }): DataTable {
    return this.dataTablesRepo.createTable(input)
  }

  updateDataTable(tableId: string, patch: { name?: string; description?: string }): DataTable {
    return this.dataTablesRepo.updateTable(tableId, patch)
  }

  deleteDataTable(tableId: string): void {
    this.dataTablesRepo.deleteTable(tableId)
  }

  addDataTableColumn(tableId: string, input: { name: string; type: DataColumnType }): DataTable {
    return this.dataTablesRepo.addColumn(tableId, input)
  }

  updateDataTableColumn(columnId: string, patch: { name?: string; type?: DataColumnType }): DataTable {
    return this.dataTablesRepo.updateColumn(columnId, patch)
  }

  deleteDataTableColumn(columnId: string): DataTable {
    return this.dataTablesRepo.deleteColumn(columnId)
  }

  listDataTableRows(tableId: string, options?: { limit?: number; offset?: number }): DataTableRowPage {
    return this.dataTablesRepo.listRows(tableId, options)
  }

  insertDataTableRow(tableId: string, data: Record<string, unknown>): DataTableRow {
    return this.dataTablesRepo.insertRow(tableId, data)
  }

  updateDataTableRow(rowId: string, data: Record<string, unknown>): DataTableRow {
    return this.dataTablesRepo.updateRow(rowId, data)
  }

  deleteDataTableRow(rowId: string): void {
    this.dataTablesRepo.deleteRow(rowId)
  }

  /** 构建绑定到某项目的脚本运行时 data-tables API（供 run.service / agent 注入沙箱）。 */
  createDataTableScriptApi(projectId: string, onLog?: (line: string) => void): DataTableScriptApi {
    return this.dataTablesRepo.createScriptApi(projectId, onLog)
  }

  listDependentTestCasesForCase(testCaseId: string): TestCase[] {
    return listDependentTestCasesForCase(this.db, testCaseId)
  }

  listTestCases(projectId: string): TestCase[] {
    return listTestCases(this.db, projectId)
  }

  listAllTestCases(): TestCase[] {
    return listTestCases(this.db)
  }

  getTestCase(testCaseId: string): TestCase | undefined {
    return getTestCase(this.db, testCaseId)
  }

  // -- Tasks --

  listTasks(projectId: string): Task[] {
    return listTasks(this.db, projectId)
  }

  getTask(taskId: string): Task | undefined {
    return getTask(this.db, taskId)
  }

  upsertTask(input: UpsertTaskRequest & { id: string }) {
    return upsertTask(this.db, input)
  }

  deleteTask(taskId: string) {
    deleteTask(this.db, taskId)
  }

  updateTaskLastRun(input: { taskId: string; lastRunId?: string; lastStatus?: TaskRun["status"]; lastRunAt?: string }) {
    updateTaskLastRun(this.db, input)
  }

  listScriptsForTestCase(testCaseId: string): ScriptArtifact[] {
    return listScriptsForTestCase(this.db, testCaseId)
  }

  getScript(scriptId: string): ScriptArtifact | undefined {
    return getScript(this.db, scriptId)
  }

  listRuns(projectId: string): ExecutionRun[] {
    return listRuns(this.db, projectId)
  }

  listTaskRuns(projectId: string): TaskRun[] {
    return listTaskRuns(this.db, projectId)
  }

  listTaskRunsForTask(taskId: string): TaskRun[] {
    return listTaskRunsForTask(this.db, taskId)
  }

  getTaskRun(taskRunId: string): TaskRun | undefined {
    return getTaskRun(this.db, taskRunId)
  }

  getRun(runId: string): ExecutionRun | undefined {
    return getRun(this.db, runId)
  }

  listAllRuns(): ExecutionRun[] {
    return listAllRuns(this.db)
  }

  listActiveRunsForProject(projectId: string): ExecutionRun[] {
    return listActiveRunsForProject(this.db, projectId)
  }

  listAllTaskRuns(): TaskRun[] {
    return listAllTaskRuns(this.db)
  }

  listActiveTaskRunsForProject(projectId: string): TaskRun[] {
    return listActiveTaskRunsForProject(this.db, projectId)
  }

  resolveUserBySessionToken(token: string | undefined): AuthUser | null {
    if (!token) return null
    return findUserBySessionToken(this.db, token, new Date().toISOString()) ?? null
  }

  login(username: string, password: string): { user: AuthUser; token: string } | null {
    const row = findUserByUsername(this.db, username.trim())
    if (!row || !verifyPassword(password, row.password_hash)) return null
    const token = randomBytes(32).toString("base64url")
    const nowTime = new Date().toISOString()
    createUserSession(this.db, {
      token,
      userId: row.id,
      expiresAt: sessionExpiresAt(),
      now: nowTime,
    })
    deleteExpiredUserSessions(this.db, nowTime)
    return {
      user: { id: row.id, username: row.username, role: row.role === "admin" ? "admin" : "user" },
      token,
    }
  }

  logoutToken(token: string | undefined) {
    if (token) deleteUserSession(this.db, token)
  }

  insertScript(script: ScriptArtifact) {
    insertScript(this.db, script)
  }

  deleteScript(scriptId: string) {
    deleteScript(this.db, scriptId)
  }

  updateTestCaseVerification(input: { testCaseId: string; runId?: string; status?: TestCase["lastVerifiedStatus"]; verifiedAt?: string }) {
    updateTestCaseVerification(this.db, input)
  }

  updateTestCaseContract(testCaseId: string, contract: TestCase["contract"] | null) {
    return updateTestCaseContract(this.db, testCaseId, contract ?? null)
  }

  setTestCaseApiEnabled(testCaseId: string, enabled: boolean) {
    return setTestCaseApiEnabled(this.db, testCaseId, enabled)
  }

  setTestCaseApiIntended(testCaseId: string, intended: boolean) {
    return setTestCaseApiIntended(this.db, testCaseId, intended)
  }

  upsertProject(input: UpsertProjectRequest & { id: string }) {
    return upsertProject(this.db, input)
  }

  deleteProject(projectId: string) {
    return deleteProject(this.db, projectId)
  }

  clearRuns(projectId: string) {
    return clearRuns(this.db, projectId)
  }

  deleteRun(runId: string) {
    deleteRunById(this.db, runId)
  }

  listUnifiedRuns(projectId: string, opts?: ListUnifiedRunsOptions) {
    return listUnifiedRuns(this.db, projectId, opts)
  }

  getUnifiedRunWithChildren(runId: string) {
    return getUnifiedRunWithChildren(this.db, runId)
  }

  upsertTestCase(input: UpsertTestCaseRequest & { id: string }) {
    return upsertTestCase(this.db, input)
  }

  deleteTestCase(testCaseId: string) {
    return deleteTestCase(this.db, testCaseId)
  }

  upsertRun(run: ExecutionRun) {
    upsertRun(this.db, run)
  }

  upsertTaskRun(taskRun: TaskRun) {
    upsertTaskRun(this.db, taskRun)
  }

  listModules(projectId: string): Module[] {
    return listModules(this.db, projectId)
  }

  upsertModule(input: UpsertModuleRequest & { id: string }) {
    return upsertModule(this.db, input)
  }

  deleteModule(moduleId: string) {
    deleteModule(this.db, moduleId)
  }

  // -- ScheduleTriggers --

  listScheduleTriggers(projectId: string): ScheduleTrigger[] {
    return listScheduleTriggers(this.db, projectId)
  }

  listScheduleTriggersForTask(taskId: string): ScheduleTrigger[] {
    return listScheduleTriggersForTask(this.db, taskId)
  }

  listAllScheduleTriggers(): ScheduleTrigger[] {
    return listAllScheduleTriggers(this.db)
  }

  getScheduleTrigger(id: string): ScheduleTrigger | undefined {
    return getScheduleTrigger(this.db, id)
  }

  upsertScheduleTrigger(input: UpsertScheduleTriggerRequest & { id: string }) {
    return upsertScheduleTrigger(this.db, input)
  }

  deleteScheduleTrigger(id: string) {
    deleteScheduleTrigger(this.db, id)
  }

  updateScheduleTriggerFiredAt(id: string, lastFiredAt: string, nextFireAt: string | null) {
    updateScheduleTriggerFiredAt(this.db, id, lastFiredAt, nextFireAt)
  }

  updateScheduleTriggerNextFireAt(id: string, nextFireAt: string | null) {
    updateScheduleTriggerNextFireAt(this.db, id, nextFireAt)
  }

  setScheduleTriggerEnabled(id: string, enabled: boolean) {
    setScheduleTriggerEnabled(this.db, id, enabled)
  }

  // -- TaskCollections --

  listTaskCollections(projectId: string): TaskCollection[] {
    return listTaskCollections(this.db, projectId)
  }

  getTaskCollection(collectionId: string): TaskCollection | undefined {
    return getTaskCollection(this.db, collectionId)
  }

  upsertTaskCollection(input: UpsertTaskCollectionRequest & { id: string; projectId: string }): TaskCollection {
    return upsertTaskCollection(this.db, input)
  }

  deleteTaskCollection(collectionId: string) {
    deleteTaskCollection(this.db, collectionId)
  }

  listTaskCollectionRows(collectionId: string): TaskCollectionRow[] {
    return listTaskCollectionRows(this.db, collectionId)
  }

  getTaskCollectionRow(rowId: string): TaskCollectionRow | undefined {
    return getTaskCollectionRow(this.db, rowId)
  }

  upsertTaskCollectionRows(collectionId: string, rows: UpsertTaskCollectionRowInput[], replaceAll = false): TaskCollectionRow[] {
    return upsertTaskCollectionRows(this.db, collectionId, rows, replaceAll)
  }

  deleteTaskCollectionRow(collectionId: string, rowId: string) {
    deleteTaskCollectionRow(this.db, collectionId, rowId)
  }

  reorderTaskCollectionRows(collectionId: string, rowIds: string[]) {
    reorderTaskCollectionRows(this.db, collectionId, rowIds)
  }

  // -- TaskLinks --

  createTaskLink(input: { id: string; projectId: string; taskId: string; label?: string }): TaskLink {
    return createTaskLink(this.db, input)
  }

  getTaskLink(linkId: string): TaskLink | undefined {
    return getTaskLink(this.db, linkId)
  }

  listTaskLinksForTask(taskId: string): TaskLink[] {
    return listTaskLinksForTask(this.db, taskId)
  }

  bindTaskLinkRun(linkId: string, taskRunId: string, triggeredAt: string): TaskLink | undefined {
    return bindTaskLinkRun(this.db, linkId, taskRunId, triggeredAt)
  }

}
