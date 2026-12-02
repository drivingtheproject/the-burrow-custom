/**
 * The Keeper's Desk · Setup, M2: the page that lays out the settings engine.
 * The pure helpers decide what a Keeper reads (status words, the line under
 * each connection, which typed values are sent); the pieces are rendered to
 * markup to check the words a field shows for each source.
 */
import { describe, expect, test } from 'bun:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { SetupSetting, SetupSettings } from '../client/src/api.ts';
import {
  CalendarConnectPanel,
  changedValues,
  ProbeResult,
  typedConnection,
  defaultBurrowAddress,
  entitySuggestions,
  FeaturesField,
  featuresOffIn,
  GroupEditor,
  HomeAssistantPanel,
  SpeakerChooser,
  speakerMap,
  speakerValue,
  groupNote,
  groupStatus,
  RestartBanner,
  SecretField,
  SetupList,
  sourceWords,
  startingValue,
  switchFeature,
} from '../client/src/screens/Setup.tsx';
import { adminAreas, adminViewFromHash } from '../client/src/screens/Admin.tsx';
import { WALL_PLACE_FEATURE, WALL_PLACE_IDS, wallPlacesToday } from '../client/src/wall/home/places.ts';
import { featureOffPath } from '../client/src/App.tsx';

function setting(key: string, group: string, overrides: Partial<SetupSetting> = {}): SetupSetting {
  return {
    key,
    group,
    label: key,
    help: `help for ${key}`,
    kind: 'text',
    secret: false,
    applies: 'live',
    env_only: false,
    source: 'default',
    value: null,
    desk: null,
    env: null,
    fallback: null,
    restart_pending: false,
    ...overrides,
  };
}

const DESK = { updated_at: '2026-12-02T10:00:00.000Z', updated_by: 'user:alex' };

function data(settings: SetupSetting[], overrides: Partial<SetupSettings> = {}): SetupSettings {
  return {
    groups: [
      { id: 'house', label: 'House & branding', note: 'names, timezone and demo stand-ins' },
      { id: 'home-assistant', label: 'Home Assistant', note: 'lights, weather, speakers and scripts' },
      { id: 'ai', label: 'AI helpers', note: 'study questions and card pictures' },
      { id: 'network', label: 'Network & server', note: 'who may write from the wall' },
    ],
    settings,
    restart_pending: [],
    key_file: '/srv/burrow/var/settings.key',
    your_address: '192.168.1.42',
    inside_wall_nets: true,
    can_restart: false,
    started_at: '2026-12-02T09:00:00.000Z',
    ...overrides,
  };
}

