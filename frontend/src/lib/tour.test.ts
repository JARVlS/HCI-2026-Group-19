import { describe, expect, it } from 'vitest';
import { clampStep, GAP, onScreen, placeCard, resumeStep } from './tour';

const VIEW = { width: 1200, height: 800 };
const CARD = { width: 400, height: 200 };
const overlaps = (a: { left: number; top: number; width: number; height: number }, b: { left: number; top: number; width: number; height: number }) =>
  a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height;

describe('tour: the step model', () => {
  it('a step stays inside the tour', () => {
    expect(clampStep(3, 13)).toBe(3);
    expect(clampStep(40, 13)).toBe(12);
    expect(clampStep(-2, 13)).toBe(0);
    expect(clampStep(NaN, 13)).toBe(0);
    expect(clampStep(2, 0)).toBe(0);
  });

  it('resumes at a saved step; nothing or junk resumes at the start', () => {
    expect(resumeStep('4')).toBe(4);
    expect(resumeStep(null)).toBe(0);
    expect(resumeStep('')).toBe(0);
    expect(resumeStep('x')).toBe(0);
    expect(resumeStep('-3')).toBe(0);
    expect(resumeStep('2.5')).toBe(0);
  });
});

describe('tour: where the card goes', () => {
  it('no target, or one off screen or of no size: centred', () => {
    expect(placeCard(null, CARD, VIEW)).toEqual({ side: 'centre', left: 400, top: 300 });
    expect(placeCard({ left: 1300, top: 10, width: 300, height: 400 }, CARD, VIEW).side).toBe('centre');
    expect(placeCard({ left: 10, top: 10, width: 0, height: 0 }, CARD, VIEW).side).toBe('centre');
    expect(onScreen({ left: 10, top: -500, width: 100, height: 100 }, VIEW)).toBe(false);
  });

  it('beside the target, never over it: below, else above, else to the side', () => {
    const top = { left: 0, top: 0, width: 1200, height: 40 };
    const bottom = { left: 100, top: 700, width: 700, height: 80 };
    const pane = { left: 800, top: 40, width: 400, height: 740 };
    expect(placeCard(top, CARD, VIEW).side).toBe('below');
    expect(placeCard(bottom, CARD, VIEW).side).toBe('above');
    const p = placeCard(pane, CARD, VIEW);
    expect(p.side).toBe('left');
    for (const t of [top, bottom, pane]) {
      const c = placeCard(t, CARD, VIEW);
      expect(overlaps({ ...c, ...CARD }, t), JSON.stringify(t)).toBe(false);
      expect(c.left).toBeGreaterThanOrEqual(GAP);
      expect(c.left + CARD.width).toBeLessThanOrEqual(VIEW.width - GAP);
    }
  });

  it('a target that leaves no room on any side: centred', () => {
    expect(placeCard({ left: 20, top: 20, width: 1160, height: 760 }, CARD, VIEW).side).toBe('centre');
  });

  it('on a phone the card stays inside the window along its side', () => {
    const phone = { width: 390, height: 844 };
    const c = placeCard({ left: 300, top: 790, width: 80, height: 30 }, { width: 366, height: 260 }, phone);
    expect(c.side).toBe('above');
    expect(c.left).toBe(GAP);
  });
});
