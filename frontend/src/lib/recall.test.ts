import { describe, expect, it } from 'vitest';
import { memoryStorage } from '../test/storage';
import { resolveStudy, scopedStorage } from '../study/study';
import { daysLeft, matchTopic, quizItems, rankForRecall, REVIEW_REST_MS, type QuizItem } from './recall';
import { keptShare, MAX_STABILITY, MIN_STABILITY, ratedStability, retention, stability, stabilityOf, type Review } from './retention';
import { latestReviews, MAX_PER_LEAF, ReviewLog, REVIEWS_KEY } from './reviews';
import type { Leaf, TreeData } from './types';

const NOW = Date.parse('2026-12-03T12:00:00Z');
const ago = (days: number) => new Date(NOW - days * 86_400_000).toISOString();

const item = (leafId: string, daysAgo: number, score = 0, extra: Partial<QuizItem> = {}): QuizItem => ({
  leafId,
  label: leafId,
  treeTitle: 'Tree',
  score,
  visits: 1,
  touchedAt: ago(daysAgo),
  ...extra,
});
const review = (leafId: string, daysAgo: number, rating: Review['rating'], s: number): Review => ({ leafId, at: ago(daysAgo), rating, stability: s });
const none = new Map<string, Review>();

describe('ratings and the forgetting model', () => {
  it('again lowers the time constant, hard, good and easy raise it more and more, within bounds', () => {
    const s = 20;
    expect(ratedStability(s, 'again')).toBeLessThan(s);
    expect(ratedStability(s, 'hard')).toBeGreaterThan(s);
    expect(ratedStability(s, 'good')).toBeGreaterThan(ratedStability(s, 'hard'));
    expect(ratedStability(s, 'easy')).toBeGreaterThan(ratedStability(s, 'good'));
    expect(ratedStability(1, 'again')).toBe(MIN_STABILITY);
    expect(ratedStability(300, 'easy')).toBe(MAX_STABILITY);
  });

  it('a leaf without reviews is drawn exactly as before', () => {
    const leaf = { score: 0.5, visits: 2 };
    expect(keptShare(leaf, { idleDays: 10, ahead: 7, now: NOW })).toBe(retention(0.5, 17, 2));
    expect(keptShare(leaf, { idleDays: 0, ahead: 0, now: NOW })).toBe(1);
  });

  it('after a review the age counts from it and its time constant holds', () => {
    const leaf = { score: 0, visits: 1, touchedAt: ago(60) };
    const r = review('x', 2, 'good', 40);
    expect(keptShare(leaf, { idleDays: 60, ahead: 0, review: r, now: NOW })).toBeCloseTo(Math.exp(-2 / 40));
    expect(keptShare(leaf, { idleDays: 60, ahead: 30, review: r, now: NOW })).toBeCloseTo(Math.exp(-32 / 40));
    // The pane counts its tree as seen now: only the scrubber ages it, with the new constant.
    expect(keptShare(leaf, { idleDays: 0, ahead: 10, review: review('x', 2, 'again', 4.5), now: NOW })).toBeCloseTo(Math.exp(-10 / 4.5));
  });

  it('a message after the review never leaves the leaf below what the model gives it anyway', () => {
    const again = review('x', 5, 'again', 2);
    expect(stabilityOf(0, 1, again, ago(6))).toBe(2);
    expect(stabilityOf(0, 1, again, ago(1))).toBe(stability(0, 1));
  });
});

const leaf = (id: string, label: string, at?: string): Leaf => ({
  id,
  label,
  score: 0.5,
  count: 2,
  refs: at ? [{ conversationId: 'c1', messageId: `m-${id}`, at }] : undefined,
});
const forest: TreeData[] = [
  { id: 't1', title: 'Neural networks', grove: 'cs', updatedAt: ago(3), branches: [{ id: 'b', label: 'B', leaves: [leaf('a', 'Gradient descent', ago(1)), leaf('b', 'Loss function')] }] },
  { id: 't2', title: 'SQL', grove: 'cs', updatedAt: ago(9), branches: [{ id: 'b2', label: 'B2', leaves: [leaf('a', 'Gradient descent'), leaf('c', 'Inner join')] }] },
];

