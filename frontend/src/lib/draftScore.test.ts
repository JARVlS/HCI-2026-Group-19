import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OwnProvider } from '../ai/own/provider';
import { DEFAULT_SETUP } from '../ai/own/setup';
import type { ChatRequest, Provider, ScoreInput, ScoreResult } from '../ai/provider';
import { ProviderError } from '../ai/provider';
import { testStore } from '../test/harness';
import { biologyProvider, fakeServer, serverMessages, testSession } from '../test/server';
import { createApp } from './app';
import type { Message } from './domain';
import { draftRated, DraftScorer, draftView, endsSentence, MAX_FAILURES, PAUSE_MS, ratable, scoreFnOf, TIMEOUT_MS, type DraftView, type ScoreFn } from './draftScore';
import { MAX_TEXT } from './events';
import { remoteBackend } from './live';
import { activeMessages } from './state';
import { previousReply, SEND_WAIT_MS, sendTurn } from './turn';

interface Call {
  input: ScoreInput;
  signal: AbortSignal;
  answer: (r: ScoreResult) => void;
  fail: (e: unknown) => void;
}

/** A fast model the test answers by hand. Like the real providers it rejects when its call is aborted, unless `ignoreAbort`. */
function fakeModel({ ignoreAbort = false } = {}) {
  const calls: Call[] = [];
  const score: ScoreFn = (input, signal) =>
    new Promise<ScoreResult>((answer, fail) => {
      calls.push({ input, signal, answer, fail });
      if (!ignoreAbort) signal.addEventListener('abort', () => fail(new ProviderError('stopped', 'aborted')));
    });
  return { score, calls };
}

function setup(opts?: { ignoreAbort?: boolean }) {
  const model = fakeModel(opts);
  const rated: [string, ScoreResult][] = [];
  const scorer = new DraftScorer(model.score, (text, score) => rated.push([text, score]));
  return { ...model, rated, scorer, view: (draft: string, previous: string | null = null) => draftView(scorer.snapshot(), draft, previous) };
}

/** Let timers and settled promises run. */
const wait = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
const texts = (calls: Call[]) => calls.map((c) => (c.input.question === 'thinking' ? c.input.text : c.input.question));

/** Type a draft and let the pause pass: the call is then in flight. */
async function typed(s: ReturnType<typeof setup>, draft: string, previous: string | null = null) {
  s.scorer.update(draft, previous);
  await wait(PAUSE_MS);
  return s.calls.at(-1)!;
}

/** A view of the composer's model rating: nothing rated unless given. */
const viewOf = (v: Partial<DraftView>): DraftView => ({ rated: null, earlier: null, miss: null, canRate: true, unavailable: null, ...v });

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('draft scorer: when it asks', () => {
  it('not on every keystroke: once, PAUSE_MS after the last one, about the last text after the previous message', async () => {
    const s = setup();
    for (const t of ['I thi', 'I think', 'I think the', 'I think the tilt ']) {
      s.scorer.update(t, 'What do you think causes them?');
      await wait(PAUSE_MS - 100);
    }
    expect(s.calls).toHaveLength(0);
    await wait(100);
    expect(s.calls.map((c) => c.input)).toEqual([{ question: 'thinking', text: 'I think the tilt', previous: 'What do you think causes them?' }]);
  });

  it('at once when the draft ends a sentence, with a closing quote, bracket or space after it', () => {
    for (const t of ['It tilts.', 'Why? ', 'No!', 'He said "no." ', 'So (maybe not.) ', 'Und warum?“', 'I wonder…']) expect([t, endsSentence(t)]).toEqual([t, true]);
    for (const t of ['It tilts', 'a, b,', 'see:', 'He said "no"', '3.1 ', '']) expect([t, endsSentence(t)]).toEqual([t, false]);
    const s = setup();
    s.scorer.update('Why does it tilt?', null);
    expect(texts(s.calls)).toEqual(['Why does it tilt?']); // no waiting
  });

  it('no call for an empty draft or a command; one word is enough (a short answer to a question)', async () => {
    const s = setup();
    for (const t of ['', '   ', '/nudge off', '/hint why.']) s.scorer.update(t, null);
    await wait(PAUSE_MS * 3);
    expect(s.calls).toHaveLength(0);
    expect([ratable('42'), ratable('hello there'), ratable('/hint why is it'), ratable(' ')]).toEqual([true, true, false, false]);
    await typed(s, '42', 'What is six times seven?');
    expect(texts(s.calls)).toEqual(['42']);
  });

  it('never rates the same text after the same message twice (trailing spaces, typing and deleting back)', async () => {
    const s = setup();
    (await typed(s, 'I will do nothing myself')).answer({ p: 0, model: 'fast' });
    await wait();
    s.scorer.update('I will do nothing myself ', null);
    await wait(PAUSE_MS * 2);
    s.scorer.update('I will do nothing myself now', null);
    await wait(PAUSE_MS - 100);
    s.scorer.update('I will do nothing myself', null);
    await wait(PAUSE_MS * 2);
    expect(texts(s.calls)).toEqual(['I will do nothing myself']);
    expect(s.view('I will do nothing myself').rated).toEqual({ p: 0, model: 'fast' });
  });

  it('another previous message (a reply finished, another chat) rates the same text again; meanwhile the old rating is only the earlier one', async () => {
    const s = setup();
    (await typed(s, 'yes because of the tilt')).answer({ p: 0.75 });
    await wait();
    const previous = 'Is it the distance?';
    expect(s.view('yes because of the tilt', previous)).toMatchObject({ rated: null, earlier: { p: 0.75 } });
    (await typed(s, 'yes because of the tilt', previous)).answer({ p: 1 });
    await wait();
    expect(s.calls.map((c) => c.input.question === 'thinking' && c.input.previous)).toEqual([null, previous]);
    expect(s.view('yes because of the tilt', previous).rated).toEqual({ p: 1 });
  });
});

