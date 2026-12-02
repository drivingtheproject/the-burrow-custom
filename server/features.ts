/**
 * Features on and off (Setup, M6).
 *
 * `BURROW_FEATURES_OFF` names the modules the house has turned off, as a
 * comma list of module ids (`music,pensieve`). The Keeper's Desk writes it
 * like any other setting (`server/settings/registry.ts`), so it is laid over
 * `process.env` and read here at the moment of each request: turning a
 * feature off or on takes effect on the next read, without a restart.
 *
 * Off means the family cannot see or reach it: no menu entry, no home card, no
 * kitchen wall block, and its portal and wall routes answer 404 exactly as if
 * the module were not installed. It does NOT mean gone. Its tables, its
 * migrations and its rows stay; the export still writes it and a restore still
 * reads it; the media gates still guard its files; and turning it back on
 * finds everything where it was left.
 *
 * Background work: a lane that talks to the outside world (the calendar's
 * Google sync, Pensieve's photo sync) skips its ticks while its module is off.
 * Work that keeps the data sound (the Remembrall's freezes, the Zone Mode
 * clock that ends a running zone) runs whatever the switch says.
 *
 * This file reads the environment and nothing else, so a module's own lane
 * can ask it without importing the registry.
 */

export const FEATURES_OFF_KEY = 'BURROW_FEATURES_OFF';

/** A module id as the registry writes them. */
export const FEATURE_ID = /^[a-z][a-z0-9_-]{0,39}$/;

/** The ids in a stored or environment value, lower-cased, without blanks or repeats. Anything malformed is ignored. */
export function parseFeatureList(raw: string | undefined): string[] {
  if (!raw) return [];
  const ids = raw
    .split(/[\s,]+/)
    .map((id) => id.trim().toLowerCase())
    .filter((id) => FEATURE_ID.test(id));
  return [...new Set(ids)];
}

/** The modules turned off right now. */
export function featuresOff(): ReadonlySet<string> {
  return new Set(parseFeatureList(process.env[FEATURES_OFF_KEY]));
}

/** Is this module on right now? Every module is on until the house turns it off. */
export function featureOn(id: string): boolean {
  return !featuresOff().has(id);
}

/** The modules of `mods` that are on right now, in registry order. */
export function liveOnly<T extends { id: string }>(mods: readonly T[]): T[] {
  const off = featuresOff();
  return off.size === 0 ? [...mods] : mods.filter((m) => !off.has(m.id));
}
