/**
 * Simple setup: the house admin.
 *
 * What is promised: a brand-new Burrow is one account, `admin` / `admin123`,
 * and nobody else; it signs in, lands on the Keeper's Desk and adds the
 * family. It is a Keeper for every permission and not one of the family: no
 * roster, wall, task list, calendar, birthday or letter names it. It cannot be
 * archived, deleted or made a child, so a house always has a way in. A house
 * that already had people gets it with no password, never the known one. It
 * survives export, restore and a reseed.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Database } from 'bun:sqlite';
import { createApp } from '../server/app.ts';
import { COOKIE, setSecret } from '../server/auth.ts';
import { openDb } from '../server/db.ts';
import { collectExport } from '../server/export.ts';
import { DEFAULT_ADMIN_PASSWORD, ensureHouseAdmin, houseAdmin, houseAdminPassword, houseIsEmpty } from '../server/family/house-admin.ts';
import { rid, sha256 } from '../server/lib/ids.ts';
import { allMigrations } from '../server/modules/index.ts';
import { seedUsers, userId } from '../server/seed.ts';
import { resetOverlayForTests } from '../server/settings/overlay.ts';
import type { SettingsView } from '../server/admin-settings.ts';
import { resetFamily } from '../tools/reset-family.ts';

type App = ReturnType<typeof createApp>;

let tmp: string;
const apps: App[] = [];

beforeAll(() => {
  tmp = mkdtempSync(join(tmpdir(), 'burrow-house-admin-test-'));
});

afterEach(() => {
  resetOverlayForTests();
  for (const app of apps.splice(0)) app.db.close();
});

afterAll(() => {
  rmSync(tmp, { recursive: true, force: true });
});

function open(path = join(tmp, rid('house'), 'burrow.sqlite')): App {
  const app = createApp(path);
  apps.push(app);
  return app;
}

function call(app: App, cookie: string | null, path: string, method = 'GET', body?: unknown): Promise<Response> {
  const headers: Record<string, string> = { origin: 'http://burrow.local', host: 'burrow.local' };
  if (cookie) headers.cookie = cookie;
  if (body !== undefined) headers['content-type'] = 'application/json';
  return app.fetch(new Request(`http://burrow.local${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), '127.0.0.1');
}

function sessionFor(app: App, id: string): string {
  const raw = `${rid('testsid')}${crypto.randomUUID().replaceAll('-', '')}`;
  app.db
    .query('INSERT INTO sessions (id, user_id, created_at, expires_at, user_agent) VALUES (?, ?, ?, ?, ?)')
    .run(sha256(raw), id, new Date().toISOString(), new Date(Date.now() + 86_400_000).toISOString(), 'house-admin-test');
  return `${COOKIE}=${raw}`;
}

async function signIn(app: App, username: string, secret: string): Promise<{ status: number; body: Record<string, unknown>; cookie: string }> {
  const response = await call(app, null, '/api/session', 'POST', { username, secret });
  const cookie = (response.headers.get('set-cookie') ?? '').split(';')[0]!;
  return { status: response.status, body: (await response.json()) as Record<string, unknown>, cookie };
}

/** The demo family and the house admin, with the admin signed in. */
async function familyHouse(): Promise<{ app: App; admin: string; alex: string; nora: string; adminId: string }> {
  const app = open();
  seedUsers(app.db);
  const made = await ensureHouseAdmin(app.db, { defaultPassword: false });
  await setSecret(app.db, made.user.id, 'keeper-of-the-house-1');
  return { app, admin: sessionFor(app, made.user.id), alex: sessionFor(app, userId('Alex')), nora: sessionFor(app, userId('Nora')), adminId: made.user.id };
}

