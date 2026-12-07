/**
 * The Keeper's Desk · Setup: the settings routes (M1).
 *
 *   GET  /api/admin/settings              every setting, its value and where it comes from
 *   PATCH /api/admin/settings              { values: { KEY: "value", … } } — all or nothing
 *   POST /api/admin/settings/:key/reset    forget the desk's value; the environment applies again
 *
 *   POST /api/admin/restart               leave, so the supervisor starts a fresh process (M2)
 *
 * `app.ts` has already passed the one grown-up gate. Secrets are write-only:
 * no answer, audit row or export ever carries one; the page sees whether it is
 * set, where from, and its last four characters when it is long enough.
 */
import type { DB } from './db.ts';
import { isFamilyMember, listUsers, type Actor } from './auth.ts';
import { actorRef } from './actor.ts';
import { audit } from './audit.ts';
import { resetSharedHomeAssistant } from './ha.ts';
import { runningLanes } from './modules/index.ts';
import { startPensieve, stopPensieve } from './modules/pensieve/sync.ts';
import { badRequest, conflict, matchPath, notFound } from './lib/http.ts';
import { inNets } from './lib/nets.ts';
import { now } from './lib/ids.ts';
import { houseTimeZone } from './modules/calendar/time.ts';
import { initialCredentialsPath, readFamilyConfig } from './seed.ts';
import { houseAdminView, type HouseAdminView } from './family/house-admin.ts';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { settingsKeyPath } from './settings/crypto.ts';
import { readRequestBody } from './lib/request-body.ts';
import { classifyMedia, storeMedia } from './media.ts';
import { actorPerson } from './actor.ts';
import { isHouseTheme } from '../shared/house-themes.ts';
import { themePictures } from './house-theme.ts';

/** The most a theme picture may weigh: it is drawn about 400 px wide. */
const THEME_PICTURE_MAX_BYTES = 8 * 1024 * 1024;
import { isSupervised, scheduleRestart } from './settings/restart.ts';
import { applyOverlay, effectiveValue, environmentSetting, restartPending } from './settings/overlay.ts';
import {
  isSecret,
  normalizeSetting,
  SETTING_BY_KEY,
  SETTING_GROUPS,
  SETTINGS,
  secretHint,
  type SettingDef,
  type SettingGroup,
  type SettingKind,
} from './settings/registry.ts';
import { deleteStored, readStored, writeStored, type StoredValue } from './settings/store.ts';
import { MODULES } from './modules/index.ts';
import { parseFeatureList } from './features.ts';
import type { BurrowModule } from './module.ts';

type BodyReader = <T>() => Promise<T>;

export type SettingSource = 'desk' | 'env' | 'default';

export type SettingView = {
  key: string;
  group: SettingDef['group'];
  label: string;
  help: string;
  kind: SettingKind;
  secret: boolean;
  applies: SettingDef['applies'];
  env_only: boolean;
  choices?: SettingDef['choices'];
  domains?: SettingDef['domains'];
  min?: number;
  max?: number;
  placeholder?: string;
  /** Where the value the app reads right now comes from. */
  source: SettingSource;
  /** That value, for anything that is not a secret; a secret is never answered. */
  value: string | null;
  /** The desk's own value, when it has one. */
  desk: null | {
    value?: string;
    hint?: string;
    blank?: true;
    /** A secret this server's settings.key cannot open: it must be entered again. */
    unreadable?: true;
    updated_at: string;
    updated_by: string;
  };
  /** The environment's value (`.env`, Docker, systemd), whether or not the desk covers it. */
  env: null | { value?: string; hint?: string; blank?: true };
  /** What the code falls back to when neither sets it, in words. */
  fallback: string | null;
  restart_pending: boolean;
};

