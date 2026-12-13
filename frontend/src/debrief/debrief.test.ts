import { describe, expect, it, vi } from 'vitest';
import { answered, initial, pending, reduce, type Action, type State } from './flow';
import { ITEMS, answersComplete, emptyAnswers } from './items';
import { DebriefLog } from './log';
import { DONE, GRADE_SCHEMA, childMessages, childSystem, gradeMessage, parseChild, readGrade } from './prompts';
import { MAX_QUESTIONS, TOPICS } from './topics';

const run = (s: State, ...actions: Action[]) => actions.reduce(reduce, s);
/** The participant answers, the child asks the next question. */
const exchange = (s: State, answer: string, next: string): State => {
  s = reduce(s, { type: 'answer', text: answer });
  expect(pending(s)).toBe('ask');
  return run(s, { type: 'child_start' }, { type: 'child_delta', text: next }, { type: 'child_done', text: next, closing: false });
};

describe('debrief flow', () => {
  it('starts on the tree topic with its fixed opening question and waits for the answer', () => {
    const s = reduce(initial, { type: 'start' });
    expect(s).toMatchObject({ phase: 'topic', topic: 0, turns: [{ question: TOPICS[0].opening, answer: null }] });
    expect(TOPICS.map((t) => t.id)).toEqual(['tree', 'birds']);
    expect(pending(s)).toBeNull();
  });

  it(`asks at most ${MAX_QUESTIONS} questions, then only the closing line, then the birds, then the items`, () => {
    let s = reduce(initial, { type: 'start' });
    for (let q = 2; q <= MAX_QUESTIONS; q++) s = exchange(s, `answer ${q - 1}`, `question ${q}?`);
    expect(s.turns).toHaveLength(MAX_QUESTIONS);
    s = reduce(s, { type: 'answer', text: 'last answer' });
    expect(answered(s.turns)).toBe(MAX_QUESTIONS);
    expect(pending(s)).toBe('close');
    s = run(s, { type: 'child_start' }, { type: 'child_done', text: 'thank you!! i will tell my friends', closing: true });
    expect(s).toMatchObject({ closing: 'thank you!! i will tell my friends', early: false });
    expect(pending(s)).toBeNull();
    // Answering again does nothing once the topic is over.
    expect(reduce(s, { type: 'answer', text: 'more' })).toBe(s);
    s = reduce(s, { type: 'next' });
    expect(s).toMatchObject({ phase: 'topic', topic: 1, closing: null, turns: [{ question: TOPICS[1].opening, answer: null }] });
    s = run(s, { type: 'answer', text: 'the sun' }, { type: 'child_start' }, { type: 'child_done', text: `${DONE} ok thanks!`, closing: false });
    expect(s).toMatchObject({ closing: 'ok thanks!', early: true });
    s = reduce(s, { type: 'next' });
    expect(s.phase).toBe('items');
    expect(reduce(s, { type: 'finish' }).phase).toBe('done');
  });

  it('ignores an empty answer and an answer while the child is talking', () => {
    const s = reduce(initial, { type: 'start' });
    expect(reduce(s, { type: 'answer', text: '   ' })).toBe(s);
    const talking = run(s, { type: 'answer', text: 'photosynthesis' }, { type: 'child_start' });
    expect(pending(talking)).toBeNull();
    expect(reduce(talking, { type: 'answer', text: 'again' })).toBe(talking);
  });

  it('a failed call shows its error and waits; retry asks again', () => {
    const s = run(initial, { type: 'start' }, { type: 'answer', text: 'from the air' }, { type: 'child_start' }, { type: 'child_failed', message: 'budget used up' });
    expect(s).toMatchObject({ error: 'budget used up', streaming: null });
    expect(pending(s)).toBeNull();
    expect(pending(reduce(s, { type: 'retry' }))).toBe('ask');
  });
});

