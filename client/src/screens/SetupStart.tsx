/**
 * The Keeper's Desk · Setup: first steps (simple setup).
 *
 * A brand-new Burrow is the admin account (admin / admin123) and nobody else.
 * This card sits at the top of Setup until the house is set up: the admin
 * password changed, and at least one of the family added. Each step says
 * where it stands and opens the place that does it; the password is changed
 * right here. Built from the Setup area's own card, field and button patterns.
 */
import { useState, type FormEvent } from 'react';
import { api, type SetupSettings } from '../api.ts';

type Step = { id: 'password' | 'family' | 'house' | 'connect'; title: string; state: string; done: boolean; optional?: true };

/** The steps, in order, each with where it stands now. */
export function firstSteps(data: Pick<SetupSettings, 'house_admin' | 'family_count' | 'settings'>): Step[] {
  const admin = data.house_admin ?? null;
  const family = data.family_count ?? 0;
  const named = data.settings.some((setting) => setting.key === 'BURROW_HOUSE_NAME' && setting.source === 'desk');
  return [
    {
      id: 'password',
      title: 'Change the admin password',
      state: !admin ? 'No admin account' : admin.password === 'default' ? 'Still admin123' : admin.password === 'none' ? 'Not set yet' : 'Changed',
      done: admin?.password === 'set',
    },
    {
      id: 'family',
      title: 'Add the parents and the children',
      state: family === 0 ? 'Nobody yet' : `${family} ${family === 1 ? 'person' : 'people'}`,
      done: family > 0,
    },
    { id: 'house', title: 'Name your house', state: named ? 'Named' : 'Still "The Burrow"', done: named },
    { id: 'connect', title: 'Connect Home Assistant, photos and the calendar', state: 'Whenever you are ready', done: false, optional: true },
  ];
}

/** Shown while the admin password is not the house's own, or nobody of the family has been added. */
export function needsFirstSteps(data: Pick<SetupSettings, 'house_admin' | 'family_count'>): boolean {
  const admin = data.house_admin ?? null;
  return (admin !== null && admin.password !== 'set') || (data.family_count ?? 0) === 0;
}

/** A new admin password, checked as the server checks it, and against the first-run one. */
export function passwordProblem(password: string, again: string): string | null {
  if (password.length < 8) return 'A password needs at least 8 characters.';
  if (password === 'admin123') return 'Choose a password other than admin123.';
  if (password !== again) return 'The two passwords are not the same.';
  return null;
}

function AdminPasswordForm({ adminId, onSaved }: { adminId: string; onSaved: () => void }) {
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');

  async function save(event: FormEvent) {
    event.preventDefault();
    const problem = passwordProblem(password, again);
    if (problem) {
      setNote(problem);
      return;
    }
    setBusy(true);
    setNote('');
    try {
      await api.adminResetSecret(adminId, password);
      setPassword('');
      setAgain('');
      onSaved();
    } catch (error) {
      setNote(error instanceof Error ? error.message : 'The Burrow did not answer.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="setup-start-password" onSubmit={(event) => void save(event)}>
      <label className="ad-field">
        <span>New password</span>
        <input type="password" autoComplete="new-password" value={password} disabled={busy} onChange={(event) => {
          const value = event.currentTarget.value;
          setPassword(value);
        }} />
      </label>
      <label className="ad-field">
        <span>The same again</span>
        <input type="password" autoComplete="new-password" value={again} disabled={busy} onChange={(event) => {
          const value = event.currentTarget.value;
          setAgain(value);
        }} />
      </label>
      <button className="ad-button-primary" type="submit" disabled={busy || !password}>{busy ? 'Saving…' : 'Save the password'}</button>
      {note ? <p className="ad-notice" role="alert">{note}</p> : null}
    </form>
  );
}

export function FirstStepsCard({ data, onOpen, onSaved }: { data: SetupSettings; onOpen: (group: string) => void; onSaved: () => void }) {
  const steps = firstSteps(data);
  const admin = data.house_admin ?? null;
  return (
    <section className="card ad-card setup-start" aria-labelledby="setup-start-heading">
      <div className="ad-card-title">
        <div>
          <p className="setup-eyebrow">First steps</p>
          <h2 id="setup-start-heading">Set up your house</h2>
        </div>
      </div>
      <ol className="setup-start-steps">
        {steps.map((step, index) => (
          <li key={step.id} data-step={step.id} data-done={step.done ? 'true' : 'false'}>
            <span className="setup-start-number" aria-hidden="true">{step.done ? '✓' : index + 1}</span>
            <div className="setup-start-copy">
              <strong>{step.title}{step.optional ? ' (optional)' : ''}</strong>
              <small>{step.state}</small>
              {step.id === 'password' && admin && !step.done ? (
                <>
                  <p className="setup-start-note">
                    The admin account signs in as <code>{admin.username}</code>. It looks after the house and is never shown to the family.
                  </p>
                  <AdminPasswordForm adminId={admin.id} onSaved={onSaved} />
                </>
              ) : null}
            </div>
            {step.id === 'family' ? <a className="ad-button" href="#people">{step.done ? 'See people' : 'Add people'}</a> : null}
            {step.id === 'house' ? <button className="ad-button" type="button" onClick={() => onOpen('house')}>{step.done ? 'Change' : 'Name it'}</button> : null}
            {step.id === 'connect' ? <button className="ad-button" type="button" onClick={() => onOpen('home-assistant')}>Connect</button> : null}
          </li>
        ))}
      </ol>
    </section>
  );
}