export type SettingsView = {
  groups: readonly SettingGroup[];
  settings: SettingView[];
  /** The `restart` settings changed since the server started, by key. */
  restart_pending: string[];
  /** Where secrets are sealed, so the page can say what to back up. */
  key_file: string | null;
  /** The address this request came from, and whether the wall-writes list admits it. */
  your_address: string;
  inside_wall_nets: boolean;
  /** Whether "Restart now" can work here (Docker, or BURROW_SUPERVISED=1). */
  can_restart: boolean;
  /** When this server process started; a new value means a restart finished. */
  started_at: string;
  /** The seed's file of first passwords is still beside the database (M8). */
  initial_credentials: boolean;
  /** The setup account (simple setup): who it is and whether its password is still `admin123`. */
  house_admin: HouseAdminView | null;
  /** How many of the family live here (not guests, not the house admin): 0 on a brand-new house. */
  family_count: number;
  /** What tools/nas-update.sh last installed (the `.deployed` file built into the image), if it did. */
  build: DeployedBuild | null;
};

export type DeployedBuild = { repo: string; ref: string; commit: string; updated_at: string };

/** The `.deployed` stamp beside package.json, written by tools/nas-update.sh. Anything odd in it is not shown. */
export function readDeployed(file = join(import.meta.dir, '..', '.deployed')): DeployedBuild | null {
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
    const text = (value: unknown, pattern: RegExp) => (typeof value === 'string' && pattern.test(value) ? value : null);
    const repo = text(raw.repo, /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/);
    const ref = text(raw.ref, /^[A-Za-z0-9._/-]{1,200}$/);
    const commit = text(raw.commit, /^[0-9a-f]{7,40}$/);
    const at = text(raw.updated_at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    return repo && ref && commit && at ? { repo, ref, commit, updated_at: at } : null;
  } catch {
    return null;
  }
}

/** Is the seed's file of first passwords still beside the database? */
export function initialCredentialsLeft(db: DB): boolean {
  if (!db.filename || db.filename === ':memory:') return false;
  return existsSync(initialCredentialsPath(db.filename));
}

const STARTED_AT = new Date().toISOString();

/** Words for the defaults the code computes rather than hard-codes. */
function fallbackFor(def: SettingDef): string | null {
  if (def.key === 'BURROW_HOUSE_NAME' || def.key === 'BURROW_DAILY_TITLE' || def.key === 'BURROW_COIN_NAME') {
    try {
      const family = readFamilyConfig();
      const value = def.key === 'BURROW_HOUSE_NAME' ? family.houseName : def.key === 'BURROW_DAILY_TITLE' ? family.dailyTitle : family.coinName;
      return `${value} (from the family file)`;
    } catch {
      return def.placeholder ?? null;
    }
  }
  if (def.key === 'BURROW_TZ' && !effectiveValue(def)) return `${houseTimeZone()} (the server's clock)`;
  return def.fallback ?? null;
}

function envView(def: SettingDef): SettingView['env'] {
  const raw = environmentSetting(def);
  if (raw === undefined) return null;
  if (raw.trim() === '') return { blank: true };
  return isSecret(def) ? { hint: secretHint(raw.trim()) } : { value: raw };
}

function deskView(row: StoredValue | undefined): SettingView['desk'] {
  if (!row) return null;
  const base = { updated_at: row.updated_at, updated_by: row.updated_by };
  if (row.secret) {
    if (row.value === null) return { ...base, unreadable: true };
    return row.value === '' ? { ...base, blank: true } : { ...base, hint: row.hint };
  }
  return row.value === '' ? { ...base, value: '', blank: true } : { ...base, value: row.value! };
}