describe('draft scorer: aborts, stale answers and timeouts', () => {
  it('a keystroke aborts the call in flight, and the next pause asks about the new text', async () => {
    const s = setup();
    const first = await typed(s, 'I think the');
    s.scorer.update('I think the tilt', null);
    expect(first.signal.aborted).toBe(true);
    await wait(PAUSE_MS);
    expect(texts(s.calls)).toEqual(['I think the', 'I think the tilt']);
    expect(s.calls[1].signal.aborted).toBe(false);
  });

  it('an answer for an older text is dropped, even from a model that ignores the abort; aborted calls are no failures', async () => {
    const s = setup({ ignoreAbort: true });
    const old = await typed(s, 'I think the');
    const now = await typed(s, 'I think the tilt');
    old.answer({ p: 0.5 });
    await wait();
    expect(s.scorer.snapshot().rating).toBeNull();
    now.answer({ p: 0.75 });
    await wait();
    expect(s.view('I think the tilt').rated).toEqual({ p: 0.75 });
    // Only the rating that landed reaches the usage log (draft_rated): the draft as rated, its length and the numbers.
    expect(s.rated).toEqual([['I think the tilt', { p: 0.75 }]]);
    expect(draftRated('I think the tilt', { p: 0.75, model: 'fast' })).toEqual({ type: 'draft_rated', payload: { text: 'I think the tilt', percent: 75, mode: 'own', model: 'fast', chars: 16, tip: 'add_reason' } });
    for (let i = 0; i < MAX_FAILURES + 1; i++) await typed(s, `draft number ${i}`);
    expect(s.scorer.snapshot().unavailable).toBeNull();
  });

  it('draft_rated: a draft longer than MAX_TEXT is cut, its length is the real one', () => {
    const { payload } = draftRated('z'.repeat(MAX_TEXT + 1), { p: 0.1 }) as { payload: { text: string; chars: number } };
    expect([payload.text.length, payload.chars]).toEqual([MAX_TEXT, MAX_TEXT + 1]);
  });

  it('draft_rated: the tip goes with it, in the light of the tutor\'s previous message', () => {
    const tip = (p: number, previous: string | null) => (draftRated('idk', { p }, previous) as { payload: { tip: string | null } }).payload.tip;
    expect(tip(0, null)).toBe('say_known');
    expect(tip(0, 'What do you think happens next?')).toBe('answer_tutor');
    expect(tip(1, null)).toBeNull();
  });

  it(`gives up after ${TIMEOUT_MS} ms; slow calls do not stop the model`, async () => {
    const s = setup();
    (await typed(s, 'I think the')).answer({ p: 0.5 });
    await wait();
    for (const t of ['I think the tilt', 'I think the tilt matters', 'I think the tilt matters most']) {
      const call = await typed(s, t);
      await wait(TIMEOUT_MS - 1);
      expect(call.signal.aborted).toBe(false);
      await wait(1);
      expect(call.signal.aborted).toBe(true);
      // No readable number for this draft, only the earlier one to blur.
      expect(s.view(t)).toEqual(viewOf({ earlier: { p: 0.5 }, miss: 'failed' }));
    }
    expect(s.calls).toHaveLength(4);
  });
});

