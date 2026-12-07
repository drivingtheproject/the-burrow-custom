/**
 * The Keeper's Desk · Setup (M2): house configuration from a phone, instead of
 * `.env` and `family.json`. Approved mockup: docs/mockups/setup-desk.html.
 *
 * Everything here is driven by `GET /api/admin/settings`: the registry on the
 * server (server/settings/registry.ts) decides which settings exist, how each
 * is typed, and where its value comes from. This file only lays them out.
 */
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import {
  api,
  isRefusal,
  WRITE_EVENT,
  type CalendarConnected,
  type CalendarFeedChoice,
  type CalendarStart,
  type ConnectProbe,
  type HAEntityOption,
  type HAProbe,
  type SetupGroup,
  type SetupSetting,
  type SetupSettings,
  type VoiceSetupAnswer,
  type WriteEventDetail,
} from '../api.ts';
import { kept } from '../kept.ts';
import { Icon } from '../icons.tsx';
import { BackupCard, FirstPasswordsLine } from './SetupBackup.tsx';
import { FirstStepsCard, needsFirstSteps } from './SetupStart.tsx';
import { navIcon } from '../nav.ts';
import { HOUSE_THEMES, houseThemeName } from '../../../shared/house-themes.ts';
import { paintOwnPicture, paintTheme, useHouseTheme } from '../theme.ts';
import '../setup.css';

// ── pure helpers (tested in test/setup-ui.test.tsx) ──────────────────────────

export const GROUP_GLYPHS: Readonly<Record<string, string>> = {
  house: '🏠',
  look: '🎨',
  features: '🧩',
  'home-assistant': '🕯',
  'music-assistant': '🎵',
  photos: '📷',
  calendar: '📅',
  ai: '✒',
  voice: '🦉',
  network: '🛡',
};

export type StatusTone = 'set' | 'env' | 'demo' | 'warn';
export type GroupStatus = { tone: StatusTone; word: string; note: string };

function inGroup(settings: readonly SetupSetting[], group: string): SetupSetting[] {
  return settings.filter((setting) => setting.group === group);
}

function find(settings: readonly SetupSetting[], key: string): SetupSetting | undefined {
  return settings.find((setting) => setting.key === key);
}

function hostOf(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    return new URL(value).host;
  } catch {
    return value;
  }
}

/** Is this setting in use right now: a value from the desk or the environment that is not blank? */
function isSet(setting: SetupSetting | undefined): boolean {
  if (!setting) return false;
  if (setting.source === 'desk') return !setting.desk?.blank && !setting.desk?.unreadable;
  if (setting.source === 'env') return !setting.env?.blank;
  return false;
}

/** The one line under a group's name in the list: what it is doing for the house right now. */
export function groupNote(group: string, settings: readonly SetupSetting[]): string {
  const value = (key: string) => find(settings, key)?.value ?? null;
  switch (group) {
    case 'house': {
      const name = value('BURROW_HOUSE_NAME') ?? find(settings, 'BURROW_HOUSE_NAME')?.fallback?.replace(/ \(from the family file\)$/, '') ?? 'The Burrow';
      const zone = value('BURROW_TZ');
      return zone ? `${name} · ${zone}` : name;
    }
    // A connection's address is its group's one `url` setting; the photo server's
    // settings are never named in client code (test/pensieve-screens.test.ts).
    case 'home-assistant':
    case 'music-assistant':
    case 'photos': {
      const address = inGroup(settings, group).find((setting) => setting.kind === 'url');
      if (isSet(address)) return hostOf(address!.value) ?? 'Address saved';
      return group === 'home-assistant' ? 'Using the demo house' : group === 'photos' ? 'Using sample photos' : 'Using demo speakers';
    }
    case 'calendar': {
      const feeds = [
        isSet(find(settings, 'BURROW_CAL_FAMILY_REFRESH_TOKEN')) ? 'family' : null,
        isSet(find(settings, 'BURROW_CAL_WORK_REFRESH_TOKEN')) ? 'work' : null,
      ].filter(Boolean);
      return feeds.length ? `${feeds.join(' + ')} feed${feeds.length > 1 ? 's' : ''}` : 'Using the demo calendar';
    }
    case 'ai': {
      const keys = inGroup(settings, 'ai').filter((setting) => setting.secret && isSet(setting)).length;
      return keys ? `${keys} key${keys > 1 ? 's' : ''} saved` : 'No keys saved';
    }
    case 'look':
      return houseThemeName(value('BURROW_THEME') ?? 'base');
    case 'features': {
      const setting = find(settings, 'BURROW_FEATURES_OFF');
      const off = featuresOffIn(setting?.value ?? '', setting?.choices ?? []);
      if (off.length === 0) return 'Every feature is on';
      const titles = (setting?.choices ?? []).filter((choice) => off.includes(choice.value)).map((choice) => choice.label);
      return titles.length > 2 ? `${titles.length} features off` : `${titles.join(' and ')} off`;
    }
    case 'voice':
      return isSet(find(settings, 'BURROW_PAT_USERNAME')) ? `Answers as ${value('BURROW_PAT_USERNAME')}` : 'Not set up';
    case 'network': {
      const nets = value('BURROW_WALL_NETS');
      return nets ? `Wall writes from ${nets.replaceAll(',', ', ')}` : 'Wall writes from this computer only';
    }
    default:
      return '';
  }
}

/** The status word beside a group, which never rides on colour alone. */
export function groupStatus(group: string, settings: readonly SetupSetting[]): GroupStatus {
  const own = inGroup(settings, group).filter((setting) => !setting.env_only);
  const note = groupNote(group, settings);
  if (own.some((setting) => setting.desk?.unreadable)) {
    return { tone: 'warn', word: 'Needs a look', note: 'A saved secret cannot be read: enter it again' };
  }
  if (own.some((setting) => setting.source === 'desk')) return { tone: 'set', word: 'Set here', note };
  if (own.some((setting) => setting.source === 'env' && !setting.env?.blank)) return { tone: 'env', word: 'From .env', note };
  const quiet = group === 'features' ? 'All on' : group === 'house' || group === 'network' ? 'Defaults' : group === 'ai' || group === 'voice' ? 'Off' : 'Demo';
  return { tone: 'demo', word: quiet, note };
}

/** What the input shows before anyone types: the desk's value, else the value in use, else nothing. */
export function startingValue(setting: SetupSetting): string {
  if (setting.secret) return '';
  if (setting.desk && !setting.desk.unreadable) return setting.desk.value ?? '';
  return setting.value ?? '';
}

/** The edits worth sending: each typed value that differs from what the field started with. */
export function changedValues(settings: readonly SetupSetting[], edits: Readonly<Record<string, string>>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const setting of settings) {
    if (setting.env_only || !(setting.key in edits)) continue;
    const typed = edits[setting.key]!;
    if (setting.secret) {
      if (typed.trim() !== '') out[setting.key] = typed;
      continue;
    }
    if (typed.trim() !== startingValue(setting).trim()) out[setting.key] = typed;
  }
  return out;
}

