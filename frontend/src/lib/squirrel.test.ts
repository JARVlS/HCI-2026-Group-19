import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProviderError, type JsonTask, type Provider } from '../ai/provider';
import { biologyProvider, fakeServer, testSession } from '../test/server';
import { memoryStorage } from '../test/storage';
import { testStore } from '../test/harness';
import { createApp } from './app';
import type { UsageEvent } from './events';
import { remoteBackend } from './live';
import { projectForest } from './project';
import { ReviewLog, REVIEWS_KEY } from './reviews';
import { BUDGET_LINE, chatState, MAX_FAILURES, Squirrel } from './squirrel';
import { inputFor } from './squirrelText';
import { DEBOUNCE_MS } from './telemetry';

const IDEAS = {
  items: [
    { kind: 'question', label: 'why a bias?', prompt: 'Why does a neuron need a bias?' },
    { kind: 'explore', label: 'dropout later', prompt: 'How does dropout behave on new data?' },
  ],
  model: 'small',
};
const CARD = { question: 'What does a loss measure?', answer: 'How wrong the model is.', model: 'small' };

function setup(opts: { empty?: boolean; fail?: () => ProviderError | null } = {}) {
  const store = testStore({ empty: opts.empty });
  const calls: { task: JsonTask; input: unknown }[] = [];
  const provider = {
    ...store.deps.provider,
    chat: store.deps.provider.chat.bind(store.deps.provider),
    kind: 'arbor' as const,
    label: 'fake',
    async json(task: JsonTask, input: unknown) {
      calls.push({ task, input });
      const e = opts.fail?.();
      if (e) throw e;
      return (task === 'suggest' ? IDEAS : CARD) as never;
    },
  } satisfies Provider;
  const events: UsageEvent[] = [];
  const toasts: string[] = [];
  const reviews = new ReviewLog(() => null);
  let now = Date.parse('2026-11-07T12:00:00Z');
  const squirrel = new Squirrel({
    getState: () => store.deps.getState(),
    provider: () => provider,
    forest: () => {
      const { trees, concepts, attempts } = store.state.domain;
      return projectForest(trees, concepts, attempts);
    },
    reviews,
    track: (e) => events.push(e),
    toast: (t) => toasts.push(t),
    now: () => now,
  });
  const settings = (patch: object) => store.deps.dispatch({ type: 'settings', patch });
  const of = <T extends UsageEvent['type']>(type: T) => events.filter((e) => e.type === type).map((e) => e.payload) as Record<string, unknown>[];
  const flush = () => new Promise((r) => setTimeout(r, 0));
  return { store, squirrel, calls, events, of, toasts, reviews, settings, flush, tick: (ms: number) => (now += ms) };
}

describe('ideas', () => {
  it('one call per chat state, with the last messages only; shown ideas are logged once', async () => {
    const { squirrel, calls, of, store } = setup();
    await squirrel.suggest();
    await squirrel.suggest();
    expect(calls).toHaveLength(1);
    expect((calls[0].input as { recent: unknown[] }).recent).toHaveLength(4);
    expect(squirrel.ideas()?.items).toHaveLength(2);
    squirrel.ideasShown();
    squirrel.ideasShown();
    expect(of('suggest_shown')).toEqual([expect.objectContaining({ count: 2, kinds: ['question', 'explore'], model: 'small' })]);
    // The chat changes: the old ideas are gone, and the new state gets its own call.
    await store.send('What is dropout?');
    expect(squirrel.ideas()).toBeNull();
    await squirrel.suggest();
    expect(calls).toHaveLength(2);
    expect(squirrel.ideas()).not.toBeNull();
  });

  it('a failure does not loop; after a few in a row, or a used-up budget, it stops asking', async () => {
    const { squirrel, calls, store } = setup({ fail: () => new ProviderError('nope', 'invalid_output') });
    for (let i = 0; i < MAX_FAILURES + 2; i++) {
      await squirrel.suggest();
      await squirrel.suggest();
      await store.send(`tell me about layer ${i}`);
    }
    expect(calls).toHaveLength(MAX_FAILURES);
    expect(squirrel.ideas()).toBeNull();

    const broke = setup({ fail: () => new ProviderError('Your daily budget is used up.', 'budget_exceeded') });
    await broke.squirrel.suggest();
    await broke.store.send('What is dropout?');
    await broke.squirrel.suggest();
    expect(broke.squirrel.offerQuiz(() => true)).toBe(false);
    expect(broke.calls).toHaveLength(1);
    expect(broke.toasts).toEqual([]);
    // Another model: it may try again.
    broke.squirrel.reset();
    await broke.squirrel.suggest();
    expect(broke.calls).toHaveLength(2);
  });

  it('nothing with nudges off, arbor paused or the squirrel hidden, or in an empty chat', async () => {
    for (const off of [{ nudge: 'off' }, { enabled: false }, { mascot: false }]) {
      const { squirrel, calls, settings } = setup();
      settings(off);
      await squirrel.suggest();
      expect(squirrel.offerQuiz(() => true)).toBe(false);
      expect(calls).toHaveLength(0);
    }
    const empty = setup({ empty: true });
    expect(chatState(empty.store.state)).toBeNull();
    await empty.squirrel.suggest();
    expect(empty.calls).toHaveLength(0);
  });

  it('a click gives the text for the prompt and closes the bubble; the squirrel knows its words again', async () => {
    const { squirrel, of } = setup();
    await squirrel.suggest();
    expect(squirrel.originOf(IDEAS.items[1].prompt)).toBeNull();
    squirrel.ideasShown();
    expect(squirrel.pick(0, 12)).toBe(inputFor(IDEAS.items[0] as never));
    expect(of('suggest_click')).toEqual([{ index: 0, kind: 'question', label: 'why a bias?', prompt: IDEAS.items[0].prompt, draftChars: 12 }]);
    expect(squirrel.ideas()).toBeNull();
    expect(squirrel.originOf(`${inputFor(IDEAS.items[0] as never)}`)).toBe('unchanged');
    expect(squirrel.originOf(IDEAS.items[1].prompt)).toBe('unchanged');
  });
});

