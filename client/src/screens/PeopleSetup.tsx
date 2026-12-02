/**
 * The Keeper's Desk · Setup (M3): adding a person in one go, taking one out,
 * and starting fresh with a new family. Approved mockup: the "Add a person"
 * screen of docs/mockups/setup-desk.html.
 *
 * The server does every check (server/family/*); these screens collect what it
 * needs, say what will happen, and show a made password exactly once.
 */
import { useEffect, useState, type FormEvent } from 'react';
import {
  api,
  type AdminPerson,
  type FreshMemberDraft,
  type FreshStartAnswer,
  type FreshStartStatus,
  type OnboardDraft,
  type OnboardOptions,
  type PersonHistory,
} from '../api.ts';
import '../setup.css';

export type GuestModule = { id: string; label: string };

export const GLYPHS = ['🦊', '🦡', '🐈', '🐝', '🦉', '🐢', '🌻', '🚀', '🌿', '🧭', '🐉', '🦋', '🐻', '🌙', '⚽', '🎨'] as const;

const FIRST_WORD = /^[a-z][a-z0-9]*$/;

/** The username the desk suggests: the name's first word, lower case, letters and digits only. */
export function usernameFrom(name: string): string {
  const word = (name.trim().split(/\s+/)[0] ?? '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]/g, '');
  return FIRST_WORD.test(word) ? word : '';
}

export type WizardForm = {
  name: string;
  username: string;
  usernameTouched: boolean;
  glyph: string;
  role: 'admin' | 'member' | 'guest';
  birthday: string;
  called: string;
  pronoun: 'her' | 'him';
  passwordMode: 'make' | 'type';
  secret: string;
  pin: string;
  earns: boolean;
  decks: string[];
  speaker: string;
  grants: string[];
};

export function blankWizard(): WizardForm {
  return {
    name: '', username: '', usernameTouched: false, glyph: '🌻', role: 'member', birthday: '', called: '', pronoun: 'her',
    passwordMode: 'make', secret: '', pin: '', earns: true, decks: [], speaker: '', grants: [],
  };
}

/** What a step is missing, in words, or null when it may go on. */
export function stepProblem(step: number, form: WizardForm): string | null {
  if (step === 1) {
    if (!form.name.trim()) return 'Give them a name.';
    if (!/^[a-z][a-z0-9]*(\.[a-z][a-z0-9]*)*$/.test(form.username)) return 'A username is lower case, like mia or mia.smith.';
    if (!form.glyph.trim()) return 'Pick a picture for the wall.';
  }
  if (step === 2 && form.passwordMode === 'type' && form.secret.length < 8) return 'A password needs at least 8 characters.';
  if (step === 3 && form.role !== 'guest' && form.pin && !/^\d{4}$/.test(form.pin)) return 'A wall PIN is four digits.';
  return null;
}

/** The request the wizard sends: only what applies to the role chosen. */
export function draftFrom(form: WizardForm, sort: number): OnboardDraft {
  const family = form.role !== 'guest';
  return {
    name: form.name.trim(),
    username: form.username,
    glyph: form.glyph.trim(),
    role: form.role,
    sort,
    ...(family ? { birthday: form.birthday || null, pronoun: form.pronoun } : {}),
    ...(form.role === 'admin' && form.called.trim() ? { called: form.called.trim() } : {}),
    ...(form.passwordMode === 'make' ? { generate_password: true } : { secret: form.secret }),
    ...(family && form.pin ? { pin: form.pin } : {}),
    ...(form.role === 'member' ? { earns_koin: form.earns } : {}),
    ...(family ? { decks: form.decks, home_speaker: form.speaker || null } : {}),
    ...(form.role === 'guest' ? { grants: form.grants } : {}),
  };
}

const STEP_NAMES = ['Who', 'Sign-in', 'At the wall', 'Check'] as const;
const ROLE_WORDS: Record<WizardForm['role'], { title: string; note: string }> = {
  admin: { title: 'A grown-up keeper', note: 'Can open this desk, set PINs and approve rewards.' },
  member: { title: 'A family member', note: 'Their own tasks, decks and letters. No desk.' },
  guest: { title: 'A guest', note: 'Grandparents, a sitter: only the parts you allow.' },
};

function message(error: unknown): string {
  return error instanceof Error ? error.message : "The Keeper's Desk did not answer.";
}

// ── add a person ─────────────────────────────────────────────────────────────

export function AddPersonWizard({
  nextSort,
  guestModules,
  onDone,
  onCancel,
  initialOptions = null,
}: {
  nextSort: number;
  guestModules: readonly GuestModule[];
  onDone: (person: AdminPerson) => void;
  onCancel: () => void;
  initialOptions?: OnboardOptions | null;
}) {
  const [step, setStep] = useState(1);
  const [form, setForm] = useState<WizardForm>(blankWizard);
  const [options, setOptions] = useState<OnboardOptions | null>(initialOptions);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [made, setMade] = useState<{ person: AdminPerson; password: string | null } | null>(null);

  useEffect(() => {
    if (options) return;
    api.adminOnboardOptions().then(setOptions).catch((error: unknown) => setNotice(message(error)));
  }, []);

  function change<K extends keyof WizardForm>(key: K, value: WizardForm[K]) {
    setForm((current) => {
      const next = { ...current, [key]: value };
      if (key === 'name' && !current.usernameTouched) next.username = usernameFrom(value as string);
      if (key === 'username') next.usernameTouched = true;
      return next;
    });
  }

  function toggle(key: 'decks' | 'grants', id: string, on: boolean) {
    setForm((current) => ({ ...current, [key]: on ? [...current[key], id] : current[key].filter((value) => value !== id) }));
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const problem = stepProblem(step, form);
    if (problem) {
      setNotice(problem);
      return;
    }
    setNotice(null);
    if (step < 4) {
      setStep(step + 1);
      return;
    }
    setBusy(true);
    try {
      setMade(await api.adminOnboard(draftFrom(form, nextSort)));
    } catch (error) {
      setNotice(message(error));
    } finally {
      setBusy(false);
    }
  }

  const name = form.name.trim() || 'them';
  const coin = options?.coin_name ?? 'Burrow Koin';

  if (made) {
    return (
      <section className="card ad-card setup-wizard" aria-labelledby="setup-made-heading">
        <p className="setup-eyebrow">People &amp; secrets</p>
        <h2 id="setup-made-heading">{made.person.glyph} {made.person.name} lives here now</h2>
        {made.password ? (
          <div className="ad-field">
            <span>{made.person.name}'s first password · shown this once</span>
            <p className="setup-pass">{made.password}</p>
            <small>Write it down or hand it over now. The Burrow keeps only a hash; a Keeper can set a new one later.</small>
          </div>
        ) : (
          <p>They sign in as <b>{made.person.username}</b> with the password you typed.</p>
        )}
        <div className="ad-actions">
          <button className="ad-button-primary" type="button" onClick={() => onDone(made.person)}>Done</button>
        </div>
      </section>
    );
  }

  return (
    <form className="card ad-card setup-wizard" onSubmit={submit} aria-labelledby="setup-wizard-heading">
      <div className="setup-steps" aria-label={`Step ${step} of 4`}>
        {STEP_NAMES.map((label, index) => (
          <span
            key={label}
            className="setup-step"
            aria-current={index + 1 === step ? 'step' : undefined}
            data-done={index + 1 < step ? 'true' : 'false'}
          >
            {index + 1} · {label}
          </span>
        ))}
      </div>
      <h2 id="setup-wizard-heading">{['Who are they?', 'How they sign in', form.role === 'guest' ? 'What they may open' : 'At the kitchen wall', 'Check and add'][step - 1]}</h2>

      {step === 1 ? (
        <>
          <div className="ad-fields setup-fields">
            <label className="ad-field">
              <span>Name</span>
              <input value={form.name} autoComplete="off" placeholder="First name" onChange={(event) => { const value = event.currentTarget.value; change('name', value); }} />
            </label>
            <label className="ad-field">
              <span>Username</span>
              <input value={form.username} autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="made from the name" onChange={(event) => { const value = event.currentTarget.value.toLowerCase(); change('username', value); }} />
              <small>Lower case, like mia or mia.smith.</small>
            </label>
            {form.role !== 'guest' ? (
              <label className="ad-field">
                <span>Birthday</span>
                <input type="date" value={form.birthday} onChange={(event) => { const value = event.currentTarget.value; change('birthday', value); }} />
                <small>Optional. Adds a birthday countdown.</small>
              </label>
            ) : null}
            {form.role === 'admin' ? (
              <label className="ad-field">
                <span>The kids call them</span>
                <input value={form.called} maxLength={24} placeholder="Mama, Papa" onChange={(event) => { const value = event.currentTarget.value; change('called', value); }} />
              </label>
            ) : null}
          </div>
          <div className="ad-field">
            <span>Picture on the wall</span>
            <div className="setup-glyphs" role="group" aria-label="Picture on the wall">
              {GLYPHS.map((glyph) => (
                <button key={glyph} type="button" aria-pressed={form.glyph === glyph} aria-label={glyph} onClick={() => change('glyph', glyph)}>{glyph}</button>
              ))}
            </div>
          </div>
          <div className="ad-field">
            <span>They are</span>
            <div className="setup-roles" role="group" aria-label="They are">
              {(['admin', 'member', 'guest'] as const).map((role) => (
                <button key={role} className="setup-role" type="button" aria-pressed={form.role === role} onClick={() => change('role', role)}>
                  <strong>{ROLE_WORDS[role].title}</strong>
                  <small>{ROLE_WORDS[role].note}</small>
                </button>
              ))}
            </div>
          </div>
          {form.role !== 'guest' ? (
            <div className="ad-field">
              <span>Prayed for as</span>
              <span className="setup-seg" role="group" aria-label="Prayed for as">
                <button type="button" aria-pressed={form.pronoun === 'her'} onClick={() => change('pronoun', 'her')}>her (she)</button>
                <button type="button" aria-pressed={form.pronoun === 'him'} onClick={() => change('pronoun', 'him')}>him (he)</button>
              </span>
            </div>
          ) : null}
        </>
      ) : null}

      {step === 2 ? (
        <>
          <p>Everyone signs in on a phone or laptop with a password.{form.role !== 'guest' ? ' The wall uses a PIN instead (next step).' : ''}</p>
          <span className="setup-seg" role="group" aria-label="Password">
            <button type="button" aria-pressed={form.passwordMode === 'make'} onClick={() => change('passwordMode', 'make')}>Make one for me</button>
            <button type="button" aria-pressed={form.passwordMode === 'type'} onClick={() => change('passwordMode', 'type')}>I'll type one</button>
          </span>
          {form.passwordMode === 'make' ? (
            <p>The desk makes one like <b>{options?.suggested_password ?? 'acorn-river-maple-flint-4821'}</b> and shows it once, after {name} is added.</p>
          ) : (
            <label className="ad-field">
              <span>First password · at least 8 characters</span>
              <input type="password" minLength={8} autoComplete="new-password" value={form.secret} onChange={(event) => { const value = event.currentTarget.value; change('secret', value); }} />
            </label>
          )}
        </>
      ) : null}

      {step === 3 && form.role === 'guest' ? (
        <div className="ad-field">
          <span>Parts of the house {name} may open</span>
          <div className="setup-checks">
            {guestModules.length === 0 ? <p>No part of the house can be shared with a guest.</p> : null}
            {guestModules.map((module) => (
              <label key={module.id}>
                <input type="checkbox" checked={form.grants.includes(module.id)} onChange={(event) => { const on = event.currentTarget.checked; toggle('grants', module.id, on); }} />
                {module.label}
              </label>
            ))}
          </div>
        </div>
      ) : null}

      {step === 3 && form.role !== 'guest' ? (
        <>
          <div className="ad-fields setup-fields">
            <label className="ad-field">
              <span>Wall PIN</span>
              <input inputMode="numeric" maxLength={4} autoComplete="off" value={form.pin} placeholder="4 digits, optional" onChange={(event) => { const value = event.currentTarget.value.replace(/\D/g, ''); change('pin', value); }} />
              <small>Opens their list and the shop at the kitchen wall. Each person needs a different one.</small>
            </label>
            <label className="ad-field">
              <span>Home speaker</span>
              <select value={form.speaker} onChange={(event) => { const value = event.currentTarget.value; change('speaker', value); }}>
                <option value="">None yet</option>
                {(options?.speakers ?? []).map((speaker) => <option key={speaker.id} value={speaker.id}>{speaker.name}</option>)}
              </select>
              <small>Where "play my music" goes.</small>
            </label>
          </div>
          {form.role === 'member' ? (
            <div className="ad-field">
              <span>Earns {coin} for jobs</span>
              <span className="setup-seg" role="group" aria-label={`Earns ${coin}`}>
                <button type="button" aria-pressed={form.earns} onClick={() => change('earns', true)}>Yes</button>
                <button type="button" aria-pressed={!form.earns} onClick={() => change('earns', false)}>No</button>
              </span>
            </div>
          ) : null}
          <div className="ad-field">
            <span>Remembrall decks</span>
            <div className="setup-checks">
              {(options?.decks ?? []).length === 0 ? <p>No decks on the shelf yet.</p> : null}
              {(options?.decks ?? []).map((deck) => (
                <label key={deck.id}>
                  <input type="checkbox" checked={form.decks.includes(deck.id)} onChange={(event) => { const on = event.currentTarget.checked; toggle('decks', deck.id, on); }} />
                  {deck.name}
                </label>
              ))}
            </div>
          </div>
        </>
      ) : null}

      {step === 4 ? (
        <>
          <dl className="setup-review">
            <div><dt>Name</dt><dd>{form.glyph} {form.name.trim()} ({form.username})</dd></div>
            <div><dt>They are</dt><dd>{ROLE_WORDS[form.role].title}</dd></div>
            {form.role !== 'guest' ? <div><dt>Birthday</dt><dd>{form.birthday || 'not given'}</dd></div> : null}
            <div><dt>Password</dt><dd>{form.passwordMode === 'make' ? 'Made by the desk · shown once' : 'Typed by you'}</dd></div>
            {form.role !== 'guest' ? (
              <div>
                <dt>At the wall</dt>
                <dd>
                  {[
                    form.pin ? 'PIN set' : 'no PIN yet',
                    form.role === 'member' ? (form.earns ? `earns ${coin}` : `no ${coin}`) : null,
                    form.speaker ? `${options?.speakers.find((speaker) => speaker.id === form.speaker)?.name ?? 'a'} speaker` : null,
                  ].filter(Boolean).join(' · ')}
                </dd>
              </div>
            ) : null}
            {form.role !== 'guest' ? (
              <div><dt>Decks</dt><dd>{form.decks.map((id) => options?.decks.find((deck) => deck.id === id)?.name ?? id).join(', ') || 'none'}</dd></div>
            ) : (
              <div><dt>May open</dt><dd>{form.grants.map((id) => guestModules.find((module) => module.id === id)?.label ?? id).join(', ') || 'Home only'}</dd></div>
            )}
          </dl>
          <p>Nothing is made until you press the button. If any part is refused, nothing is kept.</p>
        </>
      ) : null}

      {notice ? <p className="ad-notice" role="status">{notice}</p> : null}
      <div className="ad-actions">
        {step > 1 ? (
          <button className="ad-button" type="button" disabled={busy} onClick={() => { setNotice(null); setStep(step - 1); }}>Back</button>
        ) : (
          <button className="ad-button" type="button" onClick={onCancel}>Cancel</button>
        )}
        <button className="ad-button-primary" type="submit" disabled={busy}>
          {step < 4 ? 'Next' : busy ? 'Adding…' : `Add ${name} to the house`}
        </button>
      </div>
    </form>
  );
}

// ── take someone out ─────────────────────────────────────────────────────────

export function RemovePerson({
  person,
  onChanged,
  onRemoved,
}: {
  person: AdminPerson;
  onChanged: () => void;
  onRemoved: () => void;
}) {
  const [history, setHistory] = useState<PersonHistory | null>(null);
  const [confirming, setConfirming] = useState<'archive' | 'delete' | null>(null);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    setHistory(null);
    setConfirming(null);
    setTyped('');
    setNotice(null);
    api.adminPersonHistory(person.id).then(setHistory).catch((error: unknown) => setNotice(message(error)));
  }, [person.id, person.disabled_at]);

  async function act(kind: 'archive' | 'restore' | 'delete') {
    if (busy) return;
    setBusy(true);
    setNotice(null);
    try {
      if (kind === 'delete') {
        await api.adminDeletePerson(person.id);
        onRemoved();
        return;
      }
      if (kind === 'archive') await api.adminDisablePerson(person.id);
      else await api.adminEnablePerson(person.id);
      setConfirming(null);
      onChanged();
    } catch (error) {
      setNotice(message(error));
    } finally {
      setBusy(false);
    }
  }

  const archived = person.disabled_at !== null;
  return (
    <section className="setup-remove" aria-labelledby={`setup-remove-${person.id}`}>
      <h3 id={`setup-remove-${person.id}`}>{archived ? `${person.name} is archived` : `Take ${person.name} out of the house`}</h3>
      {archived ? (
        <>
          <p>They cannot sign in and are off every list and the wall. Everything they did is kept.</p>
          <div className="ad-actions">
            <button className="ad-button" type="button" disabled={busy} onClick={() => void act('restore')}>Bring {person.name} back</button>
          </div>
        </>
      ) : confirming === 'archive' ? (
        <>
          <p>Archive {person.name}? They stop being able to sign in and leave every list and the wall. Nothing they did is lost, and you can bring them back.</p>
          <div className="ad-actions">
            <button className="ad-button-primary" type="button" disabled={busy} onClick={() => void act('archive')}>Yes, archive {person.name}</button>
            <button className="ad-button" type="button" disabled={busy} onClick={() => setConfirming(null)}>Go back</button>
          </div>
        </>
      ) : confirming === 'delete' ? (
        <>
          <p>Delete {person.name} for good? Their card, PIN, decks and speaker go, and this cannot be undone. Type their name to confirm.</p>
          <label className="ad-field">
            <span>Type {person.name}</span>
            <input value={typed} autoComplete="off" onChange={(event) => { const value = event.currentTarget.value; setTyped(value); }} />
          </label>
          <div className="ad-actions">
            <button className="ad-button-primary" type="button" disabled={busy || typed.trim() !== person.name} onClick={() => void act('delete')}>
              Delete {person.name} for good
            </button>
            <button className="ad-button" type="button" disabled={busy} onClick={() => { setConfirming(null); setTyped(''); }}>Go back</button>
          </div>
        </>
      ) : (
        <>
          <p>
            <b>Archive</b> is the usual way: they leave every list and the wall, and everything they did is kept.
            {history?.deletable ? ' They have no history yet, so they can also be deleted for good.' : ''}
          </p>
          {history && !history.deletable ? (
            <p className="setup-quiet">
              Cannot be deleted for good: {history.reason === 'they have history in the house' ? `they have history (${history.history.join(', ')}).` : `${history.reason}.`}
            </p>
          ) : null}
          <div className="ad-actions">
            <button className="ad-button" type="button" disabled={busy || history?.reason === 'you cannot remove yourself' || history?.reason === 'make someone else a keeper first'} onClick={() => setConfirming('archive')}>
              Archive {person.name}
            </button>
            {history?.deletable ? (
              <button className="ad-button" type="button" disabled={busy} onClick={() => setConfirming('delete')}>Delete for good…</button>
            ) : null}
          </div>
        </>
      )}
      {notice ? <p className="ad-notice" role="status">{notice}</p> : null}
    </section>
  );
}

