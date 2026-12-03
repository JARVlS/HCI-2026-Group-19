import { ProviderError } from '../provider';

/**
 * The squirrel's two structured answers (backend task `quiz`): ideas for what to do next, and one
 * recall question. That task may go to a weak model with no structured-output enforcement (the
 * backend only cuts a JSON object out of its answer), so everything here is checked and cleaned:
 * what is usable is kept, the rest dropped, and an answer with nothing usable is `invalid_output`.
 * All of it is plain text; the designs never render it as markup.
 */

export type IdeaKind = 'question' | 'explore';

export interface Idea {
  /** `question`: the student can answer it in their own words. `explore`: a direction to ask the tutor about. */
  kind: IdeaKind;
  /** Short, shown on the button. */
  label: string;
  /** The question itself, or the message to send the tutor. */
  prompt: string;
}

export interface Suggestions {
  items: Idea[];
  model?: string;
}

export interface QuizCard {
  question: string;
  answer: string;
  model?: string;
}

export const MAX_IDEAS = 3;
export const MAX_LABEL = 48;
export const MAX_PROMPT = 240;
export const MAX_QUESTION = 240;
export const MAX_ANSWER = 420;

const str = { type: 'string' };
const closed = (properties: Record<string, object>) => ({ type: 'object', additionalProperties: false, required: Object.keys(properties), properties });

/** Closed objects only, so Claude's structured output takes them too (the backend without a weak model). */
export const SUGGEST_SCHEMA = closed({ items: { type: 'array', items: closed({ kind: { type: 'string', enum: ['question', 'explore'] }, label: str, prompt: str }) } });
export const QUIZ_SCHEMA = closed({ question: str, answer: str });

const fail = (what: string): never => {
  throw new ProviderError(`The squirrel's answer was not usable: ${what}.`, 'invalid_output');
};
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

const cutAt = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);

/** Text from a model: one line, without markup a weak model likes to add (tags, **bold**, `code`, outer quotes). Not text: ''. */
export function plainText(v: unknown): string {
  if (typeof v !== 'string') return '';
  return v
    .replace(/<\/?[a-z][^<>]*>/gi, ' ')
    .replace(/\*\*|__|`/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^["“„'](.*)["”“']$/, '$1')
    .trim();
}

const kindOf = (v: unknown): IdeaKind | null => {
  const k = typeof v === 'string' ? v.trim().toLowerCase() : '';
  return k === 'question' || k === 'explore' ? k : null;
};

export function toSuggestions(raw: unknown, model?: string): Suggestions {
  const list = isObject(raw) ? (raw.items ?? raw.suggestions) : undefined;
  if (!Array.isArray(list)) return fail('no list of items');
  const items: Idea[] = [];
  for (const entry of list) {
    if (!isObject(entry) || items.length >= MAX_IDEAS) continue;
    const kind = kindOf(entry.kind);
    const prompt = plainText(entry.prompt);
    // A cut question or request would be put into the student's message: too long is dropped.
    if (!kind || !prompt || prompt.length > MAX_PROMPT || prompt === '...') continue;
    if (items.some((i) => i.prompt.toLowerCase() === prompt.toLowerCase())) continue;
    const label = plainText(entry.label);
    items.push({ kind, prompt, label: cutAt(label && label !== '...' ? label : prompt, MAX_LABEL) });
  }
  if (!items.length) return fail('no item with a kind and a prompt');
  return { items, ...(model && { model }) };
}

export function toQuizCard(raw: unknown, model?: string): QuizCard {
  if (!isObject(raw)) return fail('not an object');
  const question = plainText(raw.question);
  const answer = plainText(raw.answer);
  if (!question || question === '...' || question.length > MAX_QUESTION) return fail('no short question');
  if (!answer || answer === '...') return fail('no answer');
  return { question, answer: cutAt(answer, MAX_ANSWER), ...(model && { model }) };
}
