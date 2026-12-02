/**
 * "Start fresh with my family", the request half (Keeper's Desk · Setup, M3).
 *
 * Replaces `data/family.local.json` + `bun run reset-family --yes` with one
 * form. The requesting Keeper stays (same name, so the same id; same
 * password); everyone else in the form is new, with a password the desk makes
 * and shows once. The roster is checked here, against a scratch database, by
 * the same rules as adding one person, so the restart never finds a problem
 * the form could have reported.
 *
 * Nothing changes until the next start (`fresh-boot.ts`). Until then it can be
 * cancelled.
 */
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { openDb, type DB } from '../db.ts';
import { createUser, getUser, hashSecret, isHouseAdmin, type Actor } from '../auth.ts';
import { audit } from '../audit.ts';
import { actorRef } from '../actor.ts';
import { badRequest, conflict, forbidden } from '../lib/http.ts';
import { now } from '../lib/ids.ts';
import { allMigrations } from '../modules/index.ts';
import { passphrase, readFamilyConfig } from '../seed.ts';
import { SETTING_BY_KEY } from '../settings/registry.ts';
import { writeStored } from '../settings/store.ts';
import { freshStartPath, pendingFreshStart, type FreshStartMarker } from './fresh-boot.ts';

export const FRESH_START_CONFIRM = 'start fresh';
const MAX_MEMBERS = 24;

export type FreshMember = {
  name: string;
  username: string;
  role: 'admin' | 'member';
  glyph: string;
  birthday?: string | null;
  pronoun?: 'her' | 'him';
  called?: string | null;
  pin?: string | null;
  earns_koin?: boolean;
};

export type FreshStartAnswer = {
  pending: true;
  requested_at: string;
  passwords: { name: string; username: string; password: string }[];
};

export function freshStartStatus(db: DB): { pending: boolean; requested_at: string | null; failed: boolean } {
  const marker = pendingFreshStart(db.filename);
  return {
    pending: marker !== null,
    requested_at: marker?.requested_at ?? null,
    failed: existsSync(join(dirname(db.filename), 'fresh-start.failed.json')),
  };
}

function familyFilePath(db: DB): string {
  return join(dirname(db.filename), 'family.local.json');
}

/** Read and check the form: the same rules a single add follows, against a scratch database. */
function checkRoster(keeper: ReturnType<typeof getUser> & {}, raw: unknown): FreshMember[] {
  if (!Array.isArray(raw)) throw badRequest('members must be a list');
  if (raw.length > MAX_MEMBERS) throw badRequest(`at most ${MAX_MEMBERS} people at once`);
  const members = raw.map((item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw badRequest(`person ${index + 1} is malformed`);
    const m = item as Record<string, unknown>;
    if (m.role !== 'admin' && m.role !== 'member') throw badRequest(`person ${index + 1}: choose a keeper or a family member`);
    if (m.pin !== undefined && m.pin !== null && m.pin !== '' && (typeof m.pin !== 'string' || !/^\d{4}$/.test(m.pin))) {
      throw badRequest(`person ${index + 1}: a PIN is four digits`);
    }
    if (m.earns_koin !== undefined && typeof m.earns_koin !== 'boolean') throw badRequest(`person ${index + 1}: earns_koin is true or false`);
    return {
      name: m.name,
      username: m.username,
      role: m.role,
      glyph: m.glyph,
      birthday: (m.birthday ?? null) as string | null,
      ...(m.pronoun !== undefined ? { pronoun: m.pronoun } : {}),
      called: (m.called ?? null) as string | null,
      pin: (m.pin || null) as string | null,
      earns_koin: m.role === 'member' && m.earns_koin === true,
    } as FreshMember;
  });

  const pins = members.map((m) => m.pin).filter((pin): pin is string => Boolean(pin));
  if (new Set(pins).size !== pins.length) throw badRequest('choose a different PIN for each person');

  // The real validators, on a database nobody else sees: names, usernames,
  // dates, glyphs, and that no two people make the same name or username.
  const scratch = openDb(':memory:', allMigrations());
  try {
    // The house admin is carried across the reseed on its own, never written into the roster.
    if (isHouseAdmin(keeper)) {
      createUser(scratch, { name: keeper.name, username: keeper.username ?? '', role: 'admin', auth_kind: 'password', glyph: keeper.glyph });
    } else {
      createUser(scratch, {
        name: keeper.name, username: keeper.username ?? '', role: 'admin', auth_kind: 'password', glyph: keeper.glyph,
        birthday: keeper.birthday, blurb: keeper.blurb, pronoun: keeper.pronoun, called: keeper.called,
      });
    }
    members.forEach((m, index) => {
      try {
        createUser(scratch, {
          name: m.name, username: m.username, role: m.role, auth_kind: 'password', glyph: m.glyph,
          birthday: m.birthday ?? null, ...(m.pronoun ? { pronoun: m.pronoun } : {}), called: m.called ?? null,
        });
      } catch (error) {
        throw badRequest(`person ${index + 1} (${String(m.name ?? '').trim() || 'no name'}): ${(error as Error).message}`);
      }
    });
  } finally {
    scratch.close();
  }
  return members;
}

