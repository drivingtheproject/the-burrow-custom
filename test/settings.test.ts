/**
 * The Keeper's Desk · Setup, M1: the settings engine.
 *
 * What is promised: one registry of every setting by its environment name; the
 * desk's value wins over the environment, which wins over the default; a save
 * applies at once by laying the value over `process.env`; secrets are sealed
 * at rest and never come back out (not in an answer, an audit row, a log or
 * the export); the server entry point reads the desk's values before the app
 * loads; and the plain values survive export → restore → export unchanged.
 */
import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from 'bun:test';
import { Glob } from 'bun';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createApp } from '../server/app.ts';
import { COOKIE } from '../server/auth.ts';
import { openDb } from '../server/db.ts';
import { collectExport } from '../server/export.ts';
import { rid, sha256 } from '../server/lib/ids.ts';
import { allMigrations } from '../server/modules/index.ts';
import { seedUsers, userId } from '../server/seed.ts';
import type { SettingsView, SettingView } from '../server/admin-settings.ts';
import { preloadSettings } from '../server/settings/boot.ts';
import { openSecret, sealSecret, settingsKey, settingsKeyPath } from '../server/settings/crypto.ts';
import { resetOverlayForTests } from '../server/settings/overlay.ts';
import { configureRestartForTests } from '../server/settings/restart.ts';
import { exportSettings, restoreSettings } from '../server/settings/portable.ts';
import {
  normalizeSetting,
  SETTING_BY_KEY,
  SETTING_GROUPS,
  SETTINGS,
} from '../server/settings/registry.ts';

type App = ReturnType<typeof createApp>;

let tmp: string;
const apps: App[] = [];
/** Environment names a test set by hand, with what they were before. */
const touched = new Map<string, string | undefined>();

