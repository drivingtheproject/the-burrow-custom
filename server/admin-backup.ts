/**
 * The Keeper's Desk · Setup, M8: take the house's setup and its content away,
 * and bring the setup back.
 *
 * - The **settings bundle** (`GET /api/admin/config-bundle`) is one JSON file
 *   with the desk's plain settings, the family's roster in the shape of
 *   `data/family.local.json`'s members, and the Map's room names and area
 *   rooms. It carries no secret, no password, no PIN and no history: the names
 *   of the secrets it left out are listed so the other house knows what to
 *   enter again. Loading one (`preview`, then `apply`) sets the settings and
 *   the Map's words; the roster is compared, never applied (adding people is
 *   Add a person or Start fresh, which make their passwords).
 * - The **export download** (`GET /api/admin/export`) is the nightly export
 *   (`collectExport`), as a .tar.gz a Keeper can save from a phone.
 * - The **first passwords file** (`initial-credentials.txt`, written by the
 *   seed beside the database) can be deleted from the desk once it is no
 *   longer needed.
 */
import { rmSync } from 'node:fs';
import type { DB } from './db.ts';
import { isFamilyMember, listUsers, type Actor } from './auth.ts';
import { audit } from './audit.ts';
import { collectExport } from './export.ts';
import { badRequest, conflict, matchPath, notFound } from './lib/http.ts';
import { tarArchive } from './lib/tar.ts';
import { localStamp } from './snapshot.ts';
import { initialCredentialsPath, readBranding } from './seed.ts';
import { applyStoredSettings, initialCredentialsLeft, planSettingValues, saveSettingValues } from './admin-settings.ts';
import { SETTING_BY_KEY } from './settings/registry.ts';
import { readStored } from './settings/store.ts';
import { earnsKoin } from './modules/tasks/koin-pay.ts';
import { exportHouseRooms, roomNames, savedAreaRooms, setAreaRoom, setRoomName } from './modules/map/house-rooms.ts';
import { ROOM_BY_ID } from './modules/map/rooms.ts';

type BodyReader = <T>() => Promise<T>;

export const BUNDLE_KIND = 'burrow-config';
export const BUNDLE_VERSION = 1;
const MAX_ENTRIES = 400;

/** One person, as `data/family.local.json` lists them (no password, no PIN). */
export type BundlePerson = {
  name: string;
  username: string;
  role: 'admin' | 'member';
  glyph: string;
  birthday: string | null;
  blurb: string;
  sort: number;
  pronoun?: 'her' | 'him';
  called?: string;
  earnsKoin?: boolean;
};

export type ConfigBundle = {
  kind: typeof BUNDLE_KIND;
  version: typeof BUNDLE_VERSION;
  exported_at: string;
  house: string;
  settings: Record<string, string>;
  secrets_not_included: string[];
  family: BundlePerson[];
  map: { names: { room: string; label: string }[]; areas: { area: string; name: string; room: string | null }[] };
};

export function buildConfigBundle(db: DB, at = new Date()): ConfigBundle {
  const stored = [...readStored(db).values()].sort((a, b) => a.key.localeCompare(b.key));
  const rooms = exportHouseRooms(db);
  return {
    kind: BUNDLE_KIND,
    version: BUNDLE_VERSION,
    exported_at: at.toISOString(),
    house: readBranding().houseName,
    settings: Object.fromEntries(stored.filter((row) => !row.secret && row.value !== null).map((row) => [row.key, row.value!])),
    secrets_not_included: stored.filter((row) => row.secret).map((row) => row.key),
    // The family only: the voice assistant, other guests and the house admin are made by the desk itself.
    family: listUsers(db)
      .filter((user) => isFamilyMember(user) && !user.disabled_at)
      .map((user) => ({
        name: user.name,
        username: user.username ?? '',
        role: user.role === 'admin' ? ('admin' as const) : ('member' as const),
        glyph: user.glyph,
        birthday: user.birthday,
        blurb: user.blurb ?? '',
        sort: user.sort,
        ...(user.pronoun === 'him' || user.pronoun === 'her' ? { pronoun: user.pronoun } : {}),
        ...(user.called ? { called: user.called } : {}),
        ...(user.role === 'member' ? { earnsKoin: earnsKoin(db, user.id) } : {}),
      })),
    map: {
      names: rooms.names.map(({ room, label }) => ({ room, label })),
      areas: rooms.areas.map(({ area, name, room }) => ({ area, name, room })),
    },
  };
}

