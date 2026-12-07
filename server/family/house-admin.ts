/**
 * The house admin: simple setup.
 *
 * Every Burrow has one setup account, signed in as `admin`. On a brand-new
 * house its password is `admin123`, so the first run needs no file, no shell
 * and no family: sign in, open the Keeper's Desk, add the parents and the
 * children, name the house, connect what you have. The desk says until it is
 * changed that the password is still the default one.
 *
 * It is a Keeper for every permission (role `admin`), and it is not one of the
 * family (`users.house_admin = 1`): no roster, wall, task list, calendar,
 * birthday, face ring or letter names it (`isFamilyMember` in auth.ts). It
 * cannot be archived, deleted or made a family member, so a house always has
 * a way in.
 *
 * A house that already had people when this arrived gets the account with no
 * password at all: a known password is only ever given to a house with no one
 * in it yet. A Keeper sets one at the desk.
 */
import type { Database } from 'bun:sqlite';
import type { DB } from '../db.ts';
import { getUser, hashSecret, type User } from '../auth.ts';
import { did, now } from '../lib/ids.ts';

export const HOUSE_ADMIN_USERNAME = 'admin';
export const HOUSE_ADMIN_NAME = 'Admin';
export const DEFAULT_ADMIN_PASSWORD = 'admin123';
const GLYPH = '🔑';
const SORT = 9999;

/** The house admin's row, or null before it exists (or on a database from before core 014). */
export function houseAdmin(db: DB | Database): User | null {
  if (!hasColumn(db)) return null;
  // guests: returns no other person's name: the one setup account, looked up by its mark
  return db.query<User, []>('SELECT * FROM users WHERE house_admin = 1').get() ?? null;
}

function hasColumn(db: DB | Database): boolean {
  return db.query<{ name: string }, []>('PRAGMA table_info(users)').all().some((column) => column.name === 'house_admin');
}

/** A name and username no one in the house already has: `Admin`/`admin` first. */
function freeIdentity(db: DB | Database): { id: string; slug: string; name: string; username: string } {
  const candidates = [
    { slug: 'admin', name: HOUSE_ADMIN_NAME, username: HOUSE_ADMIN_USERNAME },
    { slug: 'house-admin', name: 'House Admin', username: 'house-admin' },
  ];
  for (let n = 2; n < 10; n += 1) candidates.push({ slug: `admin-${n}`, name: `Admin ${n}`, username: `admin${n}` });
  for (const candidate of candidates) {
    const id = did('user', candidate.slug);
    // guests: returns no other person's name: a yes or no on whether an identity is free
    const taken = db.query('SELECT 1 FROM users WHERE id = ? OR slug = ? OR username = ?').get(id, candidate.slug, candidate.username);
    if (!taken) return { id, ...candidate };
  }
  throw new Error('no free name for the house admin');
}

export type EnsureHouseAdmin = {
  /** Give a new account `admin123`. Only for a house with no one in it yet. */
  defaultPassword?: boolean;
  /** The row to put back after a reseed (reset-family, start fresh): same id, name, username and password. */
  carry?: Pick<User, 'id' | 'slug' | 'name' | 'username' | 'glyph' | 'secret_hash'> | null;
};

/**
 * Make sure the house admin exists. Returns it, and whether it was made now.
 * An existing one is never touched: its name, username and password are the
 * Keeper's to change.
 */
export async function ensureHouseAdmin(db: DB | Database, opts: EnsureHouseAdmin = {}): Promise<{ user: User; created: boolean; password: string | null }> {
  const existing = houseAdmin(db);
  if (existing) return { user: existing, created: false, password: null };
  if (!hasColumn(db)) throw new Error('the users table has no house_admin column yet; migrate first');

  let identity: { id: string; slug: string; name: string; username: string; glyph: string; hash: string | null };
  let password: string | null = null;
  const carry = opts.carry;
  // guests: returns no other person's name: a yes or no on whether the carried identity is free
  const carryFree = carry && !db.query('SELECT 1 FROM users WHERE id = ? OR slug = ? OR username = ?').get(carry.id, carry.slug, carry.username ?? '');
  if (carry && carryFree && carry.username) {
    identity = { id: carry.id, slug: carry.slug, name: carry.name, username: carry.username, glyph: carry.glyph, hash: carry.secret_hash };
  } else {
    identity = { ...freeIdentity(db), glyph: GLYPH, hash: carry?.secret_hash ?? null };
    if (!identity.hash && opts.defaultPassword) {
      password = DEFAULT_ADMIN_PASSWORD;
      identity.hash = await hashSecret(DEFAULT_ADMIN_PASSWORD);
    }
  }
  db.query(
    `INSERT INTO users (id, slug, username, name, role, auth_kind, secret_hash, glyph, birthday, blurb, sort, created_at, house_admin)
     VALUES (?, ?, ?, ?, 'admin', 'password', ?, ?, NULL, NULL, ?, ?, 1)`,
  ).run(identity.id, identity.slug, identity.username, identity.name, identity.hash, identity.glyph, SORT, now());
  passwordStates.clear();
  return { user: houseAdmin(db)!, created: true, password };
}

/** Does the house have anyone in it at all? (A brand-new house gets the default password.) */
export function houseIsEmpty(db: DB | Database): boolean {
  // guests: returns no other person's name: a count only
  return (db.query<{ n: number }, []>('SELECT COUNT(*) AS n FROM users').get()?.n ?? 0) === 0;
}

// ── what the desk says about the password ────────────────────────────────────

export type AdminPassword = 'default' | 'none' | 'set';
/** Checking a hash against `admin123` costs an argon2 verify; each hash is checked once. */
const passwordStates = new Map<string, boolean>();

export function houseAdminPassword(user: Pick<User, 'secret_hash'>): AdminPassword {
  if (!user.secret_hash) return 'none';
  let isDefault = passwordStates.get(user.secret_hash);
  if (isDefault === undefined) {
    try {
      isDefault = Bun.password.verifySync(DEFAULT_ADMIN_PASSWORD, user.secret_hash);
    } catch {
      isDefault = false;
    }
    passwordStates.set(user.secret_hash, isDefault);
  }
  return isDefault ? 'default' : 'set';
}

export type HouseAdminView = { id: string; name: string; username: string; password: AdminPassword };

/** The desk's view of the house admin, for the Setup area. */
export function houseAdminView(db: DB): HouseAdminView | null {
  const user = houseAdmin(db);
  if (!user) return null;
  return { id: user.id, name: user.name, username: user.username ?? '', password: houseAdminPassword(user) };
}

/** For a caller holding only an id. */
export function isHouseAdminId(db: DB, id: string): boolean {
  return getUser(db, id)?.house_admin === 1;
}
