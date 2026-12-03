import type { Idea } from '../ai/schemas/squirrel';

/*
 * A squirrel idea in the prompt: how it is written there, how it joins a draft, and whether a sent
 * message is still the squirrel's words. The last one is for the study: such a message is not the
 * student's own thinking (`turn_sent.squirrel`, left out by `logs/selfThinking.ts`). Pure.
 */

/** How a sent message relates to what the squirrel offered; null: not at all. */
export type SquirrelOrigin = 'unchanged' | 'edited' | null;

/**
 * What a click puts into the prompt. A question is quoted and leaves room for the answer: the judge
 * rates only the answer after a quoted question (`ai/prompts/score.ts`).
 */
export const inputFor = (idea: Pick<Idea, 'kind' | 'prompt'>) => (idea.kind === 'question' ? `Squirrel asked: “${idea.prompt}”\nMy answer: ` : idea.prompt);

/**
 * `add` into the prompt that holds `draft`. The student's own words are never lost: they stay, and
 * the idea goes under them. Only an empty prompt, or one still holding the last inserted idea
 * (`inserted`) untouched, is replaced.
 */
export function mergeDraft(draft: string, add: string, inserted: string | null): string {
  if (!draft.trim() || (inserted !== null && draft.trim() === inserted.trim())) return add;
  if (draft.includes(add.trim())) return draft;
  return `${draft.trimEnd()}\n\n${add}`;
}

const words = (s: string) => s.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

/** The words of `a` that `b` does not cover, counting repeats. */
function without(a: string[], b: string[]): string[] {
  const left = new Map<string, number>();
  for (const w of b) left.set(w, (left.get(w) ?? 0) + 1);
  return a.filter((w) => {
    const n = left.get(w) ?? 0;
    if (n) left.set(w, n - 1);
    return !n;
  });
}

/** At most this many words added or removed still count as the squirrel's message: "please", a fixed typo. */
const TRIVIAL_WORDS = 2;

function compare(sent: string[], idea: Pick<Idea, 'kind' | 'prompt'>): SquirrelOrigin {
  const prompt = words(idea.prompt);
  if (!prompt.length) return null;
  const kept = (prompt.length - without(prompt, sent).length) / prompt.length;
  // A few common words in a message of one's own must not make it the squirrel's.
  const long = prompt.length >= 4;
  if (idea.kind === 'question') {
    if (kept < 0.6) return null;
    // Whatever stands besides the question and the frame is an answer, however short ("no", "42").
    const frame = words('squirrel asked my answer');
    if (!without(without(sent, prompt), frame).length) return 'unchanged';
    const framed = !without(frame.slice(0, 2), sent).length;
    return framed || kept === 1 || (long && kept >= 0.8) ? 'edited' : null;
  }
  const added = without(sent, prompt).length;
  const removed = without(prompt, sent).length;
  const same = !added && !removed;
  // A very short prompt has no room for "trivially changed".
  if (same || (long && added + removed <= TRIVIAL_WORDS && kept >= 0.6)) return 'unchanged';
  return kept === 1 || (long && kept >= 0.6) ? 'edited' : null;
}

/** `offered`: the ideas the squirrel showed in this visit. Clicked, copied or retyped is the same. */
export function originOf(text: string, offered: readonly Pick<Idea, 'kind' | 'prompt'>[]): SquirrelOrigin {
  const sent = words(text);
  let out: SquirrelOrigin = null;
  for (const idea of offered) {
    const origin = compare(sent, idea);
    if (origin === 'unchanged') return origin;
    out ??= origin;
  }
  return out;
}