describe('what each connection says in the list', () => {
  test('desk beats .env beats demo, and an unreadable secret asks for a look', () => {
    const empty = [setting('BURROW_HASS_URL', 'home-assistant', { kind: 'url' })];
    expect(groupStatus('home-assistant', empty)).toEqual({ tone: 'demo', word: 'Demo', note: 'Using the demo house' });
    expect(groupStatus('house', [setting('BURROW_HOUSE_NAME', 'house')]).word).toBe('Defaults');
    expect(groupStatus('ai', [setting('BURROW_OPENAI_KEY', 'ai', { secret: true, kind: 'secret' })]).word).toBe('Off');

    const fromEnv = [setting('BURROW_HASS_URL', 'home-assistant', { kind: 'url', source: 'env', value: 'http://ha.lan:8123', env: { value: 'http://ha.lan:8123' } })];
    expect(groupStatus('home-assistant', fromEnv)).toEqual({ tone: 'env', word: 'From .env', note: 'ha.lan:8123' });

    const fromDesk = [setting('BURROW_HASS_URL', 'home-assistant', { kind: 'url', source: 'desk', value: 'http://ha.local:8123', desk: { ...DESK, value: 'http://ha.local:8123' } })];
    expect(groupStatus('home-assistant', fromDesk)).toEqual({ tone: 'set', word: 'Set here', note: 'ha.local:8123' });

    const lost = [setting('BURROW_HASS_TOKEN', 'home-assistant', { kind: 'secret', secret: true, desk: { ...DESK, unreadable: true } })];
    expect(groupStatus('home-assistant', lost).tone).toBe('warn');
    expect(groupStatus('home-assistant', lost).word).toBe('Needs a look');

    // An environment-only setting never makes a group look configured.
    const fixed = [setting('BURROW_PORT', 'network', { env_only: true, source: 'env', env: { value: '7780' } })];
    expect(groupStatus('network', fixed).word).toBe('Defaults');
  });

  test('the line under each connection says what it is doing for the house', () => {
    expect(groupNote('house', [
      setting('BURROW_HOUSE_NAME', 'house', { fallback: 'The Burrow (from the family file)' }),
      setting('BURROW_TZ', 'house'),
    ])).toBe('The Burrow');
    expect(groupNote('house', [
      setting('BURROW_HOUSE_NAME', 'house', { source: 'desk', value: 'The Smith House' }),
      setting('BURROW_TZ', 'house', { source: 'desk', value: 'Europe/Berlin' }),
    ])).toBe('The Smith House · Europe/Berlin');
    expect(groupNote('ai', [
      setting('BURROW_OPENAI_KEY', 'ai', { secret: true, kind: 'secret', source: 'desk', desk: { ...DESK, hint: 'abcd' } }),
      setting('BURROW_GEMINI_KEY', 'ai', { secret: true, kind: 'secret', source: 'env', env: { hint: '' } }),
      setting('BURROW_ANTHROPIC_KEY', 'ai', { secret: true, kind: 'secret' }),
    ])).toBe('2 keys saved');
    expect(groupNote('network', [setting('BURROW_WALL_NETS', 'network', { value: '127.0.0.1,private' })])).toBe('Wall writes from 127.0.0.1, private');
    // A blank desk value is a deliberate "off".
    expect(groupNote('home-assistant', [
      setting('BURROW_HASS_URL', 'home-assistant', { source: 'desk', value: null, desk: { ...DESK, value: '', blank: true }, env: { value: 'http://old' } }),
    ])).toBe('Using the demo house');
  });
});

describe('what a save sends', () => {
  const name = setting('BURROW_HOUSE_NAME', 'house', { source: 'desk', value: 'The Smith House', desk: { ...DESK, value: 'The Smith House' } });
  const weather = setting('BURROW_WEATHER_ENTITY', 'home-assistant', { source: 'env', value: 'weather.home', env: { value: 'weather.home' } });
  const token = setting('BURROW_HASS_TOKEN', 'home-assistant', { kind: 'secret', secret: true, source: 'desk', desk: { ...DESK, hint: '9f3c' } });
  const port = setting('BURROW_PORT', 'network', { env_only: true, value: '7780' });

  test('a field starts at the desk value, else the value in use; a secret always starts empty', () => {
    expect(startingValue(name)).toBe('The Smith House');
    expect(startingValue(weather)).toBe('weather.home');
    expect(startingValue(token)).toBe('');
  });

  test('only real changes are sent: untouched, re-typed and environment-only fields stay home', () => {
    expect(changedValues([name, weather, token, port], {})).toEqual({});
    expect(changedValues([name, weather, token, port], {
      BURROW_HOUSE_NAME: 'The Smith House ',
      BURROW_WEATHER_ENTITY: 'weather.forecast',
      BURROW_HASS_TOKEN: '',
      BURROW_PORT: '9999',
    })).toEqual({ BURROW_WEATHER_ENTITY: 'weather.forecast' });
    // Clearing a field that .env fills is a deliberate blank, and is sent.
    expect(changedValues([weather], { BURROW_WEATHER_ENTITY: '' })).toEqual({ BURROW_WEATHER_ENTITY: '' });
    expect(changedValues([token], { BURROW_HASS_TOKEN: 'new-token' })).toEqual({ BURROW_HASS_TOKEN: 'new-token' });
  });

  test('every source has words, not only a colour', () => {
    expect(sourceWords(name)).toBe('Set here');
    expect(sourceWords(weather)).toBe('From .env');
    expect(sourceWords(port)).toBe('Default');
  });
});