describe('the first run', () => {
  test('a brand-new house is admin / admin123 and nobody else, and the admin lands on the desk', async () => {
    const app = open();
    expect(houseIsEmpty(app.db)).toBe(true);
    const made = await ensureHouseAdmin(app.db, { defaultPassword: houseIsEmpty(app.db) });
    expect(made).toMatchObject({ created: true, password: DEFAULT_ADMIN_PASSWORD });
    expect(made.user).toMatchObject({ username: 'admin', name: 'Admin', role: 'admin', house_admin: 1 });
    expect(app.db.query('SELECT COUNT(*) AS n FROM users').get()).toEqual({ n: 1 });

    const signed = await signIn(app, 'admin', 'admin123');
    expect(signed.status).toBe(200);
    expect(signed.body).toMatchObject({ username: 'admin', role: 'admin', house_admin: true });
    const session = (await (await call(app, signed.cookie, '/api/session')).json()) as { user: { house_admin?: true }; nav: { href: string }[] };
    expect(session.user.house_admin).toBe(true);
    expect(session.nav.map((item) => item.href)).toContain('/admin');

    // The desk shows the first steps: the default password, and nobody in the family yet.
    const view = (await (await call(app, signed.cookie, '/api/admin/settings')).json()) as SettingsView;
    expect(view.house_admin).toMatchObject({ username: 'admin', password: 'default' });
    expect(view.family_count).toBe(0);

    // Ensuring again changes nothing.
    expect((await ensureHouseAdmin(app.db, { defaultPassword: true })).created).toBe(false);
  });

  test('a house that already had people gets the account with no password, never the known one', async () => {
    const app = open();
    seedUsers(app.db);
    expect(houseIsEmpty(app.db)).toBe(false);
    const made = await ensureHouseAdmin(app.db, { defaultPassword: houseIsEmpty(app.db) });
    expect(made).toMatchObject({ created: true, password: null });
    expect(made.user.secret_hash).toBeNull();
    expect(houseAdminPassword(made.user)).toBe('none');
    expect((await signIn(app, 'admin', 'admin123')).status).not.toBe(200);
  });

  test('a family member already called Admin keeps their name; the account takes another', async () => {
    const app = open();
    app.db.query(
      "INSERT INTO users (id, slug, username, name, role, auth_kind, glyph, sort, created_at) VALUES (?, 'admin', 'admin', 'Admin', 'member', 'password', '🙂', 1, ?)",
    ).run(userId('Admin'), new Date().toISOString());
    const made = await ensureHouseAdmin(app.db, { defaultPassword: false });
    expect(made.user).toMatchObject({ username: 'house-admin', name: 'House Admin', house_admin: 1 });
  });
});

describe('not one of the family', () => {
  test('no roster, wall, calendar, birthday, task list or bundle names it, and the desk counts only the family', async () => {
    const { app, admin, nora } = await familyHouse();
    const people = (await (await call(app, nora, '/api/people')).json()) as { username: string }[];
    expect(people.map((person) => person.username)).not.toContain('admin');
    expect(people.length).toBeGreaterThan(0);

    const panel = await (await call(app, null, '/api/panel')).text();
    expect(panel).not.toContain('"Admin"');

    // The wall's rosters (tasks, faces, countdowns) name the family and not the admin.
    expect(panel).toContain('"Maya"');

    const home = await (await call(app, nora, '/api/home')).text();
    expect(home).not.toContain('"Admin"');

    // A letter cannot be addressed to it.
    const letter = await call(app, nora, '/api/m/owlery/letters', 'POST', { audience: houseAdmin(app.db)!.id, body: 'hello' });
    expect(letter.status).toBe(400);

    const bundle = (await (await call(app, admin, '/api/admin/config-bundle')).json()) as { family: { username: string }[] };
    expect(bundle.family.map((person) => person.username)).not.toContain('admin');

    const view = (await (await call(app, admin, '/api/admin/settings')).json()) as SettingsView;
    expect(view.family_count).toBe(people.length);
    expect(view.house_admin?.password).toBe('set');
  });

  test('it is a Keeper for everything: the desk, the settings and adding the family', async () => {
    const { app, admin } = await familyHouse();
    expect((await call(app, admin, '/api/admin/people')).status).toBe(200);
    expect((await call(app, admin, '/api/admin/settings', 'PATCH', { values: { BURROW_HOUSE_NAME: 'The Dubey Den' } })).status).toBe(200);
    const added = await call(app, admin, '/api/admin/people/onboard', 'POST', {
      name: 'Aarav', username: 'aarav', role: 'member', glyph: '🦁', secret: 'aarav-first-pass-1',
    });
    expect(added.status).toBe(200);
    const people = (await (await call(app, admin, '/api/admin/people')).json()) as { username: string; house_admin: boolean }[];
    expect(people.find((person) => person.username === 'admin')?.house_admin).toBe(true);
    expect(people.find((person) => person.username === 'aarav')?.house_admin).toBe(false);
  });
});

