/**
 * The Keeper's Desk · Setup, M8: take the house away and bring its setup back.
 *
 * Under the Setup list: download the export (everything the family made, as a
 * .tar.gz), download the settings bundle (plain settings, the roster and the
 * Map's words, never a secret), and load a bundle after seeing every change it
 * would make. Above it, when the seed's file of first passwords is still beside
 * the database, a line offering to delete it. Built from the Setup area's own
 * card, field and button patterns (approved mockup: docs/mockups/setup-desk.html).
 */
import { useState, type ChangeEvent } from 'react';
import { api, type BundleLine, type BundlePreview } from '../api.ts';

function message(error: unknown): string {
  return error instanceof Error ? error.message : 'The Burrow did not answer.';
}

// ── pure helpers (tested in test/setup-backup-ui.test.tsx) ───────────────────

/** A line of the preview in words: what it is, and what would happen to it. */
export function bundleLineWords(line: BundleLine): string {
  switch (line.status) {
    case 'change':
      return `${line.label}: ${line.before ? `${line.before} → ` : ''}${line.after === '' || line.after === null ? '(blank)' : line.after}`;
    case 'same':
      return `${line.label}: already ${line.after === '' || line.after === null ? 'blank' : line.after}`;
    case 'unknown':
      return `${line.label}: left out, ${line.problem ?? 'not known here'}`;
    case 'skipped':
      return `${line.label}: left out, ${line.problem ?? 'not carried'}`;
    case 'invalid':
      return `${line.label}: cannot be loaded, ${line.problem ?? 'not valid here'}`;
  }
}

/** The one line above the list: how much would change, and what stops it. */
export function bundleSummary(preview: BundlePreview): string {
  const from = preview.house ? `From ${preview.house}` : 'From the bundle';
  if (preview.problems) return `${from}: ${preview.problems} line${preview.problems === 1 ? '' : 's'} cannot be loaded here, so nothing will be.`;
  if (!preview.changes) return `${from}: this house already has every setting in it.`;
  return `${from}: ${preview.changes} change${preview.changes === 1 ? '' : 's'} to make here.`;
}

/** The file's text as a bundle, or why not. */
export function readBundleFile(text: string): { bundle: unknown } | { problem: string } {
  try {
    const bundle: unknown = JSON.parse(text);
    if (!bundle || typeof bundle !== 'object' || (bundle as { kind?: unknown }).kind !== 'burrow-config') {
      return { problem: 'That file is not a Burrow settings bundle.' };
    }
    return { bundle };
  } catch {
    return { problem: 'That file is not a settings bundle: it is not JSON.' };
  }
}

// ── the pieces ───────────────────────────────────────────────────────────────

export function FirstPasswordsLine({ onDeleted }: { onDeleted: () => void }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  return (
    <div className="card ad-card setup-first-passwords" role="note">
      <p>
        <strong>The first passwords are still in a file.</strong> The setup wrote everyone&apos;s first password to{' '}
        <code>initial-credentials.txt</code> beside the database. Once everyone has signed in and chosen their own, delete it.
      </p>
      {problem ? <p className="ad-notice" role="alert">{problem}</p> : null}
      <div className="ad-actions">
        <button className="ad-button" type="button" disabled={busy} onClick={() => {
          setBusy(true);
          setProblem('');
          api.adminDeleteInitialCredentials().then(onDeleted, (error: unknown) => {
            setProblem(message(error));
            setBusy(false);
          });
        }}>
          {busy ? 'Deleting…' : 'Delete the file'}
        </button>
      </div>
    </div>
  );
}

