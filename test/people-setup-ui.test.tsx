/**
 * The Keeper's Desk · Setup, M3: the add-a-person wizard, taking someone out,
 * and the start-fresh form. The helpers decide what is sent; the server
 * (test/family.test.ts) decides what is allowed.
 */
import { describe, expect, test } from 'bun:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { AdminPerson } from '../client/src/api.ts';
import {
  AddPersonWizard,
  blankWizard,
  draftFrom,
  freshMembers,
  FreshStartCard,
  RemovePerson,
  stepProblem,
  usernameFrom,
} from '../client/src/screens/PeopleSetup.tsx';

describe('the wizard helpers', () => {
  test('a username is suggested from the first word of the name, or left for the Keeper', () => {
    expect(usernameFrom('Mia Smith')).toBe('mia');
    expect(usernameFrom('  Zoë  ')).toBe('zoe');
    expect(usernameFrom('Ana-Lucía')).toBe('analucia');
    expect(usernameFrom('42')).toBe('');
    expect(usernameFrom('')).toBe('');
  });

  test('each step says what is missing before it moves on', () => {
    const form = blankWizard();
    expect(stepProblem(1, form)).toBe('Give them a name.');
    expect(stepProblem(1, { ...form, name: 'Mia', username: 'Mia' })).toContain('lower case');
    expect(stepProblem(1, { ...form, name: 'Mia', username: 'mia' })).toBeNull();
    expect(stepProblem(2, { ...form, passwordMode: 'type', secret: 'short' })).toContain('8 characters');
    expect(stepProblem(2, { ...form, passwordMode: 'make' })).toBeNull();
    expect(stepProblem(3, { ...form, pin: '12' })).toContain('four digits');
    expect(stepProblem(3, { ...form, role: 'guest', pin: '12' })).toBeNull();
  });

  test('only what applies to the role is sent', () => {
    const base = { ...blankWizard(), name: ' Mia ', username: 'mia', pin: '1357', decks: ['d1'], speaker: 'media_player.kids', grants: ['grocery'], called: 'Mama' };
    expect(draftFrom({ ...base, role: 'member' }, 50)).toEqual({
      name: 'Mia', username: 'mia', glyph: '🌻', role: 'member', sort: 50, birthday: null, pronoun: 'her',
      generate_password: true, pin: '1357', earns_koin: true, decks: ['d1'], home_speaker: 'media_player.kids',
    });
    const keeper = draftFrom({ ...base, role: 'admin', passwordMode: 'type', secret: 'a-long-password' }, 5);
    expect(keeper).toMatchObject({ role: 'admin', called: 'Mama', secret: 'a-long-password' });
    expect(keeper).not.toHaveProperty('earns_koin');
    expect(keeper).not.toHaveProperty('generate_password');
    const guest = draftFrom({ ...base, role: 'guest' }, 5);
    expect(guest).toMatchObject({ role: 'guest', grants: ['grocery'], generate_password: true });
    for (const key of ['pin', 'decks', 'home_speaker', 'earns_koin', 'birthday', 'called']) expect(guest).not.toHaveProperty(key);
  });

  test('start fresh sends only the rows with a name, and only children earn', () => {
    const rows = [
      { key: 1, name: ' Priya ', username: 'priya', role: 'admin' as const, glyph: '🌿', birthday: '', pin: '', earns_koin: true, usernameTouched: false },
      { key: 2, name: '', username: '', role: 'member' as const, glyph: '🌻', birthday: '', pin: '', earns_koin: true, usernameTouched: false },
      { key: 3, name: 'Mia', username: 'mia', role: 'member' as const, glyph: '🌻', birthday: '2017-03-09', pin: '1357', earns_koin: true, usernameTouched: false },
    ];
    expect(freshMembers(rows)).toEqual([
      { name: 'Priya', username: 'priya', role: 'admin', glyph: '🌿', birthday: null, pin: null, earns_koin: false },
      { name: 'Mia', username: 'mia', role: 'member', glyph: '🌻', birthday: '2017-03-09', pin: '1357', earns_koin: true },
    ]);
  });
});

describe('the M3 screens render', () => {
  test('the wizard opens on "Who are they?" with the three kinds of person and four steps', () => {
    const html = renderToStaticMarkup(createElement(AddPersonWizard, {
      nextSort: 50,
      guestModules: [{ id: 'grocery', label: 'Groceries' }],
      onDone: () => {},
      onCancel: () => {},
      initialOptions: { decks: [], speakers: [], coin_name: 'Smith Stars', suggested_password: 'acorn-river-maple-flint-1234' },
    }));
    expect(html).toContain('Who are they?');
    for (const words of ['1 · Who', '2 · Sign-in', '3 · At the wall', '4 · Check', 'A grown-up keeper', 'A family member', 'A guest']) {
      expect(html).toContain(words);
    }
    expect(html).toContain('aria-current="step"');
  });

  test('taking someone out starts with archive as the usual way, and says so in words', () => {
    const person = { id: 'u1', name: 'Leo', disabled_at: null } as unknown as AdminPerson;
    const html = renderToStaticMarkup(createElement(RemovePerson, { person, onChanged: () => {}, onRemoved: () => {} }));
    expect(html).toContain('Take Leo out of the house');
    expect(html).toContain('is the usual way');
    expect(html).toContain('Archive Leo');
    const archived = renderToStaticMarkup(createElement(RemovePerson, {
      person: { ...person, disabled_at: '2026-12-01T00:00:00.000Z' } as AdminPerson, onChanged: () => {}, onRemoved: () => {},
    }));
    expect(archived).toContain('Leo is archived');
    expect(archived).toContain('Bring Leo back');
  });

  test('start fresh is closed until asked for, and says what it archives', () => {
    const html = renderToStaticMarkup(createElement(FreshStartCard));
    expect(html).toContain('Replace the sample family with yours');
    expect(html).toContain('Archives this whole house');
    expect(html).toContain('Start fresh…');
    expect(html).not.toContain('Type &quot;start fresh&quot; to confirm');
  });
});
