/**
 * The desk's values laid over `process.env` (Keeper's Desk · Setup, M1).
 *
 * Every integration in The Burrow reads its configuration from `process.env`,
 * almost always at the moment it needs it. So rather than teach forty call
 * sites a new reader, the desk's values are written into `process.env` under
 * the same names: at boot before the app loads (`boot.ts`), and again after
 * every save. The environment's own value is remembered, so putting a setting
 * back restores exactly what `.env` said.
 *
 * The state lives on `globalThis` so `bun --hot` reloading this file does not
 * forget which values were the environment's.
 */
import { envNames, SETTINGS, writableSettings, type SettingDef } from './registry.ts';

type OverlayState = {
  /** The environment's own value for every name the overlay has covered. */
  baseline: Map<string, string | undefined>;
  /** Each setting's effective value when the background lanes started (or when first asked). */
  boot: Map<string, string | undefined> | null;
};

const STATE: OverlayState = ((globalThis as { __burrowSettingsOverlay?: OverlayState }).__burrowSettingsOverlay ??= {
  baseline: new Map(),
  boot: null,
});

function setEnv(name: string, value: string): void {
  if (!STATE.baseline.has(name)) STATE.baseline.set(name, process.env[name]);
  process.env[name] = value;
}

function restoreEnv(name: string): void {
  if (!STATE.baseline.has(name)) return;
  const original = STATE.baseline.get(name);
  if (original === undefined) delete process.env[name];
  else process.env[name] = original;
  STATE.baseline.delete(name);
}

/** What the environment itself says for `name`, whether or not the desk covers it. */
export function environmentValue(name: string): string | undefined {
  return STATE.baseline.has(name) ? STATE.baseline.get(name) : process.env[name];
}

/** The environment's value for a setting, through its older aliases the way the code reads them. */
export function environmentSetting(def: SettingDef): string | undefined {
  for (const name of envNames(def)) {
    const value = environmentValue(name);
    if (value !== undefined && value !== '') return value;
  }
  return environmentValue(def.key);
}

/** The value the app reads right now. */
export function effectiveValue(def: SettingDef): string | undefined {
  for (const name of envNames(def)) {
    const value = process.env[name];
    if (value !== undefined && value !== '') return value;
  }
  return process.env[def.key];
}

/**
 * Make `process.env` say what the desk says: each stored value covers its name
 * (and its aliases); a setting with no stored value gets the environment's
 * back. Returns the settings whose effective value changed.
 */
export function applyOverlay(values: ReadonlyMap<string, string>): SettingDef[] {
  const before = new Map(SETTINGS.map((def) => [def.key, effectiveValue(def)]));
  for (const def of writableSettings()) {
    const value = values.get(def.key);
    for (const name of envNames(def)) {
      if (value === undefined) restoreEnv(name);
      else setEnv(name, value);
    }
  }
  return SETTINGS.filter((def) => effectiveValue(def) !== before.get(def.key));
}

/** Remember what every setting was when the lanes started. Later calls keep the first answer. */
export function markBoot(): void {
  if (STATE.boot) return;
  STATE.boot = new Map(SETTINGS.map((def) => [def.key, effectiveValue(def)]));
}

/** A `restart` setting whose value has changed since the lanes started. */
export function restartPending(def: SettingDef): boolean {
  if (def.applies !== 'restart') return false;
  markBoot();
  return effectiveValue(def) !== STATE.boot!.get(def.key);
}

/** Tests only: give every covered name back to the environment and forget the boot snapshot. */
export function resetOverlayForTests(): void {
  for (const name of [...STATE.baseline.keys()]) restoreEnv(name);
  STATE.boot = null;
}
