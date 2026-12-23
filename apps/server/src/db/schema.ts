import { DatabaseSync } from "node:sqlite"

// This file defines the current schema snapshot for new databases only.
// Incremental schema changes must be added in db/migrations.ts.
export const createBaseSchema = (db: DatabaseSync) => {
  db.exec(`
    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL,
      test_base_url TEXT NOT NULL,
      version TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      name TEXT NOT NULL,
      description TEXT,
      items_json TEXT NOT NULL DEFAULT '[]',
      execution_mode TEXT,
      last_run_id TEXT,
      last_status TEXT,
      last_run_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS test_cases (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      case_code TEXT NOT NULL,
      module_name TEXT,
      module_id TEXT,
      purpose TEXT NOT NULL,
      dependency_case_ids TEXT NOT NULL DEFAULT '[]',
      auth_profile_id TEXT,
      url TEXT,
      needs_stealth INTEGER NOT NULL DEFAULT 0,
      steps TEXT NOT NULL,
      expected_result TEXT NOT NULL,
      test_type TEXT NOT NULL,
      bug_id TEXT,
      note TEXT,
      ai_script TEXT,
      contract TEXT,
      api_intended INTEGER NOT NULL DEFAULT 0,
      api_enabled INTEGER NOT NULL DEFAULT 0,
      latest_script_id TEXT,
      last_verified_run_id TEXT,
      last_verified_status TEXT,
      last_verified_at TEXT,
      created_at TEXT,
      updated_at TEXT,
      FOREIGN KEY(project_id) REFERENCES projects(id)
    );

    CREATE TABLE IF NOT EXISTS scripts (
      id TEXT PRIMARY KEY,
      test_case_id TEXT NOT NULL,
      version INTEGER NOT NULL,
      source TEXT NOT NULL,
      provider TEXT NOT NULL,
      prompt TEXT NOT NULL,
      code TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY(test_case_id) REFERENCES test_cases(id)
    );

    CREATE TABLE IF NOT EXISTS runs (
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
      FOREIGN KEY(project_id) REFERENCES projects(id)
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'user',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS user_sessions (
      token TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS modules (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      name TEXT NOT NULL,
      description TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY(project_id) REFERENCES projects(id)
    );

    CREATE TABLE IF NOT EXISTS auth_profiles (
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

    CREATE TABLE IF NOT EXISTS schedule_triggers (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      task_id TEXT NOT NULL,
      name TEXT NOT NULL DEFAULT '',
      kind TEXT NOT NULL,
      at_time TEXT,
      cron_expr TEXT,
      enabled INTEGER NOT NULL DEFAULT 1,
      last_fired_at TEXT,
      next_fire_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE,
      FOREIGN KEY(task_id) REFERENCES tasks(id) ON DELETE CASCADE
    );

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

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_tasks_project_id ON tasks(project_id);
    CREATE INDEX IF NOT EXISTS idx_test_cases_project_id ON test_cases(project_id);
    CREATE INDEX IF NOT EXISTS idx_test_cases_module_id ON test_cases(module_id);
    CREATE INDEX IF NOT EXISTS idx_scripts_test_case_id ON scripts(test_case_id);
    CREATE INDEX IF NOT EXISTS idx_runs_project_id ON runs(project_id);
    CREATE INDEX IF NOT EXISTS idx_runs_parent_run_id ON runs(parent_run_id);
    CREATE INDEX IF NOT EXISTS idx_runs_automation_id ON runs(automation_id);
    CREATE INDEX IF NOT EXISTS idx_runs_project_type_started ON runs(project_id, run_type, started_at DESC);
    CREATE INDEX IF NOT EXISTS idx_modules_project_id ON modules(project_id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_test_cases_project_case_code ON test_cases(project_id, case_code);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_modules_project_name ON modules(project_id, name);
    CREATE INDEX IF NOT EXISTS idx_auth_profiles_project_id ON auth_profiles(project_id);
    CREATE INDEX IF NOT EXISTS idx_schedule_triggers_project_id ON schedule_triggers(project_id);
    CREATE INDEX IF NOT EXISTS idx_schedule_triggers_task_id ON schedule_triggers(task_id);
    CREATE INDEX IF NOT EXISTS idx_user_sessions_user_id ON user_sessions(user_id);
    CREATE INDEX IF NOT EXISTS idx_user_sessions_expires_at ON user_sessions(expires_at);
  `)
}
