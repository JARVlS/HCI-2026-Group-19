/**
 * An illustrative forgetting model (Ebbinghaus-style curve), not a measurement.
 *
 * Retention falls as e^(−age / stability). Stability grows with how much of the thinking was
 * yours (the generation effect: what you work out yourself sticks longer) and with every
 * further time you came back to the concept (spacing). Designs use it to let ideas fade over
 * time, so the long-term cost of delegating becomes visible today.
 */

const DAY_MS = 86_400_000;

/** Whole days from an ISO timestamp to `now` (ms since epoch or a Date). Future dates and bad input → 0. */
export function ageDays(iso: string, now: number | Date): number {
  const then = /^\d{4}-\d{2}-\d{2}/.test(iso) ? Date.parse(iso) : NaN;
  if (Number.isNaN(then)) return 0;
  return Math.max(0, Math.round((+now - then) / DAY_MS));
}

/** Time constant in days (retention falls to ~37%) for a concept with this "you" score (0..1) and number of visits. */
export function stability(score: number, visits = 1): number {
  return 9 * 6 ** score * (1 + 0.5 * Math.max(0, visits - 1));
}

/** Share likely still remembered after `ageDays` with time constant `s`, 0..1. */
const decay = (s: number, ageDays: number) => (ageDays <= 0 ? 1 : Math.exp(-ageDays / s));

/** Share likely still remembered, 0..1. */
export function retention(score: number, ageDays: number, visits = 1): number {
  return decay(stability(score, visits), ageDays);
}

/* ───────────── Quiz reviews ─────────────
 * The squirrel's quiz (`lib/recall.ts`, `lib/reviews.ts`): the student grades how easy an answer
 * came, as in Anki. A review restarts the leaf's age and sets a new time constant, so the same
 * curve carries it: nothing else of the model changes, and a leaf without reviews is as before.
 */

/** How easy it was to remember, Anki's four buttons. */
export type Rating = 'again' | 'hard' | 'good' | 'easy';
export const RATINGS = ['again', 'hard', 'good', 'easy'] as const satisfies readonly Rating[];

/** What a rating does to the time constant. Illustrative, like the rest of the model. */
export const RATING_FACTOR: Record<Rating, number> = { again: 0.5, hard: 1.2, good: 2, easy: 3 };
export const MIN_STABILITY = 1;
export const MAX_STABILITY = 365;

/** One graded quiz answer about one leaf. `stability`: the time constant after it, in days. */
export interface Review {
  leafId: string;
  /** ISO timestamp. */
  at: string;
  rating: Rating;
  stability: number;
}

/** The time constant after answering with `rating`, from the one before. */
export const ratedStability = (before: number, rating: Rating) => Math.min(MAX_STABILITY, Math.max(MIN_STABILITY, before * RATING_FACTOR[rating]));

/**
 * The time constant of a leaf now: its last review's, else the model's own. A message about it
 * after that review (`touchedAt`) is a revisit: it never leaves the leaf below the model's own.
 */
export function stabilityOf(score: number, visits: number, review?: Review, touchedAt?: string): number {
  const base = stability(score, visits);
  if (!review) return base;
  return touchedAt && touchedAt > review.at ? Math.max(review.stability, base) : review.stability;
}

/**
 * `retention` as the designs draw it, with reviews: `idleDays` is how long ago the view counts the
 * leaf as last seen (0 in the pane's tree), `ahead` the days the scrubber previews. A review makes
 * the leaf at most as old as the review is.
 */
export function keptShare(
  leaf: { score: number; visits: number; touchedAt?: string },
  { idleDays, ahead, review, now }: { idleDays: number; ahead: number; review?: Review; now: number | Date },
): number {
  if (!review) return retention(leaf.score, idleDays + ahead, leaf.visits);
  const age = Math.min(idleDays, ageDays(review.at, now)) + ahead;
  return decay(stabilityOf(leaf.score, leaf.visits, review, leaf.touchedAt), age);
}

/** Below this, a leaf counts as forgotten: it falls from the tree. */
export const FALLEN = 0.2;

/** A stable 32-bit hash of a string (FNV-1a). */
export function fnv1a(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Stable pseudo-random number in [0, 1) for a string. */
export function hash01(s: string): number {
  return (fnv1a(s) % 100000) / 100000;
}

/**
 * Which characters of a label survive at a given retention. Each character has its own fixed
 * threshold, so as time passes letters drop out one by one, always in the same order.
 */
export function eroded(label: string, id: string, r: number): boolean[] {
  const keep = r >= 0.999 ? 2 : Math.sqrt(r);
  return [...label].map((ch, i) => ch !== ' ' && i > 0 && hash01(`${id}:${i}`) > keep);
}

/** Positions of a log-scaled time scrubber: 0 = now, 1 = TIME_MAX days later. */
export const TIME_MAX = 90;
export const daysAt = (p: number) => Math.round((TIME_MAX + 1) ** Math.max(0, Math.min(1, p)) - 1);
export const posOf = (days: number) => Math.log(days + 1) / Math.log(TIME_MAX + 1);

export const TIME_TICKS: { days: number; label: string }[] = [
  { days: 0, label: 'now' },
  { days: 1, label: '1d' },
  { days: 7, label: '1w' },
  { days: 30, label: '1m' },
  { days: 90, label: '3m' },
];

export function formatDays(d: number): string {
  if (d <= 0) return 'now';
  if (d < 7) return `+${d} day${d === 1 ? '' : 's'}`;
  if (d < 30) {
    const w = Math.round(d / 7);
    return `+${w} week${w === 1 ? '' : 's'}`;
  }
  const m = Math.round(d / 30);
  return `+${m} month${m === 1 ? '' : 's'}`;
}
