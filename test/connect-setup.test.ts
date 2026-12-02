/**
 * The Keeper's Desk · Setup, M5: testing Music Assistant, the photo server and
 * the AI keys from the page, and connecting Google Calendar from a phone.
 * Every outside service is a fake handed in here; nothing reaches the network.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server/app.ts';
import { COOKIE } from '../server/auth.ts';
import { rid, sha256 } from '../server/lib/ids.ts';
import { seedUsers, userId } from '../server/seed.ts';
import { configureProbeFetchForTests, forgetCalendarConnectsForTests } from '../server/admin-connect.ts';
import { CALENDAR_LIST_URL } from '../tools/calendar-auth.ts';
import { READONLY_SCOPE, resetCalendarFetch, setCalendarFetch, TOKEN_URL } from '../server/modules/calendar/google.ts';
import { WALL_SCOPE } from '../server/modules/calendar/write/writer.ts';
import { resetOverlayForTests } from '../server/settings/overlay.ts';

type App = ReturnType<typeof createApp>;
type Answer = { ok: boolean; headline: string; detail: string };

let tmp: string;
const apps: App[] = [];
const touched = new Map<string, string | undefined>();
function setEnv(name: string, value: string | undefined) {
  if (!touched.has(name)) touched.set(name, process.env[name]);
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

beforeAll(() => {
  tmp = mkdtempSync(join(tmpdir(), 'burrow-connect-test-'));
});
afterEach(() => {
  configureProbeFetchForTests(null);
  resetCalendarFetch();
  forgetCalendarConnectsForTests();
  resetOverlayForTests();
  for (const [name, value] of touched) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  touched.clear();
  for (const app of apps.splice(0)) app.db.close();
});
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

function house() {
  const app = createApp(join(tmp, rid('connect'), 'burrow.sqlite'));
  apps.push(app);
  seedUsers(app.db);
  const session = (name: string) => {
    const raw = `${rid('testsid')}${crypto.randomUUID().replaceAll('-', '')}`;
    app.db
      .query('INSERT INTO sessions (id, user_id, created_at, expires_at, user_agent) VALUES (?, ?, ?, ?, ?)')
      .run(sha256(raw), userId(name), new Date().toISOString(), new Date(Date.now() + 86_400_000).toISOString(), 'connect-test');
    return `${COOKIE}=${raw}`;
  };
  return { app, alex: session('Alex'), nora: session('Nora') };
}

function post(app: App, cookie: string, path: string, body: unknown) {
  return app.fetch(new Request(`http://burrow.local/api/admin${path}`, {
    method: 'POST',
    headers: { origin: 'http://burrow.local', host: 'burrow.local', cookie, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }));
}

/** A fake outside world: one handler per URL prefix, and a log of what was asked. */
function fakeWorld(routes: Record<string, (init: RequestInit | undefined) => Response>) {
  const asked: { url: string; headers: Record<string, string>; body?: string }[] = [];
  const handler = async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    asked.push({ url, headers: Object.fromEntries(new Headers(init?.headers).entries()), body: typeof init?.body === 'string' ? init.body : init?.body ? String(init.body) : undefined });
    const match = Object.keys(routes).sort((a, b) => b.length - a.length).find((prefix) => url.startsWith(prefix));
    if (!match) throw new TypeError('fetch failed');
    return routes[match]!(init);
  };
  return { asked, handler };
}