describe('the page pieces', () => {
  test('the list names every connection with its status word', () => {
    const html = renderToStaticMarkup(createElement(SetupList, {
      data: data([setting('BURROW_HASS_URL', 'home-assistant', { kind: 'url', source: 'env', value: 'http://ha.lan:8123', env: { value: 'http://ha.lan:8123' } })]),
      open: 'home-assistant',
      onOpen: () => {},
    }));
    expect(html).toContain('Home Assistant');
    expect(html).toContain('From .env');
    expect(html).toContain('ha.lan:8123');
    expect(html).toContain('aria-current="true"');
    expect(html).toContain('Defaults');
  });

  test('a saved secret shows only its last four characters and offers to replace or remove it', () => {
    const html = renderToStaticMarkup(createElement(SecretField, {
      setting: setting('BURROW_HASS_TOKEN', 'home-assistant', { kind: 'secret', secret: true, source: 'desk', desk: { ...DESK, hint: '9f3c' } }),
      value: '',
      replacing: false,
      onType: () => {},
      onReplace: () => {},
      onReset: () => {},
      busy: false,
    }));
    expect(html).toContain('Saved · ends in <b>9f3c</b>');
    expect(html).toContain('Replace');
    expect(html).toContain('Remove');
    expect(html).not.toContain('type="password"');

    const lost = renderToStaticMarkup(createElement(SecretField, {
      setting: setting('BURROW_HASS_TOKEN', 'home-assistant', { kind: 'secret', secret: true, desk: { ...DESK, unreadable: true } }),
      value: '',
      replacing: false,
      onType: () => {},
      onReplace: () => {},
      onReset: () => {},
      busy: false,
    }));
    expect(lost).toContain('cannot read it');
    expect(lost).toContain('type="password"');
  });

  test('the editor marks each field\'s source, offers the way back, and keeps boot settings read-only', () => {
    const settings = [
      setting('BURROW_HOUSE_NAME', 'network', { label: 'House name', source: 'desk', value: 'Smith', desk: { ...DESK, value: 'Smith' }, env: { value: 'Env House' } }),
      setting('BURROW_WALL_NETS', 'network', { kind: 'nets', label: 'Wall writes allowed from', source: 'env', value: 'private', env: { value: 'private' } }),
      setting('BURROW_TZ', 'network', { kind: 'timezone', label: 'Timezone', applies: 'restart', restart_pending: true, source: 'desk', value: 'Europe/Berlin', desk: { ...DESK, value: 'Europe/Berlin' } }),
      setting('BURROW_PORT', 'network', { env_only: true, label: 'Port', value: '7780', source: 'env', env: { value: '7780' } }),
    ];
    const html = renderToStaticMarkup(createElement(GroupEditor, {
      group: { id: 'network', label: 'Network & server', note: 'who may write from the wall' },
      data: data(settings),
      onData: () => {},
      onBack: () => {},
    }));
    expect(html).toContain('Set here');
    expect(html).toContain('From .env');
    expect(html).toContain('Use the .env value');
    expect(html).toContain('Back to the default');
    expect(html).toContain('Waiting for restart');
    expect(html).toContain('Applies after a restart.');
    expect(html).toContain('This device is 192.168.1.42: it may write from the wall.');
    expect(html).toContain('Set in the environment only (1)');
    expect(html).toContain('<p class="setup-readonly">7780</p>');
    // Nothing is typed yet, so there is nothing to save.
    expect(html).toMatch(/<button class="ad-button-primary" type="submit" disabled="">Save Network &amp; server<\/button>/);
  });

  test('the restart banner names what waits, and only offers the button where a restart can work', () => {
    const settings = [setting('BURROW_TZ', 'house', { label: 'Timezone', applies: 'restart', restart_pending: true })];
    const none = renderToStaticMarkup(createElement(RestartBanner, { data: data(settings), restarting: false, onRestart: () => {} }));
    expect(none).toBe('');
    const manual = renderToStaticMarkup(createElement(RestartBanner, {
      data: data(settings, { restart_pending: ['BURROW_TZ'] }), restarting: false, onRestart: () => {},
    }));
    expect(manual).toContain('1 change applies when The Burrow restarts: Timezone.');
    expect(manual).toContain('docker compose restart');
    expect(manual).not.toContain('Restart now');
    const supervised = renderToStaticMarkup(createElement(RestartBanner, {
      data: data(settings, { restart_pending: ['BURROW_TZ'], can_restart: true }), restarting: false, onRestart: () => {},
    }));
    expect(supervised).toContain('Restart now');
  });

  test('/admin#setup opens the Setup area; the desk still opens on people by default', () => {
    expect(adminViewFromHash('#setup')).toBe('setup');
    expect(adminViewFromHash('')).toBe('people');
  });
});

