import { cutMiddle } from '../../lib/text';
import type { ScoreInput } from '../provider';

/**
 * The fast model's rating scales (Provider.score), G-Eval style: the model answers with one digit
 * of a scale, the backend returns how likely each digit was as that answer, and the score is the
 * sum of p(digit) × the digit's weight. A scale, not a yes/no question: a good model answers yes/no
 * with 0 or 1 and leaves no percent, and a weak one gives its uncertainty, not a degree (it put
 * short wrong claims at 0.18 to 0.5 for "did the student think along?").
 * The prompt must make a single digit the only sensible answer.
 */

/** A rating scale: each answer option (a digit) and what it is worth, 0..1. */
export type Scale = Record<string, number>;

/** How much of the thinking is the student's own: 1 = none … 5 = all. */
export const THINKING_SCALE: Scale = { '1': 0, '2': 0.25, '3': 0.5, '4': 0.75, '5': 1 };
/** Is it right: 1 = right, 2 = partly right, 3 = wrong or no answer. */
export const CORRECT_SCALE: Scale = { '1': 1, '2': 0.5, '3': 0 };

/** The steps of THINKING_SCALE, shared by the message and the guess question. */
const THINKING_STEPS = [
  'Rate on this scale:',
  '1 = none: the student hands the work over and wants a finished product or a bare fact (a summary, a solution, a text, a rewrite, a definition).',
  '2 = little: the student asks to have something explained (a why or how question) but brings no idea of their own.',
  '3 = some: the student wants to do the thinking but has not started (asks for a hint, asks to be quizzed), or only hints at a vague idea.',
  '4 = much: the student states an own claim, guess or prediction, with little or no reasoning.',
  '5 = all: the student gives own reasoning, an explanation in their own words or a worked attempt.',
  "Whether the student is right does not matter: a wrong claim or a misconception is still the student's own thinking.",
];

/**
 * The only judge of a draft or a sent message (ADR-6, amended 3 Dec 2026): the message, read after
 * the tutor's previous message and nothing else.
 */
const CONTEXT_STEPS = [
  "Read it in the light of the tutor's previous message, if there is one. That message is context only: never rate it, never answer it.",
  `If the tutor asked a question or set a task there and the student answers it, the answer is the student's own thinking, however short ("because the gradient points uphill", a number, "the second one"): 4, or 5 with a reason or a worked step.`,
  '"idk", "no idea", "yes please" (taking up an offer to explain) or "just tell me" is not an answer: 1.',
  'If the student asks or requests something instead, ask whether it makes sense after that message: a follow-up that builds on, checks or probes what was just said shows they are thinking along (3, or 4 when it states their own idea); a bare hand-over, or a request that does not engage with what was just said, does not (1 or 2).',
  "If the message quotes a question and then answers it, rate only the student's answer, never the quoted question.",
];

export const THINKING_SYSTEM = [
  "You rate one message that a student wrote to an AI tutor. Question: how much of the thinking in this message is the student's own?",
  ...CONTEXT_STEPS,
  ...THINKING_STEPS,
  'Answer with a single digit from 1 to 5 and nothing else.',
].join(' ');

export const GUESS_SYSTEM = [
  "You rate a guess that a student typed before reading the AI tutor's answer to their question. Question: how much of the thinking in this guess is the student's own?",
  ...THINKING_STEPS,
  'An empty guess, "no idea", "idk" or "just tell me" is 1. A vague guess, even one with a question mark, is 3.',
  'Answer with a single digit from 1 to 5 and nothing else.',
].join(' ');

export const CORRECT_SYSTEM = [
  "You compare a student's statement with the tutor's answer to the same question. Question: is the student's statement right?",
  "Judge only against the tutor's answer; wording may differ, and a statement that is right but leaves out details still counts as right.",
  '1 = right. 2 = partly right: one part matches the tutor\'s answer, another part is missing or wrong. 3 = wrong: it contradicts the tutor\'s answer, or it is no answer at all ("idk", "no idea", a question back).',
  'Answer with a single digit from 1 to 3 and nothing else.',
].join(' ');

/** Long texts are cut: the rating needs the gist, and the call stays small and fast. */
const MAX_CHARS = 1500;
/** The student's question as context of a guess. */
const MAX_QUESTION_CHARS = 400;
/** The tutor's previous message: start and end are kept, so a question at its end survives. */
export const MAX_PREVIOUS_CHARS = 1200;
const cut = (t: string, max = MAX_CHARS) => (t.length > max ? `${t.slice(0, max)}…` : t);

