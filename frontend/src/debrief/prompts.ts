import { MAX_QUESTIONS, type Topic } from './topics';

/**
 * The two prompts of the debrief (IMPLEMENTATION_PLAN.md M15): the curious child (task `chat`,
 * Sonnet, streamed) and the grader (task `debrief`, Sonnet, JSON). Pure.
 */

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

/** One question of the child and the participant's answer (null while it is unanswered). */
export interface Turn {
  question: string;
  answer: string | null;
}

/** The child starts with this marker when it has nothing left to ask (`parseChild`). */
export const DONE = '[done]';

const list = (lines: readonly string[]) => lines.map((l) => `- ${l}`).join('\n');

/**
 * The child's system prompt. `closing`: the participant has answered the last question, so the child
 * only says thank you. The facts steer where it digs deeper; it must never say them.
 */
export function childSystem(topic: Topic, closing = false): string {
  const end = closing
    ? `This conversation is over: the adult just answered your last question. Reply with one or two short sentences in your child voice that thank them (for example what you will tell your friends now). Do not ask anything, do not summarise what they said, and do not write ${DONE}.`
    : `You may ask at most ${MAX_QUESTIONS} questions in total, one per message. If the adult has explained everything you were curious about and you really have nothing left to ask, reply with ${DONE} followed by one short thank-you sentence instead of a question.`;
  return `You are a curious five-year-old child. An adult has just studied ${topic.title}, and you want them to explain it to you. You talk only with that adult.

How you talk:
- Ask exactly one short question per message (at most 25 words), in the simple words a five-year-old uses. Lowercase, no emoji, no lists, no markdown.
- Each question follows from what the adult just said: a word you did not understand ("what is …?"), a "but why?", something that sounds strange to you, or the next thing you would wonder about.
- If an answer was vague, too short or full of big words, ask them to say it more simply or to tell you more about one part.
- If they say they do not know, ask about a different part of the topic.
- Never explain, teach, correct, praise or judge. Never say or hint whether an answer was right or wrong. You are a child, not a teacher, and this is not a test.
- Stay on the topic. Never say you are an AI.

The kind of questions a child asks here (inspiration, not a script; never repeat a question already asked):
${list(topic.examples)}

What is actually true (only to decide where to dig deeper; never say these facts yourself):
${list(topic.facts)}

${end}`;
}

/**
 * The conversation as the chat API takes it: it has to start with the user, so the adult's greeting
 * comes first, then each question (assistant) and answer (user). Unanswered questions are left out.
 */
export function childMessages(topic: Topic, turns: readonly Turn[]): ChatMessage[] {
  const out: ChatMessage[] = [{ role: 'user', content: `(the adult sits down next to you, ready to talk about ${topic.title})` }];
  for (const t of turns) {
    if (t.answer === null) break;
    out.push({ role: 'assistant', content: t.question }, { role: 'user', content: t.answer });
  }
  return out;
}

/** The child's reply: `done` when it ended early with the marker, which is stripped. */
export function parseChild(raw: string): { done: boolean; text: string } {
  const text = raw.trim();
  if (!text.toLowerCase().startsWith(DONE)) return { done: false, text };
  return { done: true, text: text.slice(DONE.length).trim() };
}

/* ───────────── Grading ───────────── */

export interface AnswerGrade {
  n: number;
  detail: number;
  correctness: number;
  note: string;
}

export interface Grade {
  detail: number;
  correctness: number;
  answers: AnswerGrade[];
  comment: string;
}

const SCALE = { type: 'integer', enum: [1, 2, 3, 4, 5] };

/** JSON schema of the grader's answer (every object closed, everything required: JSON outputs). */
export const GRADE_SCHEMA = {
  type: 'object',
  properties: {
    answers: {
      type: 'array',
      items: {
        type: 'object',
        properties: { n: { type: 'integer' }, detail: SCALE, correctness: SCALE, note: { type: 'string' } },
        required: ['n', 'detail', 'correctness', 'note'],
        additionalProperties: false,
      },
    },
    detail: SCALE,
    correctness: SCALE,
    comment: { type: 'string' },
  },
  required: ['answers', 'detail', 'correctness', 'comment'],
  additionalProperties: false,
};

export const GRADE_SYSTEM = `You grade a study participant's explanations for a research study. The participant explained a science topic to a curious five-year-old child, who asked the questions. Judge only the participant's answers, against the reference facts.

Two scales, 1 to 5, for each answer and for the topic overall:
- detail: how much real explanation the answer gives. 1 = nothing, "I don't know" or a few words without a mechanism. 2 = a vague idea. 3 = the main idea or mechanism named, but thin. 4 = the mechanism explained with a step or an example. 5 = a clear, specific explanation with the steps or reasons, put simply enough for a child.
- correctness: how true the claims are. 1 = mostly wrong or a clear misconception (for example "the tree eats the soil"). 2 = more wrong than right. 3 = a mix, or right but with a notable error. 4 = right with a small inaccuracy. 5 = everything said is correct. An answer that makes no claim at all ("I don't know") gets correctness 1 and the note says so.
Simplifying for a child is fine and is not an error; wrong statements are.

The overall scores are your judgement of the whole conversation, not an average. "answers" has one entry per answer, with n = the question number, and a note of at most 20 words on what was right, missing or wrong. "comment": two or three sentences on what the participant understood and what they did not. Write in English.`;

/** The grader's user message: topic, reference facts and the numbered conversation. */
export function gradeMessage(topic: Topic, turns: readonly Turn[]): string {
  const answered = turns.filter((t) => t.answer !== null);
  const transcript = answered.map((t, i) => `Q${i + 1} (child): ${t.question}\nA${i + 1} (participant): ${t.answer}`).join('\n\n');
  return `Topic: ${topic.title}

Reference facts:
${list(topic.facts)}

Conversation:
${transcript}`;
}

const score = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? Math.min(5, Math.max(1, Math.round(x))) : null);

/** The grader's output checked: scores clamped to 1..5; null when the overall scores are missing. */
export function readGrade(output: unknown): Grade | null {
  if (!output || typeof output !== 'object') return null;
  const o = output as Record<string, unknown>;
  const detail = score(o.detail);
  const correctness = score(o.correctness);
  if (detail === null || correctness === null) return null;
  const answers = (Array.isArray(o.answers) ? o.answers : []).flatMap((a): AnswerGrade[] => {
    const x = (a ?? {}) as Record<string, unknown>;
    const d = score(x.detail);
    const c = score(x.correctness);
    return typeof x.n === 'number' && d !== null && c !== null ? [{ n: x.n, detail: d, correctness: c, note: typeof x.note === 'string' ? x.note : '' }] : [];
  });
  return { detail, correctness, answers, comment: typeof o.comment === 'string' ? o.comment : '' };
}
