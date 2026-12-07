/**
 * The house theme the Keeper chose at the desk (`BURROW_THEME`, Setup → Theme).
 * Read at the moment it is needed, so a saved theme is live on the next request.
 */
import { DEFAULT_HOUSE_THEME, isHouseTheme, type HouseThemeId } from '../shared/house-themes.ts';

export function houseTheme(): HouseThemeId {
  const raw = (process.env.BURROW_THEME ?? '').trim().toLowerCase();
  return isHouseTheme(raw) ? raw : DEFAULT_HOUSE_THEME;
}
