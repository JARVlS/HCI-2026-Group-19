import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react';
import { ProviderError, type Provider, type ScoreResult } from '../ai/provider';
import type { Message } from './domain';
import { cut, type UsageEvent } from './events';
import { pct, thinkingMode } from './modes';
import { tipFor } from './tips';
import { previousReply } from './turn';

/*
 * The composer's live score (ADR-6, amended 3 Dec 2026): the fast model rates the draft on the
 * same "thought along" scale, with the same context (the tutor's previous message), as the turn
 * rates a sent message (`Provider.score`, question `thinking`). It is the only judge: until the
 * score of exactly the current text has landed, the score line is blurred.
 * - Not on every keystroke: PAUSE_MS after the last one, and at once when the draft ends a
 *   sentence. Commands and empty drafts are not rated, and never the same text twice in a row in
 *   the same context.
 * - A keystroke aborts the call in flight, and an answer for an older text is dropped.
 * - A call slower than TIMEOUT_MS is given up quietly (the fast model has a slow tail).
 * - After MAX_FAILURES failed calls in a row the model is not asked again, so a broken backend is
 *   not called on every pause; the line says that there is no live score. A model that cannot give
 *   scores at all (no token probabilities) says so after one call.
 * A rating of exactly the text that is sent goes with the message (`SendInput.thinking`), and a
 * call still on its way is handed over to the turn (`take`), so the turn does not ask twice.
 */

export type ScoreFn = NonNullable<Provider['score']>;

/** A pause in typing this long rates the draft. */
export const PAUSE_MS = 1200;
export const TIMEOUT_MS = 5000;
export const MAX_FAILURES = 2;

