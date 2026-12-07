/**
 * The Keeper's Desk · Setup, M7a: the house's own room names, and which Map
 * room each Home Assistant area is.
 *
 * What is promised: a Keeper renames a room and every place the Map names it
 * follows (the signed-in Map, the wall, the spell zones); a blank name gives
 * the plan's back. The areas come from Home Assistant's template endpoint (the
 * demo house's when nothing is connected), each with a suggested room; the
 * Keeper's choice is kept; one press places the marks still waiting in the
 * drawer, and never moves a mark a person placed or sent there. Names and
 * choices travel in the export.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server/app.ts';
import { COOKIE } from '../server/auth.ts';
import { rid, sha256 } from '../server/lib/ids.ts';
import {
  AREAS_TEMPLATE,
  configureAreaFetchForTests,
  exportHouseRooms,
  parseAreas,
  restoreHouseRooms,
  suggestedRoom,
} from '../server/modules/map/house-rooms.ts';
import { ROOMS } from '../server/modules/map/rooms.ts';
import { seedUsers, userId } from '../server/seed.ts';
import { resetOverlayForTests } from '../server/settings/overlay.ts';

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
  tmp = mkdtempSync(join(tmpdir(), 'burrow-map-rooms-test-'));
});

afterEach(() => {
  configureAreaFetchForTests(null);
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

function house(): { app: App; alex: string; nora: string } {
  // Nothing connected: every test that wants Home Assistant says so.
  for (const name of ['BURROW_HASS_URL', 'BURROW_HASS_TOKEN', 'BURROW_HA_URL', 'BURROW_HA_TOKEN']) setEnv(name, undefined);
  const app = createApp(join(tmp, rid('rooms'), 'burrow.sqlite'));
  apps.push(app);
  seedUsers(app.db);
  const session = (name: string) => {
    const raw = `${rid('testsid')}${crypto.randomUUID().replaceAll('-', '')}`;
    app.db
      .query('INSERT INTO sessions (id, user_id, created_at, expires_at, user_agent) VALUES (?, ?, ?, ?, ?)')
      .run(sha256(raw), userId(name), new Date().toISOString(), new Date(Date.now() + 86_400_000).toISOString(), 'rooms-test');
    return `${COOKIE}=${raw}`;
  };
  return { app, alex: session('Alex'), nora: session('Nora') };
}

async function call(app: App, cookie: string | null, path: string, method = 'GET', body?: unknown): Promise<Response> {
  const headers: Record<string, string> = { origin: 'http://burrow.local', host: 'burrow.local' };
  if (cookie) headers.cookie = cookie;
  if (body !== undefined) headers['content-type'] = 'application/json';
  return app.fetch(
    new Request(`http://burrow.local${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }),
    '127.0.0.1',
  );
}

async function ok<T>(response: Response | Promise<Response>): Promise<T> {
  const answer = await response;
  if (answer.status !== 200) throw new Error(`${answer.status}: ${await answer.text()}`);
  return (await answer.json()) as T;
}

type Floors = { floors: { floor: number; rooms: { id: string; label: string }[] }[]; spellZones: { id: string; label: string }[] };
const labelOf = (state: Floors, id: string) => state.floors.flatMap((floor) => floor.rooms).find((room) => room.id === id)?.label;

function mark(app: App, entityId: string, room: string | null, placedBy: string | null): void {
  app.db
    .query(
      `INSERT INTO map_entities (entity_id, room, floor, x, y, kind, display_name, hidden, placed_by, updated_at)
       VALUES (?, ?, ?, ?, ?, 'light', ?, 0, ?, ?)`,
    )
    .run(entityId, room, room ? 1 : null, room ? 50 : null, room ? 50 : null, entityId, placedBy, new Date().toISOString());
}

/** Home Assistant, as far as the template endpoint goes. */
function homeAssistant(answer: unknown, status = 200): { asked: { url: string; init: RequestInit }[] } {
  setEnv('BURROW_HASS_URL', 'http://ha.local:8123');
  setEnv('BURROW_HASS_TOKEN', 'token-for-the-house-1234');
  const asked: { url: string; init: RequestInit }[] = [];
  configureAreaFetchForTests(async (url, init) => {
    asked.push({ url, init });
    return new Response(typeof answer === 'string' ? answer : JSON.stringify(answer), { status });
  });
  return { asked };
}

