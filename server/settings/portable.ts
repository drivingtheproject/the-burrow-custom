/**
 * The desk's plain settings in the durable export (Keeper's Desk · Setup, M1).
 *
 * `settings.json` at the export's root: one row per value the desk saved,
 * sorted by key, every column, so an export → restore → export comes back
 * byte-identical. Secrets (`settings_secrets`) are never written here; a
 * restored house asks for them again. The file is written only when the desk
 * holds a value, so a house that never used the page exports exactly what it
 * always did, and an export without the file restores no settings.
 */
import type { DB } from '../db.ts';
import type { ExportFile } from '../module.ts';
import { exactKeys, jsonRows, validIso } from '../lib/restore.ts';
import { isSecret, normalizeSetting, SETTING_BY_KEY } from './registry.ts';

export const SETTINGS_EXPORT_PATH = 'settings.json';

const COLUMNS = ['key', 'value', 'updated_at', 'updated_by'];

type Row = { key: string; value: string; updated_at: string; updated_by: string };

function hasTable(db: DB): boolean {
  return db.query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'settings'").get() !== null;
}

export function exportSettings(db: DB): ExportFile | null {
  if (!hasTable(db)) return null;
  const rows = db
    .query<Row, []>('SELECT key, value, updated_at, updated_by FROM settings ORDER BY key')
    .all();
  if (rows.length === 0) return null;
  return { path: SETTINGS_EXPORT_PATH, content: `${JSON.stringify(rows, null, 2)}\n` };
}

/**
 * Put an export's settings back, refusing the whole file (named) on anything
 * the desk itself would not have saved: an unknown or secret key, a value the
 * registry rejects, a missing column, a key twice.
 */
export function restoreSettings(db: DB, content: string | undefined): number {
  if (content === undefined) return 0;
  const rows = jsonRows(content, SETTINGS_EXPORT_PATH);
  const seen = new Set<string>();
  const checked = rows.map((row, index) => {
    const where = `${SETTINGS_EXPORT_PATH} row ${index}`;
    if (!exactKeys(row, COLUMNS)) throw new Error(`${where} must have exactly ${COLUMNS.join(', ')}`);
    const { key, value, updated_at, updated_by } = row;
    const def = typeof key === 'string' ? SETTING_BY_KEY.get(key) : undefined;
    if (!def || def.envOnly || isSecret(def)) throw new Error(`${where}: ${String(key)} is not a setting an export may carry`);
    if (seen.has(def.key)) throw new Error(`${where}: ${def.key} appears twice`);
    seen.add(def.key);
    if (typeof value !== 'string') throw new Error(`${where}: value must be text`);
    let normal: string;
    try {
      normal = normalizeSetting(def, value);
    } catch (error) {
      throw new Error(`${where}: ${(error as Error).message}`);
    }
    if (normal !== value) throw new Error(`${where}: ${def.key} is not in the form the desk saves`);
    if (!validIso(updated_at)) throw new Error(`${where}: updated_at must be a timestamp`);
    if (typeof updated_by !== 'string' || !updated_by.trim()) throw new Error(`${where}: updated_by must be text`);
    return { key: def.key, value, updated_at, updated_by } satisfies Row;
  });
  db.transaction(() => {
    for (const row of checked) {
      db.query('INSERT INTO settings (key, value, updated_at, updated_by) VALUES (?, ?, ?, ?)')
        .run(row.key, row.value, row.updated_at, row.updated_by);
    }
  })();
  return checked.length;
}
