/**
 * House themes (Keeper's Desk · Setup → Theme).
 *
 * What is promised: a Keeper picks one theme for the whole house and every
 * screen and the kitchen wall wear it on their next read, with no restart.
 * Only the five named themes and Everyday are accepted. Each theme is a whole
 * token block (colours, type, box shapes) with its own fonts, pictures, icons,
 * kit colours and demo stand-ins, all served from the house itself. A season a
 * module answers would still win over it.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { createApp, houseSeason, stampTheme } from '../server/app.ts';
import { COOKIE } from '../server/auth.ts';
import { demoFacePath, demoPhotoPath } from '../server/demo/index.ts';
import { houseTheme } from '../server/house-theme.ts';
import { rid, sha256 } from '../server/lib/ids.ts';
import { seedUsers, userId } from '../server/seed.ts';
import { resetOverlayForTests } from '../server/settings/overlay.ts';
import { normalizeSetting, SETTING_BY_KEY, SETTING_GROUPS } from '../server/settings/registry.ts';
import { seasonOfTheme } from '../shared/christmas.ts';
import { DRESSED_THEMES, HOUSE_THEME_IDS, HOUSE_THEMES, houseThemeName, isHouseTheme } from '../shared/house-themes.ts';
import { KIT_THEMES, repaintKit, themeKitRoot } from '../shared/theme-kit.ts';
import { themedPaths } from '../client/src/icons.tsx';
import { THEME_ICON_PATHS } from '../client/src/theme-icons.tsx';
import { ThemeField } from '../client/src/screens/Setup.tsx';
import { kitPicture } from '../client/src/wall/kit/kit.ts';
import { patGlyphFor } from '../client/src/wall/pat/PatGlyph.tsx';
import { stepParts } from '../client/src/wall/map/steps.tsx';
import { PRINT_PATH } from '../client/src/wall/map/glyphs.tsx';
import { ownPictures, ThemePicturesField } from '../client/src/screens/Setup.tsx';
import { referencedMedia } from '../server/media.ts';
import { themePictures as normalizePictures } from '../server/settings/registry.ts';
import { themePicture, themePictures } from '../server/house-theme.ts';
import { themeBlock, themeTokens, tokensCss, tokenThemes } from './fixtures/christmas-looks.ts';

const ROOT = join(import.meta.dir, '..');
type App = ReturnType<typeof createApp>;

let tmp: string;
const apps: App[] = [];
const was = process.env.BURROW_THEME;

beforeAll(() => {
  tmp = mkdtempSync(join(tmpdir(), 'burrow-themes-test-'));
  delete process.env.BURROW_THEME;
});

afterEach(() => {
  resetOverlayForTests();
  delete process.env.BURROW_THEME;
  for (const app of apps.splice(0)) app.db.close();
});

afterAll(() => {
  if (was === undefined) delete process.env.BURROW_THEME;
  else process.env.BURROW_THEME = was;
  rmSync(tmp, { recursive: true, force: true });
});

function house(): { app: App; alex: string } {
  const app = createApp(join(tmp, rid('themes'), 'burrow.sqlite'));
  apps.push(app);
  seedUsers(app.db);
  const raw = `${rid('testsid')}${crypto.randomUUID().replaceAll('-', '')}`;
  app.db
    .query('INSERT INTO sessions (id, user_id, created_at, expires_at, user_agent) VALUES (?, ?, ?, ?, ?)')
    .run(sha256(raw), userId('Alex'), new Date().toISOString(), new Date(Date.now() + 86_400_000).toISOString(), 'themes-test');
  return { app, alex: `${COOKIE}=${raw}` };
}

function call(app: App, cookie: string | null, path: string, method = 'GET', body?: unknown): Promise<Response> {
  const headers: Record<string, string> = { origin: 'http://burrow.local', host: 'burrow.local' };
  if (cookie) headers.cookie = cookie;
  if (body !== undefined) headers['content-type'] = 'application/json';
  return app.fetch(new Request(`http://burrow.local${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), '127.0.0.1');
}

describe('the list of themes', () => {
  test('Everyday and the five house themes, each with a name, a note and its fonts', () => {
    expect(HOUSE_THEME_IDS).toEqual(['base', 'great-hall', 'winter-wood', 'backyard', 'galaxy', 'banana-lab']);
    expect(DRESSED_THEMES).toEqual(['great-hall', 'winter-wood', 'backyard', 'galaxy', 'banana-lab']);
    for (const theme of HOUSE_THEMES) {
      expect(theme.name.length).toBeGreaterThan(2);
      expect(theme.note.length).toBeGreaterThan(10);
      expect(theme.fonts.length).toBeGreaterThan(3);
    }
    expect(isHouseTheme('galaxy')).toBe(true);
    expect(isHouseTheme('christmas')).toBe(false);
    expect(isHouseTheme('Galaxy')).toBe(false);
    expect(houseThemeName('backyard')).toBe('Backyard');
    expect(houseThemeName('nonsense')).toBe('Everyday');
  });

  test('a stamped house theme is Everyday in another look; a Christmas look is still Christmas', () => {
    expect(seasonOfTheme('backyard')).toEqual({ name: 'base', theme: 'backyard' });
    expect(seasonOfTheme('base')).toEqual({ name: 'base', theme: 'base' });
    expect(seasonOfTheme('christmas-evergreen')).toEqual({ name: 'christmas', theme: 'christmas-evergreen' });
    expect(seasonOfTheme('halloween')).toEqual({ name: 'halloween', theme: 'halloween' });
    expect(seasonOfTheme('<script>')).toEqual({ name: 'base', theme: 'base' });
    expect(seasonOfTheme(undefined)).toEqual({ name: 'base', theme: 'base' });
  });
});

describe('the setting', () => {
  test('BURROW_THEME is a live setting in its own Theme group, and only a known theme is accepted', () => {
    expect(SETTING_GROUPS.map((group) => group.id)).toContain('look');
    const def = SETTING_BY_KEY.get('BURROW_THEME')!;
    expect(def.group).toBe('look');
    expect(def.kind).toBe('theme');
    expect(def.applies).toBe('live');
    expect(def.choices?.map((choice) => choice.value)).toEqual([...HOUSE_THEME_IDS]);
    expect(normalizeSetting(def, ' Galaxy ')).toBe('galaxy');
    expect(normalizeSetting(def, '')).toBe('');
    expect(() => normalizeSetting(def, 'hogwarts')).toThrow();
    expect(() => normalizeSetting(def, 'galaxy"><script>')).toThrow();
  });

  test('the server reads it at the moment it needs it, and anything unknown is Everyday', () => {
    expect(houseTheme()).toBe('base');
    process.env.BURROW_THEME = 'Banana-Lab';
    expect(houseTheme()).toBe('banana-lab');
    process.env.BURROW_THEME = 'not-a-theme';
    expect(houseTheme()).toBe('base');
  });

  test('saved at the desk, the theme is in the session, on the wall and stamped into the next page, with no restart', async () => {
    const { app, alex } = house();
    const before = await (await call(app, alex, '/api/session')).json() as { season: { name: string; theme: string } };
    expect(before.season).toEqual({ name: 'base', theme: 'base' });

    const saved = await call(app, alex, '/api/admin/settings', 'PATCH', { values: { BURROW_THEME: 'winter-wood' } });
    expect(saved.status).toBe(200);
    const session = await (await call(app, alex, '/api/session')).json() as { season: { name: string; theme: string } };
    expect(session.season).toEqual({ name: 'base', theme: 'winter-wood' });
    const panel = await (await call(app, null, '/api/panel')).json() as { season: { name: string; theme: string } };
    expect(panel.season).toEqual({ name: 'base', theme: 'winter-wood' });
    expect(houseSeason(app.db, { userId: null, family: true, today: new Date() })).toEqual({ name: 'base', theme: 'winter-wood' });

    const refused = await call(app, alex, '/api/admin/settings', 'PATCH', { values: { BURROW_THEME: 'mars' } });
    expect(refused.status).toBe(400);
    expect(houseTheme()).toBe('winter-wood');
  });

  test('the stamp puts only a theme word into served markup', () => {
    expect(stampTheme('<html lang="en"><head>', 'galaxy')).toContain('data-theme="galaxy"');
    expect(stampTheme('<html lang="en" data-theme="base">', 'backyard')).toBe('<html lang="en" data-theme="backyard">');
    expect(stampTheme('<html>', 'x" onload="evil')).toContain('data-theme="base"');
  });
});

describe('the tokens', () => {
  const tokens = tokensCss();
  const everyday = [...themeTokens('base', tokens).keys()];
  const OWN = ['--display', '--body', '--wall-serif', '--wall-display', '--radius', '--radius-sm', '--card-edge', '--card-frame', '--card-frame-style',
    '--wall-card-radius', '--wall-door-radius', '--wall-card-shadow', '--wall-foil', '--title-1', '--title-2', '--title-3', '--kit-koin-1', '--kit-koin-2',
    '--kit-ring-dark', '--pattern-ink', '--pat-door-1', '--pat-door-2', '--pat-door-line'];

  test('every house theme has a whole block: every token Everyday sets, and its own type, shapes, wall and kit', () => {
    expect(tokenThemes(tokens)).toEqual(expect.arrayContaining([...HOUSE_THEME_IDS]));
    for (const theme of DRESSED_THEMES) {
      const own = themeTokens(theme, tokens);
      for (const name of everyday) expect(own.has(name), `${theme} ${name}`).toBe(true);
      for (const name of OWN) expect(own.has(name), `${theme} ${name}`).toBe(true);
      expect(themeBlock(theme, tokens).length).toBeGreaterThan(1000);
    }
  });

  test('each block can be previewed inside another theme, so the desk shows every tile in its own colours', () => {
    for (const theme of HOUSE_THEME_IDS) expect(tokens).toContain(`[data-theme-preview="${theme}"]`);
  });

  test('a theme sets fonts the house serves itself: no font is fetched from outside', () => {
    const css = readFileSync(join(ROOT, 'client/src/themes.css'), 'utf8');
    const imports = [...css.matchAll(/@import '([^']+)'/g)].map((match) => match[1]!);
    expect(imports.length).toBeGreaterThan(20);
    for (const sheet of imports) {
      expect(sheet).toMatch(/^@fontsource\/[a-z0-9-]+\/latin-\d{3}(-italic)?\.css$/);
      expect(existsSync(join(ROOT, 'node_modules', sheet))).toBe(true);
    }
    expect(css).not.toMatch(/https?:\/\//);
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { dependencies: Record<string, string> };
    for (const sheet of imports) expect(pkg.dependencies[sheet.split('/').slice(0, 2).join('/')]).toMatch(/^\d+\.\d+\.\d+$/);
  });

  test('every picture a theme names is in client/public/themes', () => {
    const css = readFileSync(join(ROOT, 'client/src/themes.css'), 'utf8') + readFileSync(join(ROOT, 'client/src/setup.css'), 'utf8');
    const files = [...css.matchAll(/url\('(\/themes\/[^']+)'\)/g)].map((match) => match[1]!);
    expect(files.length).toBeGreaterThan(15);
    for (const file of files) expect(existsSync(join(ROOT, 'client/public', file)), file).toBe(true);
    for (const theme of DRESSED_THEMES) {
      for (const file of readdirSync(join(ROOT, 'client/public/themes', theme))) {
        const svg = readFileSync(join(ROOT, 'client/public/themes', theme, file), 'utf8');
        expect(svg.startsWith('<svg'), `${theme}/${file}`).toBe(true);
        expect(svg).not.toMatch(/<script|href=|https?:\/\/(?!www\.w3\.org\/2000\/svg)/);
      }
    }
  });
});

describe('icons, the kit and the stand-ins', () => {
  test('a theme redraws only the old metaphors, and everything else is the house icon', () => {
    for (const theme of DRESSED_THEMES) {
      const redrawn = Object.keys(THEME_ICON_PATHS[theme] ?? {});
      expect(redrawn.length, theme).toBeGreaterThan(0);
      for (const name of redrawn) expect(['home', 'broom', 'letter', 'orb', 'basin', 'map']).toContain(name);
      expect(renderToStaticMarkup(<svg>{themedPaths('cal', theme)}</svg>)).toBe(renderToStaticMarkup(<svg>{themedPaths('cal', 'base')}</svg>));
    }
    expect(renderToStaticMarkup(<svg>{themedPaths('home', 'galaxy')}</svg>)).not.toBe(renderToStaticMarkup(<svg>{themedPaths('home', 'base')}</svg>));
  });

  test('each theme repaints the kit by swapping colours one for one, and leaves the drawing alone', () => {
    expect(KIT_THEMES).toEqual([...DRESSED_THEMES]);
    const svg = '<svg><path d="M1 1" fill="#2A1420" stroke="#e4b445"/><path fill="#b8352c"/></svg>';
    const painted = repaintKit(svg, 'backyard');
    expect(painted).toBe('<svg><path d="M1 1" fill="#2a3557" stroke="#f0a35e"/><path fill="#b8352c"/></svg>');
    expect(themeKitRoot('galaxy')).toBe('/themes/galaxy/kit');
    expect(themeKitRoot('base')).toBeNull();
    expect(kitPicture('mark', 'dinner', 'card', undefined, 'base')?.src).toBe('/wall/kit/mark/dinner.svg');
    expect(kitPicture('mark', 'dinner', 'card', undefined, 'galaxy')?.src).toBe('/themes/galaxy/kit/mark/dinner.svg');
    expect(kitPicture('root', 'koin', 'ground', undefined, 'backyard')?.src).toBe('/themes/backyard/kit/koin.ground.svg');
  });

  test('the build writes each theme a copy of the whole kit', () => {
    const config = readFileSync(join(ROOT, 'vite.config.ts'), 'utf8');
    expect(config).toContain('repaintKit(svg, theme)');
    expect(config).toContain('themes/${theme}/kit/${rel}');
  });

  test('the demo house shows each theme its own stand-in faces and photos', () => {
    expect(demoFacePath('maya')).toEndWith('client/public/demo/face-maya.jpg');
    expect(demoPhotoPath('demo-photo-2')).toEndWith('client/public/demo/photo-2.jpg');
    for (const theme of DRESSED_THEMES) {
      process.env.BURROW_THEME = theme;
      expect(demoFacePath('leo')).toEndWith(`client/public/demo/${theme}/face-leo.jpg`);
      expect(demoPhotoPath('demo-photo-3')).toEndWith(`client/public/demo/${theme}/photo-3.jpg`);
    }
  });
});

describe('the desk', () => {
  test('the picker shows one tile per theme, each in its own tokens, and says which is in use', () => {
    const def = SETTING_BY_KEY.get('BURROW_THEME')!;
    const setting = {
      key: def.key, group: def.group, label: def.label, help: def.help, kind: 'theme' as const, secret: false, applies: 'live' as const, env_only: false,
      choices: def.choices, source: 'desk' as const, value: 'galaxy', desk: null, env: null, fallback: 'Everyday', restart_pending: false,
    };
    const html = renderToStaticMarkup(<ThemeField setting={setting} value="backyard" saved="galaxy" onType={() => {}} onReset={() => {}} busy={false} />);
    for (const theme of HOUSE_THEME_IDS) expect(html).toContain(`data-theme-preview="${theme}"`);
    expect(html.match(/role="radio"/g)?.length).toBe(HOUSE_THEME_IDS.length);
    expect(html).toContain('aria-checked="true"');
    expect(html).toContain('Chosen · save to use it');
    const inUse = renderToStaticMarkup(<ThemeField setting={setting} value="galaxy" saved="galaxy" onType={() => {}} onReset={() => {}} busy={false} />);
    expect(inUse).toContain('In use');
  });
});

describe('your own picture', () => {
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 0x1f, 0x15, 0xc4, 0x89]);
  const ID = new Bun.CryptoHasher('sha256').update(PNG).digest('hex');

  function upload(app: App, cookie: string, theme: string, bytes: Uint8Array, name = 'ours.png'): Promise<Response> {
    const form = new FormData();
    form.append('file', new File([bytes as Uint8Array<ArrayBuffer>], name, { type: 'image/png' }));
    return app.fetch(new Request(`http://burrow.local/api/admin/theme-picture/${theme}`, {
      method: 'POST', headers: { origin: 'http://burrow.local', host: 'burrow.local', cookie }, body: form,
    }), '127.0.0.1');
  }

  test('the setting holds one picture per theme, by its sha256, in the themes\' order', () => {
    const def = SETTING_BY_KEY.get('BURROW_THEME_PICTURES')!;
    expect(def.group).toBe('look');
    expect(def.applies).toBe('live');
    const a = 'a'.repeat(64);
    const b = 'b'.repeat(64);
    expect(normalizeSetting(def, `galaxy=${a}, Backyard=${b}`)).toBe(`backyard=${b},galaxy=${a}`);
    expect(normalizePictures('', def)).toBe('');
    expect(() => normalizeSetting(def, `mars=${a}`)).toThrow();
    expect(() => normalizeSetting(def, 'galaxy=../../etc/passwd')).toThrow();
    expect(() => normalizeSetting(def, `galaxy=${a},galaxy=${b}`)).toThrow();
    expect([...themePictures(`galaxy=${a},nonsense,base=${b}`)]).toEqual([['galaxy', a], ['base', b]]);
    expect(ownPictures(`galaxy=${a},bad=1`).get('galaxy')).toBe(a);
  });

  test('a Keeper uploads a picture for a theme, the family is sent it, the export keeps it, and it can be put back', async () => {
    const { app, alex } = house();
    const refused = await upload(app, alex, 'backyard', new TextEncoder().encode('#!/bin/sh\necho hi'), 'sneaky.png');
    expect(refused.status).toBe(400);
    expect((await upload(app, alex, 'mars', PNG)).status).toBe(404);

    const saved = await upload(app, alex, 'backyard', PNG);
    expect(saved.status).toBe(200);
    expect(process.env.BURROW_THEME_PICTURES).toBe(`backyard=${ID}`);
    expect(themePicture('backyard')).toBe(ID);
    expect(referencedMedia(app.db)).toContain(ID);
    expect(app.db.query("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'admin.theme-picture.set'").get()).toEqual({ n: 1 });

    process.env.BURROW_THEME = 'backyard';
    const session = await (await call(app, alex, '/api/session')).json() as { theme_picture: string | null };
    expect(session.theme_picture).toBe(ID);
    const served = await call(app, alex, `/api/media/${ID}`);
    expect(served.status).toBe(200);
    expect(served.headers.get('content-type')).toBe('image/png');
    process.env.BURROW_THEME = 'galaxy';
    expect((await (await call(app, alex, '/api/session')).json() as { theme_picture?: string }).theme_picture).toBeUndefined();

    const back = await call(app, alex, '/api/admin/theme-picture/backyard', 'DELETE');
    expect(back.status).toBe(200);
    expect(themePicture('backyard')).toBeNull();
    expect(referencedMedia(app.db)).not.toContain(ID);
    expect((await call(app, alex, '/api/admin/theme-picture/backyard', 'DELETE')).status).toBe(404);
  });

  test('the desk shows each theme with its picture and a way to choose one', () => {
    const def = SETTING_BY_KEY.get('BURROW_THEME_PICTURES')!;
    const setting = {
      key: def.key, group: def.group, label: def.label, help: def.help, kind: 'pictures' as const, secret: false, applies: 'live' as const, env_only: false,
      source: 'desk' as const, value: `galaxy=${ID}`, desk: null, env: null, fallback: def.fallback ?? null, restart_pending: false,
    };
    const html = renderToStaticMarkup(<ThemePicturesField setting={setting} onData={() => {}} />);
    expect(html.match(/type="file"/g)?.length).toBe(HOUSE_THEME_IDS.length);
    expect(html).toContain(`src="/api/media/${ID}"`);
    expect(html).toContain('Put the theme&#x27;s back');
  });
});

describe('Pat and the Map\'s trail', () => {
  test('Pat wears a mark in every house theme and none in Everyday', () => {
    expect(patGlyphFor('base')).toBeNull();
    for (const theme of DRESSED_THEMES) expect(renderToStaticMarkup(<svg>{patGlyphFor(theme)}</svg>).length, theme).toBeGreaterThan(60);
    const tokens = tokensCss();
    for (const theme of DRESSED_THEMES) {
      const own = themeTokens(theme, tokens);
      for (const name of ['--pat-orb-1', '--pat-orb-2', '--pat-orb-3', '--pat-orb-4', '--pat-glyph-ink', '--pat-glyph-fill']) expect(own.has(name), `${theme} ${name}`).toBe(true);
    }
  });

  test('each theme walks its own step, drawn in the footprint\'s box', () => {
    expect(stepParts('base')).toEqual([{ d: PRINT_PATH }]);
    expect(stepParts('great-hall')).toEqual([{ d: PRINT_PATH }]);
    const seen = new Set<string>();
    for (const theme of ['winter-wood', 'backyard', 'galaxy', 'banana-lab']) {
      const parts = stepParts(theme);
      const key = parts.map((part) => part.d).join('|');
      expect(seen.has(key), theme).toBe(false);
      seen.add(key);
      for (const part of parts) {
        const numbers = [...part.d.matchAll(/-?\d*\.?\d+/g)].map((match) => Number(match[0]));
        expect(numbers.length).toBeGreaterThan(4);
      }
    }
    expect(stepParts('mars')).toEqual([{ d: PRINT_PATH }]);
  });
});
