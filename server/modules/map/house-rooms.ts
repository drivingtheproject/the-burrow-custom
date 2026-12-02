/**
 * The house's own words for the Map (Keeper's Desk · Setup, M7a).
 *
 * The drawn plan is the same for every Burrow, so its rooms carry the demo
 * house's names. A Keeper can rename a room (`map_room_names`), and say which
 * room each Home Assistant area is (`map_area_rooms`) so the devices still in
 * the drawer can be placed in one press instead of dragged one by one.
 *
 * A renamed room is renamed everywhere the Map names it: the signed-in Map,
 * the wall's THE HOUSE, the spell zones and the desk. The plan itself — its
 * walls, its rooms' ids and shapes — does not change here.
 */
import type { DB } from '../../db.ts';
import { now } from '../../lib/ids.ts';
import { badRequest } from '../../lib/http.ts';
import { AREAS, ROOMS, ROOM_BY_ID, type MapRoom } from './rooms.ts';
import { AREA_ROOMS, demoAreas, normalizedArea, roomPlacement, type HAAreas } from './seed.ts';

export const ROOM_NAME_MAX = 24;
const AREA_TEXT_MAX = 80;
const HA_TIMEOUT_MS = 8_000;
const HA_MAX_BYTES = 2_000_000;

// ── room names ───────────────────────────────────────────────────────────────

/** The Keeper's names, by room id. */
export function roomNames(db: DB): Map<string, string> {
  const rows = db.query<{ room_id: string; label: string }, []>('SELECT room_id, label FROM map_room_names').all();
  return new Map(rows.filter((row) => ROOM_BY_ID.has(row.room_id)).map((row) => [row.room_id, row.label]));
}

/** Every room of the plan, wearing the house's name for it. */
export function namedRooms(db: DB): MapRoom[] {
  const names = roomNames(db);
  return ROOMS.map((room) => (names.has(room.id) ? { ...room, label: names.get(room.id)! } : room));
}

/** The Map's two floors, as the state and the desk serve them, with the house's names. */
export function namedFloors(db: DB): { floor: 1 | 2; rooms: Omit<MapRoom, 'floor'>[] }[] {
  const rooms = namedRooms(db);
  return ([1, 2] as const).map((floor) => ({
    floor,
    rooms: rooms.filter((room) => room.floor === floor).map(({ floor: _floor, ...room }) => room),
  }));
}

/** The spell zones (areas first, then rooms by floor then name), with the house's names. */
export function namedSpellZones(db: DB): { id: string; label: string; kind: 'area' | 'room' }[] {
  return [
    ...AREAS.map((area) => ({ id: area.id, label: area.label, kind: 'area' as const })),
    ...namedRooms(db)
      .sort((a, b) => a.floor - b.floor || a.label.localeCompare(b.label))
      .map((room) => ({ id: room.id, label: room.label, kind: 'room' as const })),
  ];
}

/** One room's name, checked: one line, 1–24 characters, no control characters. */
function roomLabel(value: unknown): string | null {
  if (value === null) return null;
  if (typeof value !== 'string') throw badRequest('a room name must be text');
  const label = value.replace(/\s+/g, ' ').trim();
  if (label === '') return null;
  if (!label.isWellFormed() || /[\p{Cc}\p{Cf}]/u.test(label)) throw badRequest('a room name has a character it cannot keep');
  if (label.length > ROOM_NAME_MAX) throw badRequest(`a room name is at most ${ROOM_NAME_MAX} characters`);
  return label;
}

/**
 * Name one room, or (blank or null) give it back the plan's name. Returns
 * what changed, for the audit row.
 */
export function setRoomName(db: DB, roomId: string, value: unknown): { room: string; before: string; after: string } {
  const room = ROOM_BY_ID.get(roomId);
  if (!room) throw badRequest('that is not a room of the Map');
  const label = roomLabel(value);
  const before = roomNames(db).get(roomId) ?? room.label;
  if (label === null || label === room.label) {
    db.query('DELETE FROM map_room_names WHERE room_id = ?').run(roomId);
  } else {
    db.query(
      `INSERT INTO map_room_names (room_id, label, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(room_id) DO UPDATE SET label = excluded.label, updated_at = excluded.updated_at`,
    ).run(roomId, label, now());
  }
  return { room: roomId, before, after: label ?? room.label };
}