// ── reading a bundle back ────────────────────────────────────────────────────

type Read = {
  house: string;
  exported_at: string;
  settings: [string, string][];
  secrets: string[];
  family: { name: string; username: string }[];
  names: { room: string; label: unknown }[];
  areas: { area: string; name: string; room: unknown }[];
};

/** The bundle's shape, checked; anything that is not a bundle is refused here, before any comparison. */
function readBundle(raw: unknown): Read {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw badRequest('that is not a settings bundle');
  const b = raw as Record<string, unknown>;
  if (b.kind !== BUNDLE_KIND) throw badRequest('that file is not a Burrow settings bundle');
  if (b.version !== BUNDLE_VERSION) throw badRequest(`this Burrow reads settings bundles of version ${BUNDLE_VERSION}`);
  const settings = b.settings ?? {};
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) throw badRequest('the bundle\'s settings must be an object');
  const entries = Object.entries(settings as Record<string, unknown>);
  for (const [key, value] of entries) if (typeof value !== 'string') throw badRequest(`the bundle's ${key} is not text`);
  const list = (value: unknown, what: string): unknown[] => {
    if (value === undefined) return [];
    if (!Array.isArray(value)) throw badRequest(`the bundle's ${what} must be a list`);
    if (value.length > MAX_ENTRIES) throw badRequest(`the bundle has too many ${what}`);
    return value;
  };
  const map = (b.map ?? {}) as Record<string, unknown>;
  if (typeof map !== 'object' || Array.isArray(map)) throw badRequest('the bundle\'s map must be an object');
  const family = list(b.family, 'people').map((p, i) => {
    const person = p as Record<string, unknown>;
    if (!person || typeof person.name !== 'string' || typeof person.username !== 'string') throw badRequest(`person ${i + 1} in the bundle has no name or username`);
    return { name: person.name, username: person.username.trim().toLowerCase() };
  });
  const names = list(map.names, 'room names').map((n, i) => {
    const row = n as Record<string, unknown>;
    if (!row || typeof row.room !== 'string') throw badRequest(`room name ${i + 1} in the bundle names no room`);
    return { room: row.room, label: row.label };
  });
  const areas = list(map.areas, 'areas').map((a, i) => {
    const row = a as Record<string, unknown>;
    if (!row || typeof row.area !== 'string' || typeof row.name !== 'string') throw badRequest(`area ${i + 1} in the bundle has no id or name`);
    return { area: row.area, name: row.name, room: row.room ?? null };
  });
  if (entries.length > MAX_ENTRIES) throw badRequest('the bundle has too many settings');
  return {
    house: typeof b.house === 'string' ? b.house : '',
    exported_at: typeof b.exported_at === 'string' ? b.exported_at : '',
    settings: entries as [string, string][],
    secrets: list(b.secrets_not_included, 'secret names').filter((k): k is string => typeof k === 'string'),
    family,
    names,
    areas,
  };
}

export type BundleLine = {
  key: string;
  label: string;
  status: 'change' | 'same' | 'unknown' | 'skipped' | 'invalid';
  before?: string | null;
  after?: string | null;
  problem?: string;
};

