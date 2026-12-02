/**
 * The Keeper's Desk · Setup, M8: what the Backup & move card says and sends.
 */
import { describe, expect, test } from 'bun:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { BundlePreview } from '../client/src/api.ts';
import { BackupCard, BundlePreviewCard, bundleLineWords, bundleSummary, FirstPasswordsLine, readBundleFile } from '../client/src/screens/SetupBackup.tsx';

const PREVIEW: BundlePreview = {
  house: 'The Dubey Den',
  exported_at: '2026-12-02T10:00:00.000Z',
  settings: [
    { key: 'BURROW_HOUSE_NAME', label: 'House name', status: 'change', before: null, after: 'The Dubey Den' },
    { key: 'BURROW_COIN_NAME', label: 'Coin name', status: 'same', before: 'Laddoo', after: 'Laddoo' },
    { key: 'BURROW_NEW', label: 'BURROW_NEW', status: 'unknown', problem: 'this Burrow has no such setting' },
  ],
  rooms: [{ key: 'kids-1', label: 'Kids Room 1', status: 'change', before: 'Kids Room 1', after: "Aarav's Room" }],
  areas: [],
  family: { in_bundle: 4, only_in_bundle: ['Aarav'], only_here: [] },
  secrets_to_enter: [{ key: 'BURROW_HASS_TOKEN', label: 'Access token' }],
  changes: 2,
  problems: 0,
};

describe('the words', () => {
  test('each line says what would happen to it', () => {
    expect(bundleLineWords(PREVIEW.settings[0]!)).toBe('House name: The Dubey Den');
    expect(bundleLineWords(PREVIEW.rooms[0]!)).toBe("Kids Room 1: Kids Room 1 → Aarav's Room");
    expect(bundleLineWords(PREVIEW.settings[1]!)).toBe('Coin name: already Laddoo');
    expect(bundleLineWords(PREVIEW.settings[2]!)).toBe('BURROW_NEW: left out, this Burrow has no such setting');
    expect(bundleLineWords({ key: 'X', label: 'Features', status: 'invalid', problem: 'telly is not a feature' })).toBe('Features: cannot be loaded, telly is not a feature');
    expect(bundleLineWords({ key: 'X', label: 'Demo', status: 'change', before: 'off', after: '' })).toBe('Demo: off → (blank)');
  });

  test('the summary counts the changes, and a problem stops all of them', () => {
    expect(bundleSummary(PREVIEW)).toBe('From The Dubey Den: 2 changes to make here.');
    expect(bundleSummary({ ...PREVIEW, changes: 0 })).toBe('From The Dubey Den: this house already has every setting in it.');
    expect(bundleSummary({ ...PREVIEW, problems: 1 })).toBe('From The Dubey Den: 1 line cannot be loaded here, so nothing will be.');
  });

  test('a file is read as a bundle only when it is one', () => {
    expect(readBundleFile('{"kind":"burrow-config","version":1}')).toEqual({ bundle: { kind: 'burrow-config', version: 1 } });
    expect(readBundleFile('{"kind":"other"}')).toEqual({ problem: 'That file is not a Burrow settings bundle.' });
    expect(readBundleFile('not json')).toEqual({ problem: 'That file is not a settings bundle: it is not JSON.' });
  });
});

describe('the pieces', () => {
  test('the card offers both downloads as plain links and a file to load', () => {
    const html = renderToStaticMarkup(createElement(BackupCard, { onLoaded: () => {} }));
    expect(html).toContain('href="/api/admin/export" download=""');
    expect(html).toContain('href="/api/admin/config-bundle" download="burrow-settings.json"');
    expect(html).toContain('type="file" accept="application/json,.json"');
    expect(html).toContain('No password, PIN or secret is in it.');
  });

  test('the preview lists only what differs, names the people and the secrets, and loads only when it can', () => {
    const html = renderToStaticMarkup(createElement(BundlePreviewCard, { preview: PREVIEW, busy: false, onApply: () => {}, onCancel: () => {} }));
    expect(html).toContain('Settings · 1 already the same');
    expect(html).not.toContain('Coin name: already');
    expect(html).toContain('Only in the bundle: Aarav. Add them under People.');
    expect(html).toContain('enter them again after loading: Access token.');
    expect(html).toContain('>Load 2 changes</button>');
    const stuck = renderToStaticMarkup(createElement(BundlePreviewCard, { preview: { ...PREVIEW, problems: 1 }, busy: false, onApply: () => {}, onCancel: () => {} }));
    expect(stuck).toMatch(/<button class="ad-button-primary" type="button" disabled="">Load 2 changes<\/button>/);
  });

  test('the first passwords line names the file and offers to delete it', () => {
    const html = renderToStaticMarkup(createElement(FirstPasswordsLine, { onDeleted: () => {} }));
    expect(html).toContain('<code>initial-credentials.txt</code>');
    expect(html).toContain('Delete the file');
  });
});