describe('testing the other connections', () => {
  test('Music Assistant: a typed address and token are tried, the token never comes back', async () => {
    const { app, alex } = house();
    const world = fakeWorld({ 'http://ma.local:8095/api': () => Response.json({ server_id: 'abc123', server_version: '2.5.1' }) });
    configureProbeFetchForTests(world.handler);
    const response = await post(app, alex, '/connect/music-assistant/probe', { url: 'http://ma.local:8095/', token: 'ma-token-secret-1' });
    const text = await response.text();
    expect(JSON.parse(text)).toMatchObject({ ok: true, headline: 'Connected · Music Assistant 2.5.1', detail: 'Server abc123.' });
    expect(text).not.toContain('ma-token-secret-1');
    expect(world.asked[0]!.headers.authorization).toBe('Bearer ma-token-secret-1');
    expect(JSON.parse(world.asked[0]!.body!)).toMatchObject({ command: 'info' });

    configureProbeFetchForTests(fakeWorld({ 'http://ma.local:8095/api': () => new Response('no', { status: 401 }) }).handler);
    expect(await (await post(app, alex, '/connect/music-assistant/probe', { url: 'http://ma.local:8095', token: 'bad' })).json()).toMatchObject({ ok: false, detail: 'Music Assistant refused the key (401)' });
    setEnv('BURROW_MUSIC_ASSISTANT_URL', undefined);
    expect(await (await post(app, alex, '/connect/music-assistant/probe', {})).json()).toMatchObject({ ok: false, detail: expect.stringContaining('no address yet') });
  });

  test('the photo server: ping, who the key belongs to, the version and how many people are named', async () => {
    const { app, alex } = house();
    const world = fakeWorld({
      'http://photos.local:2283/api/server/ping': () => Response.json({ res: 'pong' }),
      'http://photos.local:2283/api/users/me': () => Response.json({ name: 'Alex', email: 'alex@example.com' }),
      'http://photos.local:2283/api/server/version': () => Response.json({ major: 1, minor: 120, patch: 2 }),
      'http://photos.local:2283/api/people': () => Response.json({ total: 7, people: [] }),
    });
    configureProbeFetchForTests(world.handler);
    const answer = (await (await post(app, alex, '/connect/photos/probe', { url: 'http://photos.local:2283', key: 'photo-key-xyz' })).json()) as Answer;
    expect(answer).toMatchObject({ ok: true, headline: 'Connected · Immich 1.120.2', detail: 'Signed in as Alex · 7 people named in the library.' });
    expect(world.asked.find((call) => call.url.endsWith('/users/me'))!.headers['x-api-key']).toBe('photo-key-xyz');
    expect(world.asked.find((call) => call.url.endsWith('/server/ping'))!.headers['x-api-key']).toBeUndefined();
    expect(world.asked.every((call) => !call.url.includes('photo-key-xyz'))).toBe(true);

    configureProbeFetchForTests(fakeWorld({ 'http://router.local/api/server/ping': () => Response.json({ hello: 'router' }) }).handler);
    expect(await (await post(app, alex, '/connect/photos/probe', { url: 'http://router.local', key: 'k' })).json()).toMatchObject({ ok: false, detail: expect.stringContaining('not as the photo server does') });
    configureProbeFetchForTests(fakeWorld({}).handler);
    expect(await (await post(app, alex, '/connect/photos/probe', { url: 'http://nowhere.local', key: 'k' })).json()).toMatchObject({ ok: false, detail: expect.stringContaining('could not reach nowhere.local') });
  });

  test('an AI key is tried against its own provider, in a header, never a URL', async () => {
    const { app, alex } = house();
    const world = fakeWorld({
      'https://api.anthropic.com/v1/models': () => Response.json({ data: [{}, {}, {}] }),
      'https://api.openai.com/v1/models': () => new Response('{}', { status: 401 }),
      'https://generativelanguage.googleapis.com/v1beta/models': () => Response.json({ models: [{}] }),
    });
    configureProbeFetchForTests(world.handler);
    expect(await (await post(app, alex, '/connect/ai/probe', { provider: 'anthropic', key: 'sk-ant-test-0001' })).json()).toMatchObject({ ok: true, headline: 'Connected · Anthropic', detail: 'The key works; it can see 3 models.' });
    expect(await (await post(app, alex, '/connect/ai/probe', { provider: 'openai', key: 'sk-openai-bad' })).json()).toMatchObject({ ok: false, detail: 'OpenAI refused the key (401)' });
    expect(await (await post(app, alex, '/connect/ai/probe', { provider: 'gemini', key: 'gem-key-1' })).json()).toMatchObject({ ok: true, detail: 'The key works; it can see 1 model.' });
    expect(world.asked.find((call) => call.url.startsWith('https://api.anthropic'))!.headers['x-api-key']).toBe('sk-ant-test-0001');
    expect(world.asked.find((call) => call.url.startsWith('https://generativelanguage'))!.headers['x-goog-api-key']).toBe('gem-key-1');
    expect(world.asked.every((call) => !/sk-ant|gem-key|sk-openai/.test(call.url))).toBe(true);
    expect((await post(app, alex, '/connect/ai/probe', { provider: 'skynet' })).status).toBe(400);
  });

  test('testing writes nothing, and only a Keeper may test', async () => {
    const { app, alex, nora } = house();
    configureProbeFetchForTests(fakeWorld({}).handler);
    await post(app, alex, '/connect/photos/probe', { url: 'http://x.local', key: 'k' });
    expect(app.db.query('SELECT COUNT(*) AS n FROM settings').get()).toEqual({ n: 0 });
    expect(app.db.query("SELECT COUNT(*) AS n FROM audit_log WHERE action LIKE 'admin.%'").get()).toEqual({ n: 0 });
    for (const path of ['/connect/music-assistant/probe', '/connect/photos/probe', '/connect/ai/probe', '/connect/calendar/start', '/connect/calendar/finish']) {
      expect((await post(app, nora, path, {})).status, path).toBe(403);
    }
  });
});

