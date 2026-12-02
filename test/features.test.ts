/**
 * The Keeper's Desk · Setup, M6: features on and off.
 *
 * What is promised: a Keeper can turn a module off from the desk, and the
 * family then cannot see or reach it (no menu entry, no home card, no wall
 * block, and its portal and wall routes answer 404 as if it were never
 * installed), while nothing of it is lost: its rows stay, the export still
 * writes it, and turning it back on brings it all back at once, without a
 * restart. Only names of registered modules are accepted.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server/app.ts';
import { COOKIE } from '../server/auth.ts';
import { providedHabits } from '../server/daily-habits.ts';
import { collectExport } from '../server/export.ts';
import { featureOn, featuresOff, liveOnly, parseFeatureList } from '../server/features.ts';
import { rid, sha256 } from '../server/lib/ids.ts';
import { MODULES } from '../server/modules/index.ts';
import { scriptorium } from '../server/modules/scriptorium/index.ts';
import { seedUsers, userId } from '../server/seed.ts';
import type { SettingsView } from '../server/admin-settings.ts';
import { resetOverlayForTests } from '../server/settings/overlay.ts';
import { normalizeSetting, SETTING_BY_KEY } from '../server/settings/registry.ts';

type App = ReturnType<typeof createApp>;

let tmp: string;
const apps: App[] = [];
const touched = new Map<string, string | undefined>();

function setEnv(name: string, value: string | undefined): void {
  if (!touched.has(name)) touched.set(name, process.env[name]);
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

beforeAll(() => {
  tmp = mkdtempSync(join(tmpdir(), 'burrow-features-test-'));
  // Every test starts with every feature on, whatever the shell running the suite says.
  setEnv('BURROW_FEATURES_OFF', undefined);
});

afterEach(() => {
  resetOverlayForTests();
  for (const [name, value] of touched) {
    if (name === 'BURROW_FEATURES_OFF') delete process.env[name];
    else if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  for (const app of apps.splice(0)) app.db.close();
});

afterAll(() => {
  for (const [name, value] of touched) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  rmSync(tmp, { recursive: true, force: true });
});

function house(): { app: App; alex: string; nora: string } {
  const app = createApp(join(tmp, rid('features'), 'burrow.sqlite'));
  apps.push(app);
  seedUsers(app.db);
  const session = (name: string) => {
    const raw = `${rid('testsid')}${crypto.randomUUID().replaceAll('-', '')}`;
    app.db
      .query('INSERT INTO sessions (id, user_id, created_at, expires_at, user_agent) VALUES (?, ?, ?, ?, ?)')
      .run(sha256(raw), userId(name), new Date().toISOString(), new Date(Date.now() + 86_400_000).toISOString(), 'features-test');
    return `${COOKIE}=${raw}`;
  };
  return { app, alex: session('Alex'), nora: session('Nora') };
}

function call(app: App, cookie: string | null, path: string, method = 'GET', body?: unknown): Promise<Response> {
  const headers: Record<string, string> = { origin: 'http://burrow.local', host: 'burrow.local' };
  if (cookie) headers.cookie = cookie;
  if (body !== undefined) headers['content-type'] = 'application/json';
  return app.fetch(
    new Request(`http://burrow.local${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }),
    '127.0.0.1',
  );
}

async function turnOff(app: App, alex: string, value: string): Promise<Response> {
  return call(app, alex, '/api/admin/settings', 'PATCH', { values: { BURROW_FEATURES_OFF: value } });
}

type Session = { nav: { href: string }[]; off_hrefs?: string[] };

describe('the switch itself', () => {
  test('a list is read loosely and written sorted, and only feature-shaped names pass', () => {
    expect(parseFeatureList(' Music, pensieve music,,bad name!')).toEqual(['music', 'pensieve', 'bad']);
    expect(parseFeatureList('music;tasks')).toEqual([]);
    const def = SETTING_BY_KEY.get('BURROW_FEATURES_OFF')!;
    expect(def.applies).toBe('live');
    expect(normalizeSetting(def, 'tasks, Music music')).toBe('music,tasks');
    expect(normalizeSetting(def, '')).toBe('');
    expect(() => normalizeSetting(def, 'music; drop table')).toThrow();
  });

  test('every module is on until the house turns it off', () => {
    expect(featuresOff().size).toBe(0);
    expect(liveOnly(MODULES).map((m) => m.id)).toEqual(MODULES.map((m) => m.id));
    setEnv('BURROW_FEATURES_OFF', 'music,owlery');
    expect(featureOn('music')).toBe(false);
    expect(featureOn('grocery')).toBe(true);
    expect(liveOnly(MODULES).map((m) => m.id)).toEqual(MODULES.map((m) => m.id).filter((id) => id !== 'music' && id !== 'owlery'));
  });
});

describe('at the desk', () => {
  test('the Features group lists every registered module, and an unknown name saves nothing', async () => {
    const { app, alex } = house();
    const view = (await (await call(app, alex, '/api/admin/settings')).json()) as SettingsView;
    expect(view.groups.map((group) => group.id)).toContain('features');
    const setting = view.settings.find((s) => s.key === 'BURROW_FEATURES_OFF')!;
    expect(setting.kind).toBe('features');
    expect(setting.choices?.map((choice) => choice.value)).toEqual(MODULES.map((m) => m.id));
    for (const choice of setting.choices ?? []) {
      expect(choice.href).toMatch(/^\//);
      expect(choice.note).toMatch(/^Off hides /);
    }

    const refused = await turnOff(app, alex, 'music,telly');
    expect(refused.status).toBe(400);
    expect(await refused.text()).toContain('telly is not a feature of this Burrow');
    expect(featureOn('music')).toBe(true);
    expect(app.db.query("SELECT COUNT(*) AS n FROM settings WHERE key = 'BURROW_FEATURES_OFF'").get()).toEqual({ n: 0 });
  });

  test('only a Keeper may turn a feature off', async () => {
    const { app, nora } = house();
    expect((await turnOff(app, nora, 'music')).status).toBe(403);
    expect(featureOn('music')).toBe(true);
  });
});

describe('a feature that is off', () => {
  test('leaves the menu, the home screen, the wall and the API, and comes back at once', async () => {
    const { app, alex, nora } = house();
    const at = new Date(Date.now() - 60_000).toISOString();
    app.db
      .query("INSERT INTO owlery_letters (id, sender, audience, body_text, sent_at, deliver_at) VALUES ('letter_f', ?, ?, 'hello', ?, ?)")
      .run(userId('Alex'), userId('Nora'), at, at);

    const before = (await (await call(app, nora, '/api/session')).json()) as Session;
    expect(before.nav.map((item) => item.href)).toContain('/owlery');
    expect(before.off_hrefs).toBeUndefined();
    expect(((await (await call(app, nora, '/api/perch')).json()) as { letters: number }).letters).toBe(1);

    const saved = await turnOff(app, alex, 'owlery, music');
    expect(saved.status).toBe(200);
    const audit = app.db.query("SELECT meta FROM audit_log WHERE action = 'admin.settings.set' AND target = 'BURROW_FEATURES_OFF'").get() as { meta: string };
    expect(JSON.parse(audit.meta)).toEqual({ before: null, after: 'music,owlery' });

    // The menu and the session.
    const session = (await (await call(app, nora, '/api/session')).json()) as Session;
    const hrefs = session.nav.map((item) => item.href);
    expect(hrefs).not.toContain('/owlery');
    expect(hrefs).not.toContain('/music');
    expect(hrefs).toContain('/grocery');
    expect(session.off_hrefs?.sort()).toEqual(['/music', '/owlery']);

    // The home screen.
    const home = (await (await call(app, nora, '/api/home')).json()) as { nav: { href: string }[]; widgets: Record<string, unknown> };
    expect(Object.keys(home.widgets)).not.toContain('owlery');
    expect(Object.keys(home.widgets)).not.toContain('music');
    expect(Object.keys(home.widgets)).toContain('grocery');
    expect(home.nav.map((item) => item.href)).not.toContain('/owlery');

    // The perch rings no letters it cannot open.
    expect(((await (await call(app, nora, '/api/perch')).json()) as { letters: number }).letters).toBe(0);

    // The portal API, for the family and the Keeper alike.
    for (const cookie of [nora, alex]) {
      const gone = await call(app, cookie, '/api/m/owlery/mailbox');
      expect(gone.status).toBe(404);
      expect(await gone.text()).toContain('no such module');
    }

    // The wall.
    const panel = (await (await call(app, null, '/api/panel')).json()) as { blocks: Record<string, unknown> };
    expect(Object.keys(panel.blocks)).not.toContain('owlery');
    expect(Object.keys(panel.blocks)).toContain('grocery');
    expect((await call(app, null, '/api/panel/m/music/state')).status).toBe(404);
    expect((await call(app, null, '/api/panel/m/owlery/note')).status).toBe(404);

    // Nothing was lost.
    expect(app.db.query("SELECT COUNT(*) AS n FROM owlery_letters WHERE id = 'letter_f'").get()).toEqual({ n: 1 });

    // On again: everything is back on the next read.
    expect((await turnOff(app, alex, '')).status).toBe(200);
    const after = (await (await call(app, nora, '/api/session')).json()) as Session;
    expect(after.nav.map((item) => item.href)).toContain('/owlery');
    expect(after.off_hrefs).toBeUndefined();
    expect(((await (await call(app, nora, '/api/perch')).json()) as { letters: number }).letters).toBe(1);
    expect((await call(app, nora, '/api/m/owlery/mailbox')).status).not.toBe(404);
    const back = (await (await call(app, null, '/api/panel')).json()) as { blocks: Record<string, unknown> };
    expect(Object.keys(back.blocks)).toContain('owlery');
  });

  test('is still written by the export, so a backup never loses it', () => {
    const { app } = house();
    const at = new Date().toISOString();
    app.db
      .query("INSERT INTO owlery_letters (id, sender, audience, body_text, sent_at, deliver_at) VALUES ('letter_x', ?, 'family', 'kept', ?, ?)")
      .run(userId('Alex'), at, at);
    const on = collectExport(app.db).map((file) => file.path).filter((path) => path.startsWith('owlery/'));
    setEnv('BURROW_FEATURES_OFF', 'owlery');
    const off = collectExport(app.db).map((file) => file.path).filter((path) => path.startsWith('owlery/'));
    expect(on.length).toBeGreaterThan(0);
    expect(off).toEqual(on);
  });

  test("keeps no daily habit on anyone's Tasks list", () => {
    const { app } = house();
    const original = scriptorium.dailyHabits;
    scriptorium.dailyHabits = () => [{ id: 'provided:test', name: 'Remembrall', picture: '📖', done: false, streak: 0, href: '/remembrall' }];
    try {
      const ctx = { db: app.db, userId: userId('Nora'), day: '2026-12-02', at: Date.now() };
      expect(providedHabits(ctx).map((habit) => habit.id)).toEqual(['provided:test']);
      setEnv('BURROW_FEATURES_OFF', 'scriptorium');
      expect(providedHabits(ctx)).toEqual([]);
    } finally {
      scriptorium.dailyHabits = original;
    }
  });
});