describe('draft scorer: a model that fails or has no rating', () => {
  it(`stops asking after ${MAX_FAILURES} failures in a row`, async () => {
    const s = setup();
    (await typed(s, 'I think the')).answer({ p: 0.5 });
    await wait();
    (await typed(s, 'I think the tilt')).fail(new ProviderError('FAST_API_KEY is not set.', 'upstream'));
    await wait();
    expect(s.view('I think the tilt')).toMatchObject({ rated: null, miss: 'failed', unavailable: null });
    (await typed(s, 'I think the tilt matters')).fail(new ProviderError('FAST_API_KEY is not set.', 'upstream'));
    await wait();
    expect(s.view('I think the tilt matters')).toMatchObject({ rated: null, unavailable: 'failed' });
    await typed(s, 'I think the tilt matters most');
    await wait(PAUSE_MS * 3);
    expect(s.calls).toHaveLength(3);
  });

  it('a success in between resets the count', async () => {
    const s = setup();
    (await typed(s, 'one two')).fail(new Error('500'));
    await wait();
    (await typed(s, 'one two three')).answer({ p: 0.25 });
    await wait();
    (await typed(s, 'one two three four')).fail(new Error('500'));
    await wait();
    expect(s.scorer.snapshot().unavailable).toBeNull();
    await typed(s, 'one two three four five');
    expect(s.calls).toHaveLength(4);
  });

  it('a model without token probabilities says so after one call', async () => {
    const s = setup();
    (await typed(s, 'one two')).fail(new ProviderError('no logprobs', 'no_scores'));
    await wait();
    expect(s.view('one two')).toMatchObject({ unavailable: 'no_scores' });
    await typed(s, 'one two three');
    expect(s.calls).toHaveLength(1);
  });

  it('not in the demo fixture (`unrated`) is no failure, however often', async () => {
    const s = setup();
    for (let i = 0; i < MAX_FAILURES + 2; i++) {
      (await typed(s, `draft number ${i}`)).fail(new ProviderError('not rated in demo', 'unrated'));
      await wait();
    }
    expect(s.view(`draft number ${MAX_FAILURES + 1}`)).toEqual(viewOf({ miss: 'unrated' }));
    expect(s.calls).toHaveLength(MAX_FAILURES + 2);
  });
});

describe('draft view and hand-over', () => {
  it('readable only for exactly this draft; an earlier rating only to blur; a cleared prompt starts afresh', async () => {
    const s = setup();
    expect(s.view('I think the')).toEqual(viewOf({}));
    (await typed(s, 'I think the')).answer({ p: 0.5, model: 'fast' });
    await wait();
    expect(s.view('  I think the ')).toMatchObject({ rated: { p: 0.5, model: 'fast' }, earlier: null });
    expect(s.view('I think the tilt')).toMatchObject({ rated: null, earlier: { p: 0.5, model: 'fast' } });
    s.scorer.update('', null);
    expect(s.view('I think the')).toEqual(viewOf({}));
    expect(draftView(null, 'I think the', null)).toEqual(viewOf({ canRate: false }));
  });

  it('take: the call for exactly this text goes to the turn and is not aborted when the prompt clears', async () => {
    const s = setup();
    const call = await typed(s, 'because it tilts', 'Why?');
    expect(s.scorer.take('because it tilts', 'Why else?')).toBeNull();
    expect(s.scorer.take('because it tilt', 'Why?')).toBeNull();
    const answer = s.scorer.take(' because it tilts ', 'Why?')!;
    s.scorer.update('', 'Why?');
    expect(call.signal.aborted).toBe(false);
    call.answer({ p: 0.75 });
    await expect(answer).resolves.toEqual({ p: 0.75 });
    // Still in its pause: nothing to hand over, and the pause is dropped.
    s.scorer.update('another one', null);
    expect(s.scorer.take('another one', null)).toBeNull();
    await wait(PAUSE_MS * 2);
    expect(s.calls).toHaveLength(1);
  });

  it("the only context is the tutor's last reply the student could read", () => {
    const m = (role: 'user' | 'assistant', text: string, extra: Partial<Message> = {}): Message => ({ id: text, role, text, conceptIds: [], conversationId: 'c', createdAt: '', ...extra });
    expect(previousReply([])).toBeNull();
    expect(previousReply([m('user', 'hi')])).toBeNull();
    const chat = [m('user', 'a'), m('assistant', 'first reply'), m('user', 'c'), m('assistant', 'second reply'), m('user', 'd')];
    expect(previousReply(chat)).toBe('second reply');
    expect(previousReply([...chat, m('assistant', 'failed', { error: 'x' }), m('assistant', 'half', { streaming: true }), m('assistant', 'hidden', { veiled: true })])).toBe('second reply');
  });
});

