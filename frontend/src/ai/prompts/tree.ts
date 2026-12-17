import type { TreeJudgeInput } from '../provider';
import { TREE_SCHEMA, toTreeJudgement, type TreeJudgement } from '../schemas/tree';

/**
 * The tree judge (ADR-18): M3's LLM judge specification (M3 docs/PLAN.md l.394-406) made into a
 * prompt. M3 never built or ran it; neither has this prompt been run against a real model yet
 * (3 Dec 2026). What M3 specified, kept:
 *   - input: the new prompt and every prompt already in the tree (id, title, text), shuffled with
 *     a fixed seed so position does not bias the scores;
 *   - output: title, root_fit, as_child_of, as_parent_of on a 1..5 scale, schema enforced.
 * What is made precise or added (departures, see ADR-18):
 *   - the meaning of every step of the scale, including 2 (M3 left it undefined, and its 1 is
 *     exactly what tau forbids as a child);
 *   - naming rules for the title (M3 has none);
 *   - the end of the tutor's reply before the NEW prompt, so a short follow-up ("why?") or an
 *     answer to the tutor's question can be judged; earlier prompts get no reply;
 *   - `node: false` for pure small talk;
 *   - rootFit is judged against the existing prompts (17 Dec 2026): a self-contained prompt that
 *     continues an existing prompt's subject gets at most 2 (at most 3 if its best asChildOf is 3),
 *     as M3's oracle gives every non-root 2; judged in isolation, a follow-up such as "what if I
 *     also run Whisper?" got rootFit 4 = asChildOf 4, and the tie opened a new tree;
 *   - texts are cut to keep the call small; existing prompts are named n1, n2, … (short aliases).
 */

export const TREE_SYSTEM = [
  "You organise a student's prompts from a study chat with an AI tutor into a tree, like a sidebar of the questions they asked. Every node is one student prompt, shown by a short title. You do not decide the tree: you name the new prompt and score how well it fits next to each prompt already there; an optimiser builds the tree from your scores.",
  '',
  'Return:',
  '- node: false only for pure small talk with no study content ("thanks", "ok", "hi", "cool"); otherwise true. A short answer to a question the tutor asked IS study content (node: true).',
  '- title: the subject matter of the new prompt as a noun phrase of 1 to 5 words, at most 34 characters, sentence case. Specific enough to tell it apart from the existing titles. Good: "Vanishing gradients", "Adam vs. SGD", "Chain rule: 2-layer example", "Dropout at test time". Never generic words such as "Side question", "Follow-up", "Question", "Answer", "Other", "Clarification" or "More details". For a short follow-up ("why?", "and the second one?") or an answer to the tutor\'s question, name the topic it is about, using what the tutor just said.',
  '- rootFit (1 to 5): how well the new prompt works as the first prompt of a NEW tree, next to the prompts already there.',
  '  5 = a broad question that opens a topic. 4 = a self-contained question that could start a topic. 3 = could stand on its own, but reads like part of a bigger topic. 2 = makes sense mostly as a follow-up of something earlier. 1 = only makes sense as a follow-up ("why?", "can you give an example?").',
  '  Judge it against the existing prompts, not in isolation: a prompt that continues the subject of an existing prompt (the same scenario, setup or example, a "what if", the next step) is not a new topic, even when it is a self-contained question. If you give any existing prompt 4 or 5 in asChildOf, rootFit is at most 2; if the highest is 3, rootFit is at most 3. 4 and 5 are for a subject no existing prompt covers, or a question broader than them (then score asParentOf).',
  '- asChildOf: for EVERY existing prompt p (by its id), how well the new prompt fits as a CHILD of p:',
  "  5 = a direct follow-up of p, or a more specific question about p's subject. 4 = belongs under p's subject but one step removed (about a detail of something p covers). 3 = the same broader topic as p, but a sibling of p rather than its child. 2 = loosely related: the same subject area; the lowest score at which the new prompt may still hang under p. 1 = unrelated to p, or broader than p (then p belongs under the new prompt, not the other way round); 1 forbids p as its parent.",
  '- asParentOf: for EVERY existing prompt p, the same scale with the roles swapped: how well p fits as a CHILD of the new prompt. A broad new question that an earlier, more specific prompt belongs under gets 5 there.',
  'Judge from the subject matter, not from the order of the prompts or the wording. Use every existing id exactly once in each list.',
].join('\n');

/** Cut lengths: the new prompt in full up to MAX_PROMPT, the others shortened, the tutor's tail. */
const MAX_PROMPT = 600;
const MAX_NODE_TEXT = 160;
const MAX_BEFORE = 400;

const cut = (t: string, n: number) => {
  const s = t.replace(/\s+/g, ' ').trim();
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
};
const tail = (t: string, n: number) => {
  const s = t.replace(/\s+/g, ' ').trim();
  return s.length > n ? `…${s.slice(s.length - n + 1)}` : s;
};

/** A fixed shuffle (M3: "shuffled with a fixed seed"), seeded by the new prompt's id. */
function shuffled<T>(xs: T[], seed: string): T[] {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  const out = [...xs];
  for (let i = out.length - 1; i > 0; i--) {
    h = Math.imul(h ^ (h >>> 13), 0x5bd1e995) >>> 0;
    const j = h % (i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export interface TreeCall {
  system: string;
  user: string;
  schema: typeof TREE_SCHEMA;
  read: (raw: unknown) => TreeJudgement;
}

/** The one call of the `tree` task: system prompt, the user message, the schema, and how to read the answer. */
export function treeCall(input: TreeJudgeInput): TreeCall {
  const nodes = shuffled(input.nodes, input.prompt.id);
  const alias = new Map(nodes.map((n, i) => [`n${i + 1}`, n.id]));
  const lines = [
    'Prompts already in the tree (id | title | text):',
    ...(nodes.length ? nodes.map((n, i) => `n${i + 1} | ${cut(n.title, 60)} | ${cut(n.text, MAX_NODE_TEXT)}`) : ['(none yet: the lists asChildOf and asParentOf are empty)']),
    '',
    ...(input.before ? ['The tutor had just said (end of the reply):', tail(input.before, MAX_BEFORE), ''] : []),
    'New student prompt:',
    cut(input.prompt.text, MAX_PROMPT),
  ];
  return { system: TREE_SYSTEM, user: lines.join('\n'), schema: TREE_SCHEMA, read: (raw) => toTreeJudgement(raw, alias) };
}
