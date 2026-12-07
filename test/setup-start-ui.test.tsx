/**
 * Simple setup: the first-steps card at the top of Setup.
 */
import { describe, expect, test } from 'bun:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { SetupSettings } from '../client/src/api.ts';
import { firstSteps, FirstStepsCard, needsFirstSteps, passwordProblem } from '../client/src/screens/SetupStart.tsx';

function data(over: Partial<SetupSettings>): SetupSettings {
  return {
    groups: [],
    settings: [],
    restart_pending: [],
    key_file: null,
    your_address: '127.0.0.1',
    inside_wall_nets: true,
    can_restart: false,
    started_at: '2026-12-02T10:00:00.000Z',
    house_admin: { id: 'user_admin', name: 'Admin', username: 'admin', password: 'default' },
    family_count: 0,
    ...over,
  };
}

describe('first steps', () => {
  test('a brand-new house: the default password, nobody yet, the plan\'s name', () => {
    const steps = firstSteps(data({}));
    expect(steps.map((step) => [step.id, step.state, step.done])).toEqual([
      ['password', 'Still admin123', false],
      ['family', 'Nobody yet', false],
      ['house', 'Still "The Burrow"', false],
      ['connect', 'Whenever you are ready', false],
    ]);
    expect(needsFirstSteps(data({}))).toBe(true);
  });

  test('the card goes once the password is the house\'s own and the family is in', () => {
    expect(needsFirstSteps(data({ family_count: 4 }))).toBe(true);
    expect(needsFirstSteps(data({ house_admin: { id: 'a', name: 'Admin', username: 'admin', password: 'set' } }))).toBe(true);
    expect(needsFirstSteps(data({ family_count: 4, house_admin: { id: 'a', name: 'Admin', username: 'admin', password: 'set' } }))).toBe(false);
    expect(needsFirstSteps(data({ family_count: 4, house_admin: { id: 'a', name: 'Admin', username: 'admin', password: 'none' } }))).toBe(true);
    const named = firstSteps(data({ family_count: 1, settings: [{ key: 'BURROW_HOUSE_NAME', source: 'desk' } as SetupSettings['settings'][number]] }));
    expect(named.find((step) => step.id === 'family')).toMatchObject({ state: '1 person', done: true });
    expect(named.find((step) => step.id === 'house')).toMatchObject({ state: 'Named', done: true });
  });

  test('a new admin password is checked before it is sent', () => {
    expect(passwordProblem('short', 'short')).toBe('A password needs at least 8 characters.');
    expect(passwordProblem('admin123', 'admin123')).toBe('Choose a password other than admin123.');
    expect(passwordProblem('a-good-password', 'a-good-pass')).toBe('The two passwords are not the same.');
    expect(passwordProblem('a-good-password', 'a-good-password')).toBeNull();
  });

  test('the card changes the password in place and sends the rest to where they are done', () => {
    const html = renderToStaticMarkup(createElement(FirstStepsCard, { data: data({}), onOpen: () => {}, onSaved: () => {} }));
    expect(html).toContain('Set up your house');
    expect(html).toContain('signs in as <code>admin</code>');
    expect(html).toContain('autoComplete="new-password"');
    expect(html).toContain('href="#people"');
    expect(html).toContain('>Add people</a>');
    expect(html).toContain('>Name it</button>');
    const done = renderToStaticMarkup(createElement(FirstStepsCard, {
      data: data({ family_count: 2, house_admin: { id: 'a', name: 'Admin', username: 'admin', password: 'set' } }), onOpen: () => {}, onSaved: () => {},
    }));
    expect(done).not.toContain('new-password');
    expect(done).toContain('data-step="password" data-done="true"');
  });
});