/**
 * The features turned off in a stored value, as module ids the server listed
 * (Setup, M6). A name the server no longer lists is dropped, so saving never
 * sends one it would refuse.
 */
export function featuresOffIn(value: string, choices: readonly { value: string }[]): string[] {
  const known = new Set(choices.map((choice) => choice.value));
  return [...new Set(value.split(/[\s,]+/).map((id) => id.trim().toLowerCase()).filter((id) => known.has(id)))].sort();
}

/** The value to save after turning one feature on or off: the off list, sorted, as the server writes it. */
export function switchFeature(value: string, choices: readonly { value: string }[], id: string, on: boolean): string {
  const off = new Set(featuresOffIn(value, choices));
  if (on) off.delete(id);
  else off.add(id);
  return [...off].sort().join(',');
}

/** The line under the Setup heading after tools/nas-update.sh installed this copy. */
export function buildWords(build: NonNullable<SetupSettings['build']>, now = new Date()): string {
  const pr = /^pull\/(\d+)\/head$/.exec(build.ref);
  const what = pr ? `pull request #${pr[1]}` : build.ref;
  const at = new Date(build.updated_at);
  const sameYear = at.getFullYear() === now.getFullYear();
  const when = at.toLocaleString('en-GB', { day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }), hour: '2-digit', minute: '2-digit' });
  return `Running ${what} · ${build.commit} · updated ${when}`;
}

export function sourceWords(setting: SetupSetting): string {
  if (setting.source === 'desk') return 'Set here';
  if (setting.source === 'env') return 'From .env';
  return 'Default';
}

/** The speaker list as the Music card reads it: entity → room name. Any of the shapes the server accepts. */
export function speakerMap(value: string): Record<string, string> {
  const text = value.trim();
  if (!text) return {};
  if (text.startsWith('{')) {
    try {
      const parsed = JSON.parse(text) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
      }
    } catch {
      return {};
    }
    return {};
  }
  const out: Record<string, string> = {};
  for (const part of text.split(',')) {
    const [id, label] = part.split('=').map((piece) => piece.trim());
    if (id) out[id] = label ?? '';
  }
  return out;
}

/** The value to save for a chosen set of speakers; blank when none is chosen. */
export function speakerValue(map: Readonly<Record<string, string>>): string {
  const entries = Object.entries(map);
  return entries.length ? JSON.stringify(Object.fromEntries(entries)) : '';
}

/** The Home Assistant entities a field may be filled from, after a test found them. */
export function entitySuggestions(setting: SetupSetting, probe: HAProbe | null): HAEntityOption[] {
  if (!probe?.ok || setting.kind !== 'entity') return [];
  const domains = setting.domains ?? [];
  return [
    ...(domains.includes('weather') ? probe.weather : []),
    ...(domains.includes('script') ? probe.scripts : []),
  ];
}

/**
 * What a connection test should try: the group's address and secret fields
 * (found by kind, so no client code names a connection's settings), as typed
 * in this form; whatever was not typed, the server takes from what is in use.
 */
export function typedConnection(settings: readonly SetupSetting[], group: string, changes: Readonly<Record<string, string>>): { url?: string; secret?: string } {
  const own = inGroup(settings, group);
  const url = own.find((setting) => setting.kind === 'url');
  const secret = own.find((setting) => setting.secret);
  return {
    ...(url && changes[url.key] ? { url: changes[url.key] } : {}),
    ...(secret && changes[secret.key] ? { secret: changes[secret.key] } : {}),
  };
}

export const AI_KEYS: Readonly<Record<'anthropic' | 'openai' | 'gemini', { key: string; name: string }>> = {
  anthropic: { key: 'BURROW_ANTHROPIC_KEY', name: 'Anthropic' },
  openai: { key: 'BURROW_OPENAI_KEY', name: 'OpenAI' },
  gemini: { key: 'BURROW_GEMINI_KEY', name: 'Gemini' },
};

export const CALENDAR_ID_KEYS: Readonly<Record<'family' | 'work', string>> = {
  family: 'BURROW_CAL_FAMILY_CALENDAR_ID',
  work: 'BURROW_CAL_WORK_CALENDAR_ID',
};

/** The fields that make the Home Assistant connection itself, shown above the test. */
export const HA_CONNECTION_KINDS = new Set(['url', 'secret']);

