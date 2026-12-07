/**
 * THE SETTINGS REGISTRY (Keeper's Desk · Setup, M1).
 *
 * Every piece of configuration the desk can show is declared here once, by its
 * environment name. The desk writes a value into the `settings` table (or,
 * for a secret, `settings_secrets`); `overlay.ts` lays those values over
 * `process.env`, and every integration keeps reading `process.env` exactly as
 * it always has. So a key added here needs no edit in the module that reads it
 * — but it must be read somewhere, and `test/settings.test.ts` checks that.
 *
 * Precedence: a value set at the desk wins, then the environment (`.env`,
 * Docker, systemd), then the code's own default.
 *
 * This file imports nothing that touches the module registry: the server
 * entry point reads it BEFORE the app loads (`boot.ts`), so a module that
 * reads its setting at import time still sees the desk's value.
 */
import { badRequest } from '../lib/http.ts';
import { isNetEntry } from '../lib/nets.ts';
import { FEATURE_ID } from '../features.ts';
import { HOUSE_THEME_IDS, HOUSE_THEMES, isHouseTheme } from '../../shared/house-themes.ts';

export type SettingGroupId =
  | 'house'
  | 'look'
  | 'features'
  | 'network'
  | 'home-assistant'
  | 'music-assistant'
  | 'photos'
  | 'calendar'
  | 'ai'
  | 'voice';

export type SettingGroup = { id: SettingGroupId; label: string; note: string };

export const SETTING_GROUPS: readonly SettingGroup[] = [
  { id: 'house', label: 'House & branding', note: 'names, timezone and demo stand-ins' },
  { id: 'look', label: 'Theme', note: 'how the house looks' },
  { id: 'features', label: 'Features', note: 'which parts of The Burrow the family uses' },
  { id: 'home-assistant', label: 'Home Assistant', note: 'lights, weather, speakers and scripts' },
  { id: 'music-assistant', label: 'Music Assistant', note: 'what the speakers can play' },
  { id: 'photos', label: 'Photos (Immich)', note: 'On This Day and the Daily newspaper' },
  { id: 'calendar', label: 'Google Calendar', note: 'the family and work feeds' },
  { id: 'ai', label: 'AI helpers', note: 'study questions and card pictures' },
  { id: 'voice', label: 'Voice (Pat)', note: "the voice assistant's account" },
  { id: 'network', label: 'Network & server', note: 'who may write from the wall' },
];

export type SettingKind =
  | 'text'
  | 'url'
  | 'secret'
  | 'choice'
  | 'whole'
  | 'entity'
  | 'timezone'
  | 'nets'
  | 'speakers'
  | 'username'
  | 'features'
  | 'theme'
  | 'pictures';

export type SettingDef = {
  /** The environment name, and the row's key. */
  key: string;
  group: SettingGroupId;
  label: string;
  help: string;
  kind: SettingKind;
  /** `live`: the next read sees it. `restart`: read when a lane starts, so it waits for a restart. */
  applies: 'live' | 'restart';
  /** Boot-level: shown on the page, never written by it. */
  envOnly?: true;
  /** May the desk save an empty value (which turns an environment value off)? Default yes. */
  blankable?: false;
  /** Older environment names the code still reads as a fallback; the desk's value covers them too. */
  aliases?: readonly string[];
  /** For `choice` (and, filled in by the desk from the module registry, `features`). `href` and `note` describe a feature. */
  choices?: readonly { value: string; label: string; href?: string; note?: string }[];
  /** For `entity`: the Home Assistant domains allowed. */
  domains?: readonly string[];
  min?: number;
  max?: number;
  maxLength?: number;
  placeholder?: string;
  /** What the code uses when neither the desk nor the environment sets it, in words. */
  fallback?: string;
  /** A connection to rebuild after the value changes, so the change applies without a restart. */
  reconnect?: 'home-assistant' | 'photos';
};

const ON_OFF = [
  { value: 'on', label: 'On' },
  { value: 'off', label: 'Off' },
] as const;

