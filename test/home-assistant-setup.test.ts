/**
 * The Keeper's Desk · Setup, M4: testing Home Assistant from the page and
 * setting up the voice assistant (Pat) without a shell.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server/app.ts';
import { COOKIE } from '../server/auth.ts';
import { getUser } from '../server/actor.ts';
import { rid, sha256 } from '../server/lib/ids.ts';
import { PAT_HOUSE_SCOPES } from '../server/lib/pat.ts';
import { seedUsers, userId } from '../server/seed.ts';
import { resetOverlayForTests } from '../server/settings/overlay.ts';
import { VOICE_TOKEN_NAMES } from '../server/admin-home.ts';

type App = ReturnType<typeof createApp>;
const TOKEN = 'ha-long-lived-token-for-the-fake-house-77aa';

let tmp: string;
let fakeHA: ReturnType<typeof Bun.serve>;
let fakeUrl: string;
const apps: App[] = [];
const touched = new Map<string, string | undefined>();

function setEnv(name: string, value: string | undefined) {
  if (!touched.has(name)) touched.set(name, process.env[name]);
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

beforeAll(() => {
  tmp = mkdtempSync(join(tmpdir(), 'burrow-ha-setup-test-'));
  fakeHA = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch(req) {
      const path = new URL(req.url).pathname;
      if (path === '/not-ha/api/') return new Response('<html>a router</html>', { headers: { 'content-type': 'text/html' } });
      if (req.headers.get('authorization') !== `Bearer ${TOKEN}`) return new Response('401: Unauthorized', { status: 401 });
      if (path === '/api/') return Response.json({ message: 'API running.' });
      if (path === '/api/config') return Response.json({ version: '2026.11.3', location_name: 'Fake House', time_zone: 'Europe/Berlin' });
      if (path === '/api/states') {
        return Response.json([
          { entity_id: 'weather.forecast_home', attributes: { friendly_name: 'Forecast Home' } },
          { entity_id: 'script.zone_mode', attributes: { friendly_name: 'Zone Mode' } },
          { entity_id: 'script.dinner_bell', attributes: { friendly_name: 'Dinner Bell' } },
          { entity_id: 'media_player.kitchen', attributes: { friendly_name: 'Kitchen' } },
          { entity_id: 'media_player.kids_room', attributes: {} },
          { entity_id: 'light.kitchen_main', attributes: { friendly_name: 'Kitchen main' } },
          { entity_id: 'light.porch', attributes: { friendly_name: 'Porch' } },
        ]);
      }
      return new Response('nope', { status: 404 });
    },
  });
  fakeUrl = `http://127.0.0.1:${fakeHA.port}`;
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
  fakeHA.stop(true);
  rmSync(tmp, { recursive: true, force: true });
});

function house() {
  const app = createApp(join(tmp, rid('ha'), 'burrow.sqlite'));
  apps.push(app);
  seedUsers(app.db);
  const session = (name: string) => {
    const raw = `${rid('testsid')}${crypto.randomUUID().replaceAll('-', '')}`;
    app.db
      .query('INSERT INTO sessions (id, user_id, created_at, expires_at, user_agent) VALUES (?, ?, ?, ?, ?)')
      .run(sha256(raw), userId(name), new Date().toISOString(), new Date(Date.now() + 86_400_000).toISOString(), 'ha-test');
    return `${COOKIE}=${raw}`;
  };
  return { app, alex: session('Alex'), nora: session('Nora') };
}

function call(app: App, auth: { cookie?: string; bearer?: string }, path: string, method = 'GET', body?: unknown, ip?: string) {
  const headers: Record<string, string> = { origin: 'http://burrow.local', host: 'burrow.local' };
  if (auth.cookie) headers.cookie = auth.cookie;
  if (auth.bearer) headers.authorization = `Bearer ${auth.bearer}`;
  if (body !== undefined) headers['content-type'] = 'application/json';
  return app.fetch(new Request(`http://burrow.local${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), ip);
}

describe('testing Home Assistant from the page', () => {
  test('with nothing saved, the test says what is missing', async () => {
    setEnv('BURROW_HASS_URL', undefined);
    setEnv('BURROW_HA_URL', undefined);
    setEnv('BURROW_HASS_TOKEN', undefined);
    setEnv('BURROW_HA_TOKEN', undefined);
    const { app, alex } = house();
    const answer = await (await call(app, { cookie: alex }, '/api/admin/home-assistant/probe', 'POST', {})).json();
    expect(answer).toMatchObject({ ok: false, reason: expect.stringContaining('no address yet') });
  });

  test('a typed address and token are tried as typed, and the pickers get weather, scripts and speakers', async () => {
    const { app, alex } = house();
    const response = await call(app, { cookie: alex }, '/api/admin/home-assistant/probe', 'POST', { url: `${fakeUrl}/`, token: ` ${TOKEN} ` });
    const text = await response.text();
    expect(response.status).toBe(200);
    expect(text).not.toContain(TOKEN);
    const answer = JSON.parse(text);
    expect(answer).toMatchObject({ ok: true, version: '2026.11.3', location: 'Fake House', time_zone: 'Europe/Berlin', total: 7 });
    expect(answer.counts).toEqual({ weather: 1, script: 2, media_player: 2, light: 2 });
    expect(answer.weather).toEqual([{ id: 'weather.forecast_home', name: 'Forecast Home' }]);
    expect(answer.scripts.map((s: { name: string }) => s.name)).toEqual(['Dinner Bell', 'Zone Mode']);
    expect(answer.speakers).toEqual([
      { id: 'media_player.kids_room', name: 'Kids Room' },
      { id: 'media_player.kitchen', name: 'Kitchen' },
    ]);
    // Testing writes nothing.
    expect(app.db.query('SELECT COUNT(*) AS n FROM settings').get()).toEqual({ n: 0 });
    expect(app.db.query("SELECT COUNT(*) AS n FROM audit_log WHERE action LIKE 'admin.%'").get()).toEqual({ n: 0 });
  });

  test('a refused token, an unreachable address and a box that is not Home Assistant each say so', async () => {
    const { app, alex } = house();
    const probe = async (body: unknown) => (await call(app, { cookie: alex }, '/api/admin/home-assistant/probe', 'POST', body)).json();
    expect(await probe({ url: fakeUrl, token: 'wrong-token' })).toMatchObject({ ok: false, status: 401, reason: expect.stringContaining('refused the token') });
    expect(await probe({ url: 'http://127.0.0.1:9', token: TOKEN })).toMatchObject({ ok: false, reason: expect.stringContaining('could not reach 127.0.0.1:9') });
    expect(await probe({ url: `${fakeUrl}/not-ha`, token: TOKEN })).toMatchObject({ ok: false, reason: expect.stringContaining('not the JSON') });
    expect((await call(app, { cookie: alex }, '/api/admin/home-assistant/probe', 'POST', { url: 'ftp://x', token: TOKEN })).status).toBe(400);
  });

  test('left out, the address and token are the ones saved at the desk', async () => {
    const { app, alex } = house();
    expect((await call(app, { cookie: alex }, '/api/admin/settings', 'PATCH', { values: { BURROW_HASS_URL: fakeUrl, BURROW_HASS_TOKEN: TOKEN } })).status).toBe(200);
    const answer = await (await call(app, { cookie: alex }, '/api/admin/home-assistant/probe', 'POST', {})).json();
    expect(answer).toMatchObject({ ok: true, total: 7 });
  });

  test('only a Keeper may test', async () => {
    const { app, nora } = house();
    expect((await call(app, { cookie: nora }, '/api/admin/home-assistant/probe', 'POST', {})).status).toBe(403);
  });
});

describe('setting up the voice assistant', () => {
  test('one press makes Pat, her token and a Zone Mode token, saves her settings, and her door opens', async () => {
    setEnv('BURROW_WALL_NETS', '127.0.0.1');
    setEnv('BURROW_PAT_TOKEN_ID', undefined);
    setEnv('BURROW_PAT_USERNAME', undefined);
    setEnv('BURROW_ZONE_MODE_SCRIPT', undefined);
    const { app, alex } = house();
    const response = await call(app, { cookie: alex }, '/api/admin/voice/setup', 'POST', {
      burrow_url: 'http://192.168.1.20:7780/',
      speaker: 'media_player.kitchen',
      tv: 'media_player.living_room_tv_2',
    });
    expect(response.status).toBe(200);
    const answer = await response.json() as {
      pat: { username: string; token_id: string };
      zone: { token_id: string; acts_for: string };
      package_yaml: string;
      secrets_yaml: string;
    };
    expect(answer.pat.username).toBe('pat');
    expect(answer.zone.acts_for).toBe('Alex');

    const pat = app.db.query<{ id: string; role: string }, []>("SELECT id, role FROM users WHERE username = 'pat'").get()!;
    expect(pat.role).toBe('guest');
    expect(app.db.query<{ module_id: string }, [string]>('SELECT module_id FROM module_grants WHERE user_id = ? ORDER BY module_id').all(pat.id).map((row) => row.module_id)).toEqual(['calendar', 'grocery']);
    const patToken = app.db.query<{ scopes: string; user_id: string }, [string]>('SELECT scopes, user_id FROM agent_tokens WHERE id = ?').get(answer.pat.token_id)!;
    expect(patToken.user_id).toBe(pat.id);
    expect(patToken.scopes.split(' ').sort()).toEqual([...PAT_HOUSE_SCOPES].sort());

    expect(process.env.BURROW_PAT_USERNAME).toBe('pat');
    expect(process.env.BURROW_PAT_TOKEN_ID).toBe(answer.pat.token_id);
    expect(process.env.BURROW_ZONE_MODE_SCRIPT).toBe('script.zone_mode');

    expect(answer.package_yaml).toContain('url: "http://192.168.1.20:7780/api/m/grocery/dinner/voice"');
    expect(answer.package_yaml).not.toContain('192.168.1.1:7780');
    expect(answer.package_yaml).toContain('media_player_entity_id: media_player.kitchen');
    expect(answer.package_yaml).toContain('entity_id: media_player.living_room_tv_2');
    expect(answer.secrets_yaml).toMatch(/^burrow_pat_token: "Bearer bt_[^"]+"$/m);
    expect(answer.secrets_yaml).toMatch(/^burrow_zone_token: "Bearer bt_[^"]+"$/m);

    const patBearer = /burrow_pat_token: "Bearer ([^"]+)"/.exec(answer.secrets_yaml)![1]!;
    const audits = JSON.stringify(app.db.query('SELECT * FROM audit_log').all());
    expect(audits).toContain('admin.voice.setup');
    expect(audits).not.toContain(patBearer);

    // The proof: Home Assistant, calling from inside the wall's networks with Pat's token, is let in.
    const dinner = await call(app, { bearer: patBearer }, '/api/m/grocery/dinner/voice', 'POST', { dish: 'Dal and rice' }, '127.0.0.1');
    expect(dinner.status).toBe(200);
  });

  test('setting it up again revokes the old tokens; a family username, a bad address and a member are refused', async () => {
    setEnv('BURROW_PAT_TOKEN_ID', undefined);
    setEnv('BURROW_PAT_USERNAME', undefined);
    const { app, alex, nora } = house();
    const first = await (await call(app, { cookie: alex }, '/api/admin/voice/setup', 'POST', { burrow_url: 'http://192.168.1.20:7780' })).json() as { pat: { token_id: string }; zone: { token_id: string } };
    const second = await (await call(app, { cookie: alex }, '/api/admin/voice/setup', 'POST', { burrow_url: 'http://192.168.1.20:7780', zone_mode: false })).json() as { pat: { token_id: string }; zone: null; package_yaml: string };
    const revoked = (id: string) => app.db.query<{ revoked_at: string | null }, [string]>('SELECT revoked_at FROM agent_tokens WHERE id = ?').get(id)!.revoked_at !== null;
    expect(revoked(first.pat.token_id)).toBe(true);
    expect(revoked(first.zone.token_id)).toBe(true);
    expect(revoked(second.pat.token_id)).toBe(false);
    expect(second.zone).toBeNull();
    expect(second.package_yaml).toContain('Voice Zone Mode was not set up');
    expect(app.db.query("SELECT COUNT(*) AS n FROM agent_tokens WHERE name = ? AND revoked_at IS NULL").get(VOICE_TOKEN_NAMES.zone)).toEqual({ n: 0 });

    for (const [body, status, words] of [
      [{ burrow_url: 'http://192.168.1.20:7780', username: 'maya' }, 400, 'choose another username'],
      [{ burrow_url: 'not an address' }, 400, 'must look like'],
      [{ burrow_url: 'http://192.168.1.20:7780/some/path' }, 400, 'scheme, host and port'],
      [{ burrow_url: 'http://192.168.1.20:7780', speaker: 'light.kitchen' }, 400, 'media_player'],
    ] as const) {
      const response = await call(app, { cookie: alex }, '/api/admin/voice/setup', 'POST', body);
      expect(response.status, JSON.stringify(body)).toBe(status);
      expect(((await response.json()) as { message: string }).message).toContain(words);
    }
    expect(getUser(app.db, userId('Maya'))!.role).toBe('member');
    expect((await call(app, { cookie: nora }, '/api/admin/voice/setup', 'POST', { burrow_url: 'http://192.168.1.20:7780' })).status).toBe(403);
  });
});
