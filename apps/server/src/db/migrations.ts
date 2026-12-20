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
      ensureColumn(db, "auth_profile_states", "post_login_url_auto", "TEXT")
      ensureColumn(db, "auth_profile_states", "post_login_url_override", "TEXT")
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
      ensureColumn(db, "target_urls", "needs_stealth", "INTEGER DEFAULT 0")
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