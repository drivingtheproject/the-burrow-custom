/**
 * The Keeper's Desk · Setup (M2): house configuration from a phone, instead of
 * `.env` and `family.json`. Approved mockup: docs/mockups/setup-desk.html.
 *
 * Everything here is driven by `GET /api/admin/settings`: the registry on the
 * server (server/settings/registry.ts) decides which settings exist, how each
 * is typed, and where its value comes from. This file only lays them out.
 */
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { api, isRefusal, type SetupGroup, type SetupSetting, type SetupSettings } from '../api.ts';
import { kept } from '../kept.ts';
import '../setup.css';

// ── pure helpers (tested in test/setup-ui.test.tsx) ──────────────────────────

export const GROUP_GLYPHS: Readonly<Record<string, string>> = {
  house: '🏠',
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
  const quiet = group === 'house' || group === 'network' ? 'Defaults' : group === 'ai' || group === 'voice' ? 'Off' : 'Demo';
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

export function sourceWords(setting: SetupSetting): string {
  if (setting.source === 'desk') return 'Set here';
  if (setting.source === 'env') return 'From .env';
  return 'Default';
}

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

export function TextField({
  setting,
  value,
  onType,
  onReset,
  busy,
  data,
}: {
  setting: SetupSetting;
  value: string;
  onType: (value: string) => void;
  onReset: (key: string) => void;
  busy: boolean;
  data: SetupSettings;
}) {
  const start = startingValue(setting);
  const clearingEnv = value.trim() === '' && start.trim() !== '' && setting.env && !setting.env.blank;
  const listId = setting.kind === 'timezone' ? `setup-tz-${setting.key}` : undefined;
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
      {listId ? (
        <datalist id={listId}>
          {TIMEZONES.map((zone) => <option key={zone} value={zone} />)}
        </datalist>
      ) : null}
      <Help setting={setting} extra={extra} />
      <ResetLink setting={setting} onReset={onReset} busy={busy} />
    </label>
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

  // A different group starts with nothing typed.
  useEffect(() => {
    setEdits({});
    setReplacing(new Set());
    setNotice(null);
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
      setEdits({});
      setReplacing(new Set());
      const later = Object.keys(changes).some((key) => find(answer.settings, key)?.applies === 'restart');
      setNotice(later ? 'Saved. Some of this applies after a restart.' : 'Saved. It applies now.');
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
      onData(await api.adminResetSetting(key));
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
      <div className="ad-fields setup-fields">
        {writable.map((setting) => {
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
          if (setting.kind === 'choice') {
            return <ChoiceField key={setting.key} setting={setting} value={value} onType={(typed) => type(setting.key, typed)} onReset={reset} busy={busy} />;
          }
          return <TextField key={setting.key} setting={setting} value={value} onType={(typed) => type(setting.key, typed)} onReset={reset} busy={busy} data={data} />;
        })}
      </div>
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
      </header>
      {notice ? <p className="ad-notice" role="status">{notice}</p> : null}
      {data ? (
        <>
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
        </>
      ) : notice ? null : (
        <p className="ad-notice" role="status">Reading the house settings…</p>
      )}
    </section>
  );
}