describe('who can rate drafts', () => {
  it('every provider with a score: the live ones and the demo fixture, not an own model with scores off', () => {
    const app = (search: string) => createApp({ params: new URLSearchParams(search), storage: null, backend: remoteBackend(testSession()), page: null });
    expect(scoreFnOf(app('?demo=1').provider())).toBeTypeOf('function');
    expect(scoreFnOf(app('?provider=arbor').provider())).toBeTypeOf('function');
    const own = (scores: 'same' | 'off') => new OwnProvider(() => ({ setup: { ...DEFAULT_SETUP, scores }, keys: {} }));
    expect(scoreFnOf(own('off'))).toBeNull();
    expect(scoreFnOf(own('same'))).toBeTypeOf('function');
  });

  it('the demo rates its own prompts from the fixture, labelled as such, and nothing else', async () => {
    const demo = createApp({ params: new URLSearchParams('?demo=1'), storage: null, backend: remoteBackend(testSession()), page: null }).provider();
    const ask = (text: string) => demo.score!({ question: 'thinking', text, previous: null }, new AbortController().signal);
    expect(await ask('What is dropout?')).toEqual({ p: 0, model: 'demo fixture' });
    await expect(ask('Why is the sky blue?')).rejects.toMatchObject({ code: 'unrated' });
  });
});

/** A live-like provider whose thinking score the test answers by hand; `requests`: what the tutor was asked. */
function scored() {
  const model = fakeModel();
  const requests: ChatRequest[] = [];
  const bio = biologyProvider();
  const provider: Provider = {
    ...bio,
    score: model.score,
    chat: (req, onDelta, signal) => (requests.push(req), bio.chat(req, onDelta, signal)),
  };
  const t = testStore({ fresh: true, provider });
  const send = (text: string, more: Partial<Parameters<typeof sendTurn>[1]> = {}, signal = new AbortController().signal) =>
    sendTurn(t.deps, { text, veilDelegated: true, ...more }, signal);
  return { ...model, requests, t, send };
}

const TEXT = 'I think you could just write the essay for me';

