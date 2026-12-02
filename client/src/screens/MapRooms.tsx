/**
 * The Keeper's Desk · The Map · Rooms and areas (Setup, M7a).
 *
 * Two cards under the Map's drawer: the house's own name for each room of the
 * drawn plan, and which room each Home Assistant area is, with one press that
 * places the marks still waiting in the drawer. Built from the desk's own card,
 * field and button patterns; nothing here draws on the plan itself.
 */
import { useEffect, useState, type FormEvent } from 'react';
import { api, type MapAreasView, type MapRoomsView } from '../api.ts';
import { kept } from '../kept.ts';

const FLOOR_NAMES: Record<1 | 2, string> = { 1: 'First floor', 2: 'Second floor' };

function message(error: unknown): string {
  return error instanceof Error ? error.message : 'The Map did not answer.';
}

// ── pure helpers (tested in test/map-rooms-ui.test.tsx) ──────────────────────

/** The names worth sending: each typed one that differs from the room's name now. A blank one gives the plan's name back. */
export function changedRoomNames(rooms: MapRoomsView['rooms'], typed: Readonly<Record<string, string>>): { id: string; label: string | null }[] {
  return rooms.flatMap((room) => {
    if (!(room.id in typed)) return [];
    const next = typed[room.id]!.replace(/\s+/g, ' ').trim();
    const target = next === '' || next === room.plan_label ? room.plan_label : next;
    return target === room.label ? [] : [{ id: room.id, label: target === room.plan_label ? null : target }];
  });
}

/** The select's value for one area: a room id, `none` (not on the Map), or `` (not chosen yet). */
export function areaChoice(area: MapAreasView['areas'][number]): string {
  if (!area.saved) return '';
  return area.room ?? 'none';
}

/** The words under an area: how many marks it holds, how many wait, and where it goes. */
export function areaNote(area: MapAreasView['areas'][number], rooms: MapAreasView['rooms']): string {
  const label = (id: string | null) => rooms.find((room) => room.id === id)?.label ?? null;
  const counts = area.gone
    ? 'no longer in Home Assistant'
    : `${area.devices} mark${area.devices === 1 ? '' : 's'}${area.waiting ? ` · ${area.waiting} waiting in the drawer` : ''}`;
  if (area.saved) return counts;
  const suggested = label(area.suggested);
  return suggested ? `${counts} · reads as ${suggested}` : `${counts} · not chosen`;
}

/** The line after a press: how many were placed and where, and how many still wait. */
export function placedWords(report: { placed: number; left: number; by_room: Record<string, number> }, rooms: MapAreasView['rooms']): string {
  if (report.placed === 0) return report.left ? `Nothing could be placed: ${report.left} still wait for a room or a hand.` : 'Nothing was waiting.';
  const where = Object.entries(report.by_room)
    .sort((a, b) => b[1] - a[1])
    .map(([id, n]) => `${n} in ${rooms.find((room) => room.id === id)?.label ?? id}`)
    .join(', ');
  return `Placed ${report.placed} mark${report.placed === 1 ? '' : 's'}: ${where}.${report.left ? ` ${report.left} still wait in the drawer.` : ''}`;
}

// ── the cards ────────────────────────────────────────────────────────────────

export function RoomNamesCard({ view, onView }: { view: MapRoomsView; onView: (view: MapRoomsView) => void }) {
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const changes = changedRoomNames(view.rooms, typed);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy || changes.length === 0) return;
    setBusy(true);
    setNotice('');
    let latest = view;
    try {
      for (const change of changes) latest = await api.mapNameRoom(change.id, change.label);
      setTyped({});
      setNotice(`Saved ${changes.length === 1 ? 'one name' : `${changes.length} names`}. The Map and the wall use ${changes.length === 1 ? 'it' : 'them'} now.`);
    } catch (error) {
      setNotice(message(error));
    } finally {
      onView(latest);
      setBusy(false);
    }
  }

  return (
    <form className="card ad-card map-rooms" onSubmit={save} aria-labelledby="map-rooms-heading">
      <div className="ad-card-title">
        <div>
          <p className="label">Rooms</p>
          <h2 id="map-rooms-heading">Call each room what your family calls it</h2>
        </div>
      </div>
      <p className="meta">The drawn plan stays the same; only its names change. Leave a name blank to give the room the plan&apos;s name back.</p>
      {([1, 2] as const).map((floor) => (
        <fieldset key={floor} className="map-rooms-floor">
          <legend>{FLOOR_NAMES[floor]}</legend>
          <div className="ad-fields">
            {view.rooms.filter((room) => room.floor === floor).map((room) => (
              <label key={room.id} className="ad-field" data-room={room.id}>
                <span>{room.plan_label}{room.devices ? ` · ${room.devices} mark${room.devices === 1 ? '' : 's'}` : ''}</span>
                <input
                  value={typed[room.id] ?? (room.label === room.plan_label ? '' : room.label)}
                  placeholder={room.plan_label}
                  maxLength={view.max}
                  disabled={busy}
                  onChange={(event) => {
                    const value = event.currentTarget.value;
                    setTyped((current) => ({ ...current, [room.id]: value }));
                  }}
                />
              </label>
            ))}
          </div>
        </fieldset>
      ))}
      {notice ? <p className="ad-notice" role="status">{notice}</p> : null}
      <div className="ad-actions">
        <button className="ad-button-primary" type="submit" disabled={busy || changes.length === 0}>
          {busy ? 'Saving…' : changes.length > 1 ? `Save ${changes.length} names` : 'Save names'}
        </button>
        {changes.length ? (
          <button className="ad-button" type="button" disabled={busy} onClick={() => setTyped({})}>Discard</button>
        ) : null}
      </div>
    </form>
  );
}