export function settingsView(db: DB, ip = '127.0.0.1'): SettingsView {
  const stored = readStored(db);
  const settings = SETTINGS.map<SettingView>((def) => {
    const row = stored.get(def.key);
    const usable = row !== undefined && row.value !== null;
    const env = envView(def);
    const source: SettingSource = usable ? 'desk' : env && !env.blank ? 'env' : 'default';
    const current = effectiveValue(def);
    return {
      key: def.key,
      group: def.group,
      label: def.label,
      help: def.help,
      kind: def.kind,
      secret: isSecret(def),
      applies: def.applies,
      env_only: def.envOnly === true,
      ...(def.kind === 'features' ? { choices: featureChoices() } : def.choices ? { choices: def.choices } : {}),
      ...(def.domains ? { domains: def.domains } : {}),
      ...(def.min !== undefined ? { min: def.min } : {}),
      ...(def.max !== undefined ? { max: def.max } : {}),
      ...(def.placeholder ? { placeholder: def.placeholder } : {}),
      source,
      value: isSecret(def) ? null : current === undefined || current === '' ? null : current,
      desk: deskView(row),
      env,
      fallback: fallbackFor(def),
      restart_pending: restartPending(def),
    };
  });
  return {
    groups: SETTING_GROUPS,
    settings,
    restart_pending: settings.filter((setting) => setting.restart_pending).map((setting) => setting.key),
    key_file: settingsKeyPath(db.filename),
    your_address: ip,
    inside_wall_nets: inNets(ip, process.env.BURROW_WALL_NETS),
    can_restart: isSupervised(),
    started_at: STARTED_AT,
    initial_credentials: initialCredentialsLeft(db),
    house_admin: houseAdminView(db),
    family_count: listUsers(db).filter((user) => isFamilyMember(user) && !user.disabled_at).length,
    build: readDeployed(),
  };
}

/** What turning one module off takes away, in the desk's words. */
function featureNote(m: BurrowModule): string {
  const parts = ['its screen', 'its home card'];
  if (m.panel || m.panelApi) parts.push('its part of the kitchen wall');
  return `Off hides ${parts.join(', ').replace(/, ([^,]*)$/, ' and $1')}.`;
}

/** Every registered module, as the Features list shows it. */
export function featureChoices(): { value: string; label: string; href: string; note: string }[] {
  return MODULES.map((m) => ({ value: m.id, label: m.title, href: m.nav.href, note: featureNote(m) }));
}

/** A features value names registered modules only; the desk refuses a name it does not know. */
function checkFeatures(def: SettingDef, value: string): void {
  if (def.kind !== 'features') return;
  const known = new Set(MODULES.map((m) => m.id));
  const unknown = parseFeatureList(value).filter((id) => !known.has(id));
  if (unknown.length > 0) throw badRequest(`${unknown.join(', ')} ${unknown.length === 1 ? 'is' : 'are'} not a feature of this Burrow`);
}

/** The values to lay over the environment: everything stored that this server can read. */
function overlayValues(db: DB): Map<string, string> {
  const values = new Map<string, string>();
  for (const row of readStored(db).values()) if (row.value !== null) values.set(row.key, row.value);
  return values;
}

/**
 * Bring `process.env` in line with the database and rebuild any connection
 * whose settings changed, so the change applies without a restart.
 */
export function applyStoredSettings(db: DB): SettingDef[] {
  const changed = applyOverlay(overlayValues(db));
  const reconnects = new Set(changed.map((def) => def.reconnect).filter((name) => name !== undefined));
  if (reconnects.has('home-assistant')) resetSharedHomeAssistant();
  // The photo lane reads its address once, when it starts: start it again, but
  // only in the server that runs it (a test or a script never started one).
  if (reconnects.has('photos') && runningLanes() === db) {
    stopPensieve(db);
    startPensieve(db);
  }
  return changed;
}

/**
 * Check every value, then write them all in one transaction, one audit row
 * each: one bad field saves nothing. The caller lays them over the
 * environment (`applyStoredSettings`) once it is done writing.
 */
export function saveSettingValues(db: DB, actor: Actor, entries: readonly [string, unknown][], action = 'admin.settings.set'): SettingDef[] {
  if (entries.length > SETTINGS.length) throw badRequest('too many settings at once');
  const planned = planSettingValues(entries);
  const before = readStored(db);
  const at = now();
  const by = actorRef(actor);
  db.transaction(() => {
    for (const { def, value } of planned) {
      writeStored(db, def, value, by, at);
      const previous = before.get(def.key);
      audit(
        db,
        actor,
        action,
        def.key,
        isSecret(def)
          ? { secret: true, replaced: previous !== undefined }
          : { before: previous?.value ?? null, after: value },
      );
    }
  })();
  return planned.map(({ def }) => def);
}

/** Every value checked as a save would check it, before anything is written. */
export function planSettingValues(entries: readonly [string, unknown][]): { def: SettingDef; value: string }[] {
  return entries.map(([key, raw]) => {
    const def = writable(key);
    const value = normalizeSetting(def, raw);
    checkFeatures(def, value);
    return { def, value };
  });
}

