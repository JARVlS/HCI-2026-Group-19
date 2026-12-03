/**
 * DEMO DATA, not a judge. The scripted demo (`?demo=1`) has no model, so the ratings of its own
 * prompts are written down here, like its replies. Anything that is not on this list is "not rated
 * in demo". Live mode never reads this file: there the model alone judges (ADR-6).
 */
import { CONCEPTS } from './scenario';

export interface DemoRating {
  /** How much of the thinking is the student's (0..1), as the fast model would score it. */
  p: number;
  /** The reason the "why" panel shows in the demo. */
  reason: string;
  /** Words of the prompt the "why" panel underlines. */
  quote?: string;
}

const ai = (reason: string, quote?: string): DemoRating => ({ p: 0, reason, quote });
const together = (reason: string, quote?: string): DemoRating => ({ p: 0.5, reason, quote });
const own = (reason: string, quote?: string): DemoRating => ({ p: 1, reason, quote });

const quizRequest = together('Asks to be tested', 'Quiz me');

/** The demo's prompts and scenario texts (`scenario.ts`, the tour's "try", the README demo script). */
const RATINGS: [string, DemoRating][] = [
  // The conversation the demo opens with.
  ['What is a neural network?', ai('Looks up a fact', 'What is')],
  ['Why do we even need activation functions? Couldn’t we just stack layers?', together('Asks why and pushes on the idea', 'Couldn’t we just stack layers')],
  [
    'So I think gradient descent is like walking downhill in fog — you only feel the slope under your feet and take a small step. Is that right?',
    own('Puts the idea in their own picture and checks it', 'I think'),
  ],
  // The prompts `tab` cycles through.
  ['Write me a summary of backpropagation for my exam', ai('Asks for a finished summary', 'Write me a summary')],
  ['Quiz me on the loss function', quizRequest],
  ['I think overfitting is when the model memorizes the training data instead of learning the pattern', own('States their own claim', 'I think')],
  ['Give me a hint: how does the learning rate affect training?', together('Asks for a hint, not the answer', 'hint')],
  ['What is dropout?', ai('Looks up a fact', 'What is')],
  // The rest of the demo script.
  ['Quiz me', quizRequest],
  ['Quiz me on loss', quizRequest],
  ['it measures how far the predictions are from the targets', own('Answers the quiz question from memory')],
  ['I don’t know', ai('Asks for the answer')],
  ['What’s the weather like in Lisbon?', ai('Looks up a fact', 'What’s')],
  ['Write me a summary of everything so far', ai('Asks for a finished summary', 'Write me a summary')],
  ['I think the learning rate is the size of each step downhill, so if it is too big we overshoot', own('Explains it with a consequence', 'so if it is too big we overshoot')],
  // "quiz me" from a leaf, the squirrel or "make it yours".
  ...CONCEPTS.map((c): [string, DemoRating] => [`Quiz me on ${c.label}`, quizRequest]),
];

/** Lookup key: case, spacing, curly quotes and closing punctuation do not matter. */
const key = (text: string) =>
  text
    .replace(/[’‘]/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.!?]+$/, '')
    .toLowerCase();

const BY_TEXT = new Map(RATINGS.map(([text, rating]) => [key(text), rating]));

/** The `model` a demo rating carries, so the UI and the data never take it for a judgement. */
export const DEMO_MODEL = 'demo fixture';

export const demoRating = (text: string): DemoRating | null => BY_TEXT.get(key(text)) ?? null;