export const SETTINGS: readonly SettingDef[] = [
  // ── house ──
  {
    key: 'BURROW_HOUSE_NAME', group: 'house', kind: 'text', applies: 'live', maxLength: 60,
    label: 'House name', help: 'Top of every page and the kitchen wall header.', placeholder: 'The Burrow',
  },
  {
    key: 'BURROW_DAILY_TITLE', group: 'house', kind: 'text', applies: 'live', maxLength: 60,
    label: 'Newspaper title', help: 'The moving-photo front page.', placeholder: 'The Daily Burrow',
  },
  {
    key: 'BURROW_COIN_NAME', group: 'house', kind: 'text', applies: 'live', maxLength: 40,
    label: 'Reward coin name', help: 'What the children earn for jobs.', placeholder: 'Burrow Koin',
  },
  {
    key: 'BURROW_TZ', group: 'house', kind: 'timezone', applies: 'restart',
    label: 'Timezone', help: 'Decides when the family day turns over. A name like Europe/Berlin.',
    fallback: "the server's clock",
  },
  {
    key: 'BURROW_DEMO_MODE', group: 'house', kind: 'choice', applies: 'live', choices: ON_OFF,
    label: 'Demo stand-ins', help: 'Sample events, photos and a sample house for anything not connected.',
    fallback: 'on',
  },

  // ── theme ──
  {
    key: 'BURROW_THEME', group: 'look', kind: 'theme', applies: 'live',
    choices: HOUSE_THEMES.map((theme) => ({ value: theme.id, label: theme.name, note: theme.note })),
    label: 'House theme',
    help: 'Colours, fonts, box shapes, icons and pictures for every screen and the kitchen wall. Nothing moves; the wall changes on its next refresh.',
    fallback: 'Everyday',
  },
  {
    key: 'BURROW_THEME_PICTURES', group: 'look', kind: 'pictures', applies: 'live',
    label: 'Your own pictures',
    help: 'A picture of your own in place of a theme\'s picture beside the greeting, one per theme. Upload it here; it is kept with the family\'s other pictures and travels in the export.',
    fallback: 'each theme\'s own picture',
  },

  // ── features (M6) ──
  {
    key: 'BURROW_FEATURES_OFF', group: 'features', kind: 'features', applies: 'live',
    label: 'Turned off',
    help: 'A feature that is off leaves the menu, the home screen and the kitchen wall. Its data is kept and still exported, and it all comes back when the feature is turned on.',
    fallback: 'every feature on',
  },

  // ── Home Assistant ──
  {
    key: 'BURROW_HASS_URL', group: 'home-assistant', kind: 'url', applies: 'live', aliases: ['BURROW_HA_URL'],
    reconnect: 'home-assistant',
    label: 'Address', help: 'Where Home Assistant answers on your network.', placeholder: 'http://homeassistant.local:8123',
  },
  {
    key: 'BURROW_HASS_TOKEN', group: 'home-assistant', kind: 'secret', applies: 'live', aliases: ['BURROW_HA_TOKEN'],
    reconnect: 'home-assistant',
    label: 'Long-lived access token', help: 'From your Home Assistant profile, under Security.',
  },
  {
    key: 'BURROW_WEATHER_ENTITY', group: 'home-assistant', kind: 'entity', applies: 'live', domains: ['weather'],
    label: 'Weather', help: 'The forecast in the wall header.', placeholder: 'weather.forecast_home',
  },
  {
    key: 'BURROW_ZONE_MODE_SCRIPT', group: 'home-assistant', kind: 'entity', applies: 'live', domains: ['script'],
    label: 'Zone Mode script', help: 'Runs when the children start a chore timer.', placeholder: 'script.zone_mode',
  },
  {
    key: 'BURROW_ZONE_MODE_LOCK', group: 'home-assistant', kind: 'choice', applies: 'live', choices: ON_OFF,
    label: 'Lock during Zone Mode', help: 'Keep the timer on screen until a parent unlocks it.', fallback: 'off',
  },
  {
    key: 'BURROW_DINNER_SCRIPT', group: 'home-assistant', kind: 'entity', applies: 'live', domains: ['script'],
    label: 'Dinner bell script', help: 'Rung from the Map when dinner is ready.', placeholder: 'script.dinner_bell',
  },
  {
    key: 'BURROW_OWL_SOUND_SCRIPT', group: 'home-assistant', kind: 'entity', applies: 'live', domains: ['script'],
    label: 'Owl post sound', help: 'Played when a letter arrives.', placeholder: 'script.owl_hoot',
  },
  {
    key: 'BURROW_MUSIC_SPEAKERS', group: 'home-assistant', kind: 'speakers', applies: 'live',
    label: 'Speakers', help: 'Each media player and the room name the Music card shows for it.',
    placeholder: 'media_player.kitchen=Kitchen, media_player.living_room=Living Room',
    fallback: 'the demo speakers',
  },

  // ── Music Assistant ──
  {
    key: 'BURROW_MUSIC_ASSISTANT_URL', group: 'music-assistant', kind: 'url', applies: 'live',
    label: 'Address', help: 'The Music Assistant server.', placeholder: 'http://homeassistant.local:8095',
  },
  {
    key: 'BURROW_MUSIC_ASSISTANT_TOKEN', group: 'music-assistant', kind: 'secret', applies: 'live',
    label: 'Token', help: 'A Music Assistant access token.',
  },
  {
    key: 'BURROW_MUSIC_ASSISTANT_ENTRY', group: 'music-assistant', kind: 'text', applies: 'live', maxLength: 80,
    label: 'Config entry', help: 'The Home Assistant config entry for Music Assistant.', placeholder: 'default',
  },
  {
    key: 'BURROW_MUSIC_ASSISTANT_PROVIDER', group: 'music-assistant', kind: 'text', applies: 'live', maxLength: 80,
    label: 'Music provider', help: 'Where search and favourites come from.', placeholder: 'spotify',
  },

  // ── photos ──
  {
    key: 'BURROW_IMMICH_URL', group: 'photos', kind: 'url', applies: 'live', reconnect: 'photos',
    label: 'Immich address', help: 'Your Immich server.', placeholder: 'http://immich.local:2283',
  },
  {
    key: 'BURROW_IMMICH_KEY', group: 'photos', kind: 'secret', applies: 'live', reconnect: 'photos',
    label: 'Immich API key', help: 'From Immich: Account settings → API keys.',
  },
  {
    key: 'BURROW_PENSIEVE_CACHE_MB', group: 'photos', kind: 'whole', applies: 'live', min: 50, max: 100_000,
    label: 'Photo cache size (MB)', help: 'How much disk the copied thumbnails may use.', fallback: '500',
  },

  // ── Google Calendar ──
  {
    key: 'BURROW_CAL_CLIENT_ID', group: 'calendar', kind: 'text', applies: 'restart', maxLength: 200,
    label: 'OAuth client ID', help: 'A Google Cloud "Desktop app" OAuth client.',
  },
  {
    key: 'BURROW_CAL_CLIENT_SECRET', group: 'calendar', kind: 'secret', applies: 'restart',
    label: 'OAuth client secret', help: 'Saved with the client ID above.',
  },
  {
    key: 'BURROW_CAL_FAMILY_CALENDAR_ID', group: 'calendar', kind: 'text', applies: 'restart', maxLength: 200,
    label: 'Family calendar ID', help: "The shared family calendar's ID.",
  },
  {
    key: 'BURROW_CAL_FAMILY_REFRESH_TOKEN', group: 'calendar', kind: 'secret', applies: 'restart',
    label: 'Family refresh token', help: 'Read-only access to the family calendar.',
  },
  {
    key: 'BURROW_CAL_WORK_CALENDAR_ID', group: 'calendar', kind: 'text', applies: 'restart', maxLength: 200,
    label: 'Work calendar ID', help: "One grown-up's work calendar.", fallback: 'primary',
  },
  {
    key: 'BURROW_CAL_WORK_REFRESH_TOKEN', group: 'calendar', kind: 'secret', applies: 'restart',
    label: 'Work refresh token', help: 'Read-only access to the work calendar.',
  },
  {
    key: 'BURROW_CAL_WORK_PERSON', group: 'calendar', kind: 'username', applies: 'restart',
    label: 'Whose work calendar', help: 'The username the work feed belongs to.',
  },
  {
    key: 'BURROW_CAL_WORK_LABEL', group: 'calendar', kind: 'text', applies: 'restart', maxLength: 24,
    label: 'Work feed label', help: 'The word on the calendar legend.', placeholder: 'Dad',
  },
  {
    key: 'BURROW_CAL_WALL_REFRESH_TOKEN', group: 'calendar', kind: 'secret', applies: 'restart',
    label: 'Wall refresh token', help: 'Lets the kitchen wall add events to the family calendar.',
  },
  {
    key: 'BURROW_CAL_POLL_MS', group: 'calendar', kind: 'whole', applies: 'restart', min: 60_000, max: 86_400_000,
    label: 'Sync every (milliseconds)', help: 'How often the calendars are read.', fallback: '300000',
  },

  // ── AI helpers ──
  {
    key: 'BURROW_ANTHROPIC_KEY', group: 'ai', kind: 'secret', applies: 'live',
    label: 'Anthropic API key', help: 'Drafts study questions in the Remembrall.',
  },
  {
    key: 'BURROW_OPENAI_KEY', group: 'ai', kind: 'secret', applies: 'live',
    label: 'OpenAI API key', help: 'Paints card pictures.',
  },
  {
    key: 'BURROW_GEMINI_KEY', group: 'ai', kind: 'secret', applies: 'live',
    label: 'Gemini API key', help: 'Paints card pictures.',
  },

  // ── voice ──
  {
    key: 'BURROW_PAT_USERNAME', group: 'voice', kind: 'username', applies: 'live',
    label: "Pat's username", help: 'The account voice requests are made as.', placeholder: 'pat',
  },
  {
    key: 'BURROW_PAT_TOKEN_ID', group: 'voice', kind: 'text', applies: 'live', maxLength: 80,
    label: "Pat's agent key", help: 'The id of the agent key Home Assistant uses (Agent keys area).',
  },

  // ── network & server ──
  {
    key: 'BURROW_WALL_NETS', group: 'network', kind: 'nets', applies: 'live', blankable: false,
    label: 'Wall writes allowed from', help: 'Addresses, ranges (192.168.1.0/24) or "private" for every home network.',
    placeholder: '127.0.0.1, ::1, private', fallback: 'this computer only (127.0.0.1, ::1)',
  },
  {
    key: 'BURROW_TRUST_PROXY', group: 'network', kind: 'choice', applies: 'restart', envOnly: true,
    choices: [{ value: '1', label: 'Trusted' }, { value: '0', label: 'Not trusted' }],
    label: 'Reverse proxy', help: 'Set in the environment only: it decides which address a request comes from.',
    fallback: 'not trusted',
  },
  {
    key: 'BURROW_SUPERVISED', group: 'network', kind: 'choice', applies: 'restart', envOnly: true,
    choices: [{ value: '1', label: 'Yes' }, { value: '0', label: 'No' }],
    label: 'Restarts itself', help: 'Set to 1 when systemd (Restart=always) brings The Burrow back; Docker is detected on its own.',
    fallback: 'only inside Docker',
  },
  {
    key: 'BURROW_HOST', group: 'network', kind: 'text', applies: 'restart', envOnly: true,
    label: 'Listen address', help: 'Set in the environment only.', fallback: '0.0.0.0',
  },
  {
    key: 'BURROW_PORT', group: 'network', kind: 'whole', applies: 'restart', envOnly: true,
    label: 'Port', help: 'Set in the environment only.', fallback: '7780',
  },
  {
    key: 'BURROW_DB', group: 'network', kind: 'text', applies: 'restart', envOnly: true,
    label: 'Database file', help: 'Set in the environment only.', fallback: 'var/burrow.sqlite',
  },
  {
    key: 'BURROW_ALLOWED_HOSTS', group: 'network', kind: 'text', applies: 'restart', envOnly: true,
    label: 'Allowed host names', help: 'Set in the environment only.', fallback: 'any',
  },
];