describe('connecting Google Calendar from a phone', () => {
  async function withClient(app: App, alex: string) {
    expect((await app.fetch(new Request('http://burrow.local/api/admin/settings', {
      method: 'PATCH',
      headers: { origin: 'http://burrow.local', host: 'burrow.local', cookie: alex, 'content-type': 'application/json' },
      body: JSON.stringify({ values: { BURROW_CAL_CLIENT_ID: 'client-123.apps.googleusercontent.com', BURROW_CAL_CLIENT_SECRET: 'client-secret-456' } }),
    }))).status).toBe(200);
  }

  function google(scope: string, extra: Record<string, (init: RequestInit | undefined) => Response> = {}) {
    const world = fakeWorld({
      [TOKEN_URL]: () => Response.json({ access_token: 'access-1', refresh_token: 'refresh-from-google-9', scope }),
      [CALENDAR_LIST_URL]: () => Response.json({ items: [{ id: 'family123@group.calendar.google.com', summary: 'Family' }, { id: 'alex@example.com', summary: 'Alex', primary: true }] }),
      ...extra,
    });
    setCalendarFetch(world.handler);
    return world;
  }

  test('start gives the consent address; the pasted redirect finishes it, saves the refresh token sealed, and lists the calendars', async () => {
    for (const name of ['BURROW_CAL_FAMILY_REFRESH_TOKEN', 'BURROW_CAL_CLIENT_ID', 'BURROW_CAL_CLIENT_SECRET', 'BURROW_CAL_FAMILY_CLIENT_ID', 'BURROW_CAL_FAMILY_CLIENT_SECRET']) setEnv(name, undefined);
    const { app, alex } = house();
    expect((await post(app, alex, '/connect/calendar/start', { feed: 'family' })).status).toBe(400);
    await withClient(app, alex);
    const started = (await (await post(app, alex, '/connect/calendar/start', { feed: 'family' })).json()) as { auth_url: string; redirect_uri: string };
    const consent = new URL(started.auth_url);
    expect(consent.origin).toBe('https://accounts.google.com');
    expect(consent.searchParams.get('client_id')).toBe('client-123.apps.googleusercontent.com');
    expect(consent.searchParams.get('redirect_uri')).toBe('http://127.0.0.1:8788');
    expect(consent.searchParams.get('scope')).toBe(READONLY_SCOPE);
    expect(consent.searchParams.get('code_challenge_method')).toBe('S256');
    expect(started.auth_url).not.toContain('client-secret-456');
    const state = consent.searchParams.get('state')!;

    const world = google(READONLY_SCOPE);
    const finished = await post(app, alex, '/connect/calendar/finish', { url: `http://127.0.0.1:8788/?state=${state}&code=4/abc&scope=x` });
    const text = await finished.text();
    expect(finished.status).toBe(200);
    expect(text).not.toContain('refresh-from-google-9');
    expect(JSON.parse(text)).toMatchObject({ feed: 'family', saved: 'BURROW_CAL_FAMILY_REFRESH_TOKEN', calendars: [{ id: 'family123@group.calendar.google.com', summary: 'Family', primary: false }, { id: 'alex@example.com', summary: 'Alex', primary: true }] });
    const exchange = new URLSearchParams(world.asked.find((call) => call.url === TOKEN_URL)!.body!);
    expect(exchange.get('code')).toBe('4/abc');
    expect(exchange.get('code_verifier')!.length).toBeGreaterThan(40);
    expect(process.env.BURROW_CAL_FAMILY_REFRESH_TOKEN).toBe('refresh-from-google-9');
    expect(app.db.query("SELECT COUNT(*) AS n FROM settings_secrets WHERE key = 'BURROW_CAL_FAMILY_REFRESH_TOKEN'").get()).toEqual({ n: 1 });
    const audit = app.db.query<{ meta: string }, []>("SELECT meta FROM audit_log WHERE action = 'admin.calendar.connect'").get()!;
    expect(JSON.parse(audit.meta)).toEqual({ feed: 'family', calendars: 2 });
    expect(JSON.stringify(app.db.query('SELECT * FROM audit_log').all())).not.toContain('refresh-from-google-9');

    // A sign-in finishes once.
    expect((await post(app, alex, '/connect/calendar/finish', { url: `http://127.0.0.1:8788/?state=${state}&code=4/abc` })).status).toBe(400);
  });

  test('a stranger\'s state, a refusal at Google, a missing refresh token and a narrower grant are each refused in words', async () => {
    const { app, alex } = house();
    await withClient(app, alex);
    const start = async () => new URL(((await (await post(app, alex, '/connect/calendar/start', { feed: 'work' })).json()) as { auth_url: string }).auth_url).searchParams.get('state')!;
    const finish = async (url: string) => {
      const response = await post(app, alex, '/connect/calendar/finish', { url });
      return { status: response.status, message: ((await response.json()) as { message?: string }).message ?? '' };
    };
    expect(await finish('http://127.0.0.1:8788/?state=forged&code=x')).toMatchObject({ status: 400, message: expect.stringContaining('not one this desk started') });
    expect(await finish('not a url')).toMatchObject({ status: 400, message: expect.stringContaining('not an address') });
    expect(await finish(`http://127.0.0.1:8788/?state=${await start()}&error=access_denied`)).toMatchObject({ status: 400, message: 'Google said access_denied: start again' });
    setCalendarFetch(fakeWorld({ [TOKEN_URL]: () => Response.json({ access_token: 'a', scope: READONLY_SCOPE }) }).handler);
    expect(await finish(`http://127.0.0.1:8788/?state=${await start()}&code=c`)).toMatchObject({ status: 400, message: expect.stringContaining('no refresh token') });
    google('https://www.googleapis.com/auth/calendar');
    expect((await finish(`http://127.0.0.1:8788/?state=${await start()}&code=c`)).status).toBe(400);
    expect(app.db.query("SELECT COUNT(*) AS n FROM settings_secrets WHERE key LIKE 'BURROW_CAL_%REFRESH%'").get()).toEqual({ n: 0 });
  });

  test('the wall account must be able to write to the family calendar without managing its sharing', async () => {
    setEnv('BURROW_CAL_FAMILY_CALENDAR_ID', undefined);
    const { app, alex } = house();
    await withClient(app, alex);
    const refused = await post(app, alex, '/connect/calendar/start', { feed: 'wall' });
    expect(refused.status).toBe(400);
    expect(((await refused.json()) as { message: string }).message).toContain('connect the family calendar and choose it first');
    setEnv('BURROW_CAL_FAMILY_CALENDAR_ID', 'family123@group.calendar.google.com');
    const begin = async () => new URL(((await (await post(app, alex, '/connect/calendar/start', { feed: 'wall' })).json()) as { auth_url: string }).auth_url);
    const first = await begin();
    expect(first.searchParams.get('scope')).toBe(WALL_SCOPE);

    google(WALL_SCOPE, { 'https://www.googleapis.com/calendar/v3/calendars/': () => Response.json({ accessRole: 'owner' }) });
    const owner = await post(app, alex, '/connect/calendar/finish', { url: `http://127.0.0.1:8788/?state=${first.searchParams.get('state')}&code=c` });
    expect(owner.status).toBe(400);
    expect(((await owner.json()) as { message: string }).message).toContain('role on the family calendar is owner');

    google(WALL_SCOPE, { 'https://www.googleapis.com/calendar/v3/calendars/': () => Response.json({ accessRole: 'writer' }) });
    const second = await begin();
    const writer = await post(app, alex, '/connect/calendar/finish', { url: `http://127.0.0.1:8788/?state=${second.searchParams.get('state')}&code=c` });
    expect(writer.status).toBe(200);
    expect(await writer.json()).toMatchObject({ feed: 'wall', saved: 'BURROW_CAL_WALL_REFRESH_TOKEN', role: 'writer', calendars: [] });
  });
});
