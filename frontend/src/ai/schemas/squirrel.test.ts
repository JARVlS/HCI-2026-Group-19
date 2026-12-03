import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSession } from '../../lib/session';
import { fakeBackend, json } from '../../test/backend';
import { completion, ENDPOINT, fakeEndpoint } from '../../test/endpoint';
import { CONCEPTS } from '../../data/scenario';
import { demoQuizCard, demoSuggestions } from '../../data/demoSquirrel';
import { DEMO_MODEL } from '../../data/demoRatings';
import { ArborProvider } from '../arbor/provider';
import { OwnProvider } from '../own/provider';
import { DEFAULT_SETUP } from '../own/setup';
import { QUIZ_SYSTEM, quizMessage, SQUIRREL_CHARS, SQUIRREL_RECENT, SUGGEST_SYSTEM, suggestMessage } from '../prompts/squirrel';
import { ProviderError, type QuizInput } from '../provider';
import { ScriptedProvider } from '../scripted/provider';
import { MAX_ANSWER, MAX_LABEL, MAX_PROMPT, QUIZ_SCHEMA, SUGGEST_SCHEMA, toQuizCard, toSuggestions } from './squirrel';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const invalid = (f: () => unknown) => {
  try {
    f();
  } catch (e) {
    return (e as ProviderError).code;
  }
  return 'no error';
};
const idea = (kind: unknown, label: unknown, prompt: unknown) => ({ kind, label, prompt });

describe('validating what a weak model answers', () => {
  it('keeps usable ideas, cleans them, and drops the rest', () => {
    const { items } = toSuggestions({
      items: [
        idea(' Question ', '**why a bias?**', '"Why does a neuron need a bias?"'),
        idea('quiz', 'bad kind', 'x'),
        idea('explore', '', 'How do <b>dropout</b> and `L2`\ndiffer?'),
        idea('explore', 'too long', 'y'.repeat(MAX_PROMPT + 1)),
        idea('explore', 'duplicate', 'why does a neuron need a bias?'),
        idea('question', 'placeholder', '...'),
        'junk',
        null,
        idea('question', 'l'.repeat(80), 'What is a weight?'),
        idea('question', 'a fourth', 'And a bias?'),
      ],
    });
    expect(items).toEqual([
      { kind: 'question', label: 'why a bias?', prompt: 'Why does a neuron need a bias?' },
      { kind: 'explore', label: 'How do dropout and L2 differ?', prompt: 'How do dropout and L2 differ?' },
      { kind: 'question', label: `${'l'.repeat(MAX_LABEL - 1)}…`, prompt: 'What is a weight?' },
    ]);
  });

  it('takes "suggestions" for "items"; nothing usable is invalid_output', () => {
    expect(toSuggestions({ suggestions: [idea('explore', 'a', 'b?')] }, 'm').model).toBe('m');
    for (const raw of [null, 'text', [], {}, { items: 'x' }, { items: [] }, { items: [idea('question', 'a', 3)] }]) {
      expect(invalid(() => toSuggestions(raw))).toBe('invalid_output');
    }
  });

  it('a quiz card needs a short question and an answer', () => {
    expect(toQuizCard({ question: ' What  is a loss? ', answer: 'How wrong the model is.', extra: 1 })).toEqual({ question: 'What is a loss?', answer: 'How wrong the model is.' });
    expect(toQuizCard({ question: 'Q?', answer: 'a'.repeat(900) }).answer).toHaveLength(MAX_ANSWER);
    for (const raw of [null, {}, { question: 'Q?' }, { question: '', answer: 'a' }, { question: 'q'.repeat(500), answer: 'a' }, { question: 'Q?', answer: 3 }, { question: '...', answer: '...' }]) {
      expect(invalid(() => toQuizCard(raw))).toBe('invalid_output');
    }
  });

  it('the schemas are closed objects with every property required (Claude structured output)', () => {
    const check = (s: { type?: string; properties?: Record<string, object>; required?: string[]; additionalProperties?: boolean; items?: object }) => {
      if (s.type === 'object') {
        expect(s.additionalProperties).toBe(false);
        expect(s.required).toEqual(Object.keys(s.properties!));
        Object.values(s.properties!).forEach(check);
      }
      if (s.items) check(s.items);
    };
    check(SUGGEST_SCHEMA);
    check(QUIZ_SCHEMA);
  });
});

const long = 'start '.concat('x'.repeat(5000), ' the end?');
const quizInput: QuizInput = { leafId: 'loss', label: 'Loss function', topic: 'Neural networks', context: [{ role: 'assistant', text: long }] };
const recent = Array.from({ length: 9 }, (_, i) => ({ role: i % 2 ? ('assistant' as const) : ('user' as const), text: `message ${i} ${long}` }));