/** What the desk's room list shows. */
export function roomsView(db: DB): { max: number; rooms: { id: string; floor: 1 | 2; label: string; plan_label: string; devices: number }[] } {
  const counts = new Map(
    db.query<{ room: string; n: number }, []>('SELECT room, COUNT(*) AS n FROM map_entities WHERE room IS NOT NULL GROUP BY room').all()
      .map((row) => [row.room, row.n]),
  );
  return {
    max: ROOM_NAME_MAX,
    rooms: namedRooms(db).map((room) => ({
      id: room.id,
      floor: room.floor,
      label: room.label,
      plan_label: ROOM_BY_ID.get(room.id)!.label,
      devices: counts.get(room.id) ?? 0,
    })),
  };
}

// ── Home Assistant areas ─────────────────────────────────────────────────────

export type HouseArea = { id: string; name: string; entities: string[] };
export type HouseAreas =
  | { source: 'home-assistant' | 'demo'; areas: HouseArea[] }
  | { source: 'home-assistant'; error: string; areas: [] };

/**
 * One template asks Home Assistant for every area, its name and its entities
 * (`area_entities` includes those of the area's devices). The REST template
 * endpoint is the one read a long-lived token can make without the websocket.
 */
export const AREAS_TEMPLATE =
  "{% set ns = namespace(out=[]) %}{% for a in areas() %}{% set ns.out = ns.out + [{'id': a, 'name': area_name(a), 'entities': area_entities(a)}] %}{% endfor %}{{ ns.out | tojson }}";

type AreaFetch = (input: string, init: RequestInit) => Promise<Response>;
let areaFetch: AreaFetch = (input, init) => fetch(input, init);

/** Tests only: answer Home Assistant's template endpoint. */
export function configureAreaFetchForTests(fn: AreaFetch | null): void {
  areaFetch = fn ?? ((input, init) => fetch(input, init));
}

function areaText(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value.replace(/\s+/g, ' ').trim();
  return text && text.length <= AREA_TEXT_MAX && text.isWellFormed() ? text : null;
}