describe('the Home Assistant page (M4)', () => {
  const probe = {
    ok: true as const,
    version: '2026.11.3',
    location: 'Home',
    time_zone: 'Europe/Berlin',
    total: 5,
    counts: { light: 2, media_player: 2, weather: 1 },
    weather: [{ id: 'weather.home', name: 'Home' }],
    scripts: [{ id: 'script.zone_mode', name: 'Zone Mode' }],
    speakers: [{ id: 'media_player.kitchen', name: 'Kitchen Sonos' }, { id: 'media_player.kids', name: 'Kids Room' }],
    tested_at: '2026-12-02T10:00:00.000Z',
  };

  test('the speaker list reads every shape the server accepts and saves one', () => {
    expect(speakerMap('')).toEqual({});
    expect(speakerMap('{"media_player.kitchen":"Kitchen"}')).toEqual({ 'media_player.kitchen': 'Kitchen' });
    expect(speakerMap('media_player.kitchen=Kitchen, media_player.kids')).toEqual({ 'media_player.kitchen': 'Kitchen', 'media_player.kids': '' });
    expect(speakerMap('{broken')).toEqual({});
    expect(speakerValue({})).toBe('');
    expect(speakerValue({ 'media_player.kitchen': 'Kitchen' })).toBe('{"media_player.kitchen":"Kitchen"}');
  });

  test('entity fields are offered only what a test found, of their own domain', () => {
    const weather = setting('BURROW_WEATHER_ENTITY', 'home-assistant', { kind: 'entity', domains: ['weather'] });
    const script = setting('BURROW_ZONE_MODE_SCRIPT', 'home-assistant', { kind: 'entity', domains: ['script'] });
    expect(entitySuggestions(weather, probe)).toEqual(probe.weather);
    expect(entitySuggestions(script, probe)).toEqual(probe.scripts);
    expect(entitySuggestions(weather, null)).toEqual([]);
    expect(entitySuggestions(weather, { ok: false, reason: 'x', tested_at: '' })).toEqual([]);
    expect(entitySuggestions(setting('BURROW_HASS_URL', 'home-assistant', { kind: 'url' }), probe)).toEqual([]);
  });

  test('the address Home Assistant should call is this page, unless it is only this computer', () => {
    expect(defaultBurrowAddress('http://192.168.1.20:7780')).toBe('http://192.168.1.20:7780');
    expect(defaultBurrowAddress('http://burrow.lan:7780')).toBe('http://burrow.lan:7780');
    expect(defaultBurrowAddress('http://localhost:7780')).toBe('');
    expect(defaultBurrowAddress('http://127.0.0.1:7780')).toBe('');
  });

  test('a test result is said in words, connected or not', () => {
    const ok = renderToStaticMarkup(createElement(HomeAssistantPanel, { probe, probing: false, onTest: () => {} }));
    expect(ok).toContain('✓ Connected · Home Assistant 2026.11.3 · Home');
    expect(ok).toContain('5 entities: 2 lights, 2 media players, 1 weather.');
    expect(ok).toContain('href="/admin#map"');
    const refused = renderToStaticMarkup(createElement(HomeAssistantPanel, {
      probe: { ok: false, reason: 'Home Assistant refused the token', status: 401, tested_at: '' }, probing: false, onTest: () => {},
    }));
    expect(refused).toContain('! Not connected');
    expect(refused).toContain('Home Assistant refused the token');
    const fresh = renderToStaticMarkup(createElement(HomeAssistantPanel, { probe: null, probing: true, onTest: () => {} }));
    expect(fresh).toContain('Testing…');
  });

  test('the speaker chooser ticks the chosen ones, keeps speakers Home Assistant no longer lists, and counts', () => {
    const html = renderToStaticMarkup(createElement(SpeakerChooser, {
      setting: setting('BURROW_MUSIC_SPEAKERS', 'home-assistant', { kind: 'speakers', label: 'Speakers' }),
      value: '{"media_player.kitchen":"Kitchen","media_player.old_one":"Old Room"}',
      options: probe.speakers,
      onType: () => {},
      onReset: () => {},
      busy: false,
    }));
    expect(html).toContain('Kitchen Sonos');
    expect(html).toContain('Old Room');
    expect(html).toContain('value="Kitchen"');
    expect(html).toContain('2 chosen.');
    expect((html.match(/checked=""/g) ?? []).length).toBe(2);
  });
});

