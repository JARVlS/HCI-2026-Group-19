/*
 * The linter's suggestion (idea ic5aa85, 3 Dec 2026): next to a low score, one short tip on how to
 * put more of the student's own thinking into the message, e.g. "what can you tell me about deep
 * learning" → "try: say what you already know". It also helps the tutor: a message that says where
 * the student stands gets a more specific answer.
 * - Fixed texts, one per step of the judge's scale (`ai/prompts/score.ts`, THINKING_STEPS): free,
 *   instant, the same for every participant, and readable in the log as an id. No second model call.
 * - The step is the scale step nearest to the score (the score is an expected value, 0..1).
 * - When the tutor's last reply ends with a question, a low score means the student did not answer
 *   it: the tip says to answer it, a guess is fine.
 * - The top step gets no tip. The tip never decides anything: the score and the label stay the judge's.
 */

export type TipId = 'say_known' | 'answer_tutor' | 'add_guess' | 'spell_out' | 'add_reason';

export interface Tip {
  id: TipId;
  /** On the score line, after "try:" (lowercase, short: the line has one row). */
  short: string;
  /** In the pop-up of the score line: why it helps. */
  why: string;
}

export const TIPS: Record<TipId, Tip> = {
  say_known: {
    id: 'say_known',
    short: 'say what you already know',
    why: 'start with what you already know or think about it, even a rough idea. the tutor can pick up where you are instead of starting from zero, and the thinking stays yours.',
  },
  answer_tutor: {
    id: 'answer_tutor',
    short: 'answer the tutor’s question, a guess is fine',
    why: 'the tutor just asked you something. a wrong guess is still your own thinking, and the tutor can build on it.',
  },
  add_guess: {
    id: 'add_guess',
    short: 'add your guess: “i think … because …”',
    why: 'before you ask why or how, write down what you would answer. then the tutor can check your idea instead of handing you one.',
  },
  spell_out: {
    id: 'spell_out',
    short: 'spell out your idea, even if unsure',
    why: 'you want to work it out yourself: say the first step or idea you have. a vague idea in words is easier to build on than none.',
  },
  add_reason: {
    id: 'add_reason',
    short: 'add why you think so',
    why: 'you made your own claim. one reason or worked step makes it your full reasoning, and the tutor can tell where it holds.',
  },
};

/** The judge's scale step (1..5) nearest to a score. */
export const stepOf = (p: number) => Math.min(5, Math.max(1, Math.round(p * 4) + 1));

/** The tutor's message ends with a question (closing quotes, brackets, emphasis and spaces may follow). */
const ENDS_WITH_QUESTION = /\?["'”’)\]*_\s]*$/;
export const asksQuestion = (previous: string | null) => previous !== null && ENDS_WITH_QUESTION.test(previous.trim());

/** The tip for a rated draft after the tutor's `previous` message; null when there is nothing to suggest. */
export function tipFor(p: number, previous: string | null): Tip | null {
  const step = stepOf(p);
  if (step >= 5) return null;
  if (step <= 2 && asksQuestion(previous)) return TIPS.answer_tutor;
  return TIPS[step === 1 ? 'say_known' : step === 2 ? 'add_guess' : step === 3 ? 'spell_out' : 'add_reason'];
}
