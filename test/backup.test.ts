/**
 * The Keeper's Desk · Setup, M8: the settings bundle, the export download,
 * the first passwords' file, and the key beside the snapshots.
 *
 * What is promised: the bundle carries the desk's plain settings, the roster
 * in family.local.json's shape and the Map's words, and never a secret, a
 * password, a PIN or a hash; loading one shows every change first and then
 * applies all of it or none of it; the export downloads as a .tar.gz any
 * archive tool opens; the first passwords' file can be deleted from the desk;
 * and every snapshot keeps the key that opens the desk's secrets beside it.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server/app.ts';
import { COOKIE } from '../server/auth.ts';
import { rid, sha256 } from '../server/lib/ids.ts';
import { tarArchive } from '../server/lib/tar.ts';
import { initialCredentialsPath, seedUsers, userId } from '../server/seed.ts';
import { settingsKey, sealSecret } from '../server/settings/crypto.ts';
import { resetOverlayForTests } from '../server/settings/overlay.ts';
import { snapshot } from '../server/snapshot.ts';
import type { BundlePreview, ConfigBundle } from '../server/admin-backup.ts';
import type { SettingsView } from '../server/admin-settings.ts';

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
  tmp = mkdtempSync(join(tmpdir(), 'burrow-backup-test-'));
});

afterEach(() => {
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

function house(): { app: App; path: string; alex: string; nora: string } {
  for (const name of ['BURROW_HOUSE_NAME', 'BURROW_COIN_NAME', 'BURROW_FEATURES_OFF', 'BURROW_WALL_NETS']) setEnv(name, undefined);
  const path = join(tmp, rid('house'), 'burrow.sqlite');
  const app = createApp(path);
  apps.push(app);
  seedUsers(app.db);
  const session = (name: string) => {
    const raw = `${rid('testsid')}${crypto.randomUUID().replaceAll('-', '')}`;
    app.db
      .query('INSERT INTO sessions (id, user_id, created_at, expires_at, user_agent) VALUES (?, ?, ?, ?, ?)')
      .run(sha256(raw), userId(name), new Date().toISOString(), new Date(Date.now() + 86_400_000).toISOString(), 'backup-test');
    return `${COOKIE}=${raw}`;
  };
  return { app, path, alex: session('Alex'), nora: session('Nora') };
}

function call(app: App, cookie: string, path: string, method = 'GET', body?: unknown): Promise<Response> {
  const headers: Record<string, string> = { origin: 'http://burrow.local', host: 'burrow.local', cookie };
  if (body !== undefined) headers['content-type'] = 'application/json';
  return app.fetch(new Request(`http://burrow.local${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), '127.0.0.1');
}

async function ok<T>(response: Response | Promise<Response>): Promise<T> {
  const answer = await response;
  if (answer.status !== 200) throw new Error(`${answer.status}: ${await answer.text()}`);
  return (await answer.json()) as T;
}

/** Read a ustar archive back: each entry's name, type and bytes, checksums checked. */
function untar(bytes: Uint8Array): { path: string; type: string; bytes: Uint8Array }[] {
  const out: { path: string; type: string; bytes: Uint8Array }[] = [];
  const text = (from: number, len: number) => new TextDecoder().decode(bytes.subarray(from, from + len)).replace(/\0.*$/s, '');
  for (let at = 0; at + 512 <= bytes.length;) {
    const head = bytes.subarray(at, at + 512);
    if (head.every((b) => b === 0)) break;
    let sum = 0;
    for (let i = 0; i < 512; i += 1) sum += i >= 148 && i < 156 ? 32 : head[i]!;
    expect(parseInt(text(at + 148, 8).trim(), 8)).toBe(sum);
    expect(text(at + 257, 6)).toBe('ustar');
    const name = text(at, 100);
    const prefix = text(at + 345, 155);
    const size = parseInt(text(at + 124, 12), 8);
    const type = text(at + 156, 1);
    out.push({ path: prefix ? `${prefix}/${name}` : name, type, bytes: bytes.slice(at + 512, at + 512 + size) });
    at += 512 + Math.ceil(size / 512) * 512;
  }
  return out;
}