const TIMEZONES: readonly string[] = (() => {
  try {
    return (Intl as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf?.('timeZone') ?? [];
  } catch {
    return [];
  }
})();

function message(error: unknown): string {
  return error instanceof Error ? error.message : "The Keeper's Desk did not answer.";
}

// ── pieces ───────────────────────────────────────────────────────────────────

function StatusChip({ status }: { status: GroupStatus }) {
  const icon = { set: '✓', env: '⚙', demo: '○', warn: '!' }[status.tone];
  return (
    <span className="ad-state setup-state" data-tone={status.tone}>
      <span aria-hidden="true">{icon}</span>
      {status.word}
    </span>
  );
}

function SourceBadge({ setting }: { setting: SetupSetting }) {
  return (
    <span className="setup-src" data-src={setting.source}>
      {sourceWords(setting)}
    </span>
  );
}

export function SetupList({
  data,
  open,
  onOpen,
}: {
  data: SetupSettings;
  open: string | null;
  onOpen: (group: string) => void;
}) {
  return (
    <div className="card setup-list" role="list" aria-label="House and connections">
      {data.groups.map((group) => {
        const status = groupStatus(group.id, data.settings);
        return (
          <button
            key={group.id}
            className="setup-conn"
            type="button"
            role="listitem"
            data-group={group.id}
            aria-current={open === group.id ? 'true' : 'false'}
            onClick={() => onOpen(group.id)}
          >
            <span className="setup-conn-glyph" aria-hidden="true">{GROUP_GLYPHS[group.id] ?? '⚙'}</span>
            <span className="setup-conn-copy">
              <strong>{group.label}</strong>
              <small>{status.note}</small>
            </span>
            <StatusChip status={status} />
          </button>
        );
      })}
    </div>
  );
}

export function RestartBanner({
  data,
  restarting,
  onRestart,
}: {
  data: SetupSettings;
  restarting: boolean;
  onRestart: () => void;
}) {
  if (data.restart_pending.length === 0 && !restarting) return null;
  const names = data.restart_pending
    .map((key) => find(data.settings, key)?.label ?? key)
    .join(', ');
  return (
    <div className="setup-restart" role="status">
      <p>
        <b>{restarting ? 'Restarting' : 'Waiting for a restart'}</b>
        {restarting
          ? 'The Burrow is starting again. This page will catch up when it is back.'
          : `${data.restart_pending.length === 1 ? '1 change applies' : `${data.restart_pending.length} changes apply`} when The Burrow restarts: ${names}.`}
      </p>
      {data.can_restart ? (
        <button className="ad-button" type="button" disabled={restarting} onClick={onRestart}>
          {restarting ? 'Restarting…' : 'Restart now'}
        </button>
      ) : (
        <p className="setup-restart-how">Restart it where it runs: <code>docker compose restart</code> or <code>systemctl restart burrow</code>.</p>
      )}
    </div>
  );
}

function FieldHead({ setting, children }: { setting: SetupSetting; children?: ReactNode }) {
  return (
    <span className="setup-field-head">
      <span>{setting.label}</span>
      <span className="setup-badges">
        {setting.restart_pending ? <span className="setup-src" data-src="restart">Waiting for restart</span> : null}
        <SourceBadge setting={setting} />
        {children}
      </span>
    </span>
  );
}

function Help({ setting, extra }: { setting: SetupSetting; extra?: ReactNode }) {
  const fallback = setting.source === 'default' && setting.fallback ? ` Default: ${setting.fallback}.` : '';
  const restart = setting.applies === 'restart' ? ' Applies after a restart.' : '';
  return (
    <small>
      {setting.help}
      {fallback}
      {restart}
      {extra}
    </small>
  );
}

function ResetLink({ setting, onReset, busy }: { setting: SetupSetting; onReset: (key: string) => void; busy: boolean }) {
  if (!setting.desk) return null;
  const words = setting.env && !setting.env.blank ? 'Use the .env value' : 'Back to the default';
  return (
    <button className="setup-link" type="button" disabled={busy} onClick={() => onReset(setting.key)}>
      {words}
    </button>
  );
}

export function SecretField({
  setting,
  value,
  replacing,
  onType,
  onReplace,
  onReset,
  busy,
}: {
  setting: SetupSetting;
  value: string;
  replacing: boolean;
  onType: (value: string) => void;
  onReplace: () => void;
  onReset: (key: string) => void;
  busy: boolean;
}) {
  const saved = setting.desk && !setting.desk.unreadable && !setting.desk.blank;
  const fromEnv = setting.source === 'env';
  const showInput = replacing || setting.desk?.unreadable || (!saved && !fromEnv);
  return (
    <div className="ad-field setup-field">
      <FieldHead setting={setting} />
      {saved || fromEnv ? (
        <div className="setup-secret">
          <span className="setup-secret-line">
            <span className="setup-dots" aria-hidden="true">••••••••</span>
            {saved
              ? setting.desk!.hint ? <span>Saved · ends in <b>{setting.desk!.hint}</b></span> : <span>Saved</span>
              : setting.env!.hint ? <span>In .env · ends in <b>{setting.env!.hint}</b></span> : <span>In .env</span>}
          </span>
          <span className="ad-actions">
            {replacing ? null : (
              <button className="ad-button" type="button" disabled={busy} onClick={onReplace}>
                {saved ? 'Replace' : 'Replace here'}
              </button>
            )}
            {saved ? (
              <button className="setup-link" type="button" disabled={busy} onClick={() => onReset(setting.key)}>
                Remove
              </button>
            ) : null}
          </span>
        </div>
      ) : null}
      {setting.desk?.unreadable ? (
        <p className="setup-warn" role="status">Saved, but this server cannot read it (its settings.key changed). Enter it again.</p>
      ) : null}
      {showInput ? (
        <input
          type="password"
          autoComplete="off"
          spellCheck={false}
          value={value}
          placeholder={saved || fromEnv ? 'Paste the new one' : 'Paste it here'}
          aria-label={setting.label}
          onChange={(event) => {
            const typed = event.currentTarget.value;
            onType(typed);
          }}
        />
      ) : null}
      <Help setting={setting} extra=" Saved encrypted; only its last four characters are ever shown." />
    </div>
  );
}

function ChoiceField({
  setting,
  value,
  onType,
  onReset,
  busy,
}: {
  setting: SetupSetting;
  value: string;
  onType: (value: string) => void;
  onReset: (key: string) => void;
  busy: boolean;
}) {
  const shown = value || (setting.fallback ?? '');
  return (
    <div className="ad-field setup-field">
      <FieldHead setting={setting} />
      <span className="setup-seg" role="group" aria-label={setting.label}>
        {(setting.choices ?? []).map((choice) => (
          <button
            key={choice.value}
            type="button"
            aria-pressed={shown === choice.value}
            disabled={busy || setting.env_only}
            onClick={() => onType(choice.value)}
          >
            {choice.label}
          </button>
        ))}
      </span>
      <Help setting={setting} />
      <ResetLink setting={setting} onReset={onReset} busy={busy} />
    </div>
  );
}

/**
 * The house theme: one tile per theme, each drawn in that theme's own tokens
 * (`data-theme-preview`), so the tile is its own preview. Choosing one and
 * saving the group paints the whole house in it.
 */
export function ThemeField({
  setting,
  value,
  saved,
  onType,
  onReset,
  busy,
}: {
  setting: SetupSetting;
  value: string;
  saved: string;
  onType: (value: string) => void;
  onReset: (key: string) => void;
  busy: boolean;
}) {
  const chosen = value || 'base';
  const inUse = saved || 'base';
  return (
    <div className="ad-field ad-field-wide setup-field">
      <FieldHead setting={setting} />
      <div className="setup-themes" role="radiogroup" aria-label={setting.label}>
        {(setting.choices ?? []).map((choice) => {
          const fonts = HOUSE_THEMES.find((theme) => theme.id === choice.value)?.fonts ?? '';
          return (
            <button
              key={choice.value}
              type="button"
              role="radio"
              className="setup-theme"
              data-theme-preview={choice.value}
              aria-checked={chosen === choice.value}
              disabled={busy || setting.env_only}
              onClick={() => onType(choice.value)}
            >
              <span className="setup-theme-preview" aria-hidden="true">
                <span className="setup-theme-ground" />
                <span className="setup-theme-card"><b>Aa</b><i /><em /></span>
                <span className="setup-theme-emblem" />
              </span>
              <span className="setup-theme-words">
                <strong>{choice.label}</strong>
                {choice.note ? <small>{choice.note}</small> : null}
                {fonts ? <small className="setup-theme-fonts">{fonts}</small> : null}
              </span>
              {chosen === choice.value ? (
                <span className="setup-theme-state">{chosen === inUse ? '✓ In use' : '✓ Chosen · save to use it'}</span>
              ) : null}
            </button>
          );
        })}
      </div>
      <Help setting={setting} />
      <ResetLink setting={setting} onReset={onReset} busy={busy} />
    </div>
  );
}

/** The house's own picture per theme, read from the setting's `theme=<id>` pairs. */
export function ownPictures(value: string): Map<string, string> {
  const pictures = new Map<string, string>();
  for (const pair of value.split(',')) {
    const [theme, id] = pair.split('=');
    if (theme && id && /^[0-9a-f]{64}$/.test(id)) pictures.set(theme, id);
  }
  return pictures;
}

/**
 * Your own pictures: for each theme, the picture beside the greeting (the
 * theme's own, or the house's) with a button to choose one and, when the house
 * has its own, one to put the theme's back. Each choice is saved at once.
 */
export function ThemePicturesField({
  setting,
  onData,
}: {
  setting: SetupSetting;
  onData: (data: SetupSettings) => void;
}) {
  const own = ownPictures(setting.value ?? '');
  const onScreen = useHouseTheme();
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  async function change(theme: string, file: File | null) {
    setBusy(theme);
    setNotice(null);
    try {
      const answer = await api.adminThemePicture(theme, file);
      onData(answer);
      const next = ownPictures(find(answer.settings, 'BURROW_THEME_PICTURES')?.value ?? '');
      if (theme === onScreen) paintOwnPicture(next.get(theme) ?? null);
      setNotice(file ? 'Saved. The family sees it on their next visit to Today.' : "Put back. The theme's own picture is shown again.");
    } catch (error) {
      setNotice(message(error));
    } finally {
      setBusy(null);
    }
  }
  return (
    <div className="ad-field ad-field-wide setup-field">
      <FieldHead setting={setting} />
      <ul className="setup-pics">
        {HOUSE_THEMES.map((theme) => {
          const id = own.get(theme.id);
          return (
            <li key={theme.id} className="setup-pic" data-theme-preview={theme.id}>
              <span className="setup-pic-frame" data-own={id ? 'true' : 'false'}>
                {id ? <img src={`/api/media/${id}`} alt={`The house's picture for ${theme.name}`} /> : <span className="setup-pic-art" aria-hidden="true" />}
              </span>
              <span className="setup-pic-words">
                <strong>{theme.name}</strong>
                <small>{id ? 'Your own picture' : theme.id === 'base' ? 'No picture' : "The theme's own picture"}</small>
              </span>
              <span className="setup-pic-actions">
                <label className="ad-button setup-pic-choose" data-busy={busy === theme.id ? 'true' : 'false'}>
                  {busy === theme.id ? 'Saving…' : id ? 'Change' : 'Use my own'}
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/gif,image/webp"
                    disabled={busy !== null}
                    onChange={(event) => {
                      const input = event.currentTarget;
                      const file = input.files?.[0] ?? null;
                      input.value = '';
                      if (file) void change(theme.id, file);
                    }}
                  />
                </label>
                {id ? (
                  <button type="button" className="ad-button" disabled={busy !== null} onClick={() => void change(theme.id, null)}>
                    Put the theme&apos;s back
                  </button>
                ) : null}
              </span>
            </li>
          );
        })}
      </ul>
      {notice ? <p className="ad-notice" role="status">{notice}</p> : null}
      <Help setting={setting} extra=" A wide picture with a clear background fits best; PNG, JPEG, GIF or WebP, up to 8 MB." />
    </div>
  );
}

/** One switch per feature: ticked is on. The stored value is the list of those turned off. */
export function FeaturesField({
  setting,
  value,
  onType,
  onReset,
  busy,
}: {
  setting: SetupSetting;
  value: string;
  onType: (value: string) => void;
  onReset: (key: string) => void;
  busy: boolean;
}) {
  const choices = setting.choices ?? [];
  const off = new Set(featuresOffIn(value, choices));
  return (
    <div className="ad-field ad-field-wide setup-field">
      <FieldHead setting={setting} />
      <div className="setup-checks setup-features" role="group" aria-label="Features">
        {choices.map((choice) => {
          const on = !off.has(choice.value);
          return (
            <label key={choice.value} className="setup-feature" data-feature={choice.value} data-on={on ? 'true' : 'false'}>
              <input
                type="checkbox"
                checked={on}
                disabled={busy}
                onChange={(event) => {
                  const checked = event.currentTarget.checked;
                  onType(switchFeature(value, choices, choice.value, checked));
                }}
              />
              {choice.href ? <Icon name={navIcon(choice.href)} className="i setup-feature-icon" /> : null}
              <span className="setup-feature-copy">
                <strong>{choice.label}</strong>
                {choice.note ? <small>{choice.note}</small> : null}
              </span>
              <span className="setup-feature-state">{on ? 'On' : 'Off'}</span>
            </label>
          );
        })}
      </div>
      <Help setting={setting} />
      <ResetLink setting={setting} onReset={onReset} busy={busy} />
    </div>
  );
}

export function TextField({
  setting,
  value,
  onType,
  onReset,
  busy,
  data,
  suggestions = [],
}: {
  setting: SetupSetting;
  value: string;
  onType: (value: string) => void;
  onReset: (key: string) => void;
  busy: boolean;
  data: SetupSettings;
  suggestions?: readonly HAEntityOption[];
}) {
  const start = startingValue(setting);
  const clearingEnv = value.trim() === '' && start.trim() !== '' && setting.env && !setting.env.blank;
  const listId = setting.kind === 'timezone' ? `setup-tz-${setting.key}` : suggestions.length ? `setup-pick-${setting.key}` : undefined;
  let extra: ReactNode = null;
  if (setting.kind === 'nets') {
    extra = (
      <span className={data.inside_wall_nets ? 'setup-ok' : 'setup-warn'}>
        {' '}This device is {data.your_address}: {data.inside_wall_nets ? 'it may write from the wall.' : 'it is not on the list.'}
      </span>
    );
  }
  if (clearingEnv) extra = <span className="setup-warn"> Saving this blank switches off the .env value.</span>;
  return (
    <label className={`ad-field setup-field ${setting.kind === 'speakers' ? 'ad-field-wide' : ''}`}>
      <FieldHead setting={setting} />
      <input
        value={value}
        inputMode={setting.kind === 'whole' ? 'numeric' : undefined}
        autoCapitalize={setting.kind === 'text' ? undefined : 'none'}
        autoCorrect="off"
        spellCheck={setting.kind === 'text'}
        list={listId}
        placeholder={setting.placeholder ?? setting.fallback ?? ''}
        onChange={(event) => {
          const typed = event.currentTarget.value;
          onType(typed);
        }}
      />
      {listId && setting.kind === 'timezone' ? (
        <datalist id={listId}>
          {TIMEZONES.map((zone) => <option key={zone} value={zone} />)}
        </datalist>
      ) : null}
      {listId && suggestions.length ? (
        <datalist id={listId}>
          {suggestions.map((option) => <option key={option.id} value={option.id} label={option.name} />)}
        </datalist>
      ) : null}
      <Help
        setting={setting}
        extra={suggestions.length ? <>{extra} <span>{suggestions.length} found in Home Assistant: tap the field to choose.</span></> : extra}
      />
      <ResetLink setting={setting} onReset={onReset} busy={busy} />
    </label>
  );
}

export function SpeakerChooser({
  setting,
  value,
  options,
  onType,
  onReset,
  busy,
}: {
  setting: SetupSetting;
  value: string;
  options: readonly HAEntityOption[];
  onType: (value: string) => void;
  onReset: (key: string) => void;
  busy: boolean;
}) {
  const chosen = speakerMap(value);
  const known = new Set(options.map((option) => option.id));
  const extra = Object.keys(chosen).filter((id) => !known.has(id)).map((id) => ({ id, name: chosen[id] || id }));
  function set(id: string, label: string | null) {
    const next = { ...chosen };
    if (label === null) delete next[id];
    else next[id] = label;
    onType(speakerValue(next));
  }
  return (
    <div className="ad-field ad-field-wide setup-field">
      <FieldHead setting={setting} />
      <div className="setup-speakers">
        {[...options, ...extra].map((option) => {
          const on = Object.hasOwn(chosen, option.id);
          return (
            <div key={option.id} className="setup-speaker" data-on={on ? 'true' : 'false'}>
              <label className="setup-inline-check">
                <input
                  type="checkbox"
                  checked={on}
                  disabled={busy}
                  onChange={(event) => {
                    const checked = event.currentTarget.checked;
                    set(option.id, checked ? option.name : null);
                  }}
                />
                <span>{option.name} <small>{option.id}</small></span>
              </label>
              {on ? (
                <input
                  aria-label={`Room name for ${option.id}`}
                  value={chosen[option.id] ?? ''}
                  maxLength={40}
                  placeholder="Room name on the Music card"
                  onChange={(event) => {
                    const label = event.currentTarget.value;
                    set(option.id, label);
                  }}
                />
              ) : null}
            </div>
          );
        })}
      </div>
      <Help setting={setting} extra={` ${Object.keys(chosen).length} chosen.`} />
      <ResetLink setting={setting} onReset={onReset} busy={busy} />
    </div>
  );
}

export function HomeAssistantPanel({
  probe,
  probing,
  onTest,
}: {
  probe: HAProbe | null;
  probing: boolean;
  onTest: () => void;
}) {
  const counts = probe?.ok
    ? Object.entries(probe.counts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([domain, count]) => `${count} ${domain.replaceAll('_', ' ')}${count === 1 ? '' : 's'}`)
      .join(', ')
    : '';
  return (
    <div className="setup-ha">
      {probe ? (
        <div className="setup-test" data-tone={probe.ok ? 'ok' : 'warn'} role="status">
          <strong>
            {probe.ok
              ? `✓ Connected · Home Assistant ${probe.version ?? ''}${probe.location ? ` · ${probe.location}` : ''}`
              : `! Not connected`}
          </strong>
          <span>{probe.ok ? `${probe.total} entities: ${counts}.` : probe.reason}</span>
        </div>
      ) : (
        <p className="setup-quiet">Test the connection to fill the pickers below from your Home Assistant.</p>
      )}
      <div className="ad-actions">
        <button className="ad-button" type="button" disabled={probing} onClick={onTest}>
          {probing ? 'Testing…' : 'Test connection'}
        </button>
        <a className="ad-button setup-linkbutton" href="/admin#map">Bring devices onto the Map →</a>
      </div>
    </div>
  );
}

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/yaml' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

/** The address Home Assistant should call: this page's, unless it is only this computer's. */
export function defaultBurrowAddress(origin: string): string {
  try {
    const url = new URL(origin);
    return url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '::1' ? '' : url.origin;
  } catch {
    return '';
  }
}

export function VoicePanel({ data, onData }: { data: SetupSettings; onData: (data: SetupSettings) => void }) {
  const [address, setAddress] = useState(() => defaultBurrowAddress(typeof window === 'undefined' ? '' : window.location.origin));
  const [speaker, setSpeaker] = useState('');
  const [tv, setTv] = useState('');
  const [zone, setZone] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [answer, setAnswer] = useState<VoiceSetupAnswer | null>(null);
  const nets = find(data.settings, 'BURROW_WALL_NETS')?.value ?? '127.0.0.1, ::1';
  const ready = isSet(find(data.settings, 'BURROW_PAT_TOKEN_ID'));

  async function setUp() {
    if (busy) return;
    setBusy(true);
    setNotice(null);
    try {
      const made = await api.adminSetupVoice({
        burrow_url: address,
        ...(speaker.trim() ? { speaker: speaker.trim() } : {}),
        ...(tv.trim() ? { tv: tv.trim() } : {}),
        zone_mode: zone,
      });
      setAnswer(made);
      onData(await api.adminSettings());
    } catch (error) {
      setNotice(message(error));
    } finally {
      setBusy(false);
    }
  }

  if (answer) {
    return (
      <div className="setup-voice">
        <p className="setup-eyebrow">Voice is set up</p>
        <p>
          Pat answers as <b>{answer.pat.username}</b>{answer.zone ? <>, and voice Zone Mode acts for <b>{answer.zone.acts_for}</b></> : null}.
          Add these two files to Home Assistant. The tokens are shown this once.
        </p>
        <div className="ad-field ad-field-wide">
          <span>1 · Home Assistant package (configuration)</span>
          <pre className="setup-code">{answer.package_yaml}</pre>
          <div className="ad-actions"><button className="ad-button" type="button" onClick={() => download('burrow-voice.yaml', answer.package_yaml)}>Download burrow-voice.yaml</button></div>
        </div>
        <div className="ad-field ad-field-wide">
          <span>2 · Lines for secrets.yaml · shown this once</span>
          <pre className="setup-code">{answer.secrets_yaml}</pre>
          <div className="ad-actions"><button className="ad-button" type="button" onClick={() => download('burrow-secrets.yaml', answer.secrets_yaml)}>Download the secrets lines</button></div>
        </div>
        <p className="setup-quiet">Home Assistant's own address must be in Network → Wall writes allowed from (now: {nets}).</p>
      </div>
    );
  }

  return (
    <div className="setup-voice">
      <p className="setup-eyebrow">{ready ? 'Set up voice again' : 'Set up voice in one go'}</p>
      <p>
        Makes Pat's house account and token{zone ? ', a token for starting Zone Mode by voice (acting for you)' : ''}, saves Pat's settings here,
        and gives you a ready Home Assistant package.{ready ? ' Doing it again revokes the old tokens.' : ''}
      </p>
      <div className="ad-fields setup-fields">
        <label className="ad-field">
          <span>Where Home Assistant finds The Burrow</span>
          <input value={address} placeholder="http://192.168.1.20:7780" autoCapitalize="none" onChange={(event) => { const value = event.currentTarget.value; setAddress(value); }} />
          <small>The address and port on your home network, not localhost.</small>
        </label>
        <label className="ad-field">
          <span>Announcement speaker</span>
          <input value={speaker} placeholder="media_player.kitchen" autoCapitalize="none" onChange={(event) => { const value = event.currentTarget.value; setSpeaker(value); }} />
          <small>Optional. Where Zone Mode speaks.</small>
        </label>
        <label className="ad-field">
          <span>TV to pause during Zone Mode</span>
          <input value={tv} placeholder="media_player.living_room_tv" autoCapitalize="none" onChange={(event) => { const value = event.currentTarget.value; setTv(value); }} />
          <small>Optional.</small>
        </label>
      </div>
      <label className="setup-inline-check">
        <input type="checkbox" checked={zone} onChange={(event) => { const on = event.currentTarget.checked; setZone(on); }} /> Let voice start Zone Mode (the token acts for you)
      </label>
      {notice ? <p className="ad-notice" role="status">{notice}</p> : null}
      <div className="ad-actions">
        <button className="ad-button" type="button" disabled={busy || !address.trim()} onClick={() => void setUp()}>
          {busy ? 'Setting up…' : ready ? 'Set up voice again' : 'Set up voice'}
        </button>
      </div>
    </div>
  );
}

export function ProbeResult({ probe }: { probe: ConnectProbe | null }) {
  if (!probe) return null;
  return (
    <div className="setup-test" data-tone={probe.ok ? 'ok' : 'warn'} role="status">
      <strong>{probe.ok ? `✓ ${probe.headline}` : `! ${probe.headline}`}</strong>
      <span>{probe.detail}</span>
    </div>
  );
}

export function ConnectionTestPanel({
  label,
  run,
}: {
  label: string;
  run: () => Promise<ConnectProbe>;
}) {
  const [probe, setProbe] = useState<ConnectProbe | null>(null);
  const [busy, setBusy] = useState(false);
  async function test() {
    setBusy(true);
    try {
      setProbe(await run());
    } catch (error) {
      setProbe({ ok: false, headline: 'Not connected', detail: message(error), tested_at: new Date().toISOString() });
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="setup-ha">
      {probe ? <ProbeResult probe={probe} /> : <p className="setup-quiet">Test {label} with what is typed above, or with what is saved.</p>}
      <div className="ad-actions">
        <button className="ad-button" type="button" disabled={busy} onClick={() => void test()}>{busy ? 'Testing…' : 'Test connection'}</button>
      </div>
    </div>
  );
}

export function AiTestPanel({ changes }: { changes: Readonly<Record<string, string>> }) {
  const [results, setResults] = useState<Partial<Record<keyof typeof AI_KEYS, ConnectProbe>>>({});
  const [busy, setBusy] = useState<string | null>(null);
  async function test(provider: keyof typeof AI_KEYS) {
    setBusy(provider);
    try {
      const answer = await api.adminProbeAi(provider, changes[AI_KEYS[provider].key]);
      setResults((current) => ({ ...current, [provider]: answer }));
    } catch (error) {
      const failed: ConnectProbe = { ok: false, headline: 'Not connected', detail: message(error), tested_at: new Date().toISOString() };
      setResults((current) => ({ ...current, [provider]: failed }));
    } finally {
      setBusy(null);
    }
  }
  return (
    <div className="setup-ha">
      {(Object.keys(AI_KEYS) as (keyof typeof AI_KEYS)[]).map((provider) => <ProbeResult key={provider} probe={results[provider] ?? null} />)}
      <div className="ad-actions">
        {(Object.keys(AI_KEYS) as (keyof typeof AI_KEYS)[]).map((provider) => (
          <button key={provider} className="ad-button" type="button" disabled={busy !== null} onClick={() => void test(provider)}>
            {busy === provider ? 'Testing…' : `Test ${AI_KEYS[provider].name}`}
          </button>
        ))}
      </div>
    </div>
  );
}

const FEED_WORDS: Record<CalendarFeedChoice, { button: string; who: string }> = {
  family: { button: 'Connect the family calendar', who: "the Google account that holds the family's shared calendar" },
  work: { button: 'Connect a work calendar', who: 'the Google account whose work calendar should show' },
  wall: { button: 'Let the wall add events', who: "the wall's own Google account (shared into the family calendar)" },
};

export function CalendarConnectPanel({ data, onData }: { data: SetupSettings; onData: (data: SetupSettings) => void }) {
  const [started, setStarted] = useState<CalendarStart | null>(null);
  const [pasted, setPasted] = useState('');
  const [done, setDone] = useState<CalendarConnected | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const clientReady = inGroup(data.settings, 'calendar').filter((setting) => setting.key === 'BURROW_CAL_CLIENT_ID' || setting.key === 'BURROW_CAL_CLIENT_SECRET').every(isSet);

  async function start(feed: CalendarFeedChoice) {
    setBusy(true);
    setNotice(null);
    setDone(null);
    setPasted('');
    try {
      setStarted(await api.adminCalendarStart(feed));
    } catch (error) {
      setNotice(message(error));
    } finally {
      setBusy(false);
    }
  }

  async function finish() {
    setBusy(true);
    setNotice(null);
    try {
      const answer = await api.adminCalendarFinish(pasted);
      setDone(answer);
      setStarted(null);
      onData(await api.adminSettings());
    } catch (error) {
      setNotice(message(error));
    } finally {
      setBusy(false);
    }
  }

  async function choose(feed: 'family' | 'work', id: string) {
    setBusy(true);
    try {
      onData(await api.adminSaveSettings({ [CALENDAR_ID_KEYS[feed]]: id }));
      setNotice(`Saved. The ${feed} calendar is ${id}.`);
    } catch (error) {
      setNotice(message(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="setup-ha setup-calendar">
      <p className="setup-eyebrow">Connect from this phone</p>
      {!clientReady ? (
        <p className="setup-quiet">First save an OAuth client ID and secret above (Google Cloud → Credentials → a "Desktop app" client).</p>
      ) : null}
      {started ? (
        <ol className="setup-steps-list">
          <li>
            <a className="ad-button setup-linkbutton" href={started.auth_url} target="_blank" rel="noopener noreferrer">Open Google</a>
            {' '}and sign in as {FEED_WORDS[started.feed].who}. Approve the access it asks for.
          </li>
          <li>Google then opens a page at <code>{started.redirect_uri}</code> that will not load. That is expected: copy that page's whole address from the address bar.</li>
          <li>
            <label className="ad-field">
              <span>Paste the address here</span>
              <input value={pasted} autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder={`${started.redirect_uri}/?state=…&code=…`} onChange={(event) => { const value = event.currentTarget.value; setPasted(value); }} />
            </label>
          </li>
          <li>
            <span className="ad-actions">
              <button className="ad-button-primary" type="button" disabled={busy || !pasted.trim()} onClick={() => void finish()}>{busy ? 'Finishing…' : 'Finish connecting'}</button>
              <button className="ad-button" type="button" disabled={busy} onClick={() => setStarted(null)}>Cancel</button>
            </span>
            <small> This sign-in expires in {started.expires_in_minutes} minutes.</small>
          </li>
        </ol>
      ) : (
        <div className="ad-actions">
          {(Object.keys(FEED_WORDS) as CalendarFeedChoice[]).map((feed) => (
            <button key={feed} className="ad-button" type="button" disabled={busy || !clientReady} onClick={() => void start(feed)}>{FEED_WORDS[feed].button}</button>
          ))}
        </div>
      )}
      {done ? (
        <div className="setup-test" data-tone="ok" role="status">
          <strong>✓ Connected · {done.feed === 'wall' ? `the wall can add events (${done.role})` : `the ${done.feed} calendar's key is saved`}</strong>
          <span>{done.feed === 'wall' ? 'Restart The Burrow to start using it.' : 'Choose which calendar to show, then restart The Burrow:'}</span>
          {done.feed !== 'wall' ? (
            <ul className="setup-calendars">
              {done.calendars.map((calendar) => (
                <li key={calendar.id}>
                  <button className="ad-button" type="button" disabled={busy} onClick={() => void choose(done.feed as 'family' | 'work', calendar.id)}>
                    {calendar.summary}{calendar.primary ? ' (main)' : ''}
                  </button>
                  <small>{calendar.id}</small>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
      {notice ? <p className="ad-notice" role="status">{notice}</p> : null}
    </div>
  );
}

function ReadOnlyField({ setting }: { setting: SetupSetting }) {
  return (
    <div className="ad-field setup-field">
      <FieldHead setting={setting} />
      <p className="setup-readonly">{setting.value ?? setting.fallback ?? '—'}</p>
      <Help setting={setting} />
    </div>
  );
}

export function GroupEditor({
  group,
  data,
  onData,
  onBack,
}: {
  group: SetupGroup;
  data: SetupSettings;
  onData: (data: SetupSettings) => void;
  onBack: () => void;
}) {
  const settings = inGroup(data.settings, group.id);
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [replacing, setReplacing] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [probe, setProbe] = useState<HAProbe | null>(null);
  const [probing, setProbing] = useState(false);
  const isHA = group.id === 'home-assistant';

  async function test(typed: Record<string, string>) {
    setProbing(true);
    try {
      const url = typed.BURROW_HASS_URL;
      const token = typed.BURROW_HASS_TOKEN;
      setProbe(await api.adminProbeHomeAssistant({ ...(url ? { url } : {}), ...(token ? { token } : {}) }));
    } catch (error) {
      setProbe({ ok: false, reason: message(error), tested_at: new Date().toISOString() });
    } finally {
      setProbing(false);
    }
  }

  // A different group starts with nothing typed. Home Assistant, already set, tests itself on opening.
  useEffect(() => {
    setEdits({});
    setReplacing(new Set());
    setNotice(null);
    setProbe(null);
    if (isHA && isSet(find(settings, 'BURROW_HASS_URL')) && isSet(find(settings, 'BURROW_HASS_TOKEN'))) void test({});
  }, [group.id]);

  const changes = changedValues(settings, edits);
  const dirty = Object.keys(changes).length > 0;

  function type(key: string, value: string) {
    setEdits((current) => ({ ...current, [key]: value }));
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!dirty || busy) return;
    setBusy(true);
    setNotice(null);
    try {
      const answer = await api.adminSaveSettings(changes);
      onData(answer);
      // A new house theme repaints this screen at once; every other screen and the wall take it on their next read.
      if ('BURROW_THEME' in changes) paintTheme(find(answer.settings, 'BURROW_THEME')?.value || 'base');
      setEdits({});
      setReplacing(new Set());
      const later = Object.keys(changes).some((key) => find(answer.settings, key)?.applies === 'restart');
      setNotice(later ? 'Saved. Some of this applies after a restart.' : 'Saved. It applies now.');
      if (isHA && ('BURROW_HASS_URL' in changes || 'BURROW_HASS_TOKEN' in changes)) void test({});
    } catch (error) {
      setNotice(message(error));
    } finally {
      setBusy(false);
    }
  }

  async function reset(key: string) {
    if (busy) return;
    setBusy(true);
    setNotice(null);
    try {
      const answer = await api.adminResetSetting(key);
      onData(answer);
      if (key === 'BURROW_THEME') paintTheme(find(answer.settings, 'BURROW_THEME')?.value || 'base');
      setEdits((current) => {
        const next = { ...current };
        delete next[key];
        return next;
      });
      setReplacing((current) => {
        const next = new Set(current);
        next.delete(key);
        return next;
      });
      setNotice('Put back.');
    } catch (error) {
      setNotice(message(error));
    } finally {
      setBusy(false);
    }
  }

  const status = groupStatus(group.id, data.settings);
  const writable = settings.filter((setting) => !setting.env_only);
  const fixed = settings.filter((setting) => setting.env_only);

  return (
    <form className="card ad-card setup-editor" onSubmit={save} aria-labelledby={`setup-${group.id}-heading`}>
      <button className="setup-back" type="button" onClick={onBack}>‹ All connections</button>
      <div className="ad-card-title">
        <div>
          <p className="setup-eyebrow">{group.label}</p>
          <h2 id={`setup-${group.id}-heading`}>{group.note.charAt(0).toUpperCase() + group.note.slice(1)}</h2>
        </div>
        <StatusChip status={status} />
      </div>
      {renderFields(isHA ? writable.filter((setting) => HA_CONNECTION_KINDS.has(setting.kind)) : writable)}
      {isHA ? (
        <>
          <HomeAssistantPanel probe={probe} probing={probing} onTest={() => void test(changes)} />
          <p className="setup-eyebrow">What The Burrow uses</p>
          {renderFields(writable.filter((setting) => !HA_CONNECTION_KINDS.has(setting.kind)))}
        </>
      ) : null}
      {group.id === 'voice' ? <VoicePanel data={data} onData={onData} /> : null}
      {group.id === 'music-assistant' || group.id === 'photos' ? (
        <ConnectionTestPanel
          label={group.label}
          run={() => {
            const typed = typedConnection(data.settings, group.id, changes);
            const body: Record<string, string> = {
              ...(typed.url ? { url: typed.url } : {}),
              ...(typed.secret ? { [group.id === 'photos' ? 'key' : 'token']: typed.secret } : {}),
            };
            return api.adminProbeConnection(group.id as 'music-assistant' | 'photos', body);
          }}
        />
      ) : null}
      {group.id === 'ai' ? <AiTestPanel changes={changes} /> : null}
      {group.id === 'calendar' ? <CalendarConnectPanel data={data} onData={onData} /> : null}
      {fixed.length ? (
        <details className="setup-fixed">
          <summary>Set in the environment only ({fixed.length})</summary>
          <div className="ad-fields setup-fields">
            {fixed.map((setting) => <ReadOnlyField key={setting.key} setting={setting} />)}
          </div>
        </details>
      ) : null}
      {notice ? <p className="ad-notice" role="status">{notice}</p> : null}
      <div className="ad-actions">
        <button className="ad-button-primary" type="submit" disabled={!dirty || busy}>
          {busy ? 'Saving…' : `Save ${group.label}`}
        </button>
        {dirty ? (
          <button className="ad-button" type="button" disabled={busy} onClick={() => { setEdits({}); setReplacing(new Set()); }}>
            Discard
          </button>
        ) : null}
      </div>
    </form>
  );

  function renderFields(list: SetupSetting[]) {
    return (
      <div className="ad-fields setup-fields">
        {list.map((setting) => {
          const value = edits[setting.key] ?? startingValue(setting);
          if (setting.secret) {
            return (
              <SecretField
                key={setting.key}
                setting={setting}
                value={edits[setting.key] ?? ''}
                replacing={replacing.has(setting.key)}
                onType={(typed) => type(setting.key, typed)}
                onReplace={() => setReplacing((current) => new Set(current).add(setting.key))}
                onReset={reset}
                busy={busy}
              />
            );
          }
          if (setting.kind === 'features') {
            return <FeaturesField key={setting.key} setting={setting} value={value} onType={(typed) => type(setting.key, typed)} onReset={reset} busy={busy} />;
          }
          if (setting.kind === 'choice') {
            return <ChoiceField key={setting.key} setting={setting} value={value} onType={(typed) => type(setting.key, typed)} onReset={reset} busy={busy} />;
          }
          if (setting.kind === 'pictures') {
            return <ThemePicturesField key={setting.key} setting={setting} onData={onData} />;
          }
          if (setting.kind === 'theme') {
            return <ThemeField key={setting.key} setting={setting} value={value} saved={setting.value ?? ''} onType={(typed) => type(setting.key, typed)} onReset={reset} busy={busy} />;
          }
          if (setting.kind === 'speakers' && probe?.ok && probe.speakers.length) {
            return <SpeakerChooser key={setting.key} setting={setting} value={value} options={probe.speakers} onType={(typed) => type(setting.key, typed)} onReset={reset} busy={busy} />;
          }
          return (
            <TextField
              key={setting.key}
              setting={setting}
              value={value}
              onType={(typed) => type(setting.key, typed)}
              onReset={reset}
              busy={busy}
              data={data}
              suggestions={entitySuggestions(setting, probe)}
            />
          );
        })}
      </div>
    );
  }
}

// ── the area ─────────────────────────────────────────────────────────────────

const RESTART_POLL_MS = 2_000;
const RESTART_GIVE_UP_MS = 120_000;

export function SetupArea() {
  const [data, setData] = useState<SetupSettings | null>(() => kept(() => api.adminSettings()) ?? null);
  const [open, setOpen] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [restarting, setRestarting] = useState(false);
  // An answer to a read sent before the last save never replaces what the save returned.
  const generation = useRef(0);

  function load() {
    const asked = generation.current;
    api.adminSettings()
      .then((answer) => {
        if (asked === generation.current) setData(answer);
      })
      .catch((error: unknown) => {
        if (isRefusal(error)) setData(null);
        setNotice(message(error));
      });
  }

  useEffect(load, []);

  // The first steps follow what happens elsewhere on the desk: a person added or archived
  // under People, or a password set there, is read again here at once (simple setup).
  useEffect(() => {
    const peopleChanged = (event: Event) => {
      if ((event as CustomEvent<WriteEventDetail>).detail?.path?.startsWith('/api/admin/people')) load();
    };
    window.addEventListener(WRITE_EVENT, peopleChanged);
    return () => window.removeEventListener(WRITE_EVENT, peopleChanged);
  }, []);

  function accept(answer: SetupSettings) {
    generation.current += 1;
    setData(answer);
  }

  async function restart() {
    if (!data || restarting) return;
    const before = data.started_at;
    setRestarting(true);
    setNotice(null);
    try {
      await api.adminRestart();
    } catch (error) {
      setRestarting(false);
      setNotice(message(error));
      return;
    }
    const gaveUpAt = Date.now() + RESTART_GIVE_UP_MS;
    const poll = () => {
      api.adminSettings()
        .then((answer) => {
          if (answer.started_at !== before) {
            accept(answer);
            setRestarting(false);
            setNotice('The Burrow restarted. Everything saved now applies.');
          } else if (Date.now() < gaveUpAt) {
            setTimeout(poll, RESTART_POLL_MS);
          } else {
            setRestarting(false);
            setNotice('The Burrow has not come back yet. Check where it runs.');
          }
        })
        .catch(() => {
          if (Date.now() < gaveUpAt) setTimeout(poll, RESTART_POLL_MS);
          else {
            setRestarting(false);
            setNotice('The Burrow has not come back yet. Check where it runs.');
          }
        });
    };
    setTimeout(poll, RESTART_POLL_MS);
  }

  const group = data?.groups.find((candidate) => candidate.id === open) ?? null;

  return (
    <section className="ad-section setup" aria-labelledby="ad-setup-heading">
      <header className="ad-section-head">
        <p className="label">Setup</p>
        <h1 id="ad-setup-heading">House &amp; connections</h1>
        <p className="setup-intro">
          What used to live in .env and family.json. A value saved here wins over .env; put it back and .env applies again.
        </p>
        {data?.build ? <p className="setup-build">{buildWords(data.build)}</p> : null}
      </header>
      {notice ? <p className="ad-notice" role="status">{notice}</p> : null}
      {data ? (
        <>
          {needsFirstSteps(data) ? <FirstStepsCard data={data} onOpen={setOpen} onSaved={load} /> : null}
          {data.initial_credentials ? <FirstPasswordsLine onDeleted={load} /> : null}
          <RestartBanner data={data} restarting={restarting} onRestart={() => void restart()} />
          <div className="setup-grid" data-open={group ? 'true' : 'false'}>
            <SetupList data={data} open={open} onOpen={setOpen} />
            {group ? (
              <GroupEditor group={group} data={data} onData={accept} onBack={() => setOpen(null)} />
            ) : (
              <div className="card ad-card setup-pick">
                <p className="setup-eyebrow">Pick a connection</p>
                <p>Choose one to see its settings, change them, or put them back to what .env says.</p>
              </div>
            )}
          </div>
          <BackupCard onLoaded={load} />
        </>
      ) : notice ? null : (
        <p className="ad-notice" role="status">Reading the house settings…</p>
      )}
    </section>
  );
}
