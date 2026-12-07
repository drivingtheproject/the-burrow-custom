/**
 * The Keeper's Desk · Setup, M3: adding a person in one go, taking one out, and
 * starting fresh with a new family.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Database } from 'bun:sqlite';
import { createApp } from '../server/app.ts';
import { COOKIE, setSecret, type Actor } from '../server/auth.ts';
import { getUser } from '../server/actor.ts';
import { rid, sha256 } from '../server/lib/ids.ts';
import { seed, seedUsers, userId } from '../server/seed.ts';
import { onboardPerson } from '../server/family/onboard.ts';
import { personHistory } from '../server/family/removal.ts';
import { pendingFreshStart, readCarried, runFreshStart } from '../server/family/fresh-boot.ts';
import { setPin } from '../server/modules/tasks/pin.ts';
import { resetOverlayForTests } from '../server/settings/overlay.ts';
import { configureRestartForTests } from '../server/settings/restart.ts';

type App = ReturnType<typeof createApp>;

let tmp: string;
const apps: App[] = [];

beforeAll(() => {
  tmp = mkdtempSync(join(tmpdir(), 'burrow-family-test-'));
});
afterEach(() => {
  resetOverlayForTests();
  configureRestartForTests({ restart: null, supervised: null });
  for (const app of apps.splice(0)) app.db.close();
});
afterAll(() => {
  rmSync(tmp, { recursive: true, force: true });
});

function house(content = false) {
  const path = join(tmp, rid('family'), 'burrow.sqlite');
  const app = createApp(path);
  apps.push(app);
  if (content) seed(app.db);
  else seedUsers(app.db);
  const session = (name: string) => {
    const raw = `${rid('testsid')}${crypto.randomUUID().replaceAll('-', '')}`;
    app.db
      .query('INSERT INTO sessions (id, user_id, created_at, expires_at, user_agent) VALUES (?, ?, ?, ?, ?)')
      .run(sha256(raw), userId(name), new Date().toISOString(), new Date(Date.now() + 86_400_000).toISOString(), 'family-test');
    return `${COOKIE}=${raw}`;
  };
  return { app, path, alex: session('Alex'), nora: session('Nora') };
}

function call(app: App, cookie: string, path: string, method = 'GET', body?: unknown): Promise<Response> {
  const headers: Record<string, string> = { origin: 'http://burrow.local', host: 'burrow.local', cookie };
  if (body !== undefined) headers['content-type'] = 'application/json';
  return app.fetch(new Request(`http://burrow.local${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }));
}

async function json<T>(response: Response): Promise<T> {
  return (await response.json()) as T;
}

function count(app: App, sql: string, ...params: string[]): number {
  return app.db.query<{ n: number }, string[]>(sql).get(...params)!.n;
}

const MIA = {
  name: 'Mia',
  username: 'mia',
  glyph: '🌻',
  role: 'member',
  birthday: '2017-03-09',
  generate_password: true,
  pin: '1357',
  earns_koin: true,
  home_speaker: 'media_player.starter_kids_room_1',
};

describe('adding a person in one go', () => {
  test('a child arrives with a password, a PIN, Koin, decks and a speaker, and only the password is ever shown', async () => {
    const { app, alex } = house(true);
    const options = await json<{ decks: { id: string; name: string }[]; speakers: { id: string }[]; coin_name: string; suggested_password: string }>(
      await call(app, alex, '/api/admin/people/onboard/options'),
    );
    expect(options.decks.length).toBeGreaterThan(0);
    expect(options.speakers.some((speaker) => speaker.id === MIA.home_speaker)).toBe(true);
    expect(options.coin_name).toBe('Burrow Koin');
    expect(options.suggested_password).toMatch(/^[a-z]+(-[a-z]+){3}-\d{4}$/);

    const response = await call(app, alex, '/api/admin/people/onboard', 'POST', { ...MIA, decks: [options.decks[0]!.id] });
    expect(response.status).toBe(200);
    const answer = await json<{ person: { id: string; name: string; role: string; has_secret: boolean }; password: string }>(response);
    expect(answer.person).toMatchObject({ name: 'Mia', role: 'member', has_secret: true });
    expect(answer.password).toMatch(/^[a-z]+(-[a-z]+){3}-\d{4}$/);

    const id = answer.person.id;
    const user = getUser(app.db, id)!;
    expect(await Bun.password.verify(answer.password, user.secret_hash!)).toBe(true);
    const pin = app.db.query<{ pin_hash: string }, [string]>('SELECT pin_hash FROM tasks_pins WHERE user_id = ?').get(id)!;
    expect(await Bun.password.verify('1357', pin.pin_hash)).toBe(true);
    expect(app.db.query('SELECT earns, set_by FROM tasks_koin_people WHERE user_id = ?').get(id)).toEqual({ earns: 1, set_by: userId('Alex') });
    expect(count(app, 'SELECT COUNT(*) AS n FROM deck_members WHERE user_id = ?', id)).toBe(1);
    expect(app.db.query('SELECT room FROM music_home_speakers WHERE user_id = ?').get(id)).toEqual({ room: MIA.home_speaker });

    // She can sign in with what the desk showed.
    const signIn = await app.fetch(new Request('http://burrow.local/api/session', {
      method: 'POST',
      headers: { origin: 'http://burrow.local', host: 'burrow.local', 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'mia', secret: answer.password }),
    }));
    expect(signIn.status).toBe(200);

    const audit = app.db.query<{ meta: string }, []>("SELECT meta FROM audit_log WHERE action = 'admin.person.onboard'").get()!;
    expect(JSON.parse(audit.meta)).toMatchObject({ name: 'Mia', role: 'member', pin: true, earns: true, decks: 1, speaker: MIA.home_speaker });
    expect(audit.meta).not.toContain(answer.password);
    expect(audit.meta).not.toContain('1357');
  });

  test('if any part is refused, nobody is created', async () => {
    const { app, alex } = house();
    await setPin(app.db, userId('Nora'), '2468');
    const before = count(app, 'SELECT COUNT(*) AS n FROM users');
    for (const [body, message] of [
      [{ ...MIA, pin: '2468' }, 'choose a different PIN for each person'],
      [{ ...MIA, pin: '12a4' }, 'a PIN is four digits'],
      [{ ...MIA, decks: ['deck_nowhere'] }, 'not on the shelf'],
      [{ ...MIA, home_speaker: 'media_player.the_moon' }, 'Choose a room'],
      [{ ...MIA, username: 'Not A Username' }, 'username must look like first.last'],
      [{ ...MIA, name: 'Nora' }, ''],
      [{ ...MIA, role: 'admin', earns_koin: true }, 'only the kids earn'],
      [{ ...MIA, role: 'guest', earns_koin: undefined, home_speaker: undefined }, 'a guest has no wall PIN'],
      [{ ...MIA, generate_password: false, secret: 'short' }, ''],
    ] as const) {
      const response = await call(app, alex, '/api/admin/people/onboard', 'POST', body);
      expect(response.status, JSON.stringify(body)).toBeGreaterThanOrEqual(400);
      if (message) expect((await json<{ message: string }>(response)).message).toContain(message);
    }
    expect(count(app, 'SELECT COUNT(*) AS n FROM users')).toBe(before);
    expect(count(app, "SELECT COUNT(*) AS n FROM audit_log WHERE action = 'admin.person.onboard'")).toBe(0);
  });

  test('a guest is given parts of the house, never a PIN or a speaker; an agent can add nobody', async () => {
    const { app, alex } = house();
    const response = await call(app, alex, '/api/admin/people/onboard', 'POST', {
      name: 'Nana', username: 'nana', glyph: '🕯', role: 'guest', generate_password: true, grants: ['grocery'],
    });
    expect(response.status).toBe(200);
    const { person } = await json<{ person: { id: string; grants: string[] } }>(response);
    expect(person.grants).toEqual(['grocery']);

    const agent: Actor = { kind: 'agent', id: 'agent_x', name: 'x', scopes: ['*'] };
    await expect(onboardPerson(app.db, agent, { ...MIA })).rejects.toThrow('signed in as themselves');
  });
});

describe('taking someone out', () => {
  test('someone added by mistake is deleted for good, setup and all; history is refused and named', async () => {
    const { app, alex } = house(true);
    const { person } = await json<{ person: { id: string } }>(await call(app, alex, '/api/admin/people/onboard', 'POST', {
      ...MIA, decks: [app.db.query<{ id: string }, []>('SELECT id FROM decks LIMIT 1').get()!.id],
    }));
    const id = person.id;
    const fresh = await json<{ history: string[]; deletable: boolean; reason: string | null }>(await call(app, alex, `/api/admin/people/${id}/history`));
    expect(fresh).toEqual({ history: [], deletable: true, reason: null, archived: false } as never);

    const removed = await call(app, alex, `/api/admin/people/${id}`, 'DELETE');
    expect(removed.status).toBe(200);
    expect(getUser(app.db, id)).toBeNull();
    for (const table of ['tasks_pins', 'tasks_koin_people', 'deck_members', 'music_home_speakers', 'review_state', 'verse_state']) {
      expect(count(app, `SELECT COUNT(*) AS n FROM ${table} WHERE user_id = ?`, id), table).toBe(0);
    }
    expect(JSON.parse(app.db.query<{ meta: string }, []>("SELECT meta FROM audit_log WHERE action = 'admin.person.delete'").get()!.meta)).toMatchObject({ name: 'Mia', role: 'member' });

    // A seeded child has history: the Koin ledger and tasks.
    const nora = userId('Nora');
    const at = new Date().toISOString();
    app.db.query("INSERT INTO owlery_letters (id, sender, audience, body_text, sent_at, deliver_at) VALUES ('letter_t', ?, 'family', 'hi', ?, ?)").run(nora, at, at);
    const history = personHistory(app.db, nora);
    expect(history.deletable).toBe(false);
    expect(history.history.join(', ')).toContain('letters');
    const refused = await call(app, alex, `/api/admin/people/${nora}`, 'DELETE');
    expect(refused.status).toBe(409);
    expect((await json<{ message: string }>(refused)).message).toContain('archive them instead');
    expect(getUser(app.db, nora)).not.toBeNull();
  });

  test('nobody removes themself or the last keeper; members cannot remove anyone', async () => {
    const { app, alex, nora } = house();
    expect((await call(app, alex, `/api/admin/people/${userId('Alex')}`, 'DELETE')).status).toBe(400);
    const self = await json<{ deletable: boolean; reason: string }>(await call(app, alex, `/api/admin/people/${userId('Alex')}/history`));
    expect(self).toMatchObject({ deletable: false, reason: 'you cannot remove yourself' });
    app.db.query("UPDATE users SET role = 'member' WHERE id = ?").run(userId('Sam'));
    const last = await json<{ deletable: boolean; reason: string }>(await call(app, alex, `/api/admin/people/${userId('Alex')}/history`));
    expect(last.deletable).toBe(false);
    expect((await call(app, nora, `/api/admin/people/${userId('Leo')}`, 'DELETE')).status).toBe(403);
    expect((await call(app, nora, '/api/admin/people/onboard', 'POST', MIA)).status).toBe(403);
    expect((await call(app, nora, '/api/admin/fresh-start', 'POST', {})).status).toBe(403);
  });
});

describe('starting fresh with my family', () => {
  const ROSTER = [
    { name: 'Priya', username: 'priya', role: 'admin', glyph: '🌿', birthday: '1990-02-02', pronoun: 'her', called: 'Mama' },
    { name: 'Mia', username: 'mia', role: 'member', glyph: '🌻', birthday: '2017-03-09', pin: '1357', earns_koin: true },
    { name: 'Kabir', username: 'kabir', role: 'member', glyph: '🚀', pin: '8642' },
  ];

  test('the form is checked before anything is written, and the confirmation word is required', async () => {
    const { app, alex } = house();
    await setSecret(app.db, userId('Alex'), 'alex-old-password-1');
    for (const [body, message] of [
      [{ members: ROSTER }, 'type "start fresh"'],
      [{ confirm: 'start fresh', members: [{ ...ROSTER[1], pin: '12' }] }, 'a PIN is four digits'],
      [{ confirm: 'start fresh', members: [ROSTER[1], { ...ROSTER[2], pin: '1357' }] }, 'different PIN'],
      [{ confirm: 'start fresh', members: [ROSTER[1], { ...ROSTER[2], username: 'mia' }] }, 'person 2 (Kabir)'],
      [{ confirm: 'start fresh', members: [{ ...ROSTER[1], name: 'Alex' }] }, 'person 1 (Alex)'],
      [{ confirm: 'start fresh', members: [{ ...ROSTER[1], role: 'guest' }] }, 'keeper or a family member'],
      [{ confirm: 'start fresh', members: ROSTER, demo: 'maybe' }, 'demo is on or off'],
    ] as const) {
      const response = await call(app, alex, '/api/admin/fresh-start', 'POST', body);
      expect(response.status, JSON.stringify(body)).toBe(400);
      expect((await json<{ message: string }>(response)).message).toContain(message);
    }
    expect(existsSync(join(dirname(app.db.filename), 'fresh-start.json'))).toBe(false);
    expect(existsSync(join(dirname(app.db.filename), 'family.local.json'))).toBe(false);
  });

  test('a request waits for a restart, can be cancelled, and gives the old roster file back', async () => {
    const { app, alex } = house();
    await setSecret(app.db, userId('Alex'), 'alex-old-password-1');
    const dir = dirname(app.db.filename);
    writeFileSync(join(dir, 'family.local.json'), '{"houseName":"Before"}\n');
    const answer = await json<{ pending: boolean; passwords: { username: string; password: string }[]; restarting: boolean }>(
      await call(app, alex, '/api/admin/fresh-start', 'POST', { confirm: 'Start Fresh', members: ROSTER }),
    );
    expect(answer.pending).toBe(true);
    expect(answer.restarting).toBe(false);
    expect(answer.passwords.map((entry) => entry.username)).toEqual(['priya', 'mia', 'kabir']);
    expect(statSync(join(dir, 'fresh-start.json')).mode & 0o777).toBe(0o600);
    const marker = readFileSync(join(dir, 'fresh-start.json'), 'utf8');
    for (const entry of answer.passwords) expect(marker).not.toContain(entry.password);
    expect(marker).not.toContain('1357');

    expect(await json(await call(app, alex, '/api/admin/fresh-start'))).toMatchObject({ pending: true, failed: false });
    expect((await call(app, alex, '/api/admin/fresh-start', 'POST', { confirm: 'start fresh', members: ROSTER })).status).toBe(409);
    expect((await call(app, alex, '/api/admin/fresh-start', 'DELETE')).status).toBe(200);
    expect(existsSync(join(dir, 'fresh-start.json'))).toBe(false);
    expect(readFileSync(join(dir, 'family.local.json'), 'utf8')).toBe('{"houseName":"Before"}\n');
    expect((await call(app, alex, '/api/admin/fresh-start', 'DELETE')).status).toBe(404);
  });

  test('at the next start the house is reseeded with the new family; the Keeper, the settings and the secrets come through', async () => {
    const { app, path, alex } = house(true);
    await setSecret(app.db, userId('Alex'), 'alex-old-password-1');
    expect((await call(app, alex, '/api/admin/settings', 'PATCH', {
      values: { BURROW_HOUSE_NAME: 'The Fresh House', BURROW_OPENAI_KEY: 'sk-carried-across-0000' },
    })).status).toBe(200);
    const answer = await json<{ passwords: { username: string; password: string }[] }>(
      await call(app, alex, '/api/admin/fresh-start', 'POST', { confirm: 'start fresh', members: ROSTER, demo: 'off' }),
    );
    app.db.close();
    apps.splice(apps.indexOf(app), 1);

    // What server/index.ts does at boot.
    const marker = pendingFreshStart(path)!;
    const carried = readCarried(path, marker);
    const backup = await runFreshStart(path, marker, carried);
    expect(backup && existsSync(backup)).toBe(true);
    expect(pendingFreshStart(path)).toBeNull();

    const db = new Database(path);
    try {
      const people = db.query<{ username: string; role: string }, []>('SELECT username, role FROM users ORDER BY sort').all();
      expect(people).toEqual([
        { username: 'alex', role: 'admin' },
        { username: 'priya', role: 'admin' },
        { username: 'mia', role: 'member' },
        { username: 'kabir', role: 'member' },
        // Every house has its admin account; a house that had people gets it without a password.
        { username: 'admin', role: 'admin' },
      ]);
      expect(db.query("SELECT house_admin, secret_hash FROM users WHERE username = 'admin'").get()).toEqual({ house_admin: 1, secret_hash: null });
      const hash = (username: string) => db.query<{ secret_hash: string }, [string]>('SELECT secret_hash FROM users WHERE username = ?').get(username)!.secret_hash;
      expect(await Bun.password.verify('alex-old-password-1', hash('alex'))).toBe(true);
      for (const entry of answer.passwords) expect(await Bun.password.verify(entry.password, hash(entry.username))).toBe(true);
      const pin = db.query<{ pin_hash: string }, []>("SELECT p.pin_hash FROM tasks_pins p JOIN users u ON u.id = p.user_id WHERE u.username = 'mia'").get()!;
      expect(await Bun.password.verify('1357', pin.pin_hash)).toBe(true);
      expect(db.query("SELECT value FROM settings WHERE key = 'BURROW_HOUSE_NAME'").get()).toEqual({ value: 'The Fresh House' });
      expect(db.query("SELECT value FROM settings WHERE key = 'BURROW_DEMO_MODE'").get()).toEqual({ value: 'off' });
      expect(db.query("SELECT COUNT(*) AS n FROM settings_secrets WHERE key = 'BURROW_OPENAI_KEY'").get()).toEqual({ n: 1 });
      expect(db.query('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?').get(userId('Alex'))).toEqual({ n: 1 });
      expect(db.query("SELECT COUNT(*) AS n FROM users WHERE username IN ('sam', 'maya', 'leo', 'nora', 'eli')").get()).toEqual({ n: 0 });
    } finally {
      db.close();
    }
    const credentials = readFileSync(join(dirname(path), 'initial-credentials.txt'), 'utf8');
    expect(credentials).toContain("shown once at the Keeper's Desk");
    for (const entry of answer.passwords) expect(credentials).not.toContain(entry.password);

    // The reopened house serves the carried secret again (it opens with the same settings.key).
    const reopened = createApp(path);
    apps.push(reopened);
    const settings = await json<{ settings: { key: string; source: string }[] }>(await call(reopened, alex, '/api/admin/settings'));
    expect(settings.settings.find((setting) => setting.key === 'BURROW_OPENAI_KEY')).toMatchObject({ source: 'desk' });
  });
});