describe('the quiz', () => {
  it('picks what would fade soonest, asks one question, and grading moves the leaf', async () => {
    const { squirrel, calls, of, reviews, tick, flush, store } = setup();
    const before = store.state.domain;
    const due = squirrel.due()!;
    expect(squirrel.openQuiz('button')).toBe(true);
    expect(squirrel.snapshot().quiz).toMatchObject({ stage: 'loading', leafId: due.leafId });
    await flush();
    expect(squirrel.snapshot().quiz).toMatchObject({ stage: 'question', card: CARD });
    expect(calls).toEqual([{ task: 'quiz', input: expect.objectContaining({ leafId: due.leafId, label: due.label, topic: due.treeTitle }) }]);
    squirrel.grade('good'); // not before the answer is shown
    expect(squirrel.snapshot().quiz?.stage).toBe('question');
    tick(3000);
    squirrel.reveal();
    tick(2000);
    squirrel.grade('good');
    expect(squirrel.snapshot().quiz).toMatchObject({ stage: 'graded', rating: 'good' });
    const review = reviews.snapshot()[due.leafId][0];
    expect(review).toMatchObject({ rating: 'good', at: '2026-11-07T12:00:05.000Z' });
    expect(of('quiz_shown')).toEqual([expect.objectContaining({ source: 'button', leafId: due.leafId, question: CARD.question, round: 1 })]);
    expect(of('quiz_answered')).toEqual([expect.objectContaining({ source: 'button', rating: 'good', ms: 5000, revealMs: 3000 })]);
    // No chat message, no attempt.
    expect(store.state.domain).toBe(before);
    // Reviewed just now: not the next one due.
    expect(squirrel.due()!.leafId).not.toBe(due.leafId);
    squirrel.closeQuiz('close');
    expect(of('quiz_dismissed')).toEqual([]);
  });

  it('"another" goes on to the next one, never one of this round twice', async () => {
    const { squirrel, of, flush } = setup();
    squirrel.openQuiz('radial');
    const asked: string[] = [];
    for (let i = 0; i < 3; i++) {
      await flush();
      asked.push(squirrel.snapshot().quiz!.leafId!);
      squirrel.reveal();
      squirrel.grade('again');
      squirrel.another();
    }
    expect(new Set(asked).size).toBe(3);
    expect(of('quiz_shown').map((p) => p.round)).toEqual([1, 2, 3]);
  });

  it('closing before a grade is logged with its step and how', async () => {
    const { squirrel, of, flush } = setup();
    squirrel.openQuiz('command');
    await flush();
    squirrel.reveal();
    squirrel.closeQuiz('esc');
    expect(squirrel.snapshot().quiz).toBeNull();
    expect(of('quiz_dismissed')).toEqual([expect.objectContaining({ source: 'command', stage: 'answer', how: 'esc' })]);
  });

  it('a topic: its leaf if there is one, else a question on the words, with nothing to schedule', async () => {
    const { squirrel, calls, reviews, flush } = setup();
    squirrel.openQuiz('command', { topic: 'gradient' });
    expect(squirrel.snapshot().quiz).toMatchObject({ leafId: 'gradient', label: 'Gradient descent' });
    // The exchange that grew the leaf goes along.
    expect((calls[0].input as { context: { role: string }[] }).context.map((m) => m.role)).toEqual(['user', 'assistant']);
    squirrel.openQuiz('command', { topic: 'photosynthesis' });
    await flush();
    expect(squirrel.snapshot().quiz).toMatchObject({ leafId: null, label: 'photosynthesis', topic: null });
    squirrel.reveal();
    squirrel.grade('easy');
    expect(squirrel.snapshot().quiz).toMatchObject({ stage: 'graded', days: null });
    expect(reviews.snapshot()).toEqual({});
  });

  it('by hand it works with the squirrel hidden and nudges off, not with arbor paused', () => {
    const { squirrel, settings, toasts } = setup();
    settings({ nudge: 'off', mascot: false });
    expect(squirrel.openQuiz('command')).toBe(true);
    squirrel.closeQuiz('close');
    settings({ enabled: false });
    expect(squirrel.openQuiz('command')).toBe(false);
    expect(toasts.at(-1)).toContain('paused');
  });

  it('a failed call says so in the card, a used-up budget too', async () => {
    const { squirrel, flush, of } = setup({ fail: () => new ProviderError('budget', 'budget_exceeded') });
    squirrel.openQuiz('button');
    await flush();
    expect(squirrel.snapshot().quiz).toMatchObject({ stage: 'failed', error: BUDGET_LINE });
    squirrel.closeQuiz('close');
    expect([of('quiz_shown'), of('quiz_dismissed')]).toEqual([[], []]);
  });

  it('the idle quiz shows only when its question is there and it is still quiet; else it is kept', async () => {
    const { squirrel, calls, flush, of } = setup();
    expect(squirrel.offerQuiz(() => false)).toBe(true);
    expect(squirrel.snapshot().quiz).toBeNull();
    await flush();
    expect(squirrel.snapshot().quiz).toBeNull();
    expect(of('quiz_shown')).toEqual([]);
    // Next time: no second call for the same leaf.
    expect(squirrel.offerQuiz(() => true)).toBe(true);
    expect(squirrel.snapshot().quiz).toMatchObject({ source: 'idle', stage: 'question' });
    expect(calls).toHaveLength(1);
    // One at a time.
    expect(squirrel.offerQuiz(() => true)).toBe(false);
  });

  it('nothing on the tree: nothing to quiz', () => {
    const store = testStore({ fresh: true });
    const toasts: string[] = [];
    const squirrel = new Squirrel({ getState: store.deps.getState, provider: () => store.deps.provider, forest: () => [], reviews: new ReviewLog(() => null), track: () => {}, toast: (t) => toasts.push(t) });
    expect(squirrel.offerQuiz(() => true)).toBe(false);
    expect(squirrel.openQuiz('radial')).toBe(false);
    expect(toasts).toEqual(['nothing to quiz yet. learn about something first.']);
  });
});

