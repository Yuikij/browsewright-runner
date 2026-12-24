import { DatabaseSync } from "node:sqlite"
import { type Identifier, type AuthProfile } from "@browsewright/shared"
import { mapAuthProfile, type AuthProfileRow } from "../mappers.js"
import { encryptStoredText } from "../secrets.js"

export class AuthProfileRepository {
  constructor(private db: DatabaseSync) {}

  public getById(id: Identifier): AuthProfile | null {
    const row = this.db
      .prepare(`SELECT * FROM auth_profiles WHERE id = ?`)
      .get(id) as AuthProfileRow | undefined
    return row ? mapAuthProfile(row) : null
  }

  public listByProjectId(projectId: Identifier): AuthProfile[] {
    const rows = this.db
      .prepare(`SELECT * FROM auth_profiles WHERE project_id = ? ORDER BY updated_at DESC`)
      .all(projectId) as unknown as AuthProfileRow[]
    return rows.map(mapAuthProfile)
  }

  public listAll(): AuthProfile[] {
    const rows = this.db
      .prepare(`SELECT * FROM auth_profiles ORDER BY updated_at DESC`)
      .all() as unknown as AuthProfileRow[]
    return rows.map(mapAuthProfile)
  }

  /**
   * 创建或更新登录态元数据。
   * 注意：ON CONFLICT 更新绝不覆盖 storage_state_json / last_refreshed_at / post_login_url_*，
   * 避免修改名称或 URL 时误清空已采集的登录态。
   */
  public upsert(profile: AuthProfile): AuthProfile {
    const now = new Date().toISOString()
    const stmt = this.db.prepare(`
      INSERT INTO auth_profiles (
        id, project_id, name, description, url, needs_stealth, source_case_id,
        validation_script_id, validation_script, validation_script_generated_at,
        use_persistent_profile, prerequisite_auth_profile_ids, created_at, updated_at
      )
      VALUES (
        @id, @projectId, @name, @description, @url, @needsStealth, @sourceCaseId,
        @validationScriptId, @validationScript, @validationScriptGeneratedAt,
        @usePersistentProfile, @prerequisiteAuthProfileIds, @createdAt, @updatedAt
      )
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        description = excluded.description,
        url = excluded.url,
        needs_stealth = excluded.needs_stealth,
        source_case_id = excluded.source_case_id,
        validation_script_id = excluded.validation_script_id,
        validation_script = excluded.validation_script,
        validation_script_generated_at = excluded.validation_script_generated_at,
        use_persistent_profile = excluded.use_persistent_profile,
        prerequisite_auth_profile_ids = excluded.prerequisite_auth_profile_ids,
        updated_at = excluded.updated_at
    `)

    stmt.run({
      id: profile.id,
      projectId: profile.projectId,
      name: profile.name,
      description: profile.description ?? null,
      url: (profile.url ?? "").trim(),
      needsStealth: profile.needsStealth ? 1 : 0,
      sourceCaseId: profile.sourceCaseId?.trim() || null,
      validationScriptId: profile.validationScriptId ?? null,
      validationScript: profile.validationScript ?? null,
      validationScriptGeneratedAt: profile.validationScriptGeneratedAt ?? null,
      usePersistentProfile: profile.usePersistentProfile === false ? 0 : 1,
      prerequisiteAuthProfileIds: profile.prerequisiteAuthProfileIds?.length
        ? JSON.stringify(profile.prerequisiteAuthProfileIds)
        : null,
      createdAt: profile.createdAt || now,
      updatedAt: now,
    })

    return this.getById(profile.id)!
  }

  public updateState(
    id: Identifier,
    storageStateJson: string | null,
    postLoginUrlAuto: string | null = null,
    urlOverride?: string,
  ): AuthProfile {
    const now = new Date().toISOString()
    const encryptedStorageStateJson = encryptStoredText(storageStateJson)
    if (urlOverride !== undefined && urlOverride.trim()) {
      this.db
        .prepare(`
          UPDATE auth_profiles
          SET storage_state_json = ?,
              last_refreshed_at = ?,
              post_login_url_auto = ?,
              url = CASE WHEN TRIM(COALESCE(url, '')) = '' THEN ? ELSE url END,
              updated_at = ?
          WHERE id = ?
        `)
        .run(
          encryptedStorageStateJson,
          storageStateJson ? now : null,
          postLoginUrlAuto,
          urlOverride.trim(),
          now,
          id,
        )
    } else {
      this.db
        .prepare(`
          UPDATE auth_profiles
          SET storage_state_json = ?,
              last_refreshed_at = ?,
              post_login_url_auto = ?,
              updated_at = ?
          WHERE id = ?
        `)
        .run(encryptedStorageStateJson, storageStateJson ? now : null, postLoginUrlAuto, now, id)
    }
    return this.getById(id)!
  }

  public setPostLoginUrlOverride(id: Identifier, overrideUrl: string | null): AuthProfile {
    const now = new Date().toISOString()
    this.db
      .prepare(`
        UPDATE auth_profiles
        SET post_login_url_override = ?, updated_at = ?
        WHERE id = ?
      `)
      .run(overrideUrl, now, id)
    return this.getById(id)!
  }

  public updateValidationScript(id: Identifier, code: string): void {
    const now = new Date().toISOString()
    this.db
      .prepare(`
        UPDATE auth_profiles
        SET validation_script = ?, validation_script_generated_at = ?, updated_at = ?
        WHERE id = ?
      `)
      .run(code, now, now, id)
  }

  public delete(id: Identifier): void {
    this.db.prepare(`DELETE FROM auth_profiles WHERE id = ?`).run(id)
  }
}
