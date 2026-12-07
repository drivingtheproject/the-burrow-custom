/**
 * THE HOUSE THEMES' ICONS (shared/house-themes.ts).
 *
 * A theme redraws only the icons that carry the old wizarding metaphors (the
 * broom, the orb, the basin), plus Today's house, the letter and the map, and
 * keeps the meaning: a ball for Tasks in the garden, a rocket in space. Each is
 * a 24 px line glyph stroked in currentColor like client/src/icons.tsx, so it
 * takes whichever ink scale is around it. Backyard's are drawn in colour too:
 * a navy outline (currentColor) over pastel fills from its --ico-* tokens.
 *
 * The drawings are the Burrow's own; none is taken from a film, book or show.
 */
import type { ReactNode } from 'react';
import type { HouseThemeId } from '../../shared/house-themes.ts';

type Redrawn = 'home' | 'broom' | 'letter' | 'orb' | 'basin' | 'map';

export const THEME_ICON_PATHS: Readonly<Partial<Record<HouseThemeId, Partial<Record<Redrawn, ReactNode>>>>> = {
  'great-hall': {
    // castle
    home: <><path d="M3 21h18" /><path d="M4.5 21V10H7V7.5h1.5V10h2V5.5L12 3l1.5 2.5V10h2V7.5H17V10h2.5v11" /><path d="M10 21v-3.5a2 2 0 0 1 4 0V21" /></>,
    // owl
    letter: <><path d="M6 4.5l2.6 2h6.8L18 4.5V14a6 6 0 0 1-12 0z" /><circle cx="9.5" cy="10.5" r="1.8" /><circle cx="14.5" cy="10.5" r="1.8" /><path d="M11.2 13.4l.8 1.2.8-1.2" /><path d="M9.5 21l1-2.2M14.5 21l-1-2.2" /></>,
  },
  'winter-wood': {
    // lamppost
    home: <><path d="M12 9.5V20.5" /><path d="M9 20.5h6" /><path d="M8.5 4.5h7l-1.3 5H9.8z" /><path d="M12 2.5v2" /><path d="M10 14h4" /><path d="M5.5 6.5l-1.5-1M18.5 6.5l1.5-1" /></>,
    // snowflake
    orb: <><path d="M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9" /><path d="M9.8 4.6L12 6.2l2.2-1.6M9.8 19.4l2.2-1.6 2.2 1.6" /></>,
    // compass
    map: <><circle cx="12" cy="12" r="9" /><path d="M15.5 8.5l-2 5-5 2 2-5z" /><path d="M12 3v1.5M12 19.5V21M3 12h1.5M19.5 12H21" /></>,
    // scroll
    letter: <><path d="M6 5a2 2 0 0 1 2-2h11a2 2 0 0 1 0 4h-2v12a2 2 0 0 1-2 2H5a2 2 0 0 1 0-4h1z" /><path d="M9.5 10H14M9.5 13H14" /></>,
  },
  'backyard': {
    // stilthouse
    home: <><path style={{ fill: 'var(--ico-roof)' }} d="M3.5 12.5L12 6l8.5 6.5z" /><path style={{ fill: 'var(--ico-cream)' }} d="M6 12.4h12v4.1H6z" /><path d="M3.5 12.5L12 6l8.5 6.5" /><path d="M6 11.2v5.3h12v-5.3" /><path d="M7 16.5V21M12 16.5V21M17 16.5V21" /><path style={{ fill: 'var(--ico-sky)' }} d="M10.5 16.5v-3.2h3v3.2z" /></>,
    // ball
    broom: <><circle style={{ fill: 'var(--ico-orange)' }} cx="12" cy="12" r="8.5" /><path style={{ fill: 'var(--ico-sky)' }} d="M12 3.5c-3.2 3-3.2 14 0 17 4.7 0 8.5-3.8 8.5-8.5S16.7 3.5 12 3.5z" /><circle cx="12" cy="12" r="8.5" /><path d="M12 3.5c-3.2 3-3.2 14 0 17M3.6 10.2h16.8" /></>,
    // letterbox
    letter: <><path style={{ fill: 'var(--ico-sky)' }} d="M4 10a4 4 0 0 1 4-4h8.5a3.5 3.5 0 0 1 3.5 3.5V15H4z" /><path d="M4 10a4 4 0 0 1 4-4h8.5a3.5 3.5 0 0 1 3.5 3.5V15H4z" /><path d="M8 6a4 4 0 0 1 4 4v5" /><path d="M12 15v6M9 21h6" /><path style={{ fill: 'var(--ico-orange)' }} d="M16 6V3h3v2h-3" /></>,
    // kite
    orb: <><path style={{ fill: 'var(--ico-orange)' }} d="M13 3l6.5 6.5L13 16l-6.5-6.5z" /><path style={{ fill: 'var(--ico-sky)' }} d="M13 3v6.5h6.5zM13 16V9.5H6.5z" /><path d="M13 3l6.5 6.5L13 16l-6.5-6.5z" /><path d="M13 3v13M6.5 9.5h13" /><path d="M13 16c-.6 2-2.6 1.6-3.4 3.4-.5 1-1.5 1.4-2.6 1.1" /></>,
    // camera
    basin: <><path style={{ fill: 'var(--ico-sky)' }} d="M4 8h3l1.5-2h7L17 8h3v11H4z" /><path d="M4 8h3l1.5-2h7L17 8h3v11H4z" /><circle style={{ fill: 'var(--ico-cream)' }} cx="12" cy="13" r="3.5" /></>,
  },
  'galaxy': {
    // planet
    home: <><circle cx="12" cy="12" r="5.5" /><path d="M6.4 14.2C3.6 16.3 2.6 18 3.3 18.8c1.3 1.4 6.8-.8 11.6-4.6 4.7-3.8 7.1-7.6 5.8-8.9-.7-.7-2.4-.3-4.6 1" /></>,
    // rocket
    broom: <><path d="M12 2.5c3 2.5 4.2 6 4 10l-1.8 3h-4.4L8 12.5c-.2-4 1-7.5 4-10z" /><circle cx="12" cy="9" r="1.6" /><path d="M8.2 12.5L5.5 15v3l3.3-2.5M15.8 12.5l2.7 2.5v3l-3.3-2.5" /><path d="M10.6 18.5l1.4 3 1.4-3" /></>,
    // satellite
    letter: <><path d="M12 8.6l3.4 3.4-3.4 3.4L8.6 12z" /><path d="M8.6 12L4.4 7.8l2.4-2.4L11 9.6M15.4 12l4.2 4.2-2.4 2.4L13 14.4" /><path d="M15 4.2a5 5 0 0 1 4.8 4.8M15 6.8a2.4 2.4 0 0 1 2.2 2.2" /></>,
    // comet
    orb: <><circle cx="16" cy="8" r="3.2" /><path d="M13.7 10.3L4 20M13 8.3L6.5 11.5M15.7 11.2L12.5 17.5" /></>,
    // telescope
    basin: <><path d="M3.5 12l12.5-6.2 2 4.2-12.5 6.2z" /><path d="M16 5.8l2.6-1.2 2 4.2-2.6 1.2" /><path d="M11 13.6L8.2 21M12.4 13l3.3 8" /></>,
    // stars
    map: <><circle cx="5" cy="17" r="1.4" /><circle cx="10" cy="9" r="1.4" /><circle cx="15" cy="13" r="1.4" /><circle cx="19" cy="5" r="1.4" /><path d="M5.8 15.8l3.4-5.6M11.1 9.9l2.8 2.2M15.7 11.8l2.6-5.6" /></>,
  },
  'banana-lab': {
    // banana
    home: <><path d="M5.5 6c-1.2 7.2 3.4 13.2 13.2 12.7 1.1-.1 1.4-1.3.6-1.8C12 14 8.6 10.4 8 5.6" /><path d="M5.5 6L5 3.4l2.6.6.4 1.6" /></>,
    // wrench
    broom: <><path d="M14.6 3.4a5 5 0 0 0-5.3 6.5L3.6 15.6 5 19l3.4 1.4 5.7-5.7a5 5 0 0 0 6.5-5.3l-3 3-3-.6-.6-3z" /></>,
    // plane
    letter: <><path d="M21 3L3 10.5l7 2.5 2.5 7z" /><path d="M21 3L10 13" /></>,
    // bulb
    orb: <><path d="M9 17.5h6M10 20.5h4" /><path d="M8.6 14.6C7 13.4 6 11.6 6 9.5a6 6 0 0 1 12 0c0 2.1-1 3.9-2.6 5.1v1.4H8.6z" /></>,
    // camera
    basin: <><path d="M4 8h3l1.5-2h7L17 8h3v11H4z" /><circle cx="12" cy="13" r="3.5" /></>,
    // floorplan
    map: <><rect x="3" y="4" width="18" height="16" rx="1" /><path d="M3 10h7v10M10 14.5h4M17 14.5h4M14 4v6" /></>,
  },
};

/** The emblem beside the house name in each theme (drawn by CSS from client/public/themes/<id>/emblem.svg). */
export const THEME_EMBLEMS: Readonly<Partial<Record<HouseThemeId, string>>> = {
  'great-hall': 'castle',
  'winter-wood': 'lamppost',
  backyard: 'paw',
  galaxy: 'planet',
  'banana-lab': 'banana',
};
