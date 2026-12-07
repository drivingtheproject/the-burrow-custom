/**
 * The Keeper's Desk · The Map · Rooms and areas (Setup, M7a): what the two
 * cards send and say.
 */
import { describe, expect, test } from 'bun:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { MapAreasView, MapRoomsView } from '../client/src/api.ts';
import { areaChoice, areaNote, AreaRoomsCard, changedRoomNames, placedWords, RoomNamesCard } from '../client/src/screens/MapRooms.tsx';

const ROOMS: MapRoomsView = {
  max: 24,
  rooms: [
    { id: 'kitchen', floor: 1, label: 'Kitchen', plan_label: 'Kitchen', devices: 3 },
    { id: 'kids-1', floor: 2, label: "Aarav's Room", plan_label: 'Kids Room 1', devices: 1 },
  ],
};

const AREAS: MapAreasView = {
  source: 'home-assistant',
  rooms: [
    { id: 'kitchen', floor: 1, label: 'Kitchen' },
    { id: 'living', floor: 1, label: 'Living Room' },
    { id: 'kids-1', floor: 2, label: "Aarav's Room" },
  ],
  waiting: 4,
  areas: [
    { id: 'kueche', name: 'Küche', devices: 3, waiting: 2, room: null, saved: false, suggested: 'kitchen' },
    { id: 'wohnzimmer', name: 'Wohnzimmer', devices: 1, waiting: 0, room: 'living', saved: true, suggested: null },
    { id: 'dachboden', name: 'Dachboden', devices: 0, waiting: 0, room: null, saved: true, suggested: null },
    { id: 'old', name: 'Old', devices: 0, waiting: 0, room: 'kids-1', saved: true, suggested: null, gone: true },
  ],
};

describe('room names', () => {
  test('only real changes are sent; blank or the plan\'s own name gives the plan\'s name back', () => {
    expect(changedRoomNames(ROOMS.rooms, {})).toEqual([]);
    expect(changedRoomNames(ROOMS.rooms, { kitchen: '  Kitchen ' })).toEqual([]);
    expect(changedRoomNames(ROOMS.rooms, { kitchen: 'Rasoi' })).toEqual([{ id: 'kitchen', label: 'Rasoi' }]);
    expect(changedRoomNames(ROOMS.rooms, { 'kids-1': '' })).toEqual([{ id: 'kids-1', label: null }]);
    expect(changedRoomNames(ROOMS.rooms, { 'kids-1': 'Kids Room 1' })).toEqual([{ id: 'kids-1', label: null }]);
    expect(changedRoomNames(ROOMS.rooms, { 'kids-1': "Aarav's  Room" })).toEqual([]);
  });

  test('each room shows its plan name, its marks, and the house\'s name only when it has one', () => {
    const html = renderToStaticMarkup(createElement(RoomNamesCard, { view: ROOMS, onView: () => {} }));
    expect(html).toContain('First floor');
    expect(html).toContain('Kitchen · 3 marks');
    expect(html).toContain('placeholder="Kids Room 1"');
    expect(html).toContain('value="Aarav&#x27;s Room"');
    expect(html).toMatch(/data-room="kitchen"[^]*?value=""/);
    expect(html).toContain('disabled=""');
  });
});

describe("Home Assistant's areas", () => {
  test('each area says what it holds and where it goes, in words', () => {
    expect(areaChoice(AREAS.areas[0]!)).toBe('');
    expect(areaChoice(AREAS.areas[1]!)).toBe('living');
    expect(areaChoice(AREAS.areas[2]!)).toBe('none');
    expect(areaNote(AREAS.areas[0]!, AREAS.rooms)).toBe('3 marks · 2 waiting in the drawer · reads as Kitchen');
    expect(areaNote(AREAS.areas[1]!, AREAS.rooms)).toBe('1 mark');
    expect(areaNote(AREAS.areas[3]!, AREAS.rooms)).toBe('no longer in Home Assistant');
  });

  test('after a press it says how many were placed and where, and what still waits', () => {
    expect(placedWords({ placed: 3, left: 1, by_room: { kitchen: 2, living: 1 } }, AREAS.rooms))
      .toBe('Placed 3 marks: 2 in Kitchen, 1 in Living Room. 1 still wait in the drawer.');
    expect(placedWords({ placed: 0, left: 0, by_room: {} }, AREAS.rooms)).toBe('Nothing was waiting.');
    expect(placedWords({ placed: 0, left: 2, by_room: {} }, AREAS.rooms)).toBe('Nothing could be placed: 2 still wait for a room or a hand.');
  });

  test('the card offers the suggestion, "not on the Map" and every room by floor, and the press counts what waits', () => {
    const html = renderToStaticMarkup(createElement(AreaRoomsCard, { view: AREAS, onView: () => {}, onPlaced: () => {} }));
    expect(html).toContain('Suggested: Kitchen');
    expect(html).toContain('Not on the Map');
    expect(html).toContain('<optgroup label="Second floor"><option value="kids-1">Aarav&#x27;s Room</option></optgroup>');
    expect(html).toContain('Place the 4 waiting marks by area');
    const demo = renderToStaticMarkup(createElement(AreaRoomsCard, { view: { ...AREAS, source: 'demo' }, onView: () => {}, onPlaced: () => {} }));
    expect(demo).toContain('Home Assistant is not connected');
    const refused = renderToStaticMarkup(createElement(AreaRoomsCard, { view: { ...AREAS, error: 'Home Assistant refused the token', areas: [] }, onView: () => {}, onPlaced: () => {} }));
    expect(refused).toContain("Home Assistant&#x27;s areas could not be read: Home Assistant refused the token.");
    expect(refused).toMatch(/<button class="ad-button-primary" type="button" disabled="">/);
  });
});