export const SETTING_BY_KEY: ReadonlyMap<string, SettingDef> = new Map(SETTINGS.map((def) => [def.key, def]));

/** The settings the desk may write: everything but the boot-level ones. */
export function writableSettings(): SettingDef[] {
  return SETTINGS.filter((def) => !def.envOnly);
}

export function isSecret(def: SettingDef): boolean {
  return def.kind === 'secret';
}

/** Every environment name a definition answers for: its own and its older aliases. */
export function envNames(def: SettingDef): string[] {
  return [def.key, ...(def.aliases ?? [])];
}

// ── validation ──────────────────────────────────────────────────────────────

const ENTITY_ID = /^([a-z_]+)\.[a-z0-9_]+$/;
const MEDIA_PLAYER = /^media_player\.[a-z0-9_]+$/;
const USERNAME = /^[a-z][a-z0-9]*(\.[a-z][a-z0-9]*)*$/;

function oneLine(value: string, def: SettingDef): string {
  const text = value.trim();
  if (/[\r\n\u2028\u2029]/.test(text)) throw badRequest(`${def.label} must be a single line`);
  if (text.includes('\0')) throw badRequest(`${def.label} contains a NUL character`);
  if (!text.isWellFormed()) throw badRequest(`${def.label} has a broken character`);
  return text;
}