export type BundlePreview = {
  house: string;
  exported_at: string;
  settings: BundleLine[];
  rooms: BundleLine[];
  areas: BundleLine[];
  family: { in_bundle: number; only_in_bundle: string[]; only_here: string[] };
  secrets_to_enter: { key: string; label: string }[];
  changes: number;
  problems: number;
};

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** What loading the bundle would change here, line by line, writing nothing. */
export function previewConfigBundle(db: DB, raw: unknown): BundlePreview {
  const read = readBundle(raw);
  const stored = readStored(db);

  const settings: BundleLine[] = read.settings.map(([key, value]) => {
    const def = SETTING_BY_KEY.get(key);
    if (!def) return { key, label: key, status: 'unknown', problem: 'this Burrow has no such setting' };
    if (def.envOnly || def.kind === 'secret') return { key, label: def.label, status: 'skipped', problem: 'not carried by a bundle' };
    let after: string;
    try {
      after = planSettingValues([[key, value]])[0]!.value;
    } catch (error) {
      return { key, label: def.label, status: 'invalid', problem: message(error) };
    }
    const row = stored.get(key);
    const before = row && !row.secret ? row.value : null;
    return { key, label: def.label, status: row && before === after ? 'same' : 'change', before, after };
  });

  const names = roomNames(db);
  const rooms: BundleLine[] = read.names.map(({ room, label }) => {
    const plan = ROOM_BY_ID.get(room);
    if (!plan) return { key: room, label: room, status: 'unknown', problem: 'the Map has no such room' };
    if (typeof label !== 'string' || !label.trim() || label.trim().length > 24) return { key: room, label: plan.label, status: 'invalid', problem: 'a room name is 1 to 24 characters' };
    const before = names.get(room) ?? plan.label;
    const after = label.replace(/\s+/g, ' ').trim();
    return { key: room, label: plan.label, status: before === after ? 'same' : 'change', before, after };
  });

  const saved = savedAreaRooms(db);
  const areas: BundleLine[] = read.areas.map(({ area, name, room }) => {
    if (room !== null && (typeof room !== 'string' || !ROOM_BY_ID.has(room))) return { key: area, label: name, status: 'invalid', problem: 'the Map has no such room' };
    const before = saved.has(area) ? saved.get(area)!.room : undefined;
    const after = room as string | null;
    return { key: area, label: name, status: before === after ? 'same' : 'change', before: before ?? null, after };
  });

  const here = listUsers(db).filter((user) => isFamilyMember(user) && !user.disabled_at);
  const hereNames = new Set(here.map((user) => (user.username ?? '').toLowerCase()));
  const bundleNames = new Set(read.family.map((person) => person.username));
  const lines = [...settings, ...rooms, ...areas];
  return {
    house: read.house,
    exported_at: read.exported_at,
    settings,
    rooms,
    areas,
    family: {
      in_bundle: read.family.length,
      only_in_bundle: read.family.filter((person) => !hereNames.has(person.username)).map((person) => person.name),
      only_here: here.filter((user) => !bundleNames.has((user.username ?? '').toLowerCase())).map((user) => user.name),
    },
    secrets_to_enter: read.secrets
      .filter((key) => SETTING_BY_KEY.get(key)?.kind === 'secret' && !stored.has(key))
      .map((key) => ({ key, label: SETTING_BY_KEY.get(key)!.label })),
    changes: lines.filter((line) => line.status === 'change').length,
    problems: lines.filter((line) => line.status === 'invalid').length,
  };
}

/**
 * Load the bundle's settings and Map words, all or nothing: one line that
 * would not save refuses the whole load. Settings this Burrow does not know
 * are left out, and named in the answer.
 */
