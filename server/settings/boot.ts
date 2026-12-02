/**
 * Read the desk's settings before the app loads (Keeper's Desk · Setup, M1).
 *
 * `server/index.ts` calls this first and only then imports the app, so a
 * module that reads `process.env` while it is being imported, or when its
 * background lane starts, already sees what the Keeper saved. It opens the
 * database file directly with `bun:sqlite` and never runs migrations: on the
 * first boot there is nothing to read, and the app creates the tables.
 *
 * A failure here never stops the house from starting. The environment simply
 * applies, and the reason is printed.
 */
import { Database } from 'bun:sqlite';
import { existsSync } from 'node:fs';
import { applyOverlay, markBoot } from './overlay.ts';
import { readStored } from './store.ts';

export type PreloadReport = { applied: string[]; unreadable: string[]; error?: string };

export function preloadSettings(dbPath: string): PreloadReport {
  const report: PreloadReport = { applied: [], unreadable: [] };
  if (dbPath !== ':memory:' && existsSync(dbPath)) {
    let db: Database | undefined;
    try {
      db = new Database(dbPath, { readwrite: true, create: false });
      db.exec('PRAGMA busy_timeout = 5000');
      const values = new Map<string, string>();
      for (const row of readStored(db).values()) {
        if (row.value === null) report.unreadable.push(row.key);
        else values.set(row.key, row.value);
      }
      applyOverlay(values);
      report.applied = [...values.keys()];
    } catch (error) {
      report.error = error instanceof Error ? error.message : String(error);
    } finally {
      db?.close();
    }
  }
  markBoot();
  return report;
}

/** One line for the server log; names only, never a value. */
export function preloadLine(report: PreloadReport): string | null {
  if (report.error) return `Settings · could not read the Keeper's Desk settings, using the environment: ${report.error}`;
  const parts: string[] = [];
  if (report.applied.length) parts.push(`${report.applied.length} from the Keeper's Desk`);
  if (report.unreadable.length) {
    parts.push(`${report.unreadable.length} secret(s) unreadable without settings.key (${report.unreadable.join(', ')}) — enter them again at the desk`);
  }
  return parts.length ? `Settings · ${parts.join('; ')}` : null;
}