describe('the settings bundle', () => {
  test('carries plain settings, the roster and the Map, and never a secret, a password or a PIN', async () => {
    const { app, alex } = house();
    await ok(call(app, alex, '/api/admin/settings', 'PATCH', { values: { BURROW_HOUSE_NAME: 'The Dubey Den', BURROW_FEATURES_OFF: 'music', BURROW_ANTHROPIC_KEY: 'sk-ant-secret-value-123456' } }));
    await ok(call(app, alex, '/api/m/map/rooms/kids-1', 'PATCH', { label: "Aarav's Room" }));
    await ok(call(app, alex, '/api/m/map/areas/wohnzimmer', 'PUT', { room: 'living', name: 'Wohnzimmer' }));
    app.db.query("UPDATE users SET secret_hash = 'hash-of-a-password' WHERE id = ?").run(userId('Nora'));

    const response = await call(app, alex, '/api/admin/config-bundle');
    const raw = await response.text();
    const bundle = JSON.parse(raw) as ConfigBundle;
    expect(bundle).toMatchObject({ kind: 'burrow-config', version: 1, house: 'The Dubey Den' });
    expect(bundle.settings).toEqual({ BURROW_FEATURES_OFF: 'music', BURROW_HOUSE_NAME: 'The Dubey Den' });
    expect(bundle.secrets_not_included).toEqual(['BURROW_ANTHROPIC_KEY']);
    expect(bundle.map).toEqual({ names: [{ room: 'kids-1', label: "Aarav's Room" }], areas: [{ area: 'wohnzimmer', name: 'Wohnzimmer', room: 'living' }] });
    expect(bundle.family.map((person) => person.name)).toContain('Nora');
    for (const person of bundle.family) {
      expect(Object.keys(person).sort().every((key) => ['birthday', 'blurb', 'called', 'earnsKoin', 'glyph', 'name', 'pronoun', 'role', 'sort', 'username'].includes(key))).toBe(true);
    }
    for (const forbidden of ['sk-ant-secret-value-123456', 'hash-of-a-password', 'secret_hash', '"pin"']) expect(raw).not.toContain(forbidden);
    expect(app.db.query("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'admin.bundle.download'").get()).toEqual({ n: 1 });
  });

  test("another house sees every change first, then takes all of it or none of it", async () => {
    const source = house();
    await ok(call(source.app, source.alex, '/api/admin/settings', 'PATCH', { values: { BURROW_HOUSE_NAME: 'The Dubey Den', BURROW_COIN_NAME: 'Laddoo', BURROW_HASS_TOKEN: 'token-that-stays-home-123' } }));
    await ok(call(source.app, source.alex, '/api/m/map/rooms/kids-1', 'PATCH', { label: "Aarav's Room" }));
    const bundle = await ok<ConfigBundle>(call(source.app, source.alex, '/api/admin/config-bundle'));
    resetOverlayForTests();
    for (const name of ['BURROW_HOUSE_NAME', 'BURROW_COIN_NAME']) delete process.env[name];

    const target = house();
    await ok(call(target.app, target.alex, '/api/admin/settings', 'PATCH', { values: { BURROW_COIN_NAME: 'Laddoo' } }));
    const withExtras = {
      ...bundle,
      settings: { ...bundle.settings, BURROW_SOMETHING_NEW: 'x' },
      family: [...bundle.family, { name: 'Aarav', username: 'aarav', role: 'member', glyph: '🦁', birthday: null, blurb: '', sort: 90 }],
    };
    const preview = await ok<BundlePreview>(call(target.app, target.alex, '/api/admin/config-bundle/preview', 'POST', { bundle: withExtras }));
    expect(preview.settings.find((line) => line.key === 'BURROW_HOUSE_NAME')).toMatchObject({ status: 'change', before: null, after: 'The Dubey Den' });
    expect(preview.settings.find((line) => line.key === 'BURROW_COIN_NAME')?.status).toBe('same');
    expect(preview.settings.find((line) => line.key === 'BURROW_SOMETHING_NEW')?.status).toBe('unknown');
    expect(preview.rooms).toEqual([{ key: 'kids-1', label: 'Kids Room 1', status: 'change', before: 'Kids Room 1', after: "Aarav's Room" }]);
    expect(preview.family.only_in_bundle).toEqual(['Aarav']);
    expect(preview.secrets_to_enter.map((secret) => secret.key)).toEqual(['BURROW_HASS_TOKEN']);
    expect(preview.changes).toBe(2);
    expect(preview.problems).toBe(0);
    // A preview writes nothing.
    expect(target.app.db.query("SELECT COUNT(*) AS n FROM settings WHERE key = 'BURROW_HOUSE_NAME'").get()).toEqual({ n: 0 });

    // One line this house cannot take refuses the whole load.
    const broken = { ...bundle, settings: { ...bundle.settings, BURROW_FEATURES_OFF: 'telly' } };
    const refused = await target.app.fetch(new Request('http://burrow.local/api/admin/config-bundle/apply', {
      method: 'POST', headers: { origin: 'http://burrow.local', host: 'burrow.local', cookie: target.alex, 'content-type': 'application/json' }, body: JSON.stringify({ bundle: broken }),
    }));
    expect(refused.status).toBe(400);
    expect(await refused.text()).toContain('telly is not a feature of this Burrow');
    expect(target.app.db.query("SELECT COUNT(*) AS n FROM settings WHERE key = 'BURROW_HOUSE_NAME'").get()).toEqual({ n: 0 });
    expect(target.app.db.query('SELECT COUNT(*) AS n FROM map_room_names').get()).toEqual({ n: 0 });

    const applied = await ok<{ applied: { settings: number; rooms: number; areas: number }; preview: BundlePreview }>(
      call(target.app, target.alex, '/api/admin/config-bundle/apply', 'POST', { bundle: withExtras }),
    );
    expect(applied.applied).toEqual({ settings: 1, rooms: 1, areas: 0 });
    expect(applied.preview.changes).toBe(0);
    expect(process.env.BURROW_HOUSE_NAME).toBe('The Dubey Den');
    const session = await ok<{ branding: { houseName: string } }>(call(target.app, target.alex, '/api/session'));
    expect(session.branding.houseName).toBe('The Dubey Den');
    const actions = target.app.db.query<{ action: string }, []>("SELECT action FROM audit_log WHERE action LIKE 'admin.bundle.%' ORDER BY id").all().map((row) => row.action);
    expect(actions).toEqual(['admin.bundle.setting', 'admin.bundle.room', 'admin.bundle.apply']);
    // The people are compared, never made: nobody called Aarav lives here now.
    expect(target.app.db.query("SELECT COUNT(*) AS n FROM users WHERE username = 'aarav'").get()).toEqual({ n: 0 });
  });

  test('anything that is not a bundle is refused, and only a Keeper may load one', async () => {
    const { app, alex, nora } = house();
    for (const bad of [{}, { kind: 'burrow-config', version: 2 }, { kind: 'burrow-config', version: 1, settings: { BURROW_TZ: 5 } }, { kind: 'burrow-config', version: 1, family: 'x' }]) {
      expect((await call(app, alex, '/api/admin/config-bundle/preview', 'POST', { bundle: bad })).status).toBe(400);
    }
    expect((await call(app, nora, '/api/admin/config-bundle')).status).toBe(403);
    expect((await call(app, nora, '/api/admin/config-bundle/apply', 'POST', { bundle: { kind: 'burrow-config', version: 1 } })).status).toBe(403);
  });
});

