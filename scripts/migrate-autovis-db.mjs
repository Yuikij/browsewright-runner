#!/usr/bin/env node
/**
 * One-time safe migration script from legacy `data/autovis.db` to unified `data/browsewright.db`.
 *
 * Guarantees:
 *   - NEVER mutates the source database in place (opens read-only and snapshots via VACUUM INTO).
 *   - Refuses to overwrite an existing target unless --force is passed (and backs up target first).
 *   - Runs the official app migrations (including v15 single `runs` table + legacy table pruning).
 *   - Verifies PRAGMA integrity_check, user_version, absence of task_runs, and prints row counts.
 *
 * Usage:
 *   node scripts/migrate-autovis-db.mjs [--source data/autovis.db] [--target data/browsewright.db] [--force]
 */
import { existsSync, copyFileSync, mkdirSync, rmSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { CURRENT_SCHEMA_VERSION, runMigrations } from "../apps/server/dist/db/migrations.js"

function parseArgs(argv) {
  let source = "data/autovis.db"
  let target = "data/browsewright.db"
  let force = false
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === "--source" && argv[i + 1]) {
      source = argv[++i]
    } else if (arg === "--target" && argv[i + 1]) {
      target = argv[++i]
    } else if (arg === "--force") {
      force = true
    } else if (arg === "--help" || arg === "-h") {
      console.log("Usage: node scripts/migrate-autovis-db.mjs [--source path] [--target path] [--force]")
      process.exit(0)
    } else {
      throw new Error(`Unknown argument: ${arg}`)
    }
  }
  return { source: resolve(source), target: resolve(target), force }
}

const escapeSqlString = (value) => value.replaceAll("'", "''")

const { source, target, force } = parseArgs(process.argv.slice(2))

if (!existsSync(source)) {
  console.error(`Source database not found: ${source}`)
  process.exit(1)
}
if (source === target) {
  console.error("Refusing to migrate source database in place. Choose a different --target path.")
  process.exit(1)
}
if (existsSync(target) && !force) {
  console.error(`Target database already exists: ${target}\nPass --force to back it up and replace it.`)
  process.exit(1)
}

mkdirSync(dirname(target), { recursive: true })

if (existsSync(target)) {
  const ts = new Date().toISOString().replace(/[:.]/g, "-")
  const backupPath = `${target}.pre-migrate.${ts}.sqlite`
  copyFileSync(target, backupPath)
  console.log(`Backed up existing target to: ${backupPath}`)
  for (const suffix of ["", "-wal", "-shm"]) {
    rmSync(target + suffix, { force: true })
  }
}

// Snapshot source safely without modifying it (folds WAL frames if present).
const reader = new DatabaseSync(source, { readOnly: true })
try {
  const srcVersion = reader.prepare("PRAGMA user_version").get()?.user_version ?? 0
  console.log(`Snapshotting source (${source}, user_version=${srcVersion}) -> ${target}`)
  reader.exec(`VACUUM INTO '${escapeSqlString(target)}'`)
} finally {
  reader.close()
}

// Run official migrations on the snapshot.
const db = new DatabaseSync(target)
try {
  db.exec("PRAGMA journal_mode = WAL")
  db.exec("PRAGMA foreign_keys = ON")
  runMigrations(db, { databaseFile: target, databaseExisted: false })

  const integrity = db.prepare("PRAGMA integrity_check").get()?.integrity_check
  if (integrity !== "ok") {
    throw new Error(`Integrity check failed: ${String(integrity)}`)
  }
  const finalVersion = Number(db.prepare("PRAGMA user_version").get()?.user_version ?? 0)
  if (finalVersion !== CURRENT_SCHEMA_VERSION) {
    throw new Error(`Schema version mismatch: expected ${CURRENT_SCHEMA_VERSION}, got ${finalVersion}`)
  }

  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
    .all()
    .map((r) => String(r.name))
  if (tables.includes("task_runs")) {
    throw new Error("Migration failed: legacy table task_runs still exists")
  }

  const count = (sql) => Number(db.prepare(sql).get()?.c ?? 0)
  const summary = {
    source,
    target,
    schemaVersion: finalVersion,
    integrity,
    tablesCount: tables.length,
    counts: {
      projects: count("SELECT COUNT(*) AS c FROM projects"),
      target_urls: count("SELECT COUNT(*) AS c FROM target_urls"),
      auth_profiles: count("SELECT COUNT(*) AS c FROM auth_profiles"),
      test_cases: count("SELECT COUNT(*) AS c FROM test_cases"),
      scripts: count("SELECT COUNT(*) AS c FROM scripts"),
      tasks: count("SELECT COUNT(*) AS c FROM tasks"),
      schedule_triggers: count("SELECT COUNT(*) AS c FROM schedule_triggers"),
      data_tables: tables.includes("data_tables") ? count("SELECT COUNT(*) AS c FROM data_tables") : 0,
      runs_step: count("SELECT COUNT(*) AS c FROM runs WHERE run_type = 'step'"),
      runs_workflow: count("SELECT COUNT(*) AS c FROM runs WHERE run_type = 'workflow'"),
      runs_total: count("SELECT COUNT(*) AS c FROM runs"),
    },
  }
  console.log(JSON.stringify(summary, null, 2))
} finally {
  db.close()
}