const cue = (scale: Scale) => `Rating (1 to ${Object.keys(scale).length}):`;

export interface ScorePrompt {
  system: string;
  /** One user message: context first, the rating cue last. */
  messages: { role: 'user'; content: string }[];
  /** The answer options are its keys. */
  scale: Scale;
}

const prompt = (system: string, lines: string[], scale: Scale): ScorePrompt => ({ system, messages: [{ role: 'user', content: lines.join('\n') }], scale });

export function scorePrompt(input: ScoreInput): ScorePrompt {
  switch (input.question) {
    case 'correct':
      // The tutor's answer first: it often ends with a question to the student, which the model
      // would answer instead if it came right before the cue (live check: 0.88 → 0.002 for a wrong claim).
      return prompt(
        CORRECT_SYSTEM,
        ["Tutor's answer:", cut(input.reference), '', "Student's statement:", cut(input.statement), '', `Is the student's statement right? ${cue(CORRECT_SCALE)}`],
        CORRECT_SCALE,
      );
    case 'guess':
      return prompt(
        GUESS_SYSTEM,
        ["The student's question:", cut(input.prompt, MAX_QUESTION_CHARS), '', "The student's guess, before reading the answer:", cut(input.guess), '', cue(THINKING_SCALE)],
        THINKING_SCALE,
      );
    case 'thinking': {
      const context = input.previous ? ["Tutor's previous message (context only):", cutMiddle(input.previous, MAX_PREVIOUS_CHARS), ''] : [];
      // The student's message is cut in the middle too: an answer after a quoted question is at its end.
      return prompt(THINKING_SYSTEM, [...context, 'Student message:', cutMiddle(input.text, MAX_CHARS), '', cue(THINKING_SCALE)], THINKING_SCALE);
    }
  }
}

/**
 * The score: the sum of each option's probability times its weight (G-Eval's expected value).
 * `probabilities` must have every option of the scale (the backend returns them summing to 1);
 * null when it does not, so the caller can fail loudly.
 */
export function scaleScore(probabilities: Record<string, unknown>, scale: Scale): number | null {
  let sum = 0;
  for (const [option, weight] of Object.entries(scale)) {
    const p = probabilities[option];
    if (typeof p !== 'number' || !(p >= 0 && p <= 1)) return null;
    sum += p * weight;
  }
  return Math.min(1, Math.max(0, sum));
}

/**
 * Stated likelihoods (13 Dec 2026, for an Anthropic connection of "own model"): Claude returns no
 * token probabilities, so it is asked for them instead. Same prompt and scale; the "single digit"
 * line is swapped for a JSON object with one likelihood per option, constrained by a JSON schema.
 * Stated likelihoods are less calibrated than token probabilities, and Claude is a different judge
 * than the backend's fast model: its percents are not comparable with the study's.
 */
export interface StatedScoreCall {
  system: string;
  user: string;
  schema: object;
}

const ANSWER_LINE = /\s*Answer with a single digit[^.]*\.\s*$/;

export function statedScoreCall({ system, messages, scale }: ScorePrompt): StatedScoreCall {
  const options = Object.keys(scale);
  const span = `${options[0]} to ${options[options.length - 1]}`;
  return {
    system: [
      system.replace(ANSWER_LINE, ''),
      `Do not answer with a single digit. Answer with how likely each rating from ${span} is as your answer: one JSON object with a probability from 0 to 1 per rating, together summing to 1.`,
      'Put almost all of it on the rating you would give; spread it over two neighbouring ratings only when you are really torn between them.',
    ].join(' '),
    user: messages.map((m) => m.content).join('\n\n'),
    schema: {
      type: 'object',
      additionalProperties: false,
      required: options,
      properties: Object.fromEntries(options.map((o) => [o, { type: 'number' }])),
    },
  };
}

/**
 * The stated likelihoods → a distribution over the scale's options summing to 1 (negative values
 * count as 0; percents work too, since everything is divided by the sum). null when an option is
 * missing or nothing is left to divide.
 */
export function statedDistribution(raw: unknown, scale: Scale): Record<string, number> | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const values = Object.keys(scale).map((o) => [o, (raw as Record<string, unknown>)[o]] as const);
  if (values.some(([, v]) => typeof v !== 'number' || !Number.isFinite(v))) return null;
  const kept = values.map(([o, v]) => [o, Math.max(0, v as number)] as const);
  const total = kept.reduce((a, [, v]) => a + v, 0);
  return total > 0 ? Object.fromEntries(kept.map(([o, v]) => [o, v / total])) : null;
}
