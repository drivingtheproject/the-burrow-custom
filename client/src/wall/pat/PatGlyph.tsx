/**
 * Pat's mark inside her orb, in each house theme: an owl in the Great Hall, a
 * lantern in the Winter Wood, the sun in the Backyard, a satellite dish in the
 * Galaxy and a light bulb in the Banana Lab. Everyday's orb has no mark.
 *
 * Presentation only, inside the door's button; every colour is a token
 * (--pat-glyph-ink, --pat-glyph-fill) that wall-pat.css paints.
 */
import type { ReactElement } from 'react';
import { useHouseTheme } from '../../theme.ts';

const GLYPHS: Readonly<Record<string, ReactElement>> = {
  'great-hall': (
    <>
      <path className="pg-fill" d="M14 16l7 5h18l7-5v20a16 16 0 0 1-32 0z" />
      <path className="pg-line" d="M14 16l7 5h18l7-5v20a16 16 0 0 1-32 0z" />
      <circle className="pg-eye" cx="23.5" cy="31" r="5.5" />
      <circle className="pg-eye" cx="36.5" cy="31" r="5.5" />
      <circle className="pg-dot" cx="23.5" cy="31" r="2.2" />
      <circle className="pg-dot" cx="36.5" cy="31" r="2.2" />
      <path className="pg-line" d="M28 38l2 3 2-3" />
    </>
  ),
  'winter-wood': (
    <>
      <path className="pg-line" d="M30 8v5M24 13h12l-2 4H26z" />
      <path className="pg-fill" d="M23 17h14l3 22H20z" />
      <path className="pg-line" d="M23 17h14l3 22H20zM20 39h20M26 44h8M30 39v5" />
      <path className="pg-flame" d="M30 22c3.5 4 4.5 7 2.5 10a3.5 3.5 0 0 1-5 0c-2-3-1-6 2.5-10z" />
    </>
  ),
  backyard: (
    <>
      <circle className="pg-fill" cx="30" cy="30" r="11" />
      <circle className="pg-line" cx="30" cy="30" r="11" />
      <path className="pg-line" d="M30 7v7M30 46v7M7 30h7M46 30h7M13.7 13.7l5 5M41.3 41.3l5 5M13.7 46.3l5-5M41.3 18.7l5-5" />
      <path className="pg-line" d="M25.5 32.5a6 6 0 0 0 9 0" />
    </>
  ),
  galaxy: (
    <>
      <path className="pg-fill" d="M14 34a17 17 0 0 0 24-24z" />
      <path className="pg-line" d="M14 34a17 17 0 0 0 24-24zM26 22l10-10M24 46h12M30 40v6" />
      <circle className="pg-dot" cx="37" cy="11" r="2.6" />
      <path className="pg-line" d="M40 19a8 8 0 0 0-7-7M45 17a13 13 0 0 0-10-10" />
    </>
  ),
  'banana-lab': (
    <>
      <path className="pg-fill" d="M22.5 35C19.5 32.5 18 29 18 25.5a12 12 0 0 1 24 0c0 3.5-1.5 7-4.5 9.5v3h-15z" />
      <path className="pg-line" d="M22.5 35C19.5 32.5 18 29 18 25.5a12 12 0 0 1 24 0c0 3.5-1.5 7-4.5 9.5v3h-15zM23 43h14M25 47.5h10" />
      <path className="pg-line" d="M27 30l3-4 3 4M30 26v12" />
    </>
  ),
};

/** Pat's mark in `theme`, or null where her orb has none (Everyday). */
export function patGlyphFor(theme: string): ReactElement | null {
  return GLYPHS[theme] ?? null;
}

export function PatGlyph(): ReactElement | null {
  const theme = useHouseTheme();
  const glyph = patGlyphFor(theme);
  if (!glyph) return null;
  return (
    <svg className="wall-pat-glyph" data-pat-glyph={theme} viewBox="0 0 60 60" aria-hidden="true" focusable="false">
      {glyph}
    </svg>
  );
}