describe('the export download', () => {
  test('is the export as a .tar.gz under one folder, for a Keeper only', async () => {
    const { app, alex, nora } = house();
    const response = await call(app, alex, '/api/admin/export');
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/gzip');
    const disposition = response.headers.get('content-disposition')!;
    const name = /filename="(burrow-export-\d{8}-\d{6})\.tar\.gz"/.exec(disposition)![1]!;
    const entries = untar(Bun.gunzipSync(new Uint8Array(await response.arrayBuffer())));
    const files = entries.filter((entry) => entry.type === '0').map((entry) => entry.path);
    expect(files).toContain(`${name}/people.md`);
    expect(files).toContain(`${name}/manifest.json`);
    expect(entries[0]).toMatchObject({ path: `${name}/`, type: '5' });
    expect(new TextDecoder().decode(entries.find((entry) => entry.path === `${name}/people.md`)!.bytes)).toContain('# The Burrow');
    expect(app.db.query("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'admin.export.download'").get()).toEqual({ n: 1 });
    expect((await call(app, nora, '/api/admin/export')).status).toBe(403);
  });

  test('a long path is split at a slash, and bytes come back as they went in', () => {
    const long = `${'a'.repeat(60)}/${'b'.repeat(60)}/${'c'.repeat(60)}/picture.png`;
    const bytes = new Uint8Array([0, 1, 2, 255, 254]);
    const entries = untar(tarArchive([{ path: long, bytes }, { path: 'top.txt', bytes: new TextEncoder().encode('hi') }], new Date('2026-12-02T10:00:00Z')));
    expect(entries.map((entry) => entry.path)).toEqual([
      `${'a'.repeat(60)}/`, `${'a'.repeat(60)}/${'b'.repeat(60)}/`, `${'a'.repeat(60)}/${'b'.repeat(60)}/${'c'.repeat(60)}/`, long, 'top.txt',
    ]);
    expect([...entries[3]!.bytes]).toEqual([...bytes]);
    expect(() => tarArchive([{ path: `${'a'.repeat(200)}/x`, bytes }], new Date())).toThrow('too long');
    expect(() => tarArchive([{ path: '../escape', bytes }], new Date())).toThrow('not a relative path');
  });
});

