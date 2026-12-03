import type { Id, ISO } from './domain';
import { FALLEN, stabilityOf, type Review } from './retention';
import { treeNodes } from './project';
import type { TreeData } from './types';

/*
 * What the squirrel quizzes: the student's own leaves, all chats, soonest to drop out of memory
 * first, by the forgetting model of `retention.ts` and the reviews so far. Pure. It reads only the
 * projected forest's leaves (`TreeData`), so it does not care how concepts hang together.
 */

const DAY_MS = 86_400_000;

/** A leaf reviewed this recently is left alone. */
export const REVIEW_REST_MS = 10 * 60_000;

/** One thing that can be quizzed: a leaf, with what the model needs to know about it. */
export interface QuizItem {
  leafId: Id;
  label: string;
  treeTitle: string;
  score: number;
  visits: number;
  /** The last message about it. */
  touchedAt: ISO;
  /** That message and its chat, when known: context for the question. */
  messageId?: Id;
  conversationId?: Id;
}

/** The one place that lists the quizzable things of a forest: every node of every tree, once. */
export function quizItems(forest: TreeData[]): QuizItem[] {
  const out = new Map<Id, QuizItem>();
  for (const tree of forest) {
    for (const leaf of treeNodes(tree)) {
      const ref = leaf.refs?.at(-1);
      if (out.has(leaf.id) || !leaf.label.trim()) continue;
      out.set(leaf.id, {
        leafId: leaf.id,
        label: leaf.label,
        treeTitle: tree.title,
        score: leaf.score,
        visits: leaf.count ?? 1,
        touchedAt: ref?.at ?? tree.updatedAt,
        messageId: ref?.messageId,
        conversationId: ref?.conversationId,
      });
    }
  }
  return [...out.values()];
}

const time = (iso: string | undefined) => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isNaN(t) ? 0 : t;
};

/** Days until the leaf falls from the tree (retention below FALLEN). Negative: it already has. */
export function daysLeft(item: QuizItem, review: Review | undefined, now: number): number {
  const seen = Math.max(time(item.touchedAt), time(review?.at)) || now;
  const age = Math.max(0, now - seen) / DAY_MS;
  return stabilityOf(item.score, item.visits, review, item.touchedAt) * Math.log(1 / FALLEN) - age;
}

export interface RankOptions {
  /** Leaves not to ask about (asked already in this round). */
  exclude?: ReadonlySet<Id>;
  /** 0: also the ones reviewed just now. */
  restMs?: number;
}

/**
 * The order to quiz in: first what is still on the tree, soonest to fall first (keep it awake);
 * then what has fallen, the most recently fallen first. Ties: what was less your own thinking.
 * Leaves reviewed within `restMs` are left out.
 */
export function rankForRecall(items: QuizItem[], reviews: ReadonlyMap<Id, Review>, now: number, { exclude, restMs = REVIEW_REST_MS }: RankOptions = {}): QuizItem[] {
  return items
    .filter((i) => !exclude?.has(i.leafId) && !(restMs > 0 && reviews.has(i.leafId) && now - time(reviews.get(i.leafId)!.at) < restMs))
    .map((item) => ({ item, left: daysLeft(item, reviews.get(item.leafId), now) }))
    .sort((a, b) => {
      if (a.left > 0 !== b.left > 0) return a.left > 0 ? -1 : 1;
      const byTime = a.left > 0 ? a.left - b.left : b.left - a.left;
      return byTime || a.item.score - b.item.score || a.item.label.localeCompare(b.item.label);
    })
    .map((x) => x.item);
}

const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** The leaf `/quiz <topic>` means: the same label, else one that starts with it, else contains it as words. */
export function matchTopic(items: QuizItem[], topic: string): QuizItem | null {
  const t = plain(topic);
  if (!t) return null;
  const labelled = items.map((item) => ({ item, label: plain(item.label) }));
  const hit =
    labelled.find((x) => x.label === t) ??
    labelled.find((x) => x.label.startsWith(t)) ??
    (t.length >= 3 ? labelled.find((x) => ` ${x.label}`.includes(` ${t}`)) : undefined);
  return hit?.item ?? null;
}
