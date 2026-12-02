/**
 * The two settings tables, read and written (Keeper's Desk · Setup, M1).
 *
 * Takes a bare `bun:sqlite` database so the server entry point can read it
 * before the app (and the module registry) loads; see `boot.ts`.
 */
import type { Database } from 'bun:sqlite';
import { isSecret, SETTING_BY_KEY, secretHint, type SettingDef } from './registry.ts';
import { openSecret, sealSecret, settingsKey } from './crypto.ts';

export type StoredValue = {
  key: string;
  /** The plaintext; `null` for a secret this key file cannot open. */
  value: string | null;
  secret: boolean;
  hint: string;
  updated_at: string;
  updated_by: string;
};

export function hasSettingsTables(db: Database): boolean {
  const found = db
    .query<{ n: number }, []>(
      "SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name IN ('settings', 'settings_secrets')",
    )
    .get();
  return (found?.n ?? 0) === 2;
}

/**
 * Everything the desk has stored, secrets opened. A row whose key is no longer
 * in the registry is left out: the code that read it is gone.
 */
export function readStored(db: Database): Map<string, StoredValue> {
  const out = new Map<string, StoredValue>();
  if (!hasSettingsTables(db)) return out;
  const plain = db
    .query<{ key: string; value: string; updated_at: string; updated_by: string }, []>(
      'SELECT key, value, updated_at, updated_by FROM settings ORDER BY key',
    )
    .all();
  for (const row of plain) {
    const def = SETTING_BY_KEY.get(row.key);
    if (!def || def.envOnly || isSecret(def)) continue;
    out.set(row.key, { ...row, secret: false, hint: '' });
  }
  const sealed = db
    .query<{ key: string; ciphertext: string; hint: string; updated_at: string; updated_by: string }, []>(
      'SELECT key, ciphertext, hint, updated_at, updated_by FROM settings_secrets ORDER BY key',
    )
    .all();
  if (sealed.length === 0) return out;
  const key = settingsKey(db.filename, { create: false });
  for (const row of sealed) {
    const def = SETTING_BY_KEY.get(row.key);
    if (!def || !isSecret(def)) continue;
    out.set(row.key, {
      key: row.key,
      value: key ? openSecret(key, row.key, row.ciphertext) : null,
      secret: true,
      hint: row.hint,
      updated_at: row.updated_at,
      updated_by: row.updated_by,
    });
  }
  return out;
}

/** Store one already-normalised value: plain into `settings`, a secret sealed into `settings_secrets`. */
export function writeStored(db: Database, def: SettingDef, value: string, by: string, at: string): void {
  if (def.envOnly) throw new Error(`${def.key} is environment-only`);
  if (isSecret(def)) {
    const key = settingsKey(db.filename, { create: true })!;
    db.query(
      `INSERT INTO settings_secrets (key, ciphertext, hint, updated_at, updated_by) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET ciphertext = excluded.ciphertext, hint = excluded.hint,
         updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
    ).run(def.key, sealSecret(key, def.key, value), secretHint(value), at, by);
    return;
  }
  db.query(
    `INSERT INTO settings (key, value, updated_at, updated_by) VALUES (?, ?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value,
       updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
  ).run(def.key, value, at, by);
}

/** Remove the desk's value, so the environment (or the default) applies again. True when a row went. */
export function deleteStored(db: Database, def: SettingDef): boolean {
  const table = isSecret(def) ? 'settings_secrets' : 'settings';
  return db.query(`DELETE FROM ${table} WHERE key = ?`).run(def.key).changes > 0;
}