describe('send: the judge decides the label, the tutor and the veil', () => {
  it('a rating from the composer: no second call; label, tutor and veil go by it', async () => {
    const s = scored();
    await s.send(TEXT, { thinking: { p: 0, model: 'fast', distribution: { '1': 1 } } });
    expect(s.calls).toHaveLength(0);
    const [user, reply] = s.t.messages();
    // The number and the model are stored, nothing else.
    expect(user).toMatchObject({ classification: { mode: 'ai' }, analysis: 'done' });
    expect(user.scores!.thinking).toEqual({ p: 0, model: 'fast' });
    expect(s.requests[0].context.mode).toBe('ai');
    expect(reply.veiled).toBe(true);
    expect(s.t.state.domain.attempts.map((a) => [a.mode, a.independence])).toEqual([['ai', 0]]);
  });

  it('no rating yet: the message is there at once, unlabelled; the tutor is asked once the score has landed', async () => {
    const s = scored();
    const sent = s.send(TEXT);
    expect(s.t.messages()).toMatchObject([{ role: 'user', text: TEXT, scores: { thinking: 'pending' } }]);
    expect(s.t.messages()[0].classification).toBeUndefined();
    await wait(SEND_WAIT_MS - 100);
    expect(s.requests).toHaveLength(0);
    s.calls[0].answer({ p: 0 });
    await wait();
    await sent;
    expect(s.requests[0].context.mode).toBe('ai');
    expect(s.t.messages()[1].veiled).toBe(true);
  });

  it(`after ${SEND_WAIT_MS} ms it goes without: no label, no veil; a late score labels the message`, async () => {
    const s = scored();
    const sent = s.send(TEXT);
    await wait(SEND_WAIT_MS - 1);
    expect(s.requests).toHaveLength(0);
    await wait(1);
    expect(s.requests[0].context.mode).toBeNull();
    expect(s.t.messages()[1].veiled).toBeUndefined();
    s.calls[0].answer({ p: 0.9 });
    await sent;
    expect(s.t.messages()[0]).toMatchObject({ scores: { thinking: { p: 0.9 } }, classification: { mode: 'own' } });
    expect(s.t.messages()[1].veiled).toBeUndefined();
  });

  it('predict → reveal off: a delegating message is not veiled', async () => {
    const s = scored();
    await s.send(TEXT, { veilDelegated: false, thinking: { p: 0 } });
    expect(s.t.messages()[1].veiled).toBeUndefined();
  });

  it('stop ends the wait: no tutor call, and the score still lands', async () => {
    const s = scored();
    const stop = new AbortController();
    const sent = s.send(TEXT, {}, stop.signal);
    await wait(100);
    stop.abort();
    await wait();
    expect(s.requests).toHaveLength(0);
    expect(s.t.state.session.turn).toEqual({ status: 'idle' });
    s.calls[0].answer({ p: 0.5 });
    await sent;
    expect(s.t.messages()).toMatchObject([{ scores: { thinking: { p: 0.5 } }, classification: { mode: 'together' } }]);
  });

  it("the composer's call on its way is taken over, not repeated", async () => {
    const s = scored();
    let answer!: (r: ScoreResult) => void;
    const sent = s.send(TEXT, { rating: new Promise<ScoreResult>((r) => (answer = r)) });
    answer({ p: 0.25 });
    await sent;
    expect(s.calls).toHaveLength(0);
    expect(s.t.messages()[0].scores).toEqual({ thinking: { p: 0.25 } });
  });

  it('a failed score call is asked once more (also a taken-over one), so the message gets its score', async () => {
    const s = scored();
    const sent = s.send(TEXT, { rating: Promise.reject(new ProviderError('timed out', 'aborted')) });
    await wait();
    s.calls[0].answer({ p: 0.5 });
    await sent;
    expect(s.t.messages()[0].scores).toEqual({ thinking: { p: 0.5 } });

    const t = scored();
    const failing = t.send(TEXT);
    t.calls[0].fail(new ProviderError('upstream', 'upstream'));
    await wait();
    t.calls[1].fail(new ProviderError('upstream', 'upstream'));
    await failing;
    expect(t.calls).toHaveLength(2);
    expect(t.t.messages()[0].scores).toEqual({ thinking: 'failed' });
    // The analysis, a model too, still labels it.
    expect(t.t.messages()[0].classification).toMatchObject({ mode: 'own', reasons: ['states a claim'] });
  });

  it('no judgement for it (`unrated`): no score, not "failed", no second call', async () => {
    const s = scored();
    const sent = s.send(TEXT);
    s.calls[0].fail(new ProviderError('not rated in demo', 'unrated'));
    await sent;
    expect(s.calls).toHaveLength(1);
    expect(s.t.messages()[0].scores).toBeUndefined();
  });

  it("the turn's score reads the tutor's previous reply, and only that", async () => {
    const s = scored();
    await s.send(TEXT, { thinking: { p: 0 }, veilDelegated: false });
    const second = s.send('Because the body remembers it');
    await wait();
    expect(s.calls[0].input).toEqual({ question: 'thinking', text: 'Because the body remembers it', previous: 'Vaccines show the body a harmless copy.' });
    s.calls[0].answer({ p: 1 });
    await second;
  });

  it('through the app: the rating is saved with the message, and the provider is not asked', async () => {
    const server = fakeServer();
    const score = vi.fn(async () => ({ p: 0.5 }));
    const a = createApp({
      params: new URLSearchParams('?provider=arbor'),
      storage: null,
      backend: remoteBackend(testSession()),
      provider: { ...biologyProvider(), score },
      page: null,
    });
    a.start();
    await wait(2000);
    a.send(TEXT, { veilDelegated: true, thinking: { p: 0, model: 'fast' } });
    await wait(2000);
    expect(score).not.toHaveBeenCalled();
    const chat = a.store.getState().session.activeConversationId;
    expect(activeMessages(a.store.getState())[1].veiled).toBe(true);
    expect(serverMessages(server, chat)[0].scores).toEqual({ thinking: { p: 0, model: 'fast' } });
  });
});