export async function requestFreshStart(db: DB, actor: Actor, input: unknown): Promise<FreshStartAnswer> {
  if (actor.kind !== 'user' || actor.via) throw forbidden('a grown-up starts fresh while signed in as themselves');
  if (db.filename === ':memory:' || !db.filename) throw conflict('this house has no database file to start fresh from');
  if (pendingFreshStart(db.filename)) throw conflict('a fresh start is already waiting for a restart; cancel it first');
  const body = (input ?? {}) as Record<string, unknown>;
  if (typeof body.confirm !== 'string' || body.confirm.trim().toLowerCase() !== FRESH_START_CONFIRM) {
    throw badRequest(`type "${FRESH_START_CONFIRM}" to confirm`);
  }
  const keeper = getUser(db, actor.user.id);
  if (!keeper || !keeper.username || !keeper.secret_hash) throw forbidden('only a Keeper with a password can start fresh');
  const members = checkRoster(keeper, body.members);
  const demo = body.demo;
  if (demo !== undefined && demo !== 'on' && demo !== 'off') throw badRequest('demo is on or off');

  // Passwords for everyone new; the Keeper keeps theirs. The house admin keeps its own through
  // the reseed itself (reset-family carries it), so it is neither in the roster nor re-hashed here.
  const asHouseAdmin = isHouseAdmin(keeper);
  const passwords = members.map((m) => ({ name: m.name.trim(), username: m.username.trim().toLowerCase(), password: passphrase() }));
  const secrets: Record<string, string> = asHouseAdmin ? {} : { [keeper.username]: keeper.secret_hash };
  for (const entry of passwords) secrets[entry.username] = await hashSecret(entry.password);
  const pins: Record<string, string> = {};
  for (const m of members) if (m.pin) pins[m.username.trim().toLowerCase()] = await Bun.password.hash(m.pin);

  const current = readFamilyConfig();
  const roster = {
    houseName: current.houseName,
    dailyTitle: current.dailyTitle,
    coinName: current.coinName,
    members: [
      ...(asHouseAdmin ? [] : [{
        name: keeper.name, username: keeper.username, role: 'admin', glyph: keeper.glyph, birthday: keeper.birthday,
        blurb: keeper.blurb ?? '', sort: 1, deck: true, pronoun: keeper.pronoun, ...(keeper.called ? { called: keeper.called } : {}),
      }]),
      ...members.map((m, index) => ({
        name: m.name.trim(), username: m.username.trim().toLowerCase(), role: m.role, glyph: m.glyph, birthday: m.birthday ?? null,
        blurb: '', sort: (index + 2) * 10, deck: true, ...(m.pronoun ? { pronoun: m.pronoun } : {}),
        ...(m.called ? { called: m.called } : {}), ...(m.role === 'member' ? { earnsKoin: m.earns_koin === true } : {}),
      })),
    ],
    // Zones name children; the old ones would point at people who are gone.
    zones: [],
    habits: current.habits,
    shop: current.shop,
  };

  const at = now();
  const familyFile = familyFilePath(db);
  if (existsSync(familyFile)) renameSync(familyFile, familyFile.replace(/\.json$/, `.before-fresh-start-${at.replace(/[:.]/g, '-')}.json`));
  writeFileSync(familyFile, `${JSON.stringify(roster, null, 2)}\n`, { mode: 0o600 });
  const marker: FreshStartMarker = { version: 1, requested_at: at, requested_by: keeper.id, config: familyFile, secrets, pins };
  writeFileSync(freshStartPath(db.filename), `${JSON.stringify(marker, null, 2)}\n`, { mode: 0o600 });

  db.transaction(() => {
    if (demo) writeStored(db, SETTING_BY_KEY.get('BURROW_DEMO_MODE')!, demo, actorRef(actor), at);
    audit(db, actor, 'admin.fresh-start.request', null, {
      people: members.length + (asHouseAdmin ? 0 : 1),
      keepers: members.filter((m) => m.role === 'admin').length + (asHouseAdmin ? 0 : 1),
      pins: Object.keys(pins).length,
      ...(demo ? { demo } : {}),
    });
  })();

  return { pending: true, requested_at: at, passwords };
}

/** Take back a fresh start that has not happened yet; the old roster file comes back if there was one. */
export function cancelFreshStart(db: DB, actor: Actor): boolean {
  const marker = pendingFreshStart(db.filename);
  if (!marker) return false;
  rmSync(freshStartPath(db.filename), { force: true });
  rmSync(marker.config, { force: true });
  const dir = dirname(marker.config);
  const backups = existsSync(dir)
    ? [...new Bun.Glob('family.local.before-fresh-start-*.json').scanSync(dir)].sort()
    : [];
  const latest = backups.at(-1);
  if (latest) renameSync(join(dir, latest), marker.config);
  audit(db, actor, 'admin.fresh-start.cancel', null, {});
  return true;
}

/** Tests only: what the roster file says. */
export function readRosterFile(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8'));
}
