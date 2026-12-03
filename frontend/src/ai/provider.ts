import type { Id, Mode, ProviderKind } from '../lib/domain';
import type { NudgeLevel } from '../lib/types';
import type { QuizCard, Suggestions } from './schemas/squirrel';
import type { TreeJudgement } from './schemas/tree';
import type { TurnAnalysis } from './schemas/turnAnalysis';

/**
 * Where model calls go (IMPLEMENTATION_PLAN.md, ADR-4). The store and `lib/turn.ts` only ever
 * talk to a Provider, never to `fetch` or a model directly, so the scripted demo, the backend
 * relay (M3) and bring-your-own-key providers (M7) are interchangeable.
 *
 * Requests are structured, not prompt strings: an LLM provider renders them into prompts with
 * `src/ai/prompts/*` (M3/M4); the scripted provider reads the fields directly.
 */
export interface Provider {
  kind: ProviderKind;
  label: string;
  /** Stream an assistant reply. Resolves when the reply is complete; rejects on error or abort. */
  chat(req: ChatRequest, onDelta: (text: string) => void, signal: AbortSignal): Promise<ChatResult>;
  /** Structured output for one task: `analyze` (M1), `tree` (ADR-18), the squirrel's `suggest` and `quiz`. */
  json<K extends JsonTask>(task: K, input: JsonTasks[K]['input'], signal: AbortSignal): Promise<JsonTasks[K]['output']>;
  /**
   * A rating by a fast model, G-Eval style: the model answers with one digit of a scale, and the
   * score is the sum of the digits' token probabilities times their weights (prompts and scales in
   * `ai/prompts/score.ts`). Optional: a provider whose models return no token probabilities
   * (Claude, the scripted demo) has none, and then the turn analysis's own numbers stay.
   */
  score?(input: ScoreInput, signal: AbortSignal): Promise<ScoreResult>;
  models?(): Promise<string[]>;
  /** Can this provider quiz the user on that concept? (The scripted one only knows its script.) Default: yes. */
  canQuiz?(conceptId: Id): boolean;
  /** Is `text` an answer to the pending quiz question rather than a new question? Default: `looksLikeQuizAnswer`. */
  isQuizAnswer?(text: string, quizConceptId: Id): boolean;
  /** Prompts `tab` cycles through. Default: the ones of the loaded fixture (the scripted demo's). */
  demoPrompts?: string[];
}

/** What the assistant knows about the turn besides the transcript. */
export interface TurnContext {
  /** The judge's label for the prompt (who is thinking). Steers the tutor's reply. null: not judged. */
  mode: Mode | null;
  /** Concept id if the assistant just asked a quiz question. */
  pendingQuiz: Id | null;
  /** Concepts this chat has touched so far, with how much of the thinking was the user's (0..1). */
  known: { id: Id; label: string; score: number }[];
  /** How much Arbor steps in: the settings' nudge level, `off` while Arbor is paused. */
  nudge: NudgeLevel;
  /** The conversation is a study session (M5). */
  studyMode: boolean;
}

export interface ChatRequest {
  conversationId: Id;
  /** The transcript up to and including the new user message. */
  messages: { role: 'user' | 'assistant'; text: string }[];
  context: TurnContext;
}

export interface ChatResult {
  text: string;
  /** Concept the assistant just quizzed the user on (null clears a pending quiz). */
  pendingQuiz?: Id | null;
  /** Concept the "make it yours" actions should refer to. */
  reflectOn?: Id;
  model?: string;
}

/** Input of the `analyze` task: judge one user turn. */
export interface AnalyzeInput {
  conversationId: Id;
  /** The user message being judged. */
  text: string;
  /** Recent turns for context, oldest first, excluding the message being judged. */
  recent: { role: 'user' | 'assistant'; text: string }[];
  context: TurnContext;
  /** The relevant part of the user's graph (ids, labels, hierarchy). */
  graph: { id: Id; label: string; kind: 'subject' | 'topic' | 'concept'; parentId: Id | null }[];
  /** The conversation's subject, if it has one. */
  subjectId: Id | null;
}

/** The squirrel's ideas: the last few messages of the chat, never the draft. */
export interface SuggestInput {
  recent: { role: 'user' | 'assistant'; text: string }[];
}

/** One recall question about one leaf, or about a topic the student named. */
export interface QuizInput {
  /** null: a topic that is not on a tree. */
  leafId: Id | null;
  label: string;
  /** The tree the leaf is on. */
  topic: string | null;
  /** The exchange that grew the leaf, when its messages are loaded; else none. */
  context: { role: 'user' | 'assistant'; text: string }[];
}

/** Input of the `tree` task (ADR-18): name a new prompt and score its fit next to the chat's prompts. */
export interface TreeJudgeInput {
  conversationId: Id;
  /** The new prompt. */
  prompt: { id: Id; text: string };
  /** The end of the tutor's reply right before the new prompt (a "why?" needs it), or null. */
  before: string | null;
  /** The prompts already in the chat's tree: id, title, text. */
  nodes: { id: Id; title: string; text: string }[];
}

export interface JsonTasks {
  analyze: { input: AnalyzeInput; output: TurnAnalysis };
  /** Both go to the backend as task `quiz` (a weak model; prompts in `prompts/squirrel.ts`). */
  suggest: { input: SuggestInput; output: Suggestions };
  quiz: { input: QuizInput; output: QuizCard };
  tree: { input: TreeJudgeInput; output: TreeJudgement };
}

/** The questions `score` answers. */
export type ScoreInput =
  /** How much of the thinking in `text` is the student's own? `previous`: the tutor's last reply, the only context. */
  | { question: 'thinking'; text: string; previous: string | null }
  /** The same for a `guess` typed at predict → reveal before reading the answer to `prompt`. */
  | { question: 'guess'; prompt: string; guess: string }
  /** Is the student's `statement` right, judged against `reference` (the tutor's answer)? */
  | { question: 'correct'; statement: string; reference: string };

export interface ScoreResult {
  /** The score, 0..1: how much the student thought along, or how right it is. */
  p: number;
  model?: string;
  /**
   * Each option of the scale and its probability (summing to 1), before they are weighed into `p`:
   * how sure the judge was. Not used by the app yet, and never stored with a message.
   */
  distribution?: Record<string, number>;
}
export type JsonTask = keyof JsonTasks;

/**
 * A provider failure the UI can explain. `aborted` is the user pressing stop, not an error. The
 * codes after `unknown` come from the user's own endpoint (M7, `ai/own/`): a refused key, an unknown
 * model, the provider's rate limit, a model that cannot give scores. Their message says what to fix.
 */
export type ProviderErrorCode =
  | 'network'
  | 'aborted'
  | 'budget_exceeded'
  | 'upstream'
  | 'invalid_output'
  | 'unknown'
  | 'auth'
  | 'model'
  | 'rate_limited'
  | 'no_scores'
  /** `score` has no judgement for this input (the scripted demo's fixture): not a failure. */
  | 'unrated';

export class ProviderError extends Error {
  constructor(
    message: string,
    readonly code: ProviderErrorCode = 'unknown',
  ) {
    super(message);
    this.name = 'ProviderError';
  }
}

export const isAbort = (e: unknown) =>
  (e instanceof ProviderError && e.code === 'aborted') || (e instanceof DOMException && e.name === 'AbortError');

/** Resolve after `ms`, or reject with an abort error as soon as `signal` fires. */
export function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new ProviderError('stopped', 'aborted'));
    const t = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(new ProviderError('stopped', 'aborted'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}