export function applyConfigBundle(db: DB, actor: Actor, raw: unknown): { applied: { settings: number; rooms: number; areas: number }; preview: BundlePreview } {
  const preview = previewConfigBundle(db, raw);
  if (preview.problems > 0) {
    const first = [...preview.settings, ...preview.rooms, ...preview.areas].find((line) => line.status === 'invalid')!;
    throw badRequest(`the bundle has ${preview.problems} line${preview.problems === 1 ? '' : 's'} this Burrow cannot take; the first is ${first.label}: ${first.problem}`);
  }
  const settings = preview.settings.filter((line) => line.status === 'change');
  const rooms = preview.rooms.filter((line) => line.status === 'change');
  const areas = preview.areas.filter((line) => line.status === 'change');
  db.transaction(() => {
    if (settings.length) saveSettingValues(db, actor, settings.map((line) => [line.key, line.after ?? ''] as [string, unknown]), 'admin.bundle.setting');
    for (const line of rooms) {
      const changed = setRoomName(db, line.key, line.after);
      audit(db, actor, 'admin.bundle.room', changed.room, { before: changed.before, after: changed.after });
    }
    for (const line of areas) {
      const changed = setAreaRoom(db, line.key, { name: line.label, room: line.after ?? null });
      audit(db, actor, 'admin.bundle.area', changed.area, { name: changed.name, before: changed.before, after: changed.after });
    }
    audit(db, actor, 'admin.bundle.apply', null, { house: preview.house, settings: settings.length, rooms: rooms.length, areas: areas.length });
  })();
  if (settings.length) applyStoredSettings(db);
  return { applied: { settings: settings.length, rooms: rooms.length, areas: areas.length }, preview: previewConfigBundle(db, raw) };
}

// ── the export, as one download ──────────────────────────────────────────────

/** The export a nightly run would write, as a .tar.gz under one folder named for now. */
export function exportArchive(db: DB, at = new Date()): { name: string; bytes: Uint8Array; files: number } {
  let files;
  try {
    files = collectExport(db);
  } catch (error) {
    throw conflict(`the export could not be made: ${message(error)}`);
  }
  const root = `burrow-export-${localStamp(at)}`;
  const encoder = new TextEncoder();
  const tar = tarArchive(
    files.map((file) => ({ path: `${root}/${file.path}`, bytes: file.bytes ?? encoder.encode(file.content ?? '') })),
    at,
  );
  return { name: `${root}.tar.gz`, bytes: Bun.gzipSync(tar as Uint8Array<ArrayBuffer>), files: files.length };
}

// ── routes ───────────────────────────────────────────────────────────────────

export async function handleBackup(db: DB, actor: Actor, req: Request, sub: string, body: BodyReader): Promise<unknown> {
  if (sub === '/config-bundle' && req.method === 'GET') {
    const bundle = buildConfigBundle(db);
    audit(db, actor, 'admin.bundle.download', null, { settings: Object.keys(bundle.settings).length, people: bundle.family.length });
    return bundle;
  }

  const bundleRoute = matchPath('/config-bundle/:step', sub);
  if (bundleRoute && req.method === 'POST' && (bundleRoute.step === 'preview' || bundleRoute.step === 'apply')) {
    const input = await body<Record<string, unknown>>();
    const raw = input && typeof input === 'object' && 'bundle' in input ? input.bundle : input;
    return bundleRoute.step === 'preview' ? previewConfigBundle(db, raw) : applyConfigBundle(db, actor, raw);
  }

  if (sub === '/export' && req.method === 'GET') {
    const archive = exportArchive(db);
    audit(db, actor, 'admin.export.download', archive.name, { files: archive.files, bytes: archive.bytes.length });
    return new Response(archive.bytes as Uint8Array<ArrayBuffer>, {
      headers: {
        'content-type': 'application/gzip',
        'content-disposition': `attachment; filename="${archive.name}"`,
        'cache-control': 'no-store',
      },
    });
  }

  if (sub === '/initial-credentials' && req.method === 'DELETE') {
    if (!initialCredentialsLeft(db)) throw notFound('there is no file of first passwords to delete');
    rmSync(initialCredentialsPath(db.filename));
    audit(db, actor, 'admin.initial-credentials.delete', null, {});
    return { ok: true, initial_credentials: false };
  }

  throw notFound('no such admin route');
}