describe('always there', () => {
  test('it cannot be archived, deleted or made one of the children; its name and password can change', async () => {
    const { app, admin, alex, adminId } = await familyHouse();
    for (const cookie of [alex, admin]) {
      expect((await call(app, cookie, `/api/admin/people/${adminId}/disable`, 'POST', {})).status).toBe(409);
      expect((await call(app, cookie, `/api/admin/people/${adminId}`, 'DELETE')).status).toBe(409);
      expect((await call(app, cookie, `/api/admin/people/${adminId}`, 'PATCH', { role: 'member' })).status).toBe(409);
    }
    const history = (await (await call(app, alex, `/api/admin/people/${adminId}/history`)).json()) as { deletable: boolean; reason: string };
    expect(history).toMatchObject({ deletable: false, reason: expect.stringContaining('always stays') });

    expect((await call(app, alex, `/api/admin/people/${adminId}`, 'PATCH', { name: 'House Keeper' })).status).toBe(200);
    expect((await call(app, alex, `/api/admin/people/${adminId}/secret`, 'POST', { secret: 'a-brand-new-pass-1' })).status).toBe(200);
    expect((await signIn(app, 'admin', 'a-brand-new-pass-1')).status).toBe(200);
    expect(houseAdmin(app.db)).toMatchObject({ name: 'House Keeper', disabled_at: null, role: 'admin', house_admin: 1 });
  });

  test('only one account carries the mark', async () => {
    const { app } = await familyHouse();
    expect(() => app.db.query('UPDATE users SET house_admin = 1 WHERE id = ?').run(userId('Alex'))).toThrow();
  });

  test('the export marks it once (the every-module drill restores and compares the mark)', async () => {
    const { app } = await familyHouse();
    const people = collectExport(app.db).find((file) => file.path === 'people.md')!.content!;
    expect(people.match(/<!-- house-admin: 1 -->/g)).toHaveLength(1);
    expect(people.split('## Admin')[1]!.split('## ')[0]).toContain('<!-- house-admin: 1 -->');
  });

  test('a reseed (reset-family) keeps the same account and password', async () => {
    const dir = join(tmp, rid('reset'));
    mkdirSync(dir, { recursive: true });
    const path = join(dir, 'burrow.sqlite');
    const before = openDb(path, allMigrations());
    seedUsers(before);
    const made = await ensureHouseAdmin(before, { defaultPassword: false });
    await setSecret(before, made.user.id, 'kept-across-reseed-1');
    before.close();
    const roster = join(dir, 'family.local.json');
    writeFileSync(roster, JSON.stringify({
      houseName: 'Reseeded', dailyTitle: 'The Daily', coinName: 'Koin',
      members: [{ name: 'Priya', username: 'priya', role: 'parent', glyph: '🌸', birthday: null, blurb: '', sort: 1, deck: true }],
    }));
    await resetFamily(path, { configPath: roster, yes: true, skipServerCheck: true });
    expect(existsSync(path)).toBe(true);
    const after = new Database(path);
    try {
      const row = after.query<{ id: string; username: string; secret_hash: string }, []>('SELECT id, username, secret_hash FROM users WHERE house_admin = 1').get()!;
      expect(row.id).toBe(made.user.id);
      expect(await Bun.password.verify('kept-across-reseed-1', row.secret_hash)).toBe(true);
      expect(after.query<{ username: string }, []>('SELECT username FROM users WHERE house_admin = 0').all()).toEqual([{ username: 'priya' }]);
    } finally {
      after.close();
    }
  });
});

describe('the seed', () => {
  test('a plain seed is the admin and the shared content; --demo adds the demo family', async () => {
    for (const [args, people] of [[[], 0], [['--demo'], 6]] as const) {
      const dir = join(tmp, rid('seed'));
      const env = { ...process.env, BURROW_DB: join(dir, 'burrow.sqlite') };
      delete (env as Record<string, string | undefined>).BURROW_FAMILY_CONFIG;
      const run = Bun.spawnSync(['bun', 'server/seed.ts', ...args], { env, stdout: 'pipe', stderr: 'pipe' });
      expect(run.exitCode).toBe(0);
      expect(run.stdout.toString()).toContain('Sign in as "admin" with the password "admin123"');
      const db = new Database(join(dir, 'burrow.sqlite'));
      try {
        expect(db.query('SELECT COUNT(*) AS n FROM users WHERE house_admin = 0').get()).toEqual({ n: people });
        const hash = db.query<{ secret_hash: string }, []>('SELECT secret_hash FROM users WHERE house_admin = 1').get()!.secret_hash;
        expect(await Bun.password.verify('admin123', hash)).toBe(true);
        expect(db.query('SELECT COUNT(*) AS n FROM notes').get()).not.toEqual({ n: 0 });
      } finally {
        db.close();
      }
      // Only a seeded family has first passwords to hand out.
      expect(existsSync(join(dir, 'initial-credentials.txt'))).toBe(people > 0);
    }
  }, 60_000);
});