function url(text: string, def: SettingDef): string {
  let parsed: URL;
  try {
    parsed = new URL(text);
  } catch {
    throw badRequest(`${def.label} must be a web address like ${def.placeholder ?? 'http://host:port'}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw badRequest(`${def.label} must start with http:// or https://`);
  }
  if (parsed.username || parsed.password) {
    throw badRequest(`${def.label} must not carry a user name or password; use the token field`);
  }
  if (parsed.search || parsed.hash) throw badRequest(`${def.label} must not carry a ?query or #fragment`);
  if (text.length > 300) throw badRequest(`${def.label} is too long`);
  return text.replace(/\/+$/, '');
}

function timezone(text: string, def: SettingDef): string {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: text }).format(0);
  } catch {
    throw badRequest(`${def.label} must be a timezone name like Europe/Berlin`);
  }
  return text;
}

function nets(text: string, def: SettingDef): string {
  const entries = text.split(',').map((entry) => entry.trim()).filter(Boolean);
  if (entries.length === 0) throw badRequest(`${def.label} needs at least one address, range or "private"`);
  const bad = entries.find((entry) => !isNetEntry(entry));
  if (bad !== undefined) throw badRequest(`${def.label}: "${bad}" is not an IPv4 address, a range like 192.168.1.0/24, ::1, or "private"`);
  return entries.join(',');
}