function PreviewList({ title, lines }: { title: string; lines: BundleLine[] }) {
  const worth = lines.filter((line) => line.status !== 'same');
  if (!lines.length) return null;
  return (
    <div className="setup-bundle-part">
      <p className="setup-eyebrow">{title} · {lines.length - worth.length} already the same</p>
      {worth.length ? (
        <ul className="setup-bundle-lines">
          {worth.map((line) => (
            <li key={`${title}:${line.key}`} data-status={line.status}>
              <span className="setup-bundle-mark" aria-hidden="true">{line.status === 'change' ? '→' : line.status === 'invalid' ? '!' : '–'}</span>
              {bundleLineWords(line)}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

export function BundlePreviewCard({ preview, busy, onApply, onCancel }: { preview: BundlePreview; busy: boolean; onApply: () => void; onCancel: () => void }) {
  return (
    <div className="setup-bundle-preview" aria-live="polite">
      <p><strong>{bundleSummary(preview)}</strong></p>
      <PreviewList title="Settings" lines={preview.settings} />
      <PreviewList title="Map rooms" lines={preview.rooms} />
      <PreviewList title="Home Assistant areas" lines={preview.areas} />
      {preview.family.only_in_bundle.length || preview.family.only_here.length ? (
        <div className="setup-bundle-part">
          <p className="setup-eyebrow">People · compared, never changed</p>
          <ul className="setup-bundle-lines">
            {preview.family.only_in_bundle.length ? <li data-status="unknown">Only in the bundle: {preview.family.only_in_bundle.join(', ')}. Add them under People.</li> : null}
            {preview.family.only_here.length ? <li data-status="unknown">Only here: {preview.family.only_here.join(', ')}.</li> : null}
          </ul>
        </div>
      ) : null}
      {preview.secrets_to_enter.length ? (
        <p className="setup-bundle-secrets">
          Not in any bundle, so enter them again after loading: {preview.secrets_to_enter.map((secret) => secret.label).join(', ')}.
        </p>
      ) : null}
      <div className="ad-actions">
        <button className="ad-button-primary" type="button" disabled={busy || preview.problems > 0 || preview.changes === 0} onClick={onApply}>
          {busy ? 'Loading…' : preview.changes ? `Load ${preview.changes} change${preview.changes === 1 ? '' : 's'}` : 'Nothing to load'}
        </button>
        <button className="ad-button" type="button" disabled={busy} onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}

export function BackupCard({ onLoaded }: { onLoaded: () => void }) {
  const [bundle, setBundle] = useState<unknown>(null);
  const [preview, setPreview] = useState<BundlePreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');

  async function choose(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    setNotice('');
    setPreview(null);
    if (file.size > 1_000_000) {
      setNotice('That file is too large to be a settings bundle.');
      return;
    }
    const read = readBundleFile(await file.text());
    if ('problem' in read) {
      setNotice(read.problem);
      return;
    }
    setBusy(true);
    try {
      setPreview(await api.adminPreviewBundle(read.bundle));
      setBundle(read.bundle);
    } catch (error) {
      setNotice(message(error));
    } finally {
      setBusy(false);
    }
  }

  async function apply() {
    if (!bundle || busy) return;
    setBusy(true);
    setNotice('');
    try {
      const answer = await api.adminApplyBundle(bundle);
      const { settings, rooms, areas } = answer.applied;
      setNotice(`Loaded: ${settings} setting${settings === 1 ? '' : 's'}, ${rooms} room name${rooms === 1 ? '' : 's'}, ${areas} area${areas === 1 ? '' : 's'}.`);
      setPreview(null);
      setBundle(null);
      onLoaded();
    } catch (error) {
      setNotice(message(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card ad-card setup-backup" aria-labelledby="setup-backup-heading">
      <div className="ad-card-title">
        <div>
          <p className="setup-eyebrow">Backup &amp; move</p>
          <h2 id="setup-backup-heading">Take the house with you</h2>
        </div>
      </div>
      <div className="setup-backup-rows">
        <div>
          <p><strong>Everything the family made</strong>: people, cards, letters, tasks, the calendar, pictures. The same export the nightly backup writes, as one .tar.gz file.</p>
          <a className="ad-button" href="/api/admin/export" download>Download the export</a>
        </div>
        <div>
          <p><strong>The setup</strong>: the settings saved here, the family&apos;s roster and the Map&apos;s room names. No password, PIN or secret is in it.</p>
          <a className="ad-button" href="/api/admin/config-bundle" download="burrow-settings.json">Download the settings bundle</a>
        </div>
        <div>
          <p><strong>Load a settings bundle</strong> from this or another Burrow. You see every change before anything is saved.</p>
          <label className="ad-button setup-file">
            <input type="file" accept="application/json,.json" disabled={busy} onChange={(event) => void choose(event)} />
            {busy && !preview ? 'Reading…' : 'Choose a bundle…'}
          </label>
        </div>
      </div>
      {notice ? <p className="ad-notice" role="status">{notice}</p> : null}
      {preview ? <BundlePreviewCard preview={preview} busy={busy} onApply={() => void apply()} onCancel={() => { setPreview(null); setBundle(null); }} /> : null}
    </section>
  );
}
