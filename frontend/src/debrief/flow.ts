import { parseChild, type Turn } from './prompts';
import { MAX_QUESTIONS, TOPICS } from './topics';

/**
 * The debrief as a state machine (IMPLEMENTATION_PLAN.md M15): intro → per topic up to
 * MAX_QUESTIONS questions of the child, each answered, then its closing line → the next topic →
 * the rating items → done. Pure; `Debrief.tsx` runs the model calls that `pending` asks for.
 */

export type Phase = 'intro' | 'topic' | 'items' | 'done';

export interface State {
  phase: Phase;
  /** Index into TOPICS. */
  topic: number;
  turns: Turn[];
  /** The child's reply while it streams in; null when no call is running. */
  streaming: string | null;
  /** The child's last words for this topic; set, the topic is over. */
  closing: string | null;
  /** The topic ended because the child said it had nothing left to ask. */
  early: boolean;
  /** A child call failed: its message; the page offers a retry. */
  error: string | null;
}

export type Action =
  | { type: 'start' }
  | { type: 'answer'; text: string }
  | { type: 'child_start' }
  | { type: 'child_delta'; text: string }
  | { type: 'child_done'; text: string; closing: boolean }
  | { type: 'child_failed'; message: string }
  | { type: 'retry' }
  | { type: 'next' }
  | { type: 'finish' };

export const initial: State = { phase: 'intro', topic: 0, turns: [], streaming: null, closing: null, early: false, error: null };

const opened = (topic: number): State => ({ ...initial, phase: 'topic', topic, turns: [{ question: TOPICS[topic].opening, answer: null }] });

export const answered = (turns: readonly Turn[]) => turns.filter((t) => t.answer !== null).length;

export function reduce(s: State, a: Action): State {
  switch (a.type) {
    case 'start':
      return s.phase === 'intro' ? opened(0) : s;
    case 'answer': {
      const last = s.turns.at(-1);
      const text = a.text.trim();
      if (s.phase !== 'topic' || !last || last.answer !== null || !text || s.streaming !== null) return s;
      return { ...s, turns: [...s.turns.slice(0, -1), { ...last, answer: text }] };
    }
    case 'child_start':
      return { ...s, streaming: '', error: null };
    case 'child_delta':
      return s.streaming === null ? s : { ...s, streaming: s.streaming + a.text };
    case 'child_done': {
      const { done, text } = parseChild(a.text);
      if (a.closing || done) return { ...s, streaming: null, closing: text || 'thank you!', early: !a.closing && done };
      return { ...s, streaming: null, turns: [...s.turns, { question: text, answer: null }] };
    }
    case 'child_failed':
      return { ...s, streaming: null, error: a.message };
    case 'retry':
      return { ...s, error: null };
    case 'next':
      if (s.phase !== 'topic' || s.closing === null) return s;
      return s.topic + 1 < TOPICS.length ? opened(s.topic + 1) : { ...initial, phase: 'items', topic: s.topic };
    case 'finish':
      return s.phase === 'items' ? { ...s, phase: 'done' } : s;
  }
}

/**
 * The model call the state is waiting for: `ask` the child's next question, `close` its thank-you
 * (after the MAX_QUESTIONS-th answer), or null (waiting for the participant, a call running, an
 * error shown, or the topic over).
 */
export function pending(s: State): 'ask' | 'close' | null {
  if (s.phase !== 'topic' || s.streaming !== null || s.error !== null || s.closing !== null) return null;
  const last = s.turns.at(-1);
  if (!last || last.answer === null) return null;
  return answered(s.turns) >= MAX_QUESTIONS ? 'close' : 'ask';
}