describe('debrief prompts', () => {
  const tree = TOPICS[0];

  it('the child is five, asks one question at a time, never teaches, and knows the facts only to dig deeper', () => {
    const p = childSystem(tree);
    expect(p).toMatch(/five-year-old/);
    expect(p).toMatch(/exactly one short question/);
    expect(p).toMatch(/Never explain, teach, correct, praise or judge/);
    expect(p).toContain(`at most ${MAX_QUESTIONS} questions`);
    expect(p).toContain(DONE);
    for (const e of tree.examples) expect(p).toContain(e);
    for (const f of tree.facts) expect(p).toContain(f);
    const closing = childSystem(tree, true);
    expect(closing).toMatch(/Do not ask anything/);
  });

  it('the conversation starts with the user and leaves the open question out', () => {
    const turns = [
      { question: 'q1?', answer: 'a1' },
      { question: 'q2?', answer: null },
    ];
    const m = childMessages(tree, turns);
    expect(m.map((x) => x.role)).toEqual(['user', 'assistant', 'user']);
    expect(m.slice(1)).toEqual([
      { role: 'assistant', content: 'q1?' },
      { role: 'user', content: 'a1' },
    ]);
  });

  it('reads the done marker in any case and strips it', () => {
    expect(parseChild('  [DONE] thanks!')).toEqual({ done: true, text: 'thanks!' });
    expect(parseChild('why is it green?')).toEqual({ done: false, text: 'why is it green?' });
  });

  it('grades against the facts with a closed schema, and clamps what comes back', () => {
    const msg = gradeMessage(tree, [{ question: 'does it eat the ground?', answer: 'no, it eats air' }]);
    expect(msg).toContain('Q1 (child): does it eat the ground?');
    expect(msg).toContain('A1 (participant): no, it eats air');
    expect(msg).toContain(tree.facts[0]);
    expect(GRADE_SCHEMA.additionalProperties).toBe(false);
    expect(GRADE_SCHEMA.required).toEqual(['answers', 'detail', 'correctness', 'comment']);
    expect(readGrade({ detail: 9, correctness: 0.4, comment: 'ok', answers: [{ n: 1, detail: 3, correctness: 5, note: 'good' }, { n: 'x' }] })).toEqual({
      detail: 5,
      correctness: 1,
      comment: 'ok',
      answers: [{ n: 1, detail: 3, correctness: 5, note: 'good' }],
    });
    expect(readGrade({ detail: 3 })).toBeNull();
    expect(readGrade('nope')).toBeNull();
  });
});

describe('debrief items', () => {
  it("are Leon's five, low on the left, item 4 from A to B", () => {
    expect(ITEMS.map((i) => i.n)).toEqual([1, 2, 3, 4, 5]);
    expect(ITEMS[0]).toMatchObject({ low: 'very bad', high: 'very good' });
    expect(ITEMS[3]).toMatchObject({ low: 'prototype a', high: 'prototype b', mid: 'equal' });
    for (const i of [1, 2, 4]) expect(ITEMS[i]).toMatchObject({ low: 'strongly disagree', high: 'strongly agree' });
  });

  it('need a value for every item; comments are optional', () => {
    const a = emptyAnswers();
    expect(answersComplete(a)).toBe(false);
    const filled = a.map((x, i) => ({ ...x, value: i + 1 }));
    expect(answersComplete(filled)).toBe(true);
    expect(answersComplete(filled.map((x, i) => (i === 2 ? { ...x, value: null } : x)))).toBe(false);
  });
});

describe('debrief log', () => {
  const envelope = () => ({ visit: 'v1', design: 'debrief', prototype: 'live' });
  let id = 0;
  const opts = { envelope, now: () => new Date('2026-12-13T10:00:00Z'), newId: () => `e${++id}`, retryMs: 0 };

  it('sends each event with the envelope and a sequence number', async () => {
    const post = vi.fn(async () => ({ ok: true }));
    const log = new DebriefLog({ ...opts, post });
    log.add('debrief_start', { topics: ['tree', 'birds'], participantId: 'P07' });
    await log.flush();
    expect(post).toHaveBeenCalledTimes(1);
    expect(post.mock.calls[0]).toEqual([
      [{ id: expect.any(String), type: 'debrief_start', payload: { topics: ['tree', 'birds'], participantId: 'P07', visit: 'v1', design: 'debrief', prototype: 'live', seq: 1 }, clientTs: '2026-12-13T10:00:00.000Z' }],
    ]);
    expect(log.unsent).toBe(0);
  });

  it('keeps what failed and sends it again, same ids', async () => {
    const status: string[] = [];
    const post = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ ok: true });
    const log = new DebriefLog({ ...opts, post, onStatus: (s) => status.push(s) });
    log.add('debrief_done', { ms: 1000 });
    await log.flush();
    expect(log.unsent).toBe(1);
    expect(status).toContain('failed');
    await log.flush();
    expect(log.unsent).toBe(0);
    expect(post.mock.calls[1][0][0].id).toBe(post.mock.calls[0][0][0].id);
    expect(status.at(-1)).toBe('saved');
  });
});