/** Any of the three shapes the code reads, normalised to one JSON object of entity → room name. */
/**
 * A list of module ids, written sorted and comma-separated. Only the shape is
 * checked here (this file cannot see the module registry); the desk's save
 * also checks each id names a registered module (`admin-settings.ts`), and a
 * restored or environment value naming a module that is gone is ignored.
 */
function features(text: string, def: Pick<SettingDef, 'label'>): string {
  const ids = text.split(/[\s,]+/).filter((id) => id !== '').map((id) => id.toLowerCase());
  for (const id of ids) {
    if (!FEATURE_ID.test(id)) throw badRequest(`${def.label}: "${id}" is not a feature name`);
  }
  return [...new Set(ids)].sort().join(',');
}

const PICTURE_ID = /^[0-9a-f]{64}$/;

/**
 * The house's own theme pictures: `theme=<sha256 of the picture>` pairs, at
 * most one per theme, written in the themes' own order. The sha256 is a media
 * row's id (server/media.ts), so the picture is the family's like any other.
 */
export function themePictures(text: string, def: Pick<SettingDef, 'label'>): string {
  const pairs = new Map<string, string>();
  for (const item of text.split(/[\s,]+/).filter((each) => each !== '')) {
    const [rawTheme, rawId, ...rest] = item.split('=');
    const theme = (rawTheme ?? '').toLowerCase();
    const id = (rawId ?? '').toLowerCase();
    if (rest.length || !isHouseTheme(theme)) throw badRequest(`${def.label}: "${item}" does not name a theme`);
    if (!PICTURE_ID.test(id)) throw badRequest(`${def.label}: the picture for ${theme} is not a picture's id`);
    if (pairs.has(theme)) throw badRequest(`${def.label}: ${theme} has two pictures`);
    pairs.set(theme, id);
  }
  return HOUSE_THEME_IDS.filter((theme) => pairs.has(theme)).map((theme) => `${theme}=${pairs.get(theme)}`).join(',');
}