// ── start fresh ──────────────────────────────────────────────────────────────

type FreshRow = FreshMemberDraft & { key: number; usernameTouched: boolean };

let freshKey = 0;
function freshRow(role: 'admin' | 'member' = 'member'): FreshRow {
  freshKey += 1;
  return { key: freshKey, name: '', username: '', role, glyph: role === 'admin' ? '🌿' : '🌻', birthday: '', pin: '', earns_koin: role === 'member', usernameTouched: false };
}

/** The rows worth sending: the ones with a name. */
export function freshMembers(rows: readonly FreshRow[]): FreshMemberDraft[] {
  return rows
    .filter((row) => row.name.trim())
    .map((row) => ({
      name: row.name.trim(),
      username: row.username,
      role: row.role,
      glyph: row.glyph,
      birthday: row.birthday || null,
      pin: row.pin || null,
      earns_koin: row.role === 'member' && row.earns_koin === true,
    }));
}

export function FreshStartCard() {
  const [status, setStatus] = useState<FreshStartStatus | null>(null);
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<FreshRow[]>(() => [freshRow('admin'), freshRow('member')]);
  const [demo, setDemo] = useState<'on' | 'off'>('off');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [answer, setAnswer] = useState<FreshStartAnswer | null>(null);

  function load() {
    api.adminFreshStart().then(setStatus).catch((error: unknown) => setNotice(message(error)));
  }
  useEffect(load, []);

  function change(key: number, patch: Partial<FreshRow>) {
    setRows((current) => current.map((row) => {
      if (row.key !== key) return row;
      const next = { ...row, ...patch };
      if (patch.name !== undefined && !row.usernameTouched) next.username = usernameFrom(patch.name);
      if (patch.username !== undefined) next.usernameTouched = true;
      return next;
    }));
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setNotice(null);
    try {
      setAnswer(await api.adminRequestFreshStart(freshMembers(rows), confirm, demo));
      load();
    } catch (error) {
      setNotice(message(error));
    } finally {
      setBusy(false);
    }
  }

  async function cancel() {
    setBusy(true);
    try {
      await api.adminCancelFreshStart();
      setAnswer(null);
      load();
    } catch (error) {
      setNotice(message(error));
    } finally {
      setBusy(false);
    }
  }

  if (answer) {
    return (
      <section className="card ad-card setup-fresh" aria-labelledby="setup-fresh-heading">
        <p className="setup-eyebrow">Start fresh</p>
        <h2 id="setup-fresh-heading">{answer.restarting ? 'The Burrow is restarting with your family' : 'Waiting for a restart'}</h2>
        <p>
          {answer.restarting
            ? 'In a moment the old house is archived and yours begins. Sign in again if the page asks.'
            : 'Restart The Burrow where it runs (docker compose restart, or systemctl restart burrow). The old house is archived as it starts.'}
        </p>
        <div className="ad-field">
          <span>First passwords · shown this once</span>
          <dl className="setup-review">
            {answer.passwords.map((entry) => (
              <div key={entry.username}><dt>{entry.name} ({entry.username})</dt><dd className="setup-pass-inline">{entry.password}</dd></div>
            ))}
          </dl>
          <small>Write these down now. You keep your own password.</small>
        </div>
      </section>
    );
  }

  return (
    <section className="card ad-card setup-fresh" aria-labelledby="setup-fresh-heading">
      <div className="ad-card-title">
        <div>
          <p className="setup-eyebrow">Start fresh</p>
          <h2 id="setup-fresh-heading">Replace the sample family with yours</h2>
        </div>
      </div>
      {status?.pending ? (
        <>
          <p className="setup-quiet">A fresh start is waiting for a restart (asked {status.requested_at ? new Date(status.requested_at).toLocaleString() : 'earlier'}).</p>
          <div className="ad-actions"><button className="ad-button" type="button" disabled={busy} onClick={() => void cancel()}>Cancel the fresh start</button></div>
        </>
      ) : !open ? (
        <>
          <p>
            Archives this whole house (every person, list, letter and coin) and begins again with the people you list here.
            You stay a Keeper with your own password; settings and connections carry over. The old database is kept as a backup.
          </p>
          {status?.failed ? <p className="setup-warn">The last fresh start failed; the server log says why.</p> : null}
          <div className="ad-actions"><button className="ad-button" type="button" onClick={() => setOpen(true)}>Start fresh…</button></div>
        </>
      ) : (
        <form className="setup-fresh-form" onSubmit={submit}>
          <p>You stay as a Keeper, with your own password. Add everyone else:</p>
          {rows.map((row, index) => (
            <fieldset key={row.key} className="setup-fresh-row">
              <legend>Person {index + 1}</legend>
              <div className="ad-fields setup-fields">
                <label className="ad-field"><span>Name</span><input value={row.name} onChange={(event) => { const value = event.currentTarget.value; change(row.key, { name: value }); }} /></label>
                <label className="ad-field"><span>Username</span><input value={row.username} autoCapitalize="none" onChange={(event) => { const value = event.currentTarget.value.toLowerCase(); change(row.key, { username: value }); }} /></label>
                <label className="ad-field">
                  <span>They are</span>
                  <select value={row.role} onChange={(event) => { const value = event.currentTarget.value as 'admin' | 'member'; change(row.key, { role: value, earns_koin: value === 'member' }); }}>
                    <option value="member">A family member</option>
                    <option value="admin">A grown-up keeper</option>
                  </select>
                </label>
                <label className="ad-field"><span>Picture</span><input value={row.glyph} maxLength={4} onChange={(event) => { const value = event.currentTarget.value; change(row.key, { glyph: value }); }} /></label>
                <label className="ad-field"><span>Birthday</span><input type="date" value={row.birthday ?? ''} onChange={(event) => { const value = event.currentTarget.value; change(row.key, { birthday: value }); }} /></label>
                <label className="ad-field"><span>Wall PIN</span><input inputMode="numeric" maxLength={4} value={row.pin ?? ''} placeholder="optional" onChange={(event) => { const value = event.currentTarget.value.replace(/\D/g, ''); change(row.key, { pin: value }); }} /></label>
              </div>
              <div className="ad-actions">
                {row.role === 'member' ? (
                  <label className="setup-inline-check">
                    <input type="checkbox" checked={row.earns_koin === true} onChange={(event) => { const on = event.currentTarget.checked; change(row.key, { earns_koin: on }); }} /> Earns coins for jobs
                  </label>
                ) : null}
                <button className="setup-link" type="button" onClick={() => setRows((current) => current.filter((candidate) => candidate.key !== row.key))}>Remove this row</button>
              </div>
            </fieldset>
          ))}
          <div className="ad-actions">
            <button className="ad-button" type="button" onClick={() => setRows((current) => [...current, freshRow('member')])}>Add another person</button>
          </div>
          <label className="setup-inline-check">
            <input type="checkbox" checked={demo === 'off'} onChange={(event) => { const on = event.currentTarget.checked; setDemo(on ? 'off' : 'on'); }} /> Turn off the demo stand-ins (sample events, photos and coins)
          </label>
          <label className="ad-field">
            <span>Type "start fresh" to confirm</span>
            <input value={confirm} autoComplete="off" autoCapitalize="none" onChange={(event) => { const value = event.currentTarget.value; setConfirm(value); }} />
          </label>
          {notice ? <p className="ad-notice" role="status">{notice}</p> : null}
          <div className="ad-actions">
            <button className="ad-button-primary" type="submit" disabled={busy || confirm.trim().toLowerCase() !== 'start fresh'}>
              {busy ? 'Getting ready…' : 'Start fresh with this family'}
            </button>
            <button className="ad-button" type="button" disabled={busy} onClick={() => setOpen(false)}>Not now</button>
          </div>
        </form>
      )}
      {notice && !open ? <p className="ad-notice" role="status">{notice}</p> : null}
    </section>
  );
}
