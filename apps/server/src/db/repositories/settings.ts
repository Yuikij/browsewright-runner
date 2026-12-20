import type { DatabaseSync } from "node:sqlite"
import { now } from "../shared.js"

export const getSetting = (db: DatabaseSync, key: string): string | null => {
  const row = db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as { value?: string } | undefined
  return row?.value ?? null
}

export const setSetting = (db: DatabaseSync, key: string, value: string): void => {
  db.prepare(`
    INSERT INTO settings (key, value, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET
      value = excluded.value,
      updated_at = excluded.updated_at
  `).run(key, value, now())
}

export const deleteSetting = (db: DatabaseSync, key: string): void => {
  db.prepare("DELETE FROM settings WHERE key = ?").run(key)
}