describe('the other connections (M5)', () => {
  test('a connection test takes the typed address and secret by kind, never by name', () => {
    const settings = [
      setting('X_URL', 'photos', { kind: 'url' }),
      setting('X_KEY', 'photos', { kind: 'secret', secret: true }),
      setting('X_CACHE', 'photos', { kind: 'whole' }),
      setting('Y_URL', 'music-assistant', { kind: 'url' }),
    ];
    expect(typedConnection(settings, 'photos', {})).toEqual({});
    expect(typedConnection(settings, 'photos', { X_URL: 'http://p.local', X_KEY: 'k', Y_URL: 'http://m.local', X_CACHE: '600' })).toEqual({ url: 'http://p.local', secret: 'k' });
    expect(typedConnection(settings, 'music-assistant', { Y_URL: 'http://m.local' })).toEqual({ url: 'http://m.local' });
  });

  test('a test result says connected or not in words and a symbol', () => {
    expect(renderToStaticMarkup(createElement(ProbeResult, { probe: null }))).toBe('');
    const ok = renderToStaticMarkup(createElement(ProbeResult, { probe: { ok: true, headline: 'Connected · Immich 1.120.2', detail: 'Signed in as Alex.', tested_at: '' } }));
    expect(ok).toContain('✓ Connected · Immich 1.120.2');
    expect(ok).toContain('data-tone="ok"');
    const refused = renderToStaticMarkup(createElement(ProbeResult, { probe: { ok: false, headline: 'Not connected', detail: 'the key was refused', tested_at: '' } }));
    expect(refused).toContain('! Not connected');
    expect(refused).toContain('data-tone="warn"');
  });

  test('the calendar buttons wait for an OAuth client, then offer the three feeds', () => {
    const client = (source: 'default' | 'desk') => [
      setting('BURROW_CAL_CLIENT_ID', 'calendar', { source, ...(source === 'desk' ? { desk: { ...DESK, value: 'id' }, value: 'id' } : {}) }),
      setting('BURROW_CAL_CLIENT_SECRET', 'calendar', { secret: true, kind: 'secret', source, ...(source === 'desk' ? { desk: { ...DESK, hint: '' } } : {}) }),
    ];
    const waiting = renderToStaticMarkup(createElement(CalendarConnectPanel, { data: data(client('default')), onData: () => {} }));
    expect(waiting).toContain('First save an OAuth client ID and secret');
    expect((waiting.match(/disabled=""/g) ?? []).length).toBe(3);
    const ready = renderToStaticMarkup(createElement(CalendarConnectPanel, { data: data(client('desk')), onData: () => {} }));
    expect(ready).not.toContain('First save an OAuth client');
    for (const words of ['Connect the family calendar', 'Connect a work calendar', 'Let the wall add events']) expect(ready).toContain(words);
    expect(ready).not.toContain('disabled=""');
  });
});