describe('quizzable items', () => {
  it('every leaf of every tree once, with its last message (else the tree’s date)', () => {
    const items = quizItems(forest);
    expect(items.map((i) => i.leafId)).toEqual(['a', 'b', 'c']);
    expect(items[0]).toMatchObject({ treeTitle: 'Neural networks', touchedAt: ago(1), messageId: 'm-a', conversationId: 'c1', visits: 2 });
    expect(items[1]).toMatchObject({ touchedAt: ago(3) });
    expect(items[1].messageId).toBeUndefined();
    expect(quizItems([])).toEqual([]);
  });

  it('/quiz <topic> finds the leaf: same label, start, or a word in it', () => {
    const items = quizItems(forest);
    expect(matchTopic(items, 'loss function')?.leafId).toBe('b');
    expect(matchTopic(items, 'Gradient')?.leafId).toBe('a');
    expect(matchTopic(items, 'join')?.leafId).toBe('c');
    expect(matchTopic(items, 'oin')).toBeNull();
    expect(matchTopic(items, 'photosynthesis')).toBeNull();
    expect(matchTopic(items, '  ')).toBeNull();
  });
});

describe('what to quiz first', () => {
  // A delegated leaf seen once has a time constant of 9 days: it falls after 9·ln 5 ≈ 14.5 days.
  it('days left until a leaf falls', () => {
    expect(daysLeft(item('x', 0), undefined, NOW)).toBeCloseTo(9 * Math.log(5));
    expect(daysLeft(item('x', 20), undefined, NOW)).toBeLessThan(0);
    expect(daysLeft(item('x', 20), review('x', 1, 'good', 18), NOW)).toBeCloseTo(18 * Math.log(5) - 1);
  });

  it('soonest to fall first, then what has fallen, most recently first', () => {
    const items = [item('fresh', 0), item('long-gone', 90), item('about-to', 14), item('just-gone', 16), item('own', 14, 1)];
    expect(rankForRecall(items, none, NOW).map((i) => i.leafId)).toEqual(['about-to', 'fresh', 'own', 'just-gone', 'long-gone']);
  });

  it('a review moves a leaf back in the queue, again moves it forward', () => {
    const items = [item('a', 12), item('b', 10)];
    expect(rankForRecall(items, none, NOW)[0].leafId).toBe('a');
    expect(rankForRecall(items, new Map([['a', review('a', 1, 'easy', 27)]]), NOW)[0].leafId).toBe('b');
    expect(rankForRecall(items, new Map([['b', review('b', 1, 'again', 2)]]), NOW)[0].leafId).toBe('b');
  });

  it('leaves reviewed a moment ago and excluded ones are skipped', () => {
    const items = [item('a', 12), item('b', 10)];
    const just: Review = { leafId: 'a', at: new Date(NOW - REVIEW_REST_MS + 1000).toISOString(), rating: 'again', stability: 2 };
    expect(rankForRecall(items, new Map([['a', just]]), NOW).map((i) => i.leafId)).toEqual(['b']);
    expect(rankForRecall(items, new Map([['a', just]]), NOW + 2000).map((i) => i.leafId)).toContain('a');
    expect(rankForRecall(items, new Map([['a', just]]), NOW, { restMs: 0 })).toHaveLength(2);
    expect(rankForRecall(items, none, NOW, { exclude: new Set(['a']) }).map((i) => i.leafId)).toEqual(['b']);
  });
});

describe('the review log', () => {
  it('saves per leaf and reads back; the latest drives the model', () => {
    const storage = memoryStorage();
    const log = new ReviewLog(() => storage);
    let changes = 0;
    log.subscribe(() => changes++);
    log.add(review('a', 2, 'hard', 11));
    log.add(review('a', 0, 'good', 22));
    expect(changes).toBe(2);
    expect(latestReviews(new ReviewLog(() => storage).snapshot()).get('a')).toMatchObject({ rating: 'good', stability: 22 });
    for (let i = 0; i < 15; i++) log.add(review('a', 0, 'good', 22));
    expect(log.snapshot().a).toHaveLength(MAX_PER_LEAF);
  });

  it('in a study each participant has their own', () => {
    const raw = memoryStorage();
    const of = (pid: string) => new ReviewLog(() => scopedStorage(raw, resolveStudy(new URLSearchParams(`pid=${pid}&cond=a`), null)));
    of('P01').add(review('a', 0, 'good', 22));
    expect(of('P01').snapshot().a).toHaveLength(1);
    expect(of('P02').snapshot()).toEqual({});
    expect(raw.getItem(REVIEWS_KEY)).toBeNull();
  });

  it('without storage (the demo) they stay in memory until a reload; junk is ignored', () => {
    const log = new ReviewLog(() => null);
    log.add(review('a', 0, 'good', 22));
    expect(log.snapshot().a).toHaveLength(1);
    log.reload();
    expect(log.snapshot()).toEqual({});
    expect(new ReviewLog(() => memoryStorage({ [REVIEWS_KEY]: '{"a":[{"rating":"great"}],"b":3' })).snapshot()).toEqual({});
  });
});