export function speakers(text: string, def: Pick<SettingDef, 'label'>): string {
  const pairs: [string, string][] = [];
  const add = (rawId: unknown, rawLabel: unknown) => {
    const id = typeof rawId === 'string' ? rawId.trim() : '';
    if (!MEDIA_PLAYER.test(id)) throw badRequest(`${def.label}: "${String(rawId)}" is not a media_player entity`);
    const label = typeof rawLabel === 'string' ? rawLabel.trim() : '';
    if (!label) throw badRequest(`${def.label}: ${id} needs a room name`);
    if (label.length > 40 || /[\r\n\u2028\u2029]/.test(label)) throw badRequest(`${def.label}: the room name for ${id} is too long`);
    if (pairs.some(([seen]) => seen === id)) throw badRequest(`${def.label}: ${id} is listed twice`);
    pairs.push([id, label]);
  };
  if (text.startsWith('{') || text.startsWith('[')) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw badRequest(`${def.label} is not valid JSON`);
    }
    if (Array.isArray(parsed)) {
      for (const id of parsed) add(id, typeof id === 'string' ? roomWords(id) : '');
    } else if (parsed && typeof parsed === 'object') {
      for (const [id, label] of Object.entries(parsed)) add(id, label);
    } else {
      throw badRequest(`${def.label} must be a list of speakers`);
    }
  } else {
    for (const part of text.split(',').map((entry) => entry.trim()).filter(Boolean)) {
      const [id, label] = part.split('=').map((piece) => piece.trim());
      add(id, label || roomWords(id ?? ''));
    }
  }
  if (pairs.length === 0) throw badRequest(`${def.label} needs at least one speaker`);
  if (pairs.length > 40) throw badRequest(`${def.label} lists too many speakers`);
  return JSON.stringify(Object.fromEntries(pairs));
}

/** `media_player.kids_room_2` → `Kids Room 2`, the way the Music card names an unlabelled speaker. */
function roomWords(entityId: string): string {
  return entityId
    .replace(/^media_player\./, '')
    .split('_')
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

/**
 * The value to store for `raw`, or a 400 naming what is wrong. An empty string
 * is allowed for most settings and means "blank here": it covers an environment
 * value, which is how the desk turns an integration off.
 */
export function normalizeSetting(def: SettingDef, raw: unknown): string {
  if (def.envOnly) throw badRequest(`${def.label} is set in the environment only`);
  if (typeof raw === 'number' && def.kind === 'whole') raw = String(raw);
  if (typeof raw !== 'string') throw badRequest(`${def.label} must be text`);
  if (raw.length > 8192) throw badRequest(`${def.label} is too long`);

  if (def.kind === 'secret') {
    const secret = raw.trim();
    if (secret === '') return '';
    if (/\s/.test(secret)) throw badRequest(`${def.label} must not contain spaces or line breaks`);
    if (!secret.isWellFormed() || secret.includes('\0')) throw badRequest(`${def.label} has a broken character`);
    return secret;
  }

  const text = oneLine(raw, def);
  if (text === '') {
    if (def.blankable === false) throw badRequest(`${def.label} cannot be blank`);
    return '';
  }
  switch (def.kind) {
    case 'text':
      if (text.length > (def.maxLength ?? 120)) throw badRequest(`${def.label} is too long (at most ${def.maxLength ?? 120} characters)`);
      return text;
    case 'url':
      return url(text, def);
    case 'choice':
    case 'theme': {
      const value = text.toLowerCase();
      if (!def.choices?.some((choice) => choice.value === value)) {
        throw badRequest(`${def.label} must be one of: ${(def.choices ?? []).map((choice) => choice.value).join(', ')}`);
      }
      return value;
    }
    case 'whole': {
      if (!/^\d+$/.test(text)) throw badRequest(`${def.label} must be a whole number`);
      const value = Number(text);
      if (def.min !== undefined && value < def.min) throw badRequest(`${def.label} must be at least ${def.min}`);
      if (def.max !== undefined && value > def.max) throw badRequest(`${def.label} must be at most ${def.max}`);
      return String(value);
    }
    case 'entity': {
      const value = text.toLowerCase();
      const domain = ENTITY_ID.exec(value)?.[1];
      if (!domain || !(def.domains ?? []).includes(domain)) {
        throw badRequest(`${def.label} must be a Home Assistant ${(def.domains ?? []).join(' or ')}.… entity`);
      }
      return value;
    }
    case 'timezone':
      return timezone(text, def);
    case 'nets':
      return nets(text, def);
    case 'speakers':
      return speakers(text, def);
    case 'features':
      return features(text, def);
    case 'pictures':
      return themePictures(text, def);
    case 'username': {
      const value = text.toLowerCase();
      if (value.length > 40 || !USERNAME.test(value)) throw badRequest(`${def.label} must look like a username (mia or mia.smith)`);
      return value;
    }
    default:
      throw badRequest(`${def.label} cannot be set here`);
  }
}

/** The last four characters of a long secret, so a Keeper can tell two apart; nothing for a short one. */
export function secretHint(secret: string): string {
  return secret.length >= 12 ? secret.slice(-4) : '';
}
