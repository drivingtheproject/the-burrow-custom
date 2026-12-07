/**
 * The Map's walking trail in each house theme: where someone is about, the
 * Map leaves a short trail of steps. Everyday and the Great Hall leave
 * footprints; the Winter Wood snowflakes, the Backyard paw prints, the Galaxy
 * stars and the Banana Lab little bananas. Each is drawn in the footprint's own
 * 9 by 15 box, so the trail's placement (marks.ts roomFootprints, Map.tsx
 * footprintPosition) and its walking animation are the same in every theme.
 *
 * No colour here: `step-fill` and `step-line` are painted by the Map's CSS.
 */
import type { ReactElement } from 'react';
import { useHouseTheme } from '../../theme.ts';
import { PRINT_PATH } from './glyphs.tsx';

type StepPart = { d: string; line?: true };

const STEPS: Readonly<Record<string, readonly StepPart[]>> = {
  base: [{ d: PRINT_PATH }],
  'great-hall': [{ d: PRINT_PATH }],
  'winter-wood': [
    { d: 'M4.5 3.2v8.6M0.8 5.35l7.4 4.3M0.8 9.65l7.4-4.3M3.4 3.9l1.1.8 1.1-.8M3.4 11.1l1.1-.8 1.1.8', line: true },
  ],
  backyard: [
    { d: 'M4.5 7.6c1.8 0 3.1 1.4 3.1 3.2 0 1.6-1.3 2.6-3.1 2.6s-3.1-1-3.1-2.6c0-1.8 1.3-3.2 3.1-3.2z' },
    { d: 'M1.5 4.9a1.15 1.3 0 1 0 0.01 0zM3.3 2.7a1.15 1.3 0 1 0 0.01 0zM5.7 2.7a1.15 1.3 0 1 0 0.01 0zM7.5 4.9a1.15 1.3 0 1 0 0.01 0z' },
  ],
  galaxy: [
    { d: 'M4.5 2.2L5.5 6.5 8.6 7.5 5.5 8.5 4.5 12.8 3.5 8.5 0.4 7.5 3.5 6.5z' },
    { d: 'M7.4 12.4a.9.9 0 1 0 .01 0z' },
  ],
  'banana-lab': [
    { d: 'M2.2 2.6c-1.3 4.6.2 8.9 4.6 10.5.6.2.9-.4.5-.8C4.6 10.6 3.6 7.4 3.9 3.3z' },
    { d: 'M2.2 2.6l-.2-1.4 1.4.3.5 1.8z' },
  ],
};

/** The parts of one step in `theme`: Everyday's footprint for anything unknown. */
export function stepParts(theme: string): readonly StepPart[] {
  return STEPS[theme] ?? STEPS.base!;
}

/** One step of the trail, in the theme on screen. */
export function StepGlyph(): ReactElement {
  const theme = useHouseTheme();
  const parts = stepParts(theme);
  return (
    <svg viewBox="0 0 9 15" aria-hidden="true" data-step={theme}>
      {parts.map((part, index) => <path key={index} className={part.line ? 'step-line' : 'step-fill'} d={part.d} />)}
    </svg>
  );
}

/** Two steps, for a key that explains the trail: `size` is each step's height in px. */
export function StepPair({ size = 22 }: { size?: number }): ReactElement {
  const width = Math.round(size * 9 / 15);
  return (
    <span className="step-pair" aria-hidden="true">
      <span style={{ left: 4, top: 4, width, height: size, transform: 'rotate(-10deg)' }}><StepGlyph /></span>
      <span style={{ left: 4 + width + 3, top: Math.round(size * 0.7), width, height: size, transform: 'rotate(10deg)' }}><StepGlyph /></span>
    </span>
  );
}