describe('features on and off (M6)', () => {
  const choices = [
    { value: 'calendar', label: 'The Calendar', href: '/calendar', note: 'Off hides its screen, its home card and its part of the kitchen wall.' },
    { value: 'music', label: 'Music', href: '/music', note: 'Off hides its screen, its home card and its part of the kitchen wall.' },
    { value: 'scriptorium', label: 'The Remembrall', href: '/remembrall', note: 'Off hides its screen and its home card.' },
    { value: 'tasks', label: 'Tasks', href: '/tasks', note: 'Off hides its screen, its home card and its part of the kitchen wall.' },
  ];
  const features = (value: string | null, source: 'default' | 'desk' = value === null ? 'default' : 'desk') =>
    setting('BURROW_FEATURES_OFF', 'features', {
      kind: 'features',
      label: 'Turned off',
      choices,
      source,
      value: value || null,
      fallback: 'every feature on',
      ...(source === 'desk' ? { desk: { ...DESK, value: value ?? '', ...(value ? {} : { blank: true as const }) } } : {}),
    });

  test('the off list is read against the modules the server listed, and written sorted', () => {
    expect(featuresOffIn('Tasks, music telly', choices)).toEqual(['music', 'tasks']);
    expect(switchFeature('tasks', choices, 'calendar', false)).toBe('calendar,tasks');
    expect(switchFeature('calendar,tasks', choices, 'tasks', true)).toBe('calendar');
    expect(switchFeature('telly,music', choices, 'music', true)).toBe('');
  });

  test('the list says which features are off, in words', () => {
    expect(groupNote('features', [features(null)])).toBe('Every feature is on');
    expect(groupStatus('features', [features(null)]).word).toBe('All on');
    expect(groupNote('features', [features('music')])).toBe('Music off');
    expect(groupNote('features', [features('music,tasks')])).toBe('Music and Tasks off');
    expect(groupNote('features', [features('calendar,music,tasks')])).toBe('3 features off');
    expect(groupStatus('features', [features('music')]).word).toBe('Set here');
  });

  test('one ticked box per feature, ticked when on, with the word beside it', () => {
    const html = renderToStaticMarkup(createElement(FeaturesField, { setting: features('music'), value: 'music', onType: () => {}, onReset: () => {}, busy: false }));
    expect((html.match(/type="checkbox"/g) ?? []).length).toBe(4);
    expect((html.match(/checked=""/g) ?? []).length).toBe(3);
    expect(html).toContain('data-feature="music" data-on="false"');
    expect(html).toContain('data-feature="tasks" data-on="true"');
    expect(html).toContain('>Off<');
    expect(html).toContain('Off hides its screen and its home card.');
  });

  test("the desk drops the areas of a feature that is off, and only those", () => {
    const all = adminAreas().map((area) => area.id);
    expect(adminAreas(['/music', '/map']).map((area) => area.id)).toEqual(all.filter((id) => id !== 'music' && id !== 'map'));
    expect(adminAreas(['/remembrall']).map((area) => area.id)).not.toContain('memory');
    expect(adminAreas(['/owlery']).map((area) => area.id)).toEqual(all);
  });

  test('a wall place whose feature is off is left out, as with its lane off', () => {
    for (const id of WALL_PLACE_IDS) expect(WALL_PLACE_FEATURE[id], id).toMatch(/^[a-z]+$/);
    expect(wallPlacesToday(['timer', 'note', 'koin'], undefined, '2026-12-02')).toEqual(['timer', 'note', 'koin']);
    expect(wallPlacesToday(['timer', 'note', 'koin'], undefined, '2026-12-02', undefined, undefined, null, null, ['owlery', 'map'])).toEqual(['koin']);
    expect(wallPlacesToday(['timer', 'note', 'koin'], undefined, '2026-12-02', undefined, undefined, null, null, ['tasks'])).toEqual(['timer', 'note']);
  });

  test('an old bookmark to a feature that is off goes home, and nothing else does', () => {
    expect(featureOffPath('/music', ['/music'])).toBe(true);
    expect(featureOffPath('/tasks/family', ['/tasks'])).toBe(true);
    expect(featureOffPath('/decks/psalms', ['/remembrall'])).toBe(true);
    expect(featureOffPath('/review', ['/remembrall'])).toBe(true);
    expect(featureOffPath('/musical', ['/music'])).toBe(false);
    expect(featureOffPath('/grocery', ['/music', '/tasks'])).toBe(false);
    expect(featureOffPath('/music', [])).toBe(false);
  });
});