describe('prompts', () => {
  it('spell out the JSON shape', () => {
    expect(SUGGEST_SYSTEM).toContain('{"items":[{"kind":"question","label":"...","prompt":"..."}');
    expect(QUIZ_SYSTEM).toContain('{"question":"...","answer":"..."}');
    for (const s of [SUGGEST_SYSTEM, QUIZ_SYSTEM]) expect(s).toContain('one JSON object and nothing else');
  });

  it('stay small: the last few messages, long texts cut keeping start and end', () => {
    const text = suggestMessage({ recent });
    expect(text).toContain('message 8 start');
    expect(text).not.toContain('message 4 ');
    expect(text).toContain('the end?');
    expect(text.length).toBeLessThan(SQUIRREL_RECENT * (SQUIRREL_CHARS + 40) + 100);
    expect(quizMessage(quizInput)).toContain('Topic: Loss function\nPart of: Neural networks');
    expect(quizMessage(quizInput).length).toBeLessThan(SQUIRREL_CHARS + 250);
    expect(quizMessage({ ...quizInput, topic: null, context: [] })).not.toContain('chat:');
  });
});

describe('the providers', () => {
  const signal = () => new AbortController().signal;
  const IDEAS = { items: [idea('question', 'why?', 'Why is it so?')] };

  it('arbor sends both tasks to the backend as task quiz, with prompt and schema', async () => {
    const calls = fakeBackend((c) =>
      c.path === '/api/session' ? json({ token: 't' }) : json({ output: (c.body as { system: string }).system === SUGGEST_SYSTEM ? IDEAS : { question: 'Q?', answer: 'A.' }, model: 'small-1' }),
    );
    const p = new ArborProvider(createSession(async () => 'tok', null));
    expect(await p.json('suggest', { recent }, signal())).toMatchObject({ items: [{ kind: 'question' }], model: 'small-1' });
    expect(await p.json('quiz', quizInput, signal())).toEqual({ question: 'Q?', answer: 'A.', model: 'small-1' });
    expect(calls.map((c) => (c.body as { task: string }).task)).toEqual(['quiz', 'quiz']);
    expect(calls[0].body).toMatchObject({ schema: SUGGEST_SCHEMA });
    expect(calls[1].body).toMatchObject({ system: QUIZ_SYSTEM, schema: QUIZ_SCHEMA });
  });

  it('arbor: an answer of the wrong shape is invalid_output, a used-up budget says so', async () => {
    let status = 200;
    fakeBackend(() => (status === 200 ? json({ output: { nope: 1 }, model: 'small-1' }) : json({ error: { code: 'budget_exceeded', message: 'Your daily budget is used up.' } }, status)));
    const p = new ArborProvider(createSession(async () => 'tok', null));
    await expect(p.json('quiz', quizInput, signal())).rejects.toMatchObject({ code: 'invalid_output' });
    status = 429;
    await expect(p.json('suggest', { recent }, signal())).rejects.toMatchObject({ code: 'budget_exceeded' });
  });

  it('own model: the analysis connection answers them, validated the same way', async () => {
    const calls = fakeEndpoint(() => json(completion('{"question":"Q?","answer":"A."}')));
    const setup = { ...DEFAULT_SETUP, analysis: { preset: 'custom' as const, baseUrl: ENDPOINT, model: 'my-model' } };
    const p = new OwnProvider(() => ({ setup, keys: {} }));
    expect(await p.json('quiz', quizInput, signal())).toEqual({ question: 'Q?', answer: 'A.', model: 'test-model' });
    expect(calls).toHaveLength(1);
  });

  it('scripted: fixtures for the demo, marked as demo data, and a fixed fallback', async () => {
    const p = new ScriptedProvider();
    const ideas = await p.json('suggest', { recent: [{ role: 'user', text: 'why gradient descent?' }, { role: 'assistant', text: 'Walk downhill.' }] }, signal());
    expect(ideas.model).toBe(DEMO_MODEL);
    expect(ideas.items.map((i) => i.kind)).toEqual(['question', 'explore']);
    expect(ideas.items[0].prompt).toBe(CONCEPTS.find((c) => c.id === 'gradient')!.quiz.q);
    expect(demoSuggestions([{ role: 'user', text: 'tell me about whales' }]).items.map((i) => i.kind)).toEqual(['question', 'explore']);
    expect(await p.json('quiz', quizInput, signal())).toMatchObject({ question: 'What does the loss function tell the network?', model: DEMO_MODEL });
    expect(demoQuizCard(null, 'backprop', null).question).toContain('backpropagation');
    expect(demoQuizCard('git-b1-l0', 'Merge conflicts', 'Git branching').question).toBe('When does Git report a merge conflict?');
    // A leaf of another tree that only shares a word with a demo concept gets the generic question.
    expect(demoQuizCard('t-1', 'Confirmation bias', 'Cognitive biases').question).toBe('In one sentence: what is “confirmation bias”, in cognitive biases?');
    expect(demoQuizCard('t-2', 'Constructor', null).question).toBe('In one sentence: what is “constructor”?');
  });

  it('every demo concept has ideas that pass the same validation', () => {
    for (const c of CONCEPTS) {
      const { items } = demoSuggestions([{ role: 'user', text: c.keywords[0] }]);
      expect(toSuggestions({ items }).items, c.id).toEqual(items);
    }
  });
});
