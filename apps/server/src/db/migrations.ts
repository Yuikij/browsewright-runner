import { deliverySchema } from "./delivery.js"
import { basename, dirname, join } from "node:path"
import type { DatabaseSync } from "node:sqlite"

import { log } from "../log.js"
import { createBaseSchema } from "./schema.js"

type DatabaseMigration = {
  version: number
  name: string
  run: (db: DatabaseSync) => void
}

const migrations: DatabaseMigration[] = [
  {
    version: 1,
    name: "base_schema",
    run: (db) => {
      createBaseSchema(db)
    },
  },
  {
    version: 2,
    name: "auth_profiles_validation_columns",
    run: (db) => {
      ensureColumn(db, "auth_profiles", "validation_script", "TEXT")
      ensureColumn(db, "auth_profiles", "validation_script_generated_at", "TEXT")
    },
  },
  {
    version: 3,
    name: "auth_profile_state_post_login_columns",
    run: (db) => {
      if (hasTable(db, "auth_profile_states")) {
        ensureColumn(db, "auth_profile_states", "post_login_url_auto", "TEXT")
        ensureColumn(db, "auth_profile_states", "post_login_url_override", "TEXT")
      }
    },
  },
  {
    version: 4,
    name: "task_run_agent_tracking_columns",
    run: (db) => {
      if (hasTable(db, "task_runs")) {
        ensureColumn(db, "task_runs", "current_agent_id", "TEXT")
        ensureColumn(db, "task_runs", "last_agent_id", "TEXT")
      }
      if (hasTable(db, "agent_sessions")) {
        ensureColumn(db, "agent_sessions", "task_run_id", "TEXT")
        ensureColumn(db, "agent_sessions", "direct_result", "TEXT")
      }
    },
  },
  {
    version: 5,
    name: "test_case_target_url_id",
    run: (db) => {
      ensureColumn(db, "test_cases", "target_url_id", "TEXT")
    },
  },
  {
    version: 6,
    name: "target_url_needs_stealth",
    run: (db) => {
      if (hasTable(db, "target_urls")) {
        ensureColumn(db, "target_urls", "needs_stealth", "INTEGER DEFAULT 0")
      }
    },
  },
  {
    version: 7,
    name: "test_case_api_contract_columns",
    run: (db) => {
      ensureColumn(db, "test_cases", "contract", "TEXT")
      ensureColumn(db, "test_cases", "api_enabled", "INTEGER NOT NULL DEFAULT 0")
    },
  },
  {
    version: 8,
    name: "test_case_api_intended",
    run: (db) => {
      ensureColumn(db, "test_cases", "api_intended", "INTEGER NOT NULL DEFAULT 0")
    },
  },
  {
    version: 9,
    name: "auth_profile_use_persistent_profile",
    run: (db) => {
      // 默认开（1）：老 profile 升级后即享持久 profile，配合 storageState 播种向后兼容。
      ensureColumn(db, "auth_profiles", "use_persistent_profile", "INTEGER NOT NULL DEFAULT 1")
    },
  },
  {
    version: 10,
    name: "data_tables",
    run: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS data_tables (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL,
          name TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS data_table_columns (
          id TEXT PRIMARY KEY,
          table_id TEXT NOT NULL,
          name TEXT NOT NULL,
          type TEXT NOT NULL DEFAULT 'string',
          position INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          FOREIGN KEY(table_id) REFERENCES data_tables(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS data_table_rows (
          id TEXT PRIMARY KEY,
          table_id TEXT NOT NULL,
          data_json TEXT NOT NULL DEFAULT '{}',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          FOREIGN KEY(table_id) REFERENCES data_tables(id) ON DELETE CASCADE
        );

        CREATE UNIQUE INDEX IF NOT EXISTS idx_data_tables_project_name ON data_tables(project_id, name);
        CREATE UNIQUE INDEX IF NOT EXISTS idx_data_table_columns_table_name ON data_table_columns(table_id, name);
        CREATE INDEX IF NOT EXISTS idx_data_table_columns_table_id ON data_table_columns(table_id, position ASC);
        CREATE INDEX IF NOT EXISTS idx_data_table_rows_table_id ON data_table_rows(table_id, created_at ASC);
      `)
    },
  },
  {
    version: 11,
    name: "auth_profile_prerequisites",
    run: (db) => {
      // 前置登录态多选：JSON 数组存 profile id 列表，手动登录沙盒启动时按顺序注入。
      ensureColumn(db, "auth_profiles", "prerequisite_auth_profile_ids", "TEXT")
    },
  },
  {
    version: 12,
    name: "run_api_result",
    run: (db) => ensureColumn(db, "runs", "api_result", "TEXT"),
  },
  { version:13,name:"releases_agent_access_and_plan_history",run:deliverySchema },
  {
    version: 14,
    name: "settings_table",
    run: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS settings (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
      `)
    },
  },
  {
    version: 15,
    name: "unified_runs_table_and_prune_legacy",
    run: (db) => {
      const safeParse = (raw: unknown, fallback: unknown) => {
        if (typeof raw !== "string" || !raw) return fallback
        try {
          return JSON.parse(raw)
        } catch {
          return fallback
        }
      }

      const needsRebuild = !hasColumn(db, "runs", "run_type") || hasTable(db, "task_runs")
      if (needsRebuild) {
        db.exec(`
          DROP TABLE IF EXISTS runs_v15;
          CREATE TABLE runs_v15 (
            id TEXT PRIMARY KEY,
            project_id TEXT NOT NULL,
            run_type TEXT NOT NULL DEFAULT 'step',
            parent_run_id TEXT,
            automation_id TEXT,
            test_case_id TEXT,
            script_id TEXT,
            kind TEXT NOT NULL DEFAULT 'execution',
            batch_order INTEGER,
            status TEXT NOT NULL,
            started_at TEXT NOT NULL,
            finished_at TEXT,
            current_viewport TEXT NOT NULL DEFAULT '',
            live_viewport TEXT,
            pending_human_handoff TEXT,
            orchestration_phase TEXT,
            current_precondition_case_id TEXT,
            completed_precondition_case_ids TEXT,
            precondition_summary TEXT,
            runtime_outputs TEXT,
            api_result TEXT,
            summary_json TEXT,
            logs TEXT NOT NULL DEFAULT '[]',
            steps TEXT NOT NULL DEFAULT '[]',
            artifacts TEXT NOT NULL DEFAULT '[]',
            test_base_url TEXT NOT NULL DEFAULT '',
            target_url_id TEXT,
            FOREIGN KEY(project_id) REFERENCES projects(id)
          );
        `)

        if (hasTable(db, "runs")) {
          const parentExpr = hasColumn(db, "runs", "parent_run_id")
            ? "parent_run_id"
            : hasColumn(db, "runs", "task_run_id")
              ? "task_run_id"
              : "NULL"
          const autoExpr = hasColumn(db, "runs", "automation_id") ? "automation_id" : "test_case_id"
          const runTypeExpr = hasColumn(db, "runs", "run_type") ? "run_type" : "'step'"
          const apiResultExpr = hasColumn(db, "runs", "api_result") ? "api_result" : "NULL"
          const summaryExpr = hasColumn(db, "runs", "summary_json") ? "summary_json" : "NULL"
          const targetUrlExpr = hasColumn(db, "runs", "target_url_id") ? "target_url_id" : "NULL"
          const liveViewportExpr = hasColumn(db, "runs", "live_viewport") ? "live_viewport" : "NULL"
          const handoffExpr = hasColumn(db, "runs", "pending_human_handoff") ? "pending_human_handoff" : "NULL"
          const phaseExpr = hasColumn(db, "runs", "orchestration_phase") ? "orchestration_phase" : "NULL"
          const curPreExpr = hasColumn(db, "runs", "current_precondition_case_id") ? "current_precondition_case_id" : "NULL"
          const donePreExpr = hasColumn(db, "runs", "completed_precondition_case_ids") ? "completed_precondition_case_ids" : "NULL"
          const preSumExpr = hasColumn(db, "runs", "precondition_summary") ? "precondition_summary" : "NULL"
          const outputsExpr = hasColumn(db, "runs", "runtime_outputs") ? "runtime_outputs" : "NULL"
          const batchExpr = hasColumn(db, "runs", "batch_order") ? "batch_order" : "NULL"
          const kindExpr = hasColumn(db, "runs", "kind") ? "kind" : "'execution'"
          const baseUrlExpr = hasColumn(db, "runs", "test_base_url") ? "test_base_url" : "''"

          db.exec(`
            INSERT INTO runs_v15 (
              id, project_id, run_type, parent_run_id, automation_id, test_case_id, script_id, kind, batch_order,
              status, started_at, finished_at, current_viewport, live_viewport, pending_human_handoff,
              orchestration_phase, current_precondition_case_id, completed_precondition_case_ids, precondition_summary,
              runtime_outputs, api_result, summary_json, logs, steps, artifacts, test_base_url, target_url_id
            )
            SELECT
              id, project_id, ${runTypeExpr}, ${parentExpr}, ${autoExpr}, test_case_id, script_id, ${kindExpr}, ${batchExpr},
              status, started_at, finished_at, current_viewport, ${liveViewportExpr}, ${handoffExpr},
              ${phaseExpr}, ${curPreExpr}, ${donePreExpr}, ${preSumExpr},
              ${outputsExpr}, ${apiResultExpr}, ${summaryExpr}, logs, steps, artifacts, ${baseUrlExpr}, ${targetUrlExpr}
            FROM runs
          `)
        }

        if (hasTable(db, "task_runs")) {
          const rows = db.prepare("SELECT * FROM task_runs").all() as Array<Record<string, unknown>>
          const insertWorkflow = db.prepare(`
            INSERT OR REPLACE INTO runs_v15 (
              id, project_id, run_type, parent_run_id, automation_id, test_case_id, script_id, kind, batch_order,
              status, started_at, finished_at, current_viewport, live_viewport, pending_human_handoff,
              orchestration_phase, current_precondition_case_id, completed_precondition_case_ids, precondition_summary,
              runtime_outputs, api_result, summary_json, logs, steps, artifacts, test_base_url, target_url_id
            ) VALUES (?, ?, 'workflow', NULL, ?, NULL, NULL, 'execution', NULL, ?, ?, ?, '', NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, ?, ?, '[]', '[]', ?, ?)
          `)
          for (const row of rows) {
            const summary = {
              taskId: String(row.task_id),
              totalCount: Number(row.total_count ?? 0),
              queuedCount: Number(row.queued_count ?? 0),
              runningCount: Number(row.running_count ?? 0),
              passedCount: Number(row.passed_count ?? 0),
              failedCount: Number(row.failed_count ?? 0),
              skippedCount: Number(row.skipped_count ?? 0),
              runIds: safeParse(row.run_ids, []),
              currentRunId: row.current_run_id ? String(row.current_run_id) : undefined,
              scheduleTriggerId: row.schedule_trigger_id ? String(row.schedule_trigger_id) : undefined,
              attemptNo: row.attempt_no !== null && row.attempt_no !== undefined ? Number(row.attempt_no) : undefined,
              parentTaskRunId: row.parent_task_run_id ? String(row.parent_task_run_id) : undefined,
              effectiveTaskMode: safeParse(row.effective_task_mode, undefined),
            }
            insertWorkflow.run(
              String(row.id),
              String(row.project_id),
              String(row.task_id),
              String(row.status),
              String(row.started_at),
              row.finished_at ? String(row.finished_at) : null,
              JSON.stringify(summary),
              typeof row.logs === "string" ? row.logs : "[]",
              typeof row.test_base_url === "string" ? row.test_base_url : "",
              row.target_url_id ? String(row.target_url_id) : null,
            )
          }
        }

        db.exec(`
          DROP TABLE IF EXISTS runs;
          DROP TABLE IF EXISTS task_runs;
          ALTER TABLE runs_v15 RENAME TO runs;
        `)
      }

      db.exec(`
        CREATE INDEX IF NOT EXISTS idx_runs_project_id ON runs(project_id);
        CREATE INDEX IF NOT EXISTS idx_runs_parent_run_id ON runs(parent_run_id);
        CREATE INDEX IF NOT EXISTS idx_runs_automation_id ON runs(automation_id);
        CREATE INDEX IF NOT EXISTS idx_runs_project_type_started ON runs(project_id, run_type, started_at DESC);
      `)

      const deadTables = [
        "agent_steps",
        "agent_sessions",
        "git_auth_profiles",
        "llm_session",
        "llm_states",
        "project_workspaces",
        "recorder_sessions",
        "task_control_commands",
        "task_leases",
        "validation_tasks",
      ]
      for (const table of deadTables) {
        db.exec(`DROP TABLE IF EXISTS ${table};`)
      }
    },
  },
  {
    version: 16,
    name: "flatten_auth_profiles_and_drop_target_urls",
    run: (db) => {
      type TargetMeta = { url: string; label: string; needsStealth: number; isPrimary: number }
      type StateRow = {
        auth_profile_id: string
        target_url_id: string
        storage_state_json: string | null
        last_refreshed_at: string | null
        post_login_url_auto: string | null
        post_login_url_override: string | null
        updated_at: string
      }

      const targetUrlById = new Map<string, TargetMeta>()
      if (hasTable(db, "target_urls")) {
        const hasStealthCol = hasColumn(db, "target_urls", "needs_stealth")
        const hasPrimaryCol = hasColumn(db, "target_urls", "is_primary")
        const rows = db.prepare("SELECT * FROM target_urls").all() as Array<Record<string, unknown>>
        for (const r of rows) {
          targetUrlById.set(String(r.id), {
            url: typeof r.url === "string" ? r.url : "",
            label: typeof r.label === "string" ? r.label : "",
            needsStealth: hasStealthCol && Number(r.needs_stealth ?? 0) === 1 ? 1 : 0,
            isPrimary: hasPrimaryCol && Number(r.is_primary ?? 0) === 1 ? 1 : 0,
          })
        }
      }

      const projectBaseUrlById = new Map<string, string>()
      if (hasTable(db, "projects")) {
        const rows = db.prepare("SELECT id, test_base_url FROM projects").all() as Array<{ id: string; test_base_url: string }>
        for (const r of rows) projectBaseUrlById.set(r.id, r.test_base_url ?? "")
      }

      const statesByProfile = new Map<string, StateRow[]>()
      if (hasTable(db, "auth_profile_states")) {
        const hasAuto = hasColumn(db, "auth_profile_states", "post_login_url_auto")
        const hasOverride = hasColumn(db, "auth_profile_states", "post_login_url_override")
        const rows = db
          .prepare("SELECT * FROM auth_profile_states ORDER BY (storage_state_json IS NULL) ASC, updated_at DESC")
          .all() as Array<Record<string, unknown>>
        for (const r of rows) {
          const pid = String(r.auth_profile_id)
          const list = statesByProfile.get(pid) ?? []
          list.push({
            auth_profile_id: pid,
            target_url_id: String(r.target_url_id),
            storage_state_json: typeof r.storage_state_json === "string" ? r.storage_state_json : null,
            last_refreshed_at: typeof r.last_refreshed_at === "string" ? r.last_refreshed_at : null,
            post_login_url_auto: hasAuto && typeof r.post_login_url_auto === "string" ? r.post_login_url_auto : null,
            post_login_url_override:
              hasOverride && typeof r.post_login_url_override === "string" ? r.post_login_url_override : null,
            updated_at: typeof r.updated_at === "string" ? r.updated_at : new Date().toISOString(),
          })
          statesByProfile.set(pid, list)
        }
      }

      const caseTargetByAuthProfile = new Map<string, Set<string>>()
      const testCaseRows = hasTable(db, "test_cases")
        ? (db.prepare("SELECT id, project_id, auth_profile_id, " + (hasColumn(db, "test_cases", "target_url_id") ? "target_url_id" : "NULL AS target_url_id") + " FROM test_cases").all() as Array<{
            id: string
            project_id: string
            auth_profile_id: string | null
            target_url_id: string | null
          }>)
        : []
      for (const tc of testCaseRows) {
        if (tc.auth_profile_id && tc.target_url_id) {
          const set = caseTargetByAuthProfile.get(tc.auth_profile_id) ?? new Set<string>()
          set.add(tc.target_url_id)
          caseTargetByAuthProfile.set(tc.auth_profile_id, set)
        }
      }

      // Drop auth_profile_states before rebuilding auth_profiles because its FK references auth_profiles(id).
      if (hasTable(db, "auth_profile_states")) {
        db.exec("DROP TABLE auth_profile_states;")
      }
      const migratedProfileUrl = new Map<string, string>()
      if (hasTable(db, "auth_profiles")) {
        const oldProfiles = db.prepare("SELECT * FROM auth_profiles").all() as Array<Record<string, unknown>>
        db.exec(`
          DROP TABLE IF EXISTS auth_profiles_v16;
          CREATE TABLE auth_profiles_v16 (
            id TEXT PRIMARY KEY,
            project_id TEXT NOT NULL,
            name TEXT NOT NULL,
            description TEXT,
            url TEXT NOT NULL DEFAULT '',
            needs_stealth INTEGER NOT NULL DEFAULT 0,
            source_case_id TEXT,
            validation_script_id TEXT,
            validation_script TEXT,
            validation_script_generated_at TEXT,
            storage_state_json TEXT,
            last_refreshed_at TEXT,
            post_login_url_auto TEXT,
            post_login_url_override TEXT,
            use_persistent_profile INTEGER NOT NULL DEFAULT 1,
            prerequisite_auth_profile_ids TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE
          );
        `)
        const insertProfile = db.prepare(`
          INSERT INTO auth_profiles_v16 (
            id, project_id, name, description, url, needs_stealth, source_case_id,
            validation_script_id, validation_script, validation_script_generated_at,
            storage_state_json, last_refreshed_at, post_login_url_auto, post_login_url_override,
            use_persistent_profile, prerequisite_auth_profile_ids, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        for (const p of oldProfiles) {
          const id = String(p.id)
          const projectId = String(p.project_id)
          const name = String(p.name ?? "")
          const states = statesByProfile.get(id) ?? []
          const referencedTargets = caseTargetByAuthProfile.get(id)
          let chosen: StateRow | undefined
          if (states.length === 1) {
            chosen = states[0]
          } else if (states.length > 1) {
            const lowerName = name.trim().toLowerCase()
            chosen =
              states.find((s) => {
                const label = (targetUrlById.get(s.target_url_id)?.label ?? "").trim().toLowerCase()
                return label && lowerName && (label === lowerName || lowerName.includes(label) || label.includes(lowerName))
              }) ??
              states.find((s) => referencedTargets?.has(s.target_url_id)) ??
              states[0]
          }
          const matchedTarget = chosen ? targetUrlById.get(chosen.target_url_id) : undefined
          const existingUrl = typeof p.url === "string" ? p.url.trim() : ""
          const url =
            matchedTarget?.url?.trim() ||
            chosen?.post_login_url_override?.trim() ||
            chosen?.post_login_url_auto?.trim() ||
            existingUrl ||
            projectBaseUrlById.get(projectId)?.trim() ||
            ""
          const needsStealth =
            matchedTarget?.needsStealth ??
            (p.needs_stealth !== undefined && Number(p.needs_stealth) === 1 ? 1 : 0)
          migratedProfileUrl.set(id, url)
          insertProfile.run(
            id,
            projectId,
            name,
            typeof p.description === "string" ? p.description : null,
            url,
            needsStealth,
            typeof p.source_case_id === "string" && p.source_case_id.trim() ? p.source_case_id : null,
            typeof p.validation_script_id === "string" ? p.validation_script_id : null,
            typeof p.validation_script === "string" ? p.validation_script : null,
            typeof p.validation_script_generated_at === "string" ? p.validation_script_generated_at : null,
            chosen?.storage_state_json ?? (typeof p.storage_state_json === "string" ? p.storage_state_json : null),
            chosen?.last_refreshed_at ?? (typeof p.last_refreshed_at === "string" ? p.last_refreshed_at : null),
            chosen?.post_login_url_auto ?? (typeof p.post_login_url_auto === "string" ? p.post_login_url_auto : null),
            chosen?.post_login_url_override ??
              (typeof p.post_login_url_override === "string" ? p.post_login_url_override : null),
            p.use_persistent_profile === 0 ? 0 : 1,
            typeof p.prerequisite_auth_profile_ids === "string" ? p.prerequisite_auth_profile_ids : null,
            typeof p.created_at === "string" ? p.created_at : new Date().toISOString(),
            typeof p.updated_at === "string" ? p.updated_at : new Date().toISOString(),
          )
        }
        db.exec(`
          DROP TABLE auth_profiles;
          ALTER TABLE auth_profiles_v16 RENAME TO auth_profiles;
          CREATE INDEX IF NOT EXISTS idx_auth_profiles_project_id ON auth_profiles(project_id);
        `)
      }

      const migratedCaseDefaultUrl = new Map<string, string>()
      if (hasTable(db, "test_cases")) {
        ensureColumn(db, "test_cases", "url", "TEXT")
        ensureColumn(db, "test_cases", "needs_stealth", "INTEGER NOT NULL DEFAULT 0")
        const updateCase = db.prepare("UPDATE test_cases SET url = ?, needs_stealth = ? WHERE id = ?")
        for (const tc of testCaseRows) {
          const target = tc.target_url_id ? targetUrlById.get(tc.target_url_id) : undefined
          if (target?.url) {
            updateCase.run(target.url, target.needsStealth, tc.id)
            migratedCaseDefaultUrl.set(tc.id, target.url)
          } else if (tc.auth_profile_id && migratedProfileUrl.get(tc.auth_profile_id)) {
            migratedCaseDefaultUrl.set(tc.id, migratedProfileUrl.get(tc.auth_profile_id)!)
          }
        }
      }

      if (hasTable(db, "tasks")) {
        const taskRows = db.prepare("SELECT id, items_json FROM tasks").all() as Array<{ id: string; items_json: string | null }>
        const updateTask = db.prepare("UPDATE tasks SET items_json = ? WHERE id = ?")
        for (const tr of taskRows) {
          if (!tr.items_json) continue
          let items: Array<Record<string, unknown>>
          try {
            const parsed = JSON.parse(tr.items_json)
            if (!Array.isArray(parsed)) continue
            items = parsed as Array<Record<string, unknown>>
          } catch {
            continue
          }
          let changed = false
          const nextItems = items.map((item) => {
            if (!("targetUrlId" in item)) return item
            changed = true
            const { targetUrlId, ...rest } = item
            const target = typeof targetUrlId === "string" ? targetUrlById.get(targetUrlId) : undefined
            const caseId = typeof rest.caseId === "string" ? rest.caseId : ""
            const defaultUrl = migratedCaseDefaultUrl.get(caseId) ?? ""
            if (target?.url && (!defaultUrl || target.url !== defaultUrl) && !rest.url) {
              return { ...rest, url: target.url }
            }
            return rest
          })
          if (changed) {
            updateTask.run(JSON.stringify(nextItems), tr.id)
          }
        }
      }

      if (hasTable(db, "test_cases") && hasColumn(db, "test_cases", "target_url_id")) {
        db.exec("ALTER TABLE test_cases DROP COLUMN target_url_id")
      }
      if (hasTable(db, "runs") && hasColumn(db, "runs", "target_url_id")) {
        db.exec("ALTER TABLE runs DROP COLUMN target_url_id")
      }
      db.exec(`
        DROP INDEX IF EXISTS idx_target_urls_project_id;
        DROP INDEX IF EXISTS idx_target_urls_project_url;
        DROP INDEX IF EXISTS idx_auth_profile_states_target_url;
        DROP TABLE IF EXISTS auth_profile_states;
        DROP TABLE IF EXISTS target_urls;
      `)
    },
  },
  {
    version: 17,
    name: "add_task_collections",
    run(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS task_collections (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL,
          name TEXT NOT NULL,
          description TEXT,
          columns_json TEXT NOT NULL DEFAULT '[]',
          hidden_builtins_json TEXT NOT NULL DEFAULT '[]',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_task_collections_project_id ON task_collections(project_id);

        CREATE TABLE IF NOT EXISTS task_collection_rows (
          id TEXT PRIMARY KEY,
          collection_id TEXT NOT NULL,
          position INTEGER NOT NULL DEFAULT 0,
          task_id TEXT,
          cells_json TEXT NOT NULL DEFAULT '{}',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          FOREIGN KEY (collection_id) REFERENCES task_collections(id) ON DELETE CASCADE,
          FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE SET NULL
        );
        CREATE INDEX IF NOT EXISTS idx_task_collection_rows_collection_pos ON task_collection_rows(collection_id, position);
        CREATE INDEX IF NOT EXISTS idx_task_collection_rows_task_id ON task_collection_rows(task_id);
      `)
    },
  },
  {
    version: 18,
    name: "add_task_artifact_policy",
    run(db) {
      if (hasTable(db, "tasks")) {
        ensureColumn(db, "tasks", "artifact_policy", "TEXT")
      }
    },
  },
  {
    version: 19,
    name: "add_task_links",
    run(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS task_links (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL,
          task_id TEXT NOT NULL,
          task_run_id TEXT,
          label TEXT,
          created_at TEXT NOT NULL,
          triggered_at TEXT,
          FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
          FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_task_links_task_id ON task_links(task_id);
        CREATE INDEX IF NOT EXISTS idx_task_links_project_id ON task_links(project_id);
      `)
    },
  },
  {
    version: 20,
    name: "permanent_agent_grants",
    run(db) {
      db.exec(`
        CREATE TABLE agent_grants_v20 (
          id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          digest TEXT UNIQUE NOT NULL, scope TEXT NOT NULL, created_at TEXT NOT NULL,
          expires_at TEXT, revoked_at TEXT
        );
      `)
      db.prepare(`
        INSERT INTO agent_grants_v20 (id, project_id, digest, scope, created_at, expires_at, revoked_at)
        SELECT id, project_id, digest, scope, created_at,
          CASE WHEN revoked_at IS NULL AND expires_at > ? THEN NULL ELSE expires_at END,
          revoked_at
        FROM agent_grants
      `).run(new Date().toISOString())
      db.exec(`
        DROP TABLE agent_grants;
        ALTER TABLE agent_grants_v20 RENAME TO agent_grants;
      `)
    },
  },
  {
    version: 21,
    name: "oauth_browser_mcp_tables",
    run(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS oauth_clients (
          client_id TEXT PRIMARY KEY,
          client_name TEXT,
          redirect_uris_json TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS oauth_codes (
          code_hash TEXT PRIMARY KEY,
          client_id TEXT NOT NULL,
          redirect_uri TEXT NOT NULL,
          code_challenge TEXT NOT NULL,
          scopes_json TEXT NOT NULL,
          resource TEXT,
          expires_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS oauth_tokens (
          token_hash TEXT PRIMARY KEY,
          kind TEXT NOT NULL,
          client_id TEXT NOT NULL,
          scopes_json TEXT NOT NULL,
          issued_at INTEGER NOT NULL,
          expires_at INTEGER NOT NULL,
          revoked INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS oauth_pairing (
          id TEXT PRIMARY KEY,
          code_hash TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          expires_at INTEGER NOT NULL,
          attempts_left INTEGER NOT NULL,
          used INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS oauth_pairing_ip_hits (
          ip TEXT PRIMARY KEY,
          count INTEGER NOT NULL,
          reset_at INTEGER NOT NULL
        );
      `)
    },
  },
]

const hasTable = (db: DatabaseSync, tableName: string) => {
  const row = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(tableName) as { name?: string } | undefined
  return Boolean(row?.name)
}

const hasColumn = (db: DatabaseSync, tableName: string, columnName: string) => {
  if (!hasTable(db, tableName)) return false
  const columns = db.prepare(`PRAGMA table_info(${tableName})`).all() as Array<{ name: string }>
  return columns.some((column) => column.name === columnName)
}

const ensureColumn = (db: DatabaseSync, tableName: string, columnName: string, definition: string) => {
  const columns = db.prepare(`PRAGMA table_info(${tableName})`).all() as Array<{ name: string }>
  if (columns.some((column) => column.name === columnName)) {
    return
  }

  db.exec(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${definition}`)
}

const ensureMigrationTable = (db: DatabaseSync) => {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    )
  `)
}

const listAppliedMigrationVersions = (db: DatabaseSync) => {
  const rows = db.prepare("SELECT version FROM schema_migrations ORDER BY version ASC").all() as Array<{ version: number }>
  return new Set(rows.map((row) => row.version))
}

const getHighestAppliedMigrationVersion = (db: DatabaseSync) => {
  const row = db.prepare("SELECT MAX(version) as version FROM schema_migrations").get() as { version: number | null }
  return row.version ?? 0
}

const hasUserSchemaObjects = (db: DatabaseSync) => {
  const row = db.prepare(`
    SELECT name
    FROM sqlite_master
    WHERE type IN ('table', 'index', 'view', 'trigger')
      AND name NOT LIKE 'sqlite_%'
      AND name != 'schema_migrations'
    LIMIT 1
  `).get() as { name?: string } | undefined

  return Boolean(row?.name)
}

const escapeSqlString = (value: string) => value.replaceAll("'", "''")

const createPreMigrationBackup = (db: DatabaseSync, databaseFile: string) => {
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-")
  const fileBaseName = basename(databaseFile).replace(/\.db$/i, "") || basename(databaseFile)
  const backupFile = join(dirname(databaseFile), `${fileBaseName}.backup.${timestamp}.sqlite`)
  db.exec(`VACUUM INTO '${escapeSqlString(backupFile)}'`)
  return backupFile
}

const recordAppliedMigration = (db: DatabaseSync, migration: DatabaseMigration) => {
  db.prepare("INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)").run(
    migration.version,
    migration.name,
    new Date().toISOString(),
  )
  db.exec(`PRAGMA user_version = ${migration.version}`)
}

export const CURRENT_SCHEMA_VERSION = migrations[migrations.length - 1]?.version ?? 0

export const runMigrations = (
  db: DatabaseSync,
  options: {
    databaseFile: string
    databaseExisted: boolean
  },
) => {
  ensureMigrationTable(db)

  const appliedVersions = listAppliedMigrationVersions(db)
  const pendingMigrations = migrations.filter((migration) => !appliedVersions.has(migration.version))

  if (pendingMigrations.length === 0) {
    const currentVersion = getHighestAppliedMigrationVersion(db)
    if (currentVersion > 0) {
      db.exec(`PRAGMA user_version = ${currentVersion}`)
    }
    return
  }

  if (options.databaseExisted && hasUserSchemaObjects(db)) {
    const backupFile = createPreMigrationBackup(db, options.databaseFile)
    log.info("db.migration.backup_created", { backupFile })
  }

  for (const migration of pendingMigrations) {
    db.exec("BEGIN IMMEDIATE")
    try {
      migration.run(db)
      recordAppliedMigration(db, migration)
      db.exec("COMMIT")
      log.info("db.migration.applied", {
        version: migration.version,
        name: migration.name,
      })
    } catch (error) {
      db.exec("ROLLBACK")
      throw new Error(
        `Failed to apply database migration v${migration.version} (${migration.name}): ${error instanceof Error ? error.message : String(error)}`,
      )
    }
  }
}
