/**
 * The theme on screen: the `data-theme` word on <html>.
 *
 * The server stamps it into every served page, and the session (App.tsx) or
 * the wall's panel read (WallPage.tsx) repaints it through `paintTheme`. The
 * few things CSS cannot change on its own (a theme's icons, its pictures) read
 * it with `useTheme`, which follows every repaint. Nothing a device stores
 * decides it.
 */
import { useSyncExternalStore } from 'react';
import { isHouseTheme, type HouseThemeId } from '../../shared/house-themes.ts';

const listeners = new Set<() => void>();

function read(): string {
  if (typeof document === 'undefined') return 'base';
  return document.documentElement?.dataset?.theme ?? 'base';
}

/** Put `theme` on the document and tell everything that draws by it. */
export function paintTheme(theme: string): void {
  if (typeof document === 'undefined' || !document.documentElement?.dataset) return;
  if (document.documentElement.dataset.theme === theme) return;
  document.documentElement.dataset.theme = theme;
  for (const listener of [...listeners]) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** The `data-theme` word now on screen. */
export function useTheme(): string {
  return useSyncExternalStore(subscribe, read, () => 'base');
}

/** The house theme now on screen, or Everyday while a season's own look is showing. */
export function useHouseTheme(): HouseThemeId {
  const theme = useTheme();
  return isHouseTheme(theme) ? theme : 'base';
}

/** The same, read once (for code that is not a component). */
export function currentHouseTheme(): HouseThemeId {
  const theme = read();
  return isHouseTheme(theme) ? theme : 'base';
}

/**
 * The house's own picture for the theme on screen (Setup → Theme), or null for
 * the theme's own. It is family media, so it is drawn from /api/media/<id>;
 * themes.css draws it beside the greeting in place of the theme's picture.
 */
export function paintOwnPicture(id: string | null | undefined): void {
  if (typeof document === 'undefined' || !document.documentElement?.style) return;
  const root = document.documentElement;
  if (id && /^[0-9a-f]{64}$/.test(id)) {
    root.style.setProperty('--own-picture', `url('/api/media/${id}')`);
    root.dataset.ownPicture = '';
  } else {
    root.style.removeProperty('--own-picture');
    delete root.dataset.ownPicture;
  }
}