function setEnv(name: string, value: string | undefined): void {
  if (!touched.has(name)) touched.set(name, process.env[name]);
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

beforeAll(() => {
  tmp = mkdtempSync(join(tmpdir(), 'burrow-settings-test-'));
});

afterEach(() => {
  configureRestartForTests({ restart: null, supervised: null });
  // The overlay first (it restores the environment it covered), then anything set by hand.
  resetOverlayForTests();
  for (const [name, value] of touched) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  touched.clear();
  for (const app of apps.splice(0)) app.db.close();
});

afterAll(() => {
  rmSync(tmp, { recursive: true, force: true });
});

function def(key: string) {
  const found = SETTING_BY_KEY.get(key);
  if (!found) throw new Error(`no setting ${key}`);
  return found;
}

function house(): { app: App; path: string; alex: string; nora: string } {
  const path = join(tmp, `${rid('settings')}`, 'burrow.sqlite');
  const app = createApp(path);
  apps.push(app);
  seedUsers(app.db);
  const session = (name: string) => {
    const raw = `${rid('testsid')}${crypto.randomUUID().replaceAll('-', '')}`;
    app.db
      .query('INSERT INTO sessions (id, user_id, created_at, expires_at, user_agent) VALUES (?, ?, ?, ?, ?)')
      .run(sha256(raw), userId(name), new Date().toISOString(), new Date(Date.now() + 86_400_000).toISOString(), 'settings-test');
    return `${COOKIE}=${raw}`;
  };
  return { app, path, alex: session('Alex'), nora: session('Nora') };
}

function call(app: App, cookie: string, path: string, method = 'GET', body?: unknown, ip?: string): Promise<Response> {
  const headers: Record<string, string> = { origin: 'http://burrow.local', host: 'burrow.local', cookie };
  if (body !== undefined) headers['content-type'] = 'application/json';
  return app.fetch(
    new Request(`http://burrow.local${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    ip,
  );
}

async function save(app: App, cookie: string, values: Record<string, unknown>): Promise<Response> {
  return call(app, cookie, '/api/admin/settings', 'PATCH', { values });
}

async function view(app: App, cookie: string): Promise<SettingsView> {
  const response = await call(app, cookie, '/api/admin/settings');
  expect(response.status).toBe(200);
  return (await response.json()) as SettingsView;
}

function one(settings: SettingsView, key: string): SettingView {
  const found = settings.settings.find((setting) => setting.key === key);
  if (!found) throw new Error(`no ${key} in the view`);
  return found;
}

// ── the registry ─────────────────────────────────────────────────────────────

describe('the settings registry', () => {
  test('every key is unique, every group exists and is used', () => {
    const keys = SETTINGS.map((setting) => setting.key);
    expect(new Set(keys).size).toBe(keys.length);
    const groups = new Set(SETTING_GROUPS.map((group) => group.id));
    for (const setting of SETTINGS) expect(groups.has(setting.group), setting.key).toBe(true);
    for (const group of groups) expect(SETTINGS.some((setting) => setting.group === group), group).toBe(true);
    for (const setting of SETTINGS) {
      expect(setting.label.trim().length, setting.key).toBeGreaterThan(0);
      expect(setting.help.trim().length, setting.key).toBeGreaterThan(0);
      if (setting.kind === 'choice') expect(setting.choices?.length, setting.key).toBeGreaterThan(0);
      if (setting.kind === 'entity') expect(setting.domains?.length, setting.key).toBeGreaterThan(0);
    }
  });

  test('every setting, and every alias, is a name the server actually reads', async () => {
    const corpus: string[] = [];
    for await (const path of new Glob('server/**/*.ts').scan({ cwd: join(import.meta.dir, '..') })) {
      // The registry and the routes name every key; the readers are everywhere else.
      if (path === 'server/settings/registry.ts' || path === 'server/admin-settings.ts') continue;
      corpus.push(readFileSync(join(import.meta.dir, '..', path), 'utf8'));
    }
    const all = corpus.join('\n');
    for (const setting of SETTINGS) {
      for (const name of [setting.key, ...(setting.aliases ?? [])]) {
        expect(all.includes(name), `${name} is read nowhere outside the settings code`).toBe(true);
      }
    }
  });

  test('values are normalised to the form the code reads, or refused with the field named', () => {
    expect(normalizeSetting(def('BURROW_HOUSE_NAME'), '  The Smith House  ')).toBe('The Smith House');
    expect(() => normalizeSetting(def('BURROW_HOUSE_NAME'), 'two\nlines')).toThrow('House name must be a single line');
    expect(() => normalizeSetting(def('BURROW_HOUSE_NAME'), 'x'.repeat(61))).toThrow('too long');

    expect(normalizeSetting(def('BURROW_HASS_URL'), 'http://homeassistant.local:8123/')).toBe('http://homeassistant.local:8123');
    expect(() => normalizeSetting(def('BURROW_HASS_URL'), 'ftp://ha.local')).toThrow('http:// or https://');
    expect(() => normalizeSetting(def('BURROW_HASS_URL'), 'http://me:pw@ha.local')).toThrow('user name or password');
    expect(() => normalizeSetting(def('BURROW_HASS_URL'), 'not a url')).toThrow('web address');

    expect(normalizeSetting(def('BURROW_WEATHER_ENTITY'), 'Weather.Forecast_Home')).toBe('weather.forecast_home');
    expect(() => normalizeSetting(def('BURROW_WEATHER_ENTITY'), 'script.forecast')).toThrow('weather');
    expect(() => normalizeSetting(def('BURROW_ZONE_MODE_SCRIPT'), 'weather.home')).toThrow('script');

    expect(normalizeSetting(def('BURROW_TZ'), 'Europe/Berlin')).toBe('Europe/Berlin');
    expect(() => normalizeSetting(def('BURROW_TZ'), 'Mars/Olympus')).toThrow('timezone');

    expect(normalizeSetting(def('BURROW_WALL_NETS'), ' 127.0.0.1 , ::1, private ,192.168.1.0/24')).toBe('127.0.0.1,::1,private,192.168.1.0/24');
    expect(() => normalizeSetting(def('BURROW_WALL_NETS'), '192.168.1.0/40')).toThrow('"192.168.1.0/40"');
    expect(() => normalizeSetting(def('BURROW_WALL_NETS'), '')).toThrow('cannot be blank');

    const room = '{"media_player.kitchen":"Kitchen","media_player.kids_room_2":"Kids Room 2"}';
    expect(normalizeSetting(def('BURROW_MUSIC_SPEAKERS'), 'media_player.kitchen=Kitchen, media_player.kids_room_2')).toBe(room);
    expect(normalizeSetting(def('BURROW_MUSIC_SPEAKERS'), '["media_player.kitchen","media_player.kids_room_2"]')).toBe(room);
    expect(normalizeSetting(def('BURROW_MUSIC_SPEAKERS'), room)).toBe(room);
    expect(() => normalizeSetting(def('BURROW_MUSIC_SPEAKERS'), 'light.kitchen=Kitchen')).toThrow('not a media_player');
    expect(() => normalizeSetting(def('BURROW_MUSIC_SPEAKERS'), 'media_player.a=A, media_player.a=B')).toThrow('twice');

    expect(normalizeSetting(def('BURROW_PENSIEVE_CACHE_MB'), 750)).toBe('750');
    expect(() => normalizeSetting(def('BURROW_PENSIEVE_CACHE_MB'), '10')).toThrow('at least 50');
    expect(() => normalizeSetting(def('BURROW_PENSIEVE_CACHE_MB'), '1.5')).toThrow('whole number');

    expect(normalizeSetting(def('BURROW_DEMO_MODE'), 'OFF')).toBe('off');
    expect(() => normalizeSetting(def('BURROW_DEMO_MODE'), 'maybe')).toThrow('one of: on, off');

    expect(normalizeSetting(def('BURROW_PAT_USERNAME'), 'Pat')).toBe('pat');
    expect(() => normalizeSetting(def('BURROW_PAT_USERNAME'), 'pat smith')).toThrow('username');

    expect(normalizeSetting(def('BURROW_HASS_TOKEN'), '  abc.def-123  ')).toBe('abc.def-123');
    expect(() => normalizeSetting(def('BURROW_HASS_TOKEN'), 'two words')).toThrow('spaces');

    // Blank is a value: it covers an environment value, which turns an integration off.
    expect(normalizeSetting(def('BURROW_HASS_URL'), '  ')).toBe('');
    expect(normalizeSetting(def('BURROW_HASS_TOKEN'), '')).toBe('');
    expect(() => normalizeSetting(def('BURROW_PORT'), '8080')).toThrow('environment only');
    expect(() => normalizeSetting(def('BURROW_HOUSE_NAME'), 42)).toThrow('must be text');
  });
});

// ── sealing secrets ──────────────────────────────────────────────────────────

describe('secrets at rest', () => {
  test('a sealed secret opens only with its own key and its own name, and never shows its text', () => {
    const key = Buffer.alloc(32, 7);
    const sealed = sealSecret(key, 'BURROW_HASS_TOKEN', 'eyJhbGciOi.secret-token');
    expect(sealed.startsWith('v1.')).toBe(true);
    expect(sealed).not.toContain('secret-token');
    expect(openSecret(key, 'BURROW_HASS_TOKEN', sealed)).toBe('eyJhbGciOi.secret-token');
    expect(openSecret(key, 'BURROW_IMMICH_KEY', sealed)).toBeNull();
    expect(openSecret(Buffer.alloc(32, 8), 'BURROW_HASS_TOKEN', sealed)).toBeNull();
    const parts = sealed.split('.');
    parts[3] = `A${parts[3]!.slice(1)}`;
    expect(openSecret(key, 'BURROW_HASS_TOKEN', parts.join('.'))).toBeNull();
    expect(openSecret(key, 'BURROW_HASS_TOKEN', 'garbage')).toBeNull();
    // Two seals of one secret differ (a fresh IV each time).
    expect(sealSecret(key, 'BURROW_HASS_TOKEN', 'same')).not.toBe(sealSecret(key, 'BURROW_HASS_TOKEN', 'same'));
  });

  test('the key file is made once, beside the database, readable only by its owner', () => {
    const db = join(tmp, rid('keyfile'), 'burrow.sqlite');
    const path = settingsKeyPath(db)!;
    expect(path).toBe(join(dirname(db), 'settings.key'));
    expect(settingsKey(db, { create: false })).toBeNull();
    expect(existsSync(path)).toBe(false);
    const first = settingsKey(db, { create: true })!;
    expect(first.length).toBe(32);
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(settingsKey(db, { create: true })!.equals(first)).toBe(true);
    expect(settingsKey(db, { create: false })!.equals(first)).toBe(true);
    expect(settingsKeyPath(':memory:')).toBeNull();
  });
});

// ── the routes ───────────────────────────────────────────────────────────────

describe('the settings routes', () => {
  test('a Keeper sees every setting with where it comes from; a member is refused', async () => {
    const { app, alex, nora } = house();
    const settings = await view(app, alex);
    expect(settings.groups.map((group) => group.id)).toEqual(SETTING_GROUPS.map((group) => group.id));
    expect(settings.settings.map((setting) => setting.key)).toEqual(SETTINGS.map((setting) => setting.key));
    for (const setting of settings.settings) {
      if (setting.secret) expect(setting.value, setting.key).toBeNull();
      expect(['desk', 'env', 'default']).toContain(setting.source);
    }
    expect(one(settings, 'BURROW_PORT').env_only).toBe(true);
    expect(one(settings, 'BURROW_HOUSE_NAME').fallback).toBe('The Burrow (from the family file)');
    expect(settings.key_file).toBe(join(dirname(app.db.filename), 'settings.key'));

    for (const [method, path, body] of [
      ['GET', '/api/admin/settings', undefined],
      ['PATCH', '/api/admin/settings', { values: { BURROW_HOUSE_NAME: 'Nope' } }],
      ['POST', '/api/admin/settings/BURROW_HOUSE_NAME/reset', undefined],
    ] as const) {
      const response = await call(app, nora, path, method, body);
      expect(response.status, `${method} ${path}`).toBe(403);
    }
    expect(app.db.query('SELECT COUNT(*) AS n FROM settings').get()).toEqual({ n: 0 });
  });

  test('a saved house name applies at once, everywhere the name is read, and is audited', async () => {
    const { app, alex } = house();
    const response = await save(app, alex, { BURROW_HOUSE_NAME: 'The Smith House', BURROW_COIN_NAME: 'Smith Stars' });
    expect(response.status).toBe(200);
    const settings = (await response.json()) as SettingsView;
    expect(one(settings, 'BURROW_HOUSE_NAME')).toMatchObject({ source: 'desk', value: 'The Smith House' });
    expect(one(settings, 'BURROW_HOUSE_NAME').desk).toMatchObject({ value: 'The Smith House', updated_by: `user:${userId('Alex')}` });

    const session = (await (await call(app, alex, '/api/session')).json()) as { branding: Record<string, string> };
    expect(session.branding).toMatchObject({ houseName: 'The Smith House', coinName: 'Smith Stars', dailyTitle: 'The Daily Burrow' });

    const audits = app.db
      .query<{ action: string; target: string; meta: string }, []>(
        "SELECT action, target, meta FROM audit_log WHERE action LIKE 'admin.settings.%' ORDER BY id",
      )
      .all();
    expect(audits.map((row) => [row.action, row.target])).toEqual([
      ['admin.settings.set', 'BURROW_HOUSE_NAME'],
      ['admin.settings.set', 'BURROW_COIN_NAME'],
    ]);
    expect(JSON.parse(audits[0]!.meta)).toEqual({ before: null, after: 'The Smith House' });
  });

  test('the desk wins over the environment, and a reset gives the environment back', async () => {
    setEnv('BURROW_WEATHER_ENTITY', 'weather.from_env');
    const { app, alex } = house();
    expect(one(await view(app, alex), 'BURROW_WEATHER_ENTITY')).toMatchObject({
      source: 'env',
      value: 'weather.from_env',
      env: { value: 'weather.from_env' },
      desk: null,
    });

    expect((await save(app, alex, { BURROW_WEATHER_ENTITY: 'weather.from_desk' })).status).toBe(200);
    expect(process.env.BURROW_WEATHER_ENTITY).toBe('weather.from_desk');
    expect(one(await view(app, alex), 'BURROW_WEATHER_ENTITY')).toMatchObject({
      source: 'desk',
      value: 'weather.from_desk',
      env: { value: 'weather.from_env' },
    });

    const reset = await call(app, alex, '/api/admin/settings/BURROW_WEATHER_ENTITY/reset', 'POST');
    expect(reset.status).toBe(200);
    expect(process.env.BURROW_WEATHER_ENTITY).toBe('weather.from_env');
    expect(one((await reset.json()) as SettingsView, 'BURROW_WEATHER_ENTITY')).toMatchObject({ source: 'env', desk: null });
    expect(
      app.db.query("SELECT action, meta FROM audit_log WHERE action = 'admin.settings.reset'").get(),
    ).toEqual({ action: 'admin.settings.reset', meta: JSON.stringify({ before: 'weather.from_desk' }) });

    // A second reset has nothing to forget.
    expect((await call(app, alex, '/api/admin/settings/BURROW_WEATHER_ENTITY/reset', 'POST')).status).toBe(404);
  });

  test('a blank value turns an environment integration off, older alias names included', async () => {
    setEnv('BURROW_HASS_URL', undefined);
    setEnv('BURROW_HA_URL', 'http://legacy-ha.local:8123');
    const { app, alex } = house();
    expect(one(await view(app, alex), 'BURROW_HASS_URL')).toMatchObject({ source: 'env', value: 'http://legacy-ha.local:8123' });
    expect((await save(app, alex, { BURROW_HASS_URL: '' })).status).toBe(200);
    expect(process.env.BURROW_HASS_URL).toBe('');
    expect(process.env.BURROW_HA_URL).toBe('');
    expect(one(await view(app, alex), 'BURROW_HASS_URL')).toMatchObject({
      source: 'desk',
      value: null,
      desk: { value: '', blank: true },
    });
  });

  test('a secret is sealed, applied, and never answered, audited, logged or exported', async () => {
    const { app, alex } = house();
    const token = 'eyJhbGciOiJIUzI1NiJ9.house-token-9f3c';
    const logged: unknown[][] = [];
    const spies = (['log', 'warn', 'error'] as const).map((level) =>
      spyOn(console, level).mockImplementation((...args: unknown[]) => {
        logged.push(args);
      }),
    );
    let answers = '';
    try {
      const saved = await save(app, alex, { BURROW_HASS_TOKEN: token, BURROW_HASS_URL: 'http://ha.local:8123' });
      expect(saved.status).toBe(200);
      answers += await saved.text();
      answers += await (await call(app, alex, '/api/admin/settings')).text();
      // Replacing it says so, still without the value.
      answers += await (await save(app, alex, { BURROW_HASS_TOKEN: `${token}-v2` })).text();
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
    expect(process.env.BURROW_HASS_TOKEN).toBe(`${token}-v2`);
    expect(process.env.BURROW_HA_TOKEN).toBe(`${token}-v2`);

    const setting = one(await view(app, alex), 'BURROW_HASS_TOKEN');
    expect(setting).toMatchObject({ secret: true, source: 'desk', value: null, desk: { hint: 'c-v2' } });

    const stored = app.db.query<{ ciphertext: string; hint: string }, []>('SELECT ciphertext, hint FROM settings_secrets').get()!;
    expect(stored.hint).toBe('c-v2');
    expect(app.db.query('SELECT COUNT(*) AS n FROM settings WHERE key = ?').get('BURROW_HASS_TOKEN')).toEqual({ n: 0 });

    const audits = app.db.query<{ meta: string }, []>("SELECT meta FROM audit_log WHERE target = 'BURROW_HASS_TOKEN' ORDER BY id").all();
    expect(audits.map((row) => JSON.parse(row.meta))).toEqual([
      { secret: true, replaced: false },
      { secret: true, replaced: true },
    ]);

    const corpus = JSON.stringify({
      answers,
      stored,
      audits: app.db.query('SELECT * FROM audit_log').all(),
      exported: collectExport(app.db).map((file) => file.content ?? ''),
      logged,
    });
    expect(corpus).not.toContain('house-token');
    const key = join(dirname(app.db.filename), 'settings.key');
    expect(statSync(key).mode & 0o777).toBe(0o600);
  });

  test('one bad value saves nothing; unknown, environment-only and malformed requests are refused', async () => {
    const { app, alex } = house();
    const bad = await save(app, alex, { BURROW_HOUSE_NAME: 'Fine', BURROW_HASS_URL: 'ftp://nope' });
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { message: string }).message).toContain('Address must start with http:// or https://');
    expect(app.db.query('SELECT COUNT(*) AS n FROM settings').get()).toEqual({ n: 0 });
    expect(process.env.BURROW_HOUSE_NAME).toBeUndefined();

    for (const body of [
      { values: { BURROW_PORT: '8080' } },
      { values: { BURROW_NOT_A_THING: 'x' } },
      { values: {} },
      { values: ['BURROW_HOUSE_NAME'] },
      {},
    ]) {
      const response = await call(app, alex, '/api/admin/settings', 'PATCH', body);
      expect(response.status, JSON.stringify(body)).toBe(400);
    }
    expect((await call(app, alex, '/api/admin/settings/BURROW_PORT/reset', 'POST')).status).toBe(400);
    expect((await call(app, alex, '/api/admin/settings/elsewhere', 'GET')).status).toBe(404);
    expect(app.db.query("SELECT COUNT(*) AS n FROM audit_log WHERE action LIKE 'admin.settings.%'").get()).toEqual({ n: 0 });
  });

  test('a setting read only at start-up says it waits for a restart', async () => {
    const { app, alex } = house();
    const before = await view(app, alex);
    expect(before.restart_pending).toEqual([]);
    const after = (await (await save(app, alex, { BURROW_TZ: 'Pacific/Auckland', BURROW_HOUSE_NAME: 'Live' })).json()) as SettingsView;
    expect(after.restart_pending).toEqual(['BURROW_TZ']);
    expect(one(after, 'BURROW_TZ').restart_pending).toBe(true);
    expect(one(after, 'BURROW_HOUSE_NAME').restart_pending).toBe(false);
  });
});

// ── the server entry point ───────────────────────────────────────────────────

describe('boot', () => {
  test('the desk is read before the app loads, secrets included; a lost key leaves secrets unread, never the house down', async () => {
    const { app, path, alex } = house();
    expect((await save(app, alex, { BURROW_HOUSE_NAME: 'Booted House', BURROW_IMMICH_KEY: 'immich-key-0000-abcd' })).status).toBe(200);
    app.db.close();
    apps.splice(apps.indexOf(app), 1);
    resetOverlayForTests();
    expect(process.env.BURROW_HOUSE_NAME).toBeUndefined();

    const report = preloadSettings(path);
    expect(report).toEqual({ applied: ['BURROW_HOUSE_NAME', 'BURROW_IMMICH_KEY'].sort(), unreadable: [] });
    expect(process.env.BURROW_HOUSE_NAME).toBe('Booted House');
    expect(process.env.BURROW_IMMICH_KEY).toBe('immich-key-0000-abcd');

    resetOverlayForTests();
    unlinkSync(join(dirname(path), 'settings.key'));
    const lost = preloadSettings(path);
    expect(lost).toEqual({ applied: ['BURROW_HOUSE_NAME'], unreadable: ['BURROW_IMMICH_KEY'] });
    expect(process.env.BURROW_IMMICH_KEY).toBeUndefined();

    const reopened = createApp(path);
    apps.push(reopened);
    const settings = (await (await reopened.fetch(new Request('http://burrow.local/api/admin/settings', {
      headers: { origin: 'http://burrow.local', host: 'burrow.local', cookie: alex },
    }))).json()) as SettingsView;
    expect(one(settings, 'BURROW_IMMICH_KEY')).toMatchObject({ source: 'default', desk: { unreadable: true } });

    expect(preloadSettings(join(tmp, 'nowhere', 'burrow.sqlite'))).toEqual({ applied: [], unreadable: [] });
  });
});

// ── the durable export ───────────────────────────────────────────────────────

describe('settings in the export', () => {
  test('plain values round-trip byte for byte; secrets never travel; a house with none writes no file', async () => {
    const { app, alex } = house();
    expect(exportSettings(app.db)).toBeNull();
    expect(collectExport(app.db).some((file) => file.path === 'settings.json')).toBe(false);

    expect((await save(app, alex, {
      BURROW_WEATHER_ENTITY: 'weather.home',
      BURROW_HOUSE_NAME: 'The Exported House',
      BURROW_OPENAI_KEY: 'sk-never-exported-1234',
      BURROW_HASS_URL: '',
    })).status).toBe(200);
    const file = exportSettings(app.db)!;
    expect(file.path).toBe('settings.json');
    const rows = JSON.parse(file.content!) as { key: string }[];
    expect(rows.map((row) => row.key)).toEqual(['BURROW_HASS_URL', 'BURROW_HOUSE_NAME', 'BURROW_WEATHER_ENTITY']);
    expect(file.content).not.toContain('sk-never');
    expect(collectExport(app.db).find((entry) => entry.path === 'settings.json')?.content).toBe(file.content);

    const fresh = openDb(join(tmp, `${rid('restored')}.sqlite`), allMigrations());
    try {
      expect(restoreSettings(fresh, file.content)).toBe(3);
      expect(exportSettings(fresh)!.content).toBe(file.content);
      expect(fresh.query('SELECT COUNT(*) AS n FROM settings_secrets').get()).toEqual({ n: 0 });
      expect(restoreSettings(fresh, undefined)).toBe(0);
    } finally {
      fresh.close();
    }
  });

  test('a malformed settings.json refuses the whole file, naming it', () => {
    const row = { key: 'BURROW_HOUSE_NAME', value: 'Ok', updated_at: '2026-12-01T10:00:00.000Z', updated_by: 'user:x' };
    const cases: [unknown, string][] = [
      [{ not: 'an array' }, 'settings.json must contain an array'],
      [[{ ...row, extra: 1 }], 'settings.json row 0 must have exactly'],
      [[{ ...row, key: 'BURROW_HASS_TOKEN' }], 'is not a setting an export may carry'],
      [[{ ...row, key: 'BURROW_PORT' }], 'is not a setting an export may carry'],
      [[{ ...row, key: 'BURROW_NOPE' }], 'is not a setting an export may carry'],
      [[row, row], 'appears twice'],
      [[{ ...row, key: 'BURROW_HASS_URL', value: 'ftp://x' }], 'settings.json row 0: Address must start'],
      [[{ ...row, value: '  padded  ' }], 'not in the form the desk saves'],
      [[{ ...row, updated_at: 'yesterday' }], 'updated_at must be a timestamp'],
    ];
    for (const [content, message] of cases) {
      const db = openDb(':memory:', allMigrations());
      try {
        expect(() => restoreSettings(db, JSON.stringify(content))).toThrow(message);
        expect(db.query('SELECT COUNT(*) AS n FROM settings').get()).toEqual({ n: 0 });
      } finally {
        db.close();
      }
    }
  });

});

// ── M2: the address helper and the restart ───────────────────────────────────

describe('the Setup page helpers (M2)', () => {
  test('the desk tells a Keeper their own address and whether the wall list admits it', async () => {
    setEnv('BURROW_WALL_NETS', '127.0.0.1');
    const { app, alex } = house();
    const outside = (await (await call(app, alex, '/api/admin/settings', 'GET', undefined, '192.168.1.42')).json()) as SettingsView;
    expect(outside).toMatchObject({ your_address: '192.168.1.42', inside_wall_nets: false });
    expect((await save(app, alex, { BURROW_WALL_NETS: '127.0.0.1, private' })).status).toBe(200);
    const inside = (await (await call(app, alex, '/api/admin/settings', 'GET', undefined, '192.168.1.42')).json()) as SettingsView;
    expect(inside).toMatchObject({ your_address: '192.168.1.42', inside_wall_nets: true });
    expect(typeof inside.started_at).toBe('string');
  });

  test('restart is refused where nothing would start The Burrow again, and audited where it would', async () => {
    const { app, alex, nora } = house();
    const restarts: number[] = [];
    configureRestartForTests({ restart: () => restarts.push(Date.now()), supervised: false });
    expect((await view(app, alex)).can_restart).toBe(false);
    const refused = await call(app, alex, '/api/admin/restart', 'POST');
    expect(refused.status).toBe(409);
    expect(((await refused.json()) as { message: string }).message).toContain('docker compose restart');
    expect(app.db.query("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'admin.restart'").get()).toEqual({ n: 0 });

    configureRestartForTests({ restart: () => restarts.push(Date.now()), supervised: true });
    expect((await view(app, alex)).can_restart).toBe(true);
    expect((await call(app, nora, '/api/admin/restart', 'POST')).status).toBe(403);
    const accepted = await call(app, alex, '/api/admin/restart', 'POST');
    expect(accepted.status).toBe(200);
    expect(await accepted.json()).toMatchObject({ ok: true, restarting: true });
    expect(app.db.query("SELECT actor, action FROM audit_log WHERE action = 'admin.restart'").get()).toEqual({
      actor: `user:${userId('Alex')}`,
      action: 'admin.restart',
    });
    // The answer leaves before the process does.
    expect(restarts).toEqual([]);
    await Bun.sleep(500);
    expect(restarts.length).toBe(1);
  });
});