/** The areas in Home Assistant's answer, each with the entities it names; anything malformed is left out. */
export function parseAreas(raw: unknown): HouseArea[] {
  if (!Array.isArray(raw)) throw new Error('not a list');
  const out: HouseArea[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const row = item as Record<string, unknown>;
    const id = areaText(row.id);
    const name = areaText(row.name) ?? id;
    if (!id || !name || seen.has(id)) continue;
    seen.add(id);
    const entities = Array.isArray(row.entities)
      ? [...new Set(row.entities.filter((e): e is string => typeof e === 'string' && /^[a-z_]+\.[a-z0-9_]+$/.test(e)))]
      : [];
    out.push({ id, name, entities });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

function fromFixture(areas: HAAreas): HouseArea[] {
  return Object.entries(areas)
    .map(([name, entities]) => ({ id: normalizedArea(name), name, entities: [...entities] }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * The house's areas: Home Assistant's, when it is connected; the demo house's
 * otherwise, so the page can be tried before anything is connected.
 */
export async function houseAreas(): Promise<HouseAreas> {
  const url = (process.env.BURROW_HASS_URL || process.env.BURROW_HA_URL || '').trim();
  const token = (process.env.BURROW_HASS_TOKEN || process.env.BURROW_HA_TOKEN || '').trim();
  if (!url || !token) return { source: 'demo', areas: fromFixture(demoAreas()) };
  const fail = (error: string): HouseAreas => ({ source: 'home-assistant', error, areas: [] });
  let base: URL;
  try {
    base = new URL(url);
  } catch {
    return fail('the Home Assistant address is not an address');
  }
  let response: Response;
  try {
    response = await areaFetch(new URL('/api/template', base.origin).toString(), {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ template: AREAS_TEMPLATE }),
      signal: AbortSignal.timeout(HA_TIMEOUT_MS),
      redirect: 'manual',
    });
  } catch {
    return fail(`could not reach ${base.host}`);
  }
  if (response.status === 401 || response.status === 403) {
    await response.body?.cancel();
    return fail('Home Assistant refused the token');
  }
  if (!response.ok) {
    await response.body?.cancel();
    return fail(`Home Assistant answered ${response.status}`);
  }
  const text = await response.text();
  if (text.length > HA_MAX_BYTES) return fail('Home Assistant sent more areas than the desk can read');
  try {
    return { source: 'home-assistant', areas: parseAreas(JSON.parse(text)) };
  } catch {
    return fail("Home Assistant's area list was not readable");
  }
}

/** The Keeper's choices, by area id. */
export function savedAreaRooms(db: DB): Map<string, { name: string; room: string | null }> {
  const rows = db.query<{ area_id: string; area_name: string; room_id: string | null }, []>(
    'SELECT area_id, area_name, room_id FROM map_area_rooms',
  ).all();
  return new Map(rows.map((row) => [row.area_id, { name: row.area_name, room: row.room_id !== null && ROOM_BY_ID.has(row.room_id) ? row.room_id : null }]));
}

/**
 * The room an area most likely is, before anyone says: the plan's own
 * recognised names (`kitchen`, `living_room`, …), then a room whose name —
 * the plan's or the house's — reads the same as the area's.
 */
export function suggestedRoom(area: Pick<HouseArea, 'id' | 'name'>, rooms: readonly MapRoom[]): string | null {
  for (const key of [normalizedArea(area.name), normalizedArea(area.id)]) {
    if (key && Object.hasOwn(AREA_ROOMS, key)) return AREA_ROOMS[key]!;
  }
  const wanted = normalizedArea(area.name);
  const match = rooms.find((room) => normalizedArea(room.label) === wanted)
    ?? ROOMS.find((room) => normalizedArea(room.label) === wanted);
  return match?.id ?? null;
}

type MapRow = { entity_id: string; room: string | null; placed_by: string | null };

export type AreaRow = { id: string; name: string; devices: number; waiting: number; room: string | null; saved: boolean; suggested: string | null; gone?: true };

/** What the desk's area list shows. */
export async function areasView(db: DB): Promise<{
  source: 'home-assistant' | 'demo';
  error?: string;
  areas: AreaRow[];
  rooms: { id: string; floor: 1 | 2; label: string }[];
  waiting: number;
}> {
  const found = await houseAreas();
  const saved = savedAreaRooms(db);
  const rooms = namedRooms(db);
  const marks = new Map(
    db.query<MapRow, []>('SELECT entity_id, room, placed_by FROM map_entities').all().map((row) => [row.entity_id, row]),
  );
  const view: AreaRow[] = found.areas.map((area) => {
    const own = area.entities.map((id) => marks.get(id)).filter((row): row is MapRow => row !== undefined);
    const choice = saved.get(area.id);
    return {
      id: area.id,
      name: area.name,
      devices: own.length,
      waiting: own.filter(waitingForArea).length,
      room: choice ? choice.room : null,
      saved: choice !== undefined,
      suggested: suggestedRoom(area, rooms),
    };
  });
  // An area chosen before and no longer in Home Assistant's answer is still shown, so its choice can be undone.
  if (!('error' in found)) {
    const live = new Set(found.areas.map((area) => area.id));
    for (const [id, choice] of saved) {
      if (!live.has(id)) view.push({ id, name: choice.name, devices: 0, waiting: 0, room: choice.room, saved: true, suggested: null, gone: true });
    }
  }
  return {
    source: found.source,
    ...('error' in found ? { error: found.error } : {}),
    areas: view,
    rooms: rooms.map((room) => ({ id: room.id, floor: room.floor, label: room.label })),
    waiting: [...marks.values()].filter(waitingForArea).length,
  };
}

/** A mark the house has never placed by hand and that sits in the drawer: the only kind area placement moves. */
function waitingForArea(row: MapRow): boolean {
  return row.room === null && row.placed_by === null;
}

/** Say which room one area is (null: not on the Map). */
export function setAreaRoom(db: DB, areaId: unknown, input: Record<string, unknown>): { area: string; name: string; before: string | null; after: string | null } {
  const id = areaText(areaId);
  if (!id) throw badRequest('that is not a Home Assistant area id');
  const name = areaText(input.name) ?? id;
  const room = input.room;
  if (room !== null && (typeof room !== 'string' || !ROOM_BY_ID.has(room))) throw badRequest('room must be a room of the Map, or null');
  const before = savedAreaRooms(db).get(id)?.room ?? null;
  db.query(
    `INSERT INTO map_area_rooms (area_id, area_name, room_id, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(area_id) DO UPDATE SET area_name = excluded.area_name, room_id = excluded.room_id, updated_at = excluded.updated_at`,
  ).run(id, name, room, now());
  return { area: id, name, before, after: room };
}

/** Forget one area's choice, so its suggestion applies again. */
export function forgetAreaRoom(db: DB, areaId: unknown): boolean {
  const id = areaText(areaId);
  if (!id) throw badRequest('that is not a Home Assistant area id');
  return db.query('DELETE FROM map_area_rooms WHERE area_id = ?').run(id).changes > 0;
}

/**
 * Place every mark still waiting in the drawer whose Home Assistant area has
 * a room: the Keeper's choice, else the suggestion. A mark in two areas that
 * disagree, a mark a person ever placed or sent to the drawer, and a mark of
 * an area with no room are left where they are. Nothing already on the Map
 * moves.
 */
export async function placeByAreas(db: DB): Promise<{ placed: number; left: number; by_room: Record<string, number> }> {
  const found = await houseAreas();
  if ('error' in found) throw badRequest(`the areas could not be read: ${found.error}`);
  const saved = savedAreaRooms(db);
  const rooms = namedRooms(db);
  const target = new Map<string, string | null>();
  for (const area of found.areas) {
    const choice = saved.get(area.id);
    const room = choice ? choice.room : suggestedRoom(area, rooms);
    for (const entityId of area.entities) {
      if (!target.has(entityId) || target.get(entityId) === room) target.set(entityId, room);
      else target.set(entityId, null);
    }
  }
  const waiting = db.query<MapRow, []>(
    'SELECT entity_id, room, placed_by FROM map_entities WHERE room IS NULL AND placed_by IS NULL ORDER BY entity_id',
  ).all();
  const place = db.query('UPDATE map_entities SET room = ?, floor = ?, x = ?, y = ?, updated_at = ? WHERE entity_id = ? AND room IS NULL AND placed_by IS NULL');
  const byRoom: Record<string, number> = {};
  let placed = 0;
  const at = now();
  db.transaction(() => {
    for (const row of waiting) {
      const roomId = target.get(row.entity_id);
      if (!roomId) continue;
      const spot = roomPlacement(roomId, row.entity_id);
      if (place.run(spot.room, spot.floor, spot.x, spot.y, at, row.entity_id).changes > 0) {
        placed += 1;
        byRoom[roomId] = (byRoom[roomId] ?? 0) + 1;
      }
    }
  })();
  return { placed, left: waiting.length - placed, by_room: byRoom };
}

// ── export / restore ─────────────────────────────────────────────────────────

export type HouseRoomsExport = {
  names: { room: string; label: string; updated_at: string }[];
  areas: { area: string; name: string; room: string | null; updated_at: string }[];
};

export function exportHouseRooms(db: DB): HouseRoomsExport {
  return {
    names: db.query<{ room: string; label: string; updated_at: string }, []>(
      'SELECT room_id AS room, label, updated_at FROM map_room_names ORDER BY room_id',
    ).all(),
    areas: db.query<{ area: string; name: string; room: string | null; updated_at: string }, []>(
      'SELECT area_id AS area, area_name AS name, room_id AS room, updated_at FROM map_area_rooms ORDER BY area_id',
    ).all(),
  };
}

/** Put `map/rooms.json` back. A room the plan no longer has is skipped, never guessed. */
export function restoreHouseRooms(db: DB, content: string): void {
  const parsed: unknown = JSON.parse(content);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('map/rooms.json must be an object');
  const { names, areas } = parsed as Record<string, unknown>;
  if (!Array.isArray(names) || !Array.isArray(areas)) throw new Error('map/rooms.json needs names and areas lists');
  const iso = (value: unknown): value is string => typeof value === 'string' && !Number.isNaN(Date.parse(value));
  db.transaction(() => {
    for (const [i, row] of names.entries()) {
      const r = row as Record<string, unknown>;
      if (!r || typeof r.room !== 'string' || typeof r.label !== 'string' || !iso(r.updated_at)) throw new Error(`map/rooms.json names row ${i} is malformed`);
      if (!ROOM_BY_ID.has(r.room)) continue;
      const label = roomLabel(r.label);
      if (label === null) throw new Error(`map/rooms.json names row ${i} has no name`);
      db.query('INSERT OR REPLACE INTO map_room_names (room_id, label, updated_at) VALUES (?, ?, ?)').run(r.room, label, r.updated_at);
    }
    for (const [i, row] of areas.entries()) {
      const r = row as Record<string, unknown>;
      const area = areaText(r?.area);
      const name = areaText(r?.name);
      if (!area || !name || !iso(r.updated_at) || (r.room !== null && typeof r.room !== 'string')) throw new Error(`map/rooms.json areas row ${i} is malformed`);
      const room = typeof r.room === 'string' && ROOM_BY_ID.has(r.room) ? r.room : null;
      db.query('INSERT OR REPLACE INTO map_area_rooms (area_id, area_name, room_id, updated_at) VALUES (?, ?, ?, ?)').run(area, name, room, r.updated_at);
    }
  })();
}
