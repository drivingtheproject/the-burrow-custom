/**
 * THE HOUSE THEMES (Keeper's Desk · Setup → Theme).
 *
 * One theme for the whole house, chosen at the desk (`BURROW_THEME`). Each is a
 * `[data-theme]` block in design/tokens.css (colours, fonts, box shapes) plus
 * its ornament in client/src/themes.css (pattern, picture, wall ground) and its
 * icons in client/src/icons.tsx. A season a module answers (Christmas,
 * Halloween) still wins over the house theme while it lasts.
 *
 * The art is the Burrow's own, drawn for each theme: no characters, logos or
 * lettering from any film, book or show.
 */

export const HOUSE_THEMES = [
  {
    id: 'base',
    name: 'Everyday',
    note: 'Teal, cream and gold: the house as it ships',
    fonts: 'Iowan Old Style',
  },
  {
    id: 'great-hall',
    name: 'Great Hall',
    note: 'Scarlet and gold, candlelight and parchment',
    fonts: 'Cinzel · EB Garamond',
  },
  {
    id: 'winter-wood',
    name: 'Winter Wood',
    note: 'A snowy wood at night under a lamppost',
    fonts: 'Alegreya SC · Alegreya',
  },
  {
    id: 'backyard',
    name: 'Backyard',
    note: 'Pastel sky, sunny grass and warm orange: playtime in the garden',
    fonts: 'Fredoka',
  },
  {
    id: 'galaxy',
    name: 'Galaxy',
    note: 'Deep space, starlight and bright signal yellow',
    fonts: 'Oxanium · Titillium Web',
  },
  {
    id: 'banana-lab',
    name: 'Banana Lab',
    note: 'Banana yellow, denim blue and busy little gadgets',
    fonts: 'Baloo 2',
  },
] as const satisfies readonly { id: string; name: string; note: string; fonts: string }[];

export type HouseTheme = (typeof HOUSE_THEMES)[number];
export type HouseThemeId = HouseTheme['id'];

export const HOUSE_THEME_IDS: readonly HouseThemeId[] = HOUSE_THEMES.map((theme) => theme.id);

/** The theme a house wears when nothing is chosen. */
export const DEFAULT_HOUSE_THEME: HouseThemeId = 'base';

export function isHouseTheme(raw: unknown): raw is HouseThemeId {
  return typeof raw === 'string' && (HOUSE_THEME_IDS as readonly string[]).includes(raw);
}

/** The themes that bring their own ornament, icons and pictures (every one but Everyday). */
export const DRESSED_THEMES = HOUSE_THEME_IDS.filter((id) => id !== 'base');

/** A theme's name for people, or Everyday's for anything unknown. */
export function houseThemeName(id: string): string {
  return HOUSE_THEMES.find((theme) => theme.id === id)?.name ?? HOUSE_THEMES[0].name;
}
