/**
 * "Start fresh with my family", the half that runs at boot (Keeper's Desk · Setup, M3).
 *
 * The desk cannot swap the database under a running server, so a Keeper's
 * request leaves a marker (`fresh-start.json`, mode 600, beside the database)
 * and the next start does the work before the app opens the database:
 *
 *  1. read what must survive from the old database: the desk's settings and
 *     sealed secrets, and the requesting Keeper's own sessions;
 *  2. archive and reseed it exactly as `bun run reset-family --yes` does,
 *     from the roster the desk wrote;
 *  3. put the survivors back, and give everyone the password hash and PIN
 *     hash the desk chose (the passwords were shown once, at the desk).
 *
 * The old database is kept as `burrow.backup-<time>.sqlite`. If anything
 * fails, the marker is renamed `fresh-start.failed.json` so the house does not
 * try again on every start, and the reason is printed.
 *
 * This file is imported by the server entry point before the app; it imports
 * nothing heavy until a marker is actually there.
 */
import { Database } from 'bun:sqlite';
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export const FRESH_START_FILE = 'fresh-start.json';
export const FRESH_START_FAILED_FILE = 'fresh-start.failed.json';

export type FreshStartMarker = {
  version: 1;
  requested_at: string;
  requested_by: string;
  /** The roster file the reseed reads. */
  config: string;
  /** username → argon2 hash of the password the desk showed once. */
  secrets: Record<string, string>;
  /** username → argon2 hash of the wall PIN. */
  pins: Record<string, string>;
};

type Row = Record<string, string | number | null>;
export type Carried = { settings: Row[]; secrets: Row[]; sessions: Row[] };

export function freshStartPath(dbPath: string): string {
  return join(dirname(dbPath), FRESH_START_FILE);
}

export function pendingFreshStart(dbPath: string): FreshStartMarker | null {
  if (dbPath === ':memory:') return null;
  const path = freshStartPath(dbPath);
  if (!existsSync(path)) return null;
  const marker = JSON.parse(readFileSync(path, 'utf8')) as FreshStartMarker;
  if (marker.version !== 1 || typeof marker.config !== 'string') throw new Error(`${path} is not a start-fresh request`);
  return marker;
}

function hasTable(db: Database, name: string): boolean {
  return db.query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name) !== null;
}

/** What must survive the reseed, read from the old database before it is archived. */
export function readCarried(dbPath: string, marker: FreshStartMarker): Carried {
  const carried: Carried = { settings: [], secrets: [], sessions: [] };
  if (!existsSync(dbPath)) return carried;
  const db = new Database(dbPath, { readwrite: true, create: false });
  try {
    if (hasTable(db, 'settings')) carried.settings = db.query<Row, []>('SELECT * FROM settings').all();
    if (hasTable(db, 'settings_secrets')) carried.secrets = db.query<Row, []>('SELECT * FROM settings_secrets').all();
    carried.sessions = db
      .query<Row, [string]>('SELECT * FROM sessions WHERE user_id = ? AND acting_as IS NULL')
      .all(marker.requested_by);
  } finally {
    db.close();
  }
  return carried;
}

function insertAll(db: Database, table: string, rows: Row[]): void {
  if (!rows.length || !hasTable(db, table)) return;
  const live = new Set(db.query<{ name: string }, []>(`PRAGMA table_info("${table}")`).all().map((column) => column.name));
  for (const row of rows) {
    const columns = Object.keys(row).filter((column) => live.has(column));
    db.query(`INSERT OR REPLACE INTO "${table}" (${columns.map((c) => `"${c}"`).join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`)
      .run(...columns.map((column) => row[column]!));
  }
}

/** Archive, reseed, and put back what survives. Returns where the old database went. */
export async function runFreshStart(dbPath: string, marker: FreshStartMarker, carried: Carried): Promise<string | null> {
  const markerPath = freshStartPath(dbPath);
  try {
    const { resetFamily } = await import('../../tools/reset-family.ts');
    const { backupPath, credentialsPath } = await resetFamily(dbPath, {
      configPath: marker.config,
      yes: true,
      skipServerCheck: true,
    });
    const db = new Database(dbPath, { readwrite: true, create: false });
    try {
      db.exec('PRAGMA foreign_keys = ON');
      db.transaction(() => {
        insertAll(db, 'settings', carried.settings);
        insertAll(db, 'settings_secrets', carried.secrets);
        for (const [username, hash] of Object.entries(marker.secrets)) {
          db.query('UPDATE users SET secret_hash = ? WHERE username = ?').run(hash, username);
        }
        if (hasTable(db, 'tasks_pins')) {
          for (const [username, hash] of Object.entries(marker.pins)) {
            // guests: export/restore/migration: start fresh reseeds the house and puts back the PINs the desk chose
            const id = db.query<{ id: string }, [string]>('SELECT id FROM users WHERE username = ?').get(username)?.id;
            if (id) db.query('INSERT OR REPLACE INTO tasks_pins (user_id, pin_hash) VALUES (?, ?)').run(id, hash);
          }
        }
        // guests: export/restore/migration: start fresh keeps the requesting Keeper signed in when they survive the reseed
        const keeper = db.query('SELECT 1 FROM users WHERE id = ?').get(marker.requested_by);
        if (keeper) insertAll(db, 'sessions', carried.sessions);
      })();
    } finally {
      db.close();
    }
    // The reseed wrote passwords nobody will use: the desk chose them and showed them once.
    writeFileSync(
      credentialsPath,
      `Start fresh, ${new Date().toISOString()}: the passwords were shown once at the Keeper's Desk.\n` +
        `Forgotten one? A Keeper can set a new one under People & secrets.\n`,
      { mode: 0o600 },
    );
    rmSync(markerPath, { force: true });
    return backupPath;
  } catch (error) {
    if (existsSync(markerPath)) renameSync(markerPath, join(dirname(dbPath), FRESH_START_FAILED_FILE));
    throw error;
  }
}
