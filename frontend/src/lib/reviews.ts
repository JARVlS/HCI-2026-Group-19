import type { Id } from './domain';
import { RATINGS, type Review } from './retention';
import type { KeyValue } from './sync';

/*
 * The quiz reviews, kept in this browser only (they are not synced to the backend). The storage is
 * the app's: per participant and condition in a study (`study/study.ts`). Entries are filed under
 * the leaf id, which in live mode is a concept id no other user has. The demo saves nothing, so
 * there they live in memory. No React; `store.tsx` subscribes.
 */

export const REVIEWS_KEY = 'arbor.reviews.v1';
/** Reviews kept per leaf (only the last one drives the model; the rest is history). */
export const MAX_PER_LEAF = 10;
/** Leaves kept; the longest not reviewed go first. */
export const MAX_LEAVES = 1000;

/** Leaf id → its reviews, oldest first. */
export type Reviews = Record<Id, Review[]>;

const isReview = (r: unknown): r is Review => {
  const x = r as Partial<Review> | null;
  return typeof x?.leafId === 'string' && typeof x.at === 'string' && RATINGS.includes(x.rating!) && typeof x.stability === 'number' && x.stability > 0;
};

function parse(raw: string | null | undefined): Reviews {
  try {
    const data = JSON.parse(raw ?? '{}') as Record<string, unknown>;
    const out: Reviews = {};
    for (const [id, list] of Object.entries(data ?? {})) {
      const good = Array.isArray(list) ? list.filter(isReview) : [];
      if (good.length) out[id] = good;
    }
    return out;
  } catch {
    return {};
  }
}

/** Leaf id → its latest review: what the forgetting model reads. */
export const latestReviews = (all: Reviews): Map<Id, Review> => new Map(Object.entries(all).map(([id, list]) => [id, list[list.length - 1]]));

export class ReviewLog {
  private all: Reviews;
  private readonly listeners = new Set<() => void>();

  /** `storage`: read at every use; null keeps the reviews in memory (the demo). */
  constructor(private readonly storage: () => KeyValue | null) {
    this.all = this.read();
  }

  readonly snapshot = () => this.all;
  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  add(review: Review) {
    const storage = this.storage();
    // Another tab may have written since: add to what is there.
    const base = storage ? this.read() : this.all;
    const next = { ...base, [review.leafId]: [...(base[review.leafId] ?? []), review].slice(-MAX_PER_LEAF) };
    const ids = Object.keys(next);
    if (ids.length > MAX_LEAVES) {
      ids.sort((a, b) => next[a].at(-1)!.at.localeCompare(next[b].at(-1)!.at));
      for (const id of ids.slice(0, ids.length - MAX_LEAVES)) delete next[id];
    }
    try {
      storage?.setItem(REVIEWS_KEY, JSON.stringify(next));
    } catch {
      /* storage unavailable or full: the reviews stay in memory */
    }
    this.set(next);
  }

  /** The world changed (demo ↔ live, a demo reset): read what belongs to it. */
  reload() {
    this.set(this.read());
  }

  private read(): Reviews {
    try {
      return parse(this.storage()?.getItem(REVIEWS_KEY));
    } catch {
      return {};
    }
  }

  private set(next: Reviews) {
    this.all = next;
    this.listeners.forEach((l) => l());
  }
}