describe('through the whole app', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('a squirrel idea sent as it was is marked in turn_sent; a message of one’s own is not', async () => {
    const server = fakeServer();
    const base = biologyProvider();
    const provider: Provider = { ...base, json: async (task, input, signal) => (task === 'suggest' ? (IDEAS as never) : base.json(task, input, signal)) };
    const app = createApp({ params: new URLSearchParams('provider=arbor&intro=0'), storage: memoryStorage(), backend: remoteBackend(testSession()), provider, page: null });
    app.start();
    const settle = () => vi.advanceTimersByTimeAsync(DEBOUNCE_MS + 1000);
    await settle();
    app.send('I think vaccines train the immune system');
    await settle();
    await app.squirrel.suggest();
    app.squirrel.ideasShown();
    const text = app.squirrel.pick(0, 0)!;
    // Picking sends nothing.
    expect(app.store.getState().domain.messagesByConv[app.store.getState().session.activeConversationId]).toHaveLength(2);
    app.send(text);
    await settle();
    app.send(`${text}so it can fire with no input`);
    await settle();
    const sent = server.events.filter((e) => e.type === 'turn_sent').map((e) => e.payload.squirrel);
    expect(sent).toEqual([null, 'unchanged', 'edited']);
    expect(server.events.map((e) => e.type)).toEqual(expect.arrayContaining(['suggest_shown', 'suggest_click']));
  });

  it('live mode saves reviews in this browser; the demo saves none', () => {
    const storage = memoryStorage();
    fakeServer();
    const review = { leafId: 'x', at: '2026-11-20T10:00:00Z', rating: 'good' as const, stability: 20 };
    const of = (q: string) => createApp({ params: new URLSearchParams(q), storage, backend: remoteBackend(testSession()), page: null });
    of('demo=1').reviews.add(review);
    expect(storage.getItem(REVIEWS_KEY)).toBeNull();
    of('provider=arbor&intro=0').reviews.add(review);
    expect(JSON.parse(storage.getItem(REVIEWS_KEY)!).x).toHaveLength(1);
  });
});