/** The draft ends a sentence (closing quotes, brackets and spaces may follow): rate it at once. */
const SENTENCE_END = /[.!?…]["'”’“‘»«)\]\s]*$/;
export const endsSentence = (draft: string) => SENTENCE_END.test(draft);

/** Worth a call: not empty, not a command. One word can be a whole answer to the tutor's question. */
export const ratable = (draft: string) => draft.trim() !== '' && !draft.startsWith('/');

/** The provider's fast rating as a plain function; null when it has none (own model with scores off). */
export const scoreFnOf = (provider: Provider): ScoreFn | null => (provider.score ? (input, signal) => provider.score!(input, signal) : null);

/** Why the current draft has no rating although the model was asked: the demo's fixture does not have it, or the call did not work. */
export type Miss = 'unrated' | 'failed';
/** Why no more drafts are rated in this visit. */
export type Unavailable = 'failed' | 'no_scores';

/** A draft (trimmed, as it would be sent) after one previous message. */
interface Draft {
  text: string;
  previous: string | null;
}

export interface DraftScoreState {
  /** The last rating that came back. */
  rating: (Draft & { score: ScoreResult }) | null;
  /** The last draft the model was asked about in vain. */
  miss: (Draft & { why: Miss }) | null;
  unavailable: Unavailable | null;
}

const same = (a: Draft | null, text: string, previous: string | null) => a !== null && a.text === text && a.previous === previous;

/** Rates the drafts of one composer. No React, so tests drive it with fake timers. */
export class DraftScorer {
  private state: DraftScoreState = { rating: null, miss: null, unavailable: null };
  private readonly listeners = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private inflight: (Draft & { controller: AbortController; answer: Promise<ScoreResult> }) | null = null;
  private failures = 0;

  /** `onRated`: the model's rating of a draft landed (the usage log's `draft_rated`). */
  constructor(
    private readonly score: ScoreFn,
    private readonly onRated?: (text: string, score: ScoreResult, previous: string | null) => void,
  ) {}

  readonly snapshot = () => this.state;
  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  /** The draft (or the message it would answer) changed: rate it once typing pauses, or at once at the end of a sentence. */
  update(draft: string, previous: string | null) {
    const text = draft.trim();
    clearTimeout(this.timer);
    if (this.inflight && !same(this.inflight, text, previous)) this.abort();
    // An empty prompt (sent or cleared) starts afresh: the next draft is never shown an old rating.
    if (!text) return this.set({ rating: null, miss: null });
    const s = this.state;
    if (s.unavailable || this.inflight || !ratable(draft) || same(s.rating, text, previous) || same(s.miss, text, previous)) return;
    if (endsSentence(draft)) this.ask(text, previous);
    else this.timer = setTimeout(() => this.ask(text, previous), PAUSE_MS);
  }

  /** The draft is being sent: its call still on its way, for the turn to use (it is no longer aborted here); else null. */
  take(draft: string, previous: string | null): Promise<ScoreResult> | null {
    clearTimeout(this.timer);
    const call = this.inflight;
    if (!call || !same(call, draft.trim(), previous)) return null;
    this.inflight = null;
    return call.answer;
  }

  /** Drop what is pending (the composer goes away); `update` starts again. */
  stop() {
    clearTimeout(this.timer);
    this.abort();
  }

  private abort() {
    this.inflight?.controller.abort();
    this.inflight = null;
  }

  private ask(text: string, previous: string | null) {
    const controller = new AbortController();
    const answer = this.score({ question: 'thinking', text, previous }, controller.signal);
    const call = { text, previous, controller, answer };
    this.inflight = call;
    let slow = false;
    const giveUp = setTimeout(() => {
      slow = true;
      controller.abort();
    }, TIMEOUT_MS);
    const settle = (apply: () => void) => {
      clearTimeout(giveUp);
      if (this.inflight !== call) return; // newer typing, or the turn, took over: dropped
      this.inflight = null;
      apply();
    };
    answer.then(
      (score) =>
        settle(() => {
          this.failures = 0;
          this.set({ rating: { text, previous, score }, miss: null });
          this.onRated?.(text, score, previous);
        }),
      (e) =>
        settle(() => {
          const code = e instanceof ProviderError ? e.code : null;
          if (code === 'unrated') return this.set({ miss: { text, previous, why: 'unrated' } });
          // Too slow is not broken: the next pause asks again.
          const unavailable = code === 'no_scores' ? code : !slow && ++this.failures >= MAX_FAILURES ? 'failed' : null;
          this.set({ miss: { text, previous, why: 'failed' }, ...(unavailable && { unavailable }) });
        }),
    );
  }

  private set(patch: Partial<DraftScoreState>) {
    const next = { ...this.state, ...patch };
    if (next.rating === this.state.rating && next.miss === this.state.miss && next.unavailable === this.state.unavailable) return;
    this.state = next;
    this.listeners.forEach((l) => l());
  }
}

/** What the composer knows about the model's rating of the draft it holds. */
export interface DraftView {
  /** The rating of exactly this draft after this previous message: the only one ever shown readable, and it goes with the message. */
  rated: ScoreResult | null;
  /** While there is none: the last rating that came back (shown only blurred). */
  earlier: ScoreResult | null;
  /** This very draft was asked about in vain. */
  miss: Miss | null;
  /** The provider can rate drafts. False: there is no live score to wait for. */
  canRate: boolean;
  unavailable: Unavailable | null;
}

export function draftView(s: DraftScoreState | null, draft: string, previous: string | null): DraftView {
  if (!s) return { rated: null, earlier: null, miss: null, canRate: false, unavailable: null };
  const text = draft.trim();
  const rated = same(s.rating, text, previous) ? s.rating!.score : null;
  return {
    rated,
    earlier: rated ? null : (s.rating?.score ?? null),
    miss: same(s.miss, text, previous) ? s.miss!.why : null,
    canRate: true,
    unavailable: s.unavailable,
  };
}

/** The usage log's record of a rating: the draft as it was rated (cut to MAX_TEXT), its length, the numbers and the tip the score line shows (`lib/tips.ts`). */
export const draftRated = (text: string, s: ScoreResult, previous: string | null = null): UsageEvent => ({
  type: 'draft_rated',
  payload: { text: cut(text), percent: pct(s.p), mode: thinkingMode(s.p), model: s.model ?? null, chars: text.length, tip: tipFor(s.p, previous)?.id ?? null },
});

const noSubscribe = () => () => {};
const noState = () => null;

/**
 * The live rating for the composer. `score` null: no calls (no live feedback in this prototype, the
 * linter is off, or the provider gives no scores). `track` (stable, `useStore().track`) logs every
 * rating that lands. `take(text)`: the call for exactly this text still on its way, for `send`.
 */
export function useDraftScore(score: ScoreFn | null, draft: string, messages: Message[], track?: (e: UsageEvent) => void) {
  const scorer = useMemo(() => (score ? new DraftScorer(score, track && ((text, s, previous) => track(draftRated(text, s, previous)))) : null), [score, track]);
  const state = useSyncExternalStore(scorer?.subscribe ?? noSubscribe, scorer?.snapshot ?? noState);
  const previous = useMemo(() => previousReply(messages), [messages]);
  useEffect(() => scorer?.update(draft, previous), [scorer, draft, previous]);
  useEffect(() => () => scorer?.stop(), [scorer]);
  const take = useCallback((text: string) => scorer?.take(text, previous) ?? undefined, [scorer, previous]);
  return { view: draftView(state, draft, previous), take };
}