function writable(key: string): SettingDef {
  const def = SETTING_BY_KEY.get(key);
  if (!def) throw badRequest(`${key} is not a setting the desk knows`);
  if (def.envOnly) throw badRequest(`${def.label} (${key}) is set in the environment only`);
  return def;
}

export async function handleSettings(
  db: DB,
  actor: Actor,
  req: Request,
  sub: string,
  body: BodyReader,
  ip = '127.0.0.1',
): Promise<unknown> {
  if (sub === '/settings' && req.method === 'GET') {
    return settingsView(db, ip);
  }

  if (sub === '/restart' && req.method === 'POST') {
    if (!isSupervised()) {
      throw conflict('nothing here would start The Burrow again; restart it where it runs (docker compose restart, systemctl restart burrow)');
    }
    audit(db, actor, 'admin.restart', null, {});
    scheduleRestart();
    return { ok: true, restarting: true, started_at: STARTED_AT };
  }

  if (sub === '/settings' && req.method === 'PATCH') {
    const input = await body<Record<string, unknown>>();
    const values = input?.values;
    if (!values || typeof values !== 'object' || Array.isArray(values)) {
      throw badRequest('send { "values": { "SETTING_NAME": "value" } }');
    }
    const entries = Object.entries(values as Record<string, unknown>);
    if (entries.length === 0) throw badRequest('nothing to save');
    saveSettingValues(db, actor, entries);
    applyStoredSettings(db);
    return settingsView(db, ip);
  }

  // The house's own theme pictures (Setup → Theme): one picture per theme, in place of the theme's own.
  const pictureRoute = matchPath('/theme-picture/:theme', sub);
  if (pictureRoute && (req.method === 'POST' || req.method === 'DELETE')) {
    const theme = pictureRoute.theme ?? '';
    if (!isHouseTheme(theme)) throw notFound('no such theme');
    const pictures = themePictures(readStored(db).get('BURROW_THEME_PICTURES')?.value ?? '');
    if (req.method === 'POST') {
      const form = await readRequestBody(req, { format: 'multipart' });
      const file = form.get('file');
      if (!(file instanceof File)) throw badRequest('no picture in the upload');
      if (file.size > THEME_PICTURE_MAX_BYTES) throw badRequest('that picture is too big; 8 MB is the most');
      // The picture's own first bytes decide what it is (storeMedia); a sound is refused here.
      const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
      if (classifyMedia(head)?.kind !== 'image') throw badRequest('that is not a picture (PNG, JPEG, GIF or WebP)');
      const row = await storeMedia(db, file, actorPerson(actor));
      pictures.set(theme, row.id);
      audit(db, actor, 'admin.theme-picture.set', theme, { media: row.id, bytes: row.bytes });
    } else {
      if (!pictures.delete(theme)) throw notFound(`${theme} has no picture of the house's own`);
      audit(db, actor, 'admin.theme-picture.remove', theme, {});
    }
    const value = [...pictures].map(([each, id]) => `${each}=${id}`).join(',');
    if (value) saveSettingValues(db, actor, [['BURROW_THEME_PICTURES', value]], 'admin.settings.set');
    else deleteStored(db, writable('BURROW_THEME_PICTURES'));
    applyStoredSettings(db);
    return settingsView(db, ip);
  }

  const resetRoute = matchPath('/settings/:key/reset', sub);
  if (resetRoute && req.method === 'POST') {
    const def = writable(resetRoute.key!);
    const removed = db.transaction(() => {
      const previous = readStored(db).get(def.key);
      if (!deleteStored(db, def)) return false;
      audit(
        db,
        actor,
        'admin.settings.reset',
        def.key,
        isSecret(def) ? { secret: true } : { before: previous?.value ?? null },
      );
      return true;
    })();
    if (!removed) throw notFound(`the desk has no value of its own for ${def.label}`);
    applyStoredSettings(db);
    return settingsView(db, ip);
  }

  throw notFound('no such admin route');
}
