/**
 * THE WALL KIT IN EACH HOUSE THEME.
 *
 * The kit's pictures (client/public/wall/kit: the coin, the task pictures, the
 * prizes, the weather marks, dinner, the note, the countdown, the timer) are
 * painted in one palette of 22 colours. A house theme repaints them in its own
 * by swapping those colours one for one: the build (vite.config.ts) writes each
 * theme's copy to themes/<id>/kit/, and the client asks for that copy while the
 * theme is on screen (client/src/wall/kit/kit.ts). The drawings never change;
 * only their colours do.
 *
 * The kit's colours by role: the outline, the cream paper, four golds, four
 * teals, two plums. Reds and browns (an apple, a cherry, wood) keep their own.
 */
import type { HouseThemeId } from './house-themes.ts';

/** The kit's own colours, by role. */
const KIT = {
  outline: '#2a1420',
  outlineDeep: '#41183a',
  paper: '#fff8ea',
  paper2: '#f8e9c9',
  gold: '#e4b445',
  goldLight: '#f6db8e',
  goldDeep: '#b8862a',
  goldPale: '#f0d595',
  teal: '#17605c',
  tealLight: '#4fa79b',
  tealDeep: '#0f3f3d',
  teal2: '#164c49',
  plum: '#5e2750',
  plumLight: '#8a4c7a',
} as const;

type Role = keyof typeof KIT;

const THEMES: Readonly<Record<Exclude<HouseThemeId, 'base'>, Readonly<Record<Role, string>>>> = {
  'great-hall': {
    outline: '#2a0d10', outlineDeep: '#3a1016',
    paper: '#fbf1da', paper2: '#efdfbc',
    gold: '#e0b043', goldLight: '#f6dc92', goldDeep: '#b5862a', goldPale: '#f0d595',
    teal: '#7a1d26', tealLight: '#b5525a', tealDeep: '#4a0e15', teal2: '#5f141c',
    plum: '#2d4a36', plumLight: '#5f8a6a',
  },
  'winter-wood': {
    outline: '#15212c', outlineDeep: '#1e3044',
    paper: '#ffffff', paper2: '#e9eee9',
    gold: '#e2b650', goldLight: '#f5dc9a', goldDeep: '#b08a2e', goldPale: '#f0d9a0',
    teal: '#285a45', tealLight: '#6aa38a', tealDeep: '#183b2c', teal2: '#21503d',
    plum: '#7d2230', plumLight: '#a8505c',
  },
  backyard: {
    outline: '#2a3557', outlineDeep: '#2a3557',
    paper: '#ffffff', paper2: '#eaf4fd',
    gold: '#f0a35e', goldLight: '#ffd9ae', goldDeep: '#c4762e', goldPale: '#ffc98c',
    teal: '#3d7cc0', tealLight: '#8fc3ea', tealDeep: '#2a5ca8', teal2: '#3570b4',
    plum: '#7f6fc9', plumLight: '#b9b0e6',
  },
  galaxy: {
    outline: '#10141f', outlineDeep: '#1b2440',
    paper: '#eef1f6', paper2: '#dfe5ee',
    gold: '#ffd23f', goldLight: '#fff0a6', goldDeep: '#c9a227', goldPale: '#ffe680',
    teal: '#1f56c0', tealLight: '#6d9cf0', tealDeep: '#0f2f73', teal2: '#1a4597',
    plum: '#5a3fa0', plumLight: '#8c74d6',
  },
  'banana-lab': {
    outline: '#16223a', outlineDeep: '#1b3664',
    paper: '#fffbe6', paper2: '#fff2c4',
    gold: '#ffd51e', goldLight: '#fff1a0', goldDeep: '#d9a900', goldPale: '#ffe45c',
    teal: '#2a5ba8', tealLight: '#6f97d6', tealDeep: '#173a70', teal2: '#234f94',
    plum: '#4e5866', plumLight: '#8a94a3',
  },
};

/** The themes that repaint the kit. */
export const KIT_THEMES = Object.keys(THEMES) as Exclude<HouseThemeId, 'base'>[];

/** Where a theme's copy of the kit is served from. */
export function themeKitRoot(theme: string): string | null {
  return (KIT_THEMES as readonly string[]).includes(theme) ? `/themes/${theme}/kit` : null;
}

/** One kit SVG repainted in `theme`'s colours: every kit colour swapped for its role's, case-insensitively. */
export function repaintKit(svg: string, theme: Exclude<HouseThemeId, 'base'>): string {
  const palette = THEMES[theme];
  const swap = new Map<string, string>((Object.keys(KIT) as Role[]).map((role) => [KIT[role].toLowerCase(), palette[role]]));
  return svg.replace(/#[0-9a-fA-F]{6}\b/g, (hex) => swap.get(hex.toLowerCase()) ?? hex);
}
