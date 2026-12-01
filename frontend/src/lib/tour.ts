/**
 * The guided tour (IMPLEMENTATION_PLAN.md M11 U1): a newcomer meets one idea at a time, at the
 * place in the interface where it lives. The steps are the `?` sheet's concepts (one list,
 * `designs/ascii/Concepts.tsx`) after a welcome step; this file is the part without React: where
 * a visit resumes, and where the card goes next to the highlighted element. Pure.
 */

/** The step to resume at after leaving mid-tour (a reload, a "try →"). Cleared when the tour is skipped or finished. */
export const TOUR_KEY = 'arbor.tour.v1';

/** How the user moved to a step, for the usage log (`tour_step`). */
export type TourHow = 'next' | 'back' | 'key' | 'try';

/** `step` kept inside the tour's `count` steps. */
export function clampStep(step: number, count: number): number {
  if (!Number.isFinite(step) || count <= 0) return 0;
  return Math.min(Math.max(Math.trunc(step), 0), count - 1);
}

/** The step a saved value names (0-based), or 0 when nothing (or junk) was saved. Clamped once the steps are known. */
export function resumeStep(saved: string | null): number {
  const n = saved === null ? NaN : Number(saved);
  return Number.isInteger(n) && n > 0 && n < 1000 ? n : 0;
}

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

export type Side = 'below' | 'above' | 'right' | 'left' | 'centre';

/** Space between the highlighted element and the card, and between the card and the window's edge. */
export const GAP = 12;

/** True when enough of the element is in the window to point at (a closed pane or a scrolled-away message is not). */
export function onScreen(t: Box | null, view: { width: number; height: number }): t is Box {
  if (!t || t.width < 4 || t.height < 4) return false;
  const w = Math.min(t.left + t.width, view.width) - Math.max(t.left, 0);
  const h = Math.min(t.top + t.height, view.height) - Math.max(t.top, 0);
  return w >= Math.min(24, t.width) && h >= Math.min(16, t.height);
}

/**
 * Where the card goes: next to the target, never over it (below, above, right, left, whichever
 * fits first), else centred. No target, or one off screen: centred. The card is kept inside the
 * window along the side it sits on.
 */
export function placeCard(target: Box | null, card: { width: number; height: number }, view: { width: number; height: number }): { side: Side; left: number; top: number } {
  const centre = { side: 'centre' as const, left: Math.max(GAP, (view.width - card.width) / 2), top: Math.max(GAP, (view.height - card.height) / 2) };
  if (!onScreen(target, view)) return centre;
  const t = target;
  const along = (start: number, size: number, max: number) => Math.min(Math.max(start, GAP), Math.max(GAP, max - size - GAP));
  const x = along(t.left + t.width / 2 - card.width / 2, card.width, view.width);
  const y = along(t.top + t.height / 2 - card.height / 2, card.height, view.height);
  const fitsX = card.width + 2 * GAP <= view.width;
  const fitsY = card.height + 2 * GAP <= view.height;
  const tries: { side: Side; ok: boolean; left: number; top: number }[] = [
    { side: 'below', ok: fitsX && t.top + t.height + GAP + card.height + GAP <= view.height, left: x, top: t.top + t.height + GAP },
    { side: 'above', ok: fitsX && t.top - GAP - card.height >= GAP, left: x, top: t.top - GAP - card.height },
    { side: 'right', ok: fitsY && t.left + t.width + GAP + card.width + GAP <= view.width, left: t.left + t.width + GAP, top: y },
    { side: 'left', ok: fitsY && t.left - GAP - card.width >= GAP, left: t.left - GAP - card.width, top: y },
  ];
  const fit = tries.find((p) => p.ok);
  return fit ? { side: fit.side, left: fit.left, top: fit.top } : centre;
}