describe("the first passwords' file", () => {
  test('the desk says it is there, and deletes it once', async () => {
    const { app, path, alex } = house();
    const file = initialCredentialsPath(path);
    writeFileSync(file, 'alex  some-first-password\n', { mode: 0o600 });
    expect((await ok<SettingsView>(call(app, alex, '/api/admin/settings'))).initial_credentials).toBe(true);
    await ok(call(app, alex, '/api/admin/initial-credentials', 'DELETE'));
    expect(existsSync(file)).toBe(false);
    expect((await ok<SettingsView>(call(app, alex, '/api/admin/settings'))).initial_credentials).toBe(false);
    expect((await call(app, alex, '/api/admin/initial-credentials', 'DELETE')).status).toBe(404);
    expect(app.db.query("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'admin.initial-credentials.delete'").get()).toEqual({ n: 1 });
  });
});

describe('the key beside the snapshots', () => {
  test('is copied once at mode 600, kept after, and a different one is never overwritten', () => {
    const { app, path } = house();
    const key = settingsKey(path, { create: true })!;
    app.db.query("INSERT INTO settings_secrets (key, ciphertext, hint, updated_at, updated_by) VALUES ('BURROW_HASS_TOKEN', ?, '', ?, 'test')")
      .run(sealSecret(key, 'BURROW_HASS_TOKEN', 'sealed-token-value'), new Date().toISOString());
    const dir = join(tmp, rid('backups'));
    mkdirSync(dir, { recursive: true });
    const first = snapshot({ dbPath: path, dir, stamp: '20261202-100000' });
    expect(first.settingsKey).toBe('copied');
    const copied = join(dir, 'settings.key');
    expect(readFileSync(copied, 'utf8')).toBe(readFileSync(join(path, '..', 'settings.key'), 'utf8'));
    expect(statSync(copied).mode & 0o777).toBe(0o600);
    expect(snapshot({ dbPath: path, dir, stamp: '20261202-100001' }).settingsKey).toBe('kept');
    writeFileSync(copied, 'another house key\n');
    expect(snapshot({ dbPath: path, dir, stamp: '20261202-100002' }).settingsKey).toBe('differs');
    expect(readFileSync(copied, 'utf8')).toBe('another house key\n');
    expect(existsSync(join(dir, 'settings-20261202-100002.key'))).toBe(true);
  });
});