export function AreaRoomsCard({ view, onView, onPlaced }: { view: MapAreasView; onView: (view: MapAreasView) => void; onPlaced: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const byFloor = ([1, 2] as const).map((floor) => ({ floor, rooms: view.rooms.filter((room) => room.floor === floor) }));

  async function choose(area: MapAreasView['areas'][number], value: string) {
    if (busy) return;
    setBusy(area.id);
    setNotice('');
    try {
      onView(value === ''
        ? await api.mapForgetAreaRoom(area.id)
        : await api.mapSetAreaRoom(area.id, area.name, value === 'none' ? null : value));
    } catch (error) {
      setNotice(message(error));
    } finally {
      setBusy(null);
    }
  }

  async function place() {
    if (busy) return;
    setBusy('place');
    setNotice('');
    try {
      const report = await api.mapPlaceByAreas();
      onView(report);
      setNotice(placedWords(report, report.rooms));
      if (report.placed) onPlaced();
    } catch (error) {
      setNotice(message(error));
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="card ad-card map-areas" aria-labelledby="map-areas-heading">
      <div className="ad-card-title">
        <div>
          <p className="label">Home Assistant&apos;s areas</p>
          <h2 id="map-areas-heading">Which room is each area?</h2>
        </div>
      </div>
      <p className="meta">
        {view.error
          ? `Home Assistant's areas could not be read: ${view.error}.`
          : view.source === 'demo'
            ? 'Home Assistant is not connected, so these are the demo house’s areas. Connect it under Setup to see yours.'
            : 'Read from Home Assistant just now. A suggestion is used until you choose.'}
      </p>
      {view.areas.length ? (
        <div className="ad-fields">
          {view.areas.map((area) => (
            <label key={area.id} className="ad-field" data-area={area.id}>
              <span>{area.name}</span>
              <select value={areaChoice(area)} disabled={busy !== null} onChange={(event) => {
                const value = event.currentTarget.value;
                void choose(area, value);
              }}>
                <option value="">{area.suggested ? `Suggested: ${view.rooms.find((room) => room.id === area.suggested)?.label ?? area.suggested}` : 'Not chosen'}</option>
                <option value="none">Not on the Map</option>
                {byFloor.map(({ floor, rooms }) => (
                  <optgroup key={floor} label={FLOOR_NAMES[floor]}>
                    {rooms.map((room) => <option key={room.id} value={room.id}>{room.label}</option>)}
                  </optgroup>
                ))}
              </select>
              <small>{areaNote(area, view.rooms)}</small>
            </label>
          ))}
        </div>
      ) : null}
      {notice ? <p className="ad-notice" role="status">{notice}</p> : null}
      <div className="ad-actions">
        <button className="ad-button-primary" type="button" disabled={busy !== null || view.waiting === 0 || Boolean(view.error)} onClick={() => void place()}>
          {busy === 'place' ? 'Placing…' : view.waiting ? `Place the ${view.waiting} waiting mark${view.waiting === 1 ? '' : 's'} by area` : 'Nothing waits in the drawer'}
        </button>
      </div>
    </section>
  );
}

/** Both cards, each reading its own answer; `onChanged` lets the Map's drawer read its own again. */
export function MapRoomsArea({ onChanged }: { onChanged: () => void }) {
  const [rooms, setRooms] = useState<MapRoomsView | null>(() => kept(() => api.mapRooms()) ?? null);
  const [areas, setAreas] = useState<MapAreasView | null>(null);
  const [problem, setProblem] = useState('');

  useEffect(() => {
    let live = true;
    api.mapRooms().then((view) => { if (live) setRooms(view); }, (error: unknown) => { if (live) setProblem(message(error)); });
    api.mapAreas().then((view) => { if (live) setAreas(view); }, (error: unknown) => { if (live) setProblem(message(error)); });
    return () => { live = false; };
  }, []);

  return (
    <>
      {problem ? <p className="ad-notice" role="alert">{problem}</p> : null}
      {rooms ? (
        <RoomNamesCard view={rooms} onView={(view) => {
          setRooms(view);
          onChanged();
          // An area's suggestion can follow a new name: ask again.
          void api.mapAreas().then(setAreas, () => undefined);
        }} />
      ) : null}
      {areas ? (
        <AreaRoomsCard view={areas} onView={setAreas} onPlaced={() => {
          onChanged();
          void api.mapRooms().then(setRooms, () => undefined);
        }} />
      ) : <p className="meta">Asking Home Assistant for its areas…</p>}
    </>
  );
}