describe('room names', () => {
  test('a renamed room is renamed on the Map, the wall and the spell zones; blank gives the plan its name back', async () => {
    const { app, alex } = house();
    const kids = ROOMS.find((room) => room.id === 'kids-1')!;
    const rooms = await ok<{ max: number; rooms: { id: string; label: string; plan_label: string }[] }>(
      call(app, alex, '/api/m/map/rooms/kids-1', 'PATCH', { label: "  Aarav's   Room " }),
    );
    expect(rooms.max).toBe(24);
    expect(rooms.rooms.find((room) => room.id === 'kids-1')).toMatchObject({ label: "Aarav's Room", plan_label: kids.label });

    const state = await ok<Floors>(call(app, alex, '/api/m/map/state'));
    expect(labelOf(state, 'kids-1')).toBe("Aarav's Room");
    expect(state.spellZones.find((zone) => zone.id === 'kids-1')?.label).toBe("Aarav's Room");
    const panel = await ok<{ blocks: { map: Floors } }>(call(app, null, '/api/panel'));
    expect(labelOf(panel.blocks.map, 'kids-1')).toBe("Aarav's Room");
    const mapping = await ok<Floors>(call(app, alex, '/api/m/map/mapping'));
    expect(labelOf(mapping, 'kids-1')).toBe("Aarav's Room");

    const audit = app.db.query<{ meta: string }, []>("SELECT meta FROM audit_log WHERE action = 'map.room.name'").get()!;
    expect(JSON.parse(audit.meta)).toEqual({ before: kids.label, after: "Aarav's Room" });

    await ok(call(app, alex, '/api/m/map/rooms/kids-1', 'PATCH', { label: '' }));
    expect(labelOf(await ok<Floors>(call(app, alex, '/api/m/map/state')), 'kids-1')).toBe(kids.label);
    expect(app.db.query('SELECT COUNT(*) AS n FROM map_room_names').get()).toEqual({ n: 0 });
  });

  test('a name must fit and name a real room, and only a Keeper may give it', async () => {
    const { app, alex, nora } = house();
    expect((await call(app, alex, '/api/m/map/rooms/kids-1', 'PATCH', { label: 'x'.repeat(25) })).status).toBe(400);
    expect((await call(app, alex, '/api/m/map/rooms/attic', 'PATCH', { label: 'Attic' })).status).toBe(400);
    expect((await call(app, alex, '/api/m/map/rooms/kids-1', 'PATCH', { label: 'Bad\u0007bell' })).status).toBe(400);
    expect((await call(app, alex, '/api/m/map/rooms/kids-1', 'PATCH', {})).status).toBe(400);
    expect((await call(app, nora, '/api/m/map/rooms/kids-1', 'PATCH', { label: 'Mine' })).status).toBe(403);
    expect(app.db.query('SELECT COUNT(*) AS n FROM map_room_names').get()).toEqual({ n: 0 });
  });
});

