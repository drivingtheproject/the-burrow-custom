/**
 * The house theme the Keeper chose at the desk (`BURROW_THEME`, Setup → Theme).
 * Read at the moment it is needed, so a saved theme is live on the next request.
 */
import { DEFAULT_HOUSE_THEME, isHouseTheme, type HouseThemeId } from '../shared/house-themes.ts';

export function houseTheme(): HouseThemeId {
  const raw = (process.env.BURROW_THEME ?? '').trim().toLowerCase();
  return isHouseTheme(raw) ? raw : DEFAULT_HOUSE_THEME;
}

/** The house's own picture for each theme that has one (`BURROW_THEME_PICTURES`), by theme: a media id. */
export function themePictures(raw = process.env.BURROW_THEME_PICTURES ?? ''): Map<HouseThemeId, string> {
  const pictures = new Map<HouseThemeId, string>();
  for (const item of raw.split(/[\s,]+/)) {
    const [theme, id] = item.split('=');
    if (isHouseTheme(theme) && id && /^[0-9a-f]{64}$/.test(id)) pictures.set(theme, id);
  }
  return pictures;
}

/** The house's own picture for `theme`, when it has one. */
export function themePicture(theme: string): string | null {
  return isHouseTheme(theme) ? themePictures().get(theme) ?? null : null;
}