describe("Home Assistant's areas", () => {
  test('with nothing connected the demo house\'s areas are offered, each with the room it reads as', async () => {
    const { app, alex } = house();
    const view = await ok<{ source: string; areas: { name: string; suggested: string | null; saved: boolean }[] }>(call(app, alex, '/api/m/map/areas'));
    expect(view.source).toBe('demo');
    expect(view.areas.find((area) => area.name === 'Kitchen')).toMatchObject({ suggested: 'kitchen', saved: false });
    expect(view.areas.find((area) => area.name === 'Living Room')?.suggested).toBe('living');
  });

  test('one template asks Home Assistant for them, with the token, and nothing malformed gets through', async () => {
    const { app, alex } = house();
    const { asked } = homeAssistant([
      { id: 'wohnzimmer', name: 'Wohnzimmer', entities: ['light.wz_lamp', 'not an entity'] },
      { id: 'wohnzimmer', name: 'Duplicate', entities: [] },
      { name: 'no id' },
      'junk',
    ]);
    const view = await ok<{ source: string; areas: { id: string; name: string; suggested: string | null }[] }>(call(app, alex, '/api/m/map/areas'));
    expect(view.source).toBe('home-assistant');
    expect(view.areas).toEqual([expect.objectContaining({ id: 'wohnzimmer', name: 'Wohnzimmer', suggested: null })]);
    expect(asked).toHaveLength(1);
    expect(asked[0]!.url).toBe('http://ha.local:8123/api/template');
    expect(asked[0]!.init.method).toBe('POST');
    expect((asked[0]!.init.headers as Record<string, string>).authorization).toBe('Bearer token-for-the-house-1234');
    expect(JSON.parse(String(asked[0]!.init.body))).toEqual({ template: AREAS_TEMPLATE });
    expect(parseAreas([{ id: 'a', name: 'A', entities: ['light.a', 'light.a'] }])).toEqual([{ id: 'a', name: 'A', entities: ['light.a'] }]);
  });

  test('a refusal is said in words, and nothing is placed on it', async () => {
    const { app, alex } = house();
    homeAssistant({ message: 'nope' }, 401);
    const view = await ok<{ error?: string; areas: unknown[] }>(call(app, alex, '/api/m/map/areas'));
    expect(view.error).toBe('Home Assistant refused the token');
    expect(view.areas).toEqual([]);
    const place = await call(app, alex, '/api/m/map/areas/place', 'POST', {});
    expect(place.status).toBe(400);
    expect(await place.text()).toContain('refused the token');
  });

  test('a renamed room is suggested for the area of the same name', () => {
    const named = ROOMS.map((room) => (room.id === 'kids-1' ? { ...room, label: "Aarav's Room" } : room));
    expect(suggestedRoom({ id: 'kinderzimmer_1', name: "Aarav's room" }, named)).toBe('kids-1');
    expect(suggestedRoom({ id: 'living_room', name: 'Wohnzimmer' }, named)).toBe('living');
    expect(suggestedRoom({ id: 'dachboden', name: 'Dachboden' }, named)).toBeNull();
  });

  test("the Keeper's choice is kept, and one press places only the marks still waiting", async () => {
    const { app, alex } = house();
    homeAssistant([
      { id: 'wohnzimmer', name: 'Wohnzimmer', entities: ['light.wz_lamp', 'light.wz_moved_by_hand', 'light.both', 'light.wz_on_map'] },
      { id: 'kueche', name: 'Küche', entities: ['light.both', 'light.kueche'] },
      { id: 'dachboden', name: 'Dachboden', entities: ['light.attic'] },
    ]);
    mark(app, 'light.wz_lamp', null, null);
    mark(app, 'light.wz_moved_by_hand', null, userId('Alex'));
    mark(app, 'light.both', null, null);
    mark(app, 'light.wz_on_map', 'study', null);
    mark(app, 'light.kueche', null, null);
    mark(app, 'light.attic', null, null);

    const chosen = await ok<{ areas: { id: string; room: string | null; saved: boolean; waiting: number; devices: number }[] }>(
      call(app, alex, '/api/m/map/areas/wohnzimmer', 'PUT', { room: 'living', name: 'Wohnzimmer' }),
    );
    expect(chosen.areas.find((area) => area.id === 'wohnzimmer')).toMatchObject({ room: 'living', saved: true, devices: 4, waiting: 2 });
    await ok(call(app, alex, '/api/m/map/areas/kueche', 'PUT', { room: 'kitchen', name: 'Küche' }));
    expect((await call(app, alex, '/api/m/map/areas/kueche', 'PUT', { room: 'attic', name: 'Küche' })).status).toBe(400);

    const report = await ok<{ placed: number; left: number; by_room: Record<string, number> }>(call(app, alex, '/api/m/map/areas/place', 'POST', {}));
    expect(report).toMatchObject({ placed: 2, by_room: { living: 1, kitchen: 1 } });
    const where = (id: string) => app.db.query<{ room: string | null; floor: number | null; placed_by: string | null }, [string]>(
      'SELECT room, floor, placed_by FROM map_entities WHERE entity_id = ?',
    ).get(id)!;
    expect(where('light.wz_lamp')).toEqual({ room: 'living', floor: 1, placed_by: null });
    expect(where('light.kueche').room).toBe('kitchen');
    // Sent to the drawer by a person, in two areas that disagree, already on the Map, or in an area with no room: left alone.
    expect(where('light.wz_moved_by_hand').room).toBeNull();
    expect(where('light.both').room).toBeNull();
    expect(where('light.wz_on_map').room).toBe('study');
    expect(where('light.attic').room).toBeNull();
    const audit = app.db.query<{ meta: string }, []>("SELECT meta FROM audit_log WHERE action = 'map.area.place'").get()!;
    expect(JSON.parse(audit.meta)).toMatchObject({ placed: 2 });

    // Forgetting a choice brings its suggestion back.
    await ok(call(app, alex, '/api/m/map/areas/kueche', 'DELETE'));
    expect((await call(app, alex, '/api/m/map/areas/kueche', 'DELETE')).status).toBe(404);
  });

  test('an area Home Assistant no longer has is still listed while a choice names it', async () => {
    const { app, alex } = house();
    homeAssistant([{ id: 'wohnzimmer', name: 'Wohnzimmer', entities: [] }]);
    await ok(call(app, alex, '/api/m/map/areas/old_area', 'PUT', { room: 'garage', name: 'Old area' }));
    const view = await ok<{ areas: { id: string; gone?: true; room: string | null }[] }>(call(app, alex, '/api/m/map/areas'));
    expect(view.areas.find((area) => area.id === 'old_area')).toMatchObject({ gone: true, room: 'garage' });
  });
});

describe('in the export', () => {
  test('names and area rooms go out and come back unchanged', () => {
    const { app } = house();
    const at = '2026-12-02T10:00:00.000Z';
    app.db.query('INSERT INTO map_room_names (room_id, label, updated_at) VALUES (?, ?, ?)').run('kids-1', "Aarav's Room", at);
    app.db.query('INSERT INTO map_area_rooms (area_id, area_name, room_id, updated_at) VALUES (?, ?, ?, ?)').run('wohnzimmer', 'Wohnzimmer', 'living', at);
    app.db.query('INSERT INTO map_area_rooms (area_id, area_name, room_id, updated_at) VALUES (?, ?, ?, ?)').run('dachboden', 'Dachboden', null, at);
    const out = exportHouseRooms(app.db);
    const { app: other } = house();
    restoreHouseRooms(other.db, JSON.stringify(out));
    expect(exportHouseRooms(other.db)).toEqual(out);
    expect(() => restoreHouseRooms(other.db, JSON.stringify({ names: [{ room: 'kids-1' }], areas: [] }))).toThrow('names row 0');
  });
});
