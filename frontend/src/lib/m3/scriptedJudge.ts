import type { TreeJudgeInput } from '../../ai/provider';
import type { TreeJudgement } from '../../ai/schemas/tree';
import cases from './fixtures/m3cases.json';
import { cleanTitle, contentWords, titleKey } from './names';
import { oraclePair, oracleRoot, type IdealParents } from './oracle';

/**
 * The tree judge of the scripted demo (ADR-18): deterministic, offline.
 *   - Prompts it knows (the demo chat's, and the M3 cases' prompts word for word) get M3's oracle
 *     scores and hand-written titles, so typing the M3 session into the demo replays M3 exactly.
 *   - Any other text gets a word-overlap judge: shared content words make a child (5) or a
 *     sibling (3), a broad "what is …" opens a tree, a bare "why?" follows the latest prompt.
 */

interface Known {
  set: string;
  id: string;
  parent: string | null;
  title: string;
}

/** The demo chat (`data/scenario.ts`): its seed and its tab prompts, as one ideal tree. */
const DEMO: { id: string; parent: string | null; title: string; text: string }[] = [
  { id: 'seed0', parent: null, title: 'Neural networks', text: 'What is a neural network?' },
  { id: 'seed1', parent: 'seed0', title: 'Activation functions', text: 'Why do we even need activation functions? Couldn’t we just stack layers?' },
  {
    id: 'seed2',
    parent: 'seed0',
    title: 'Gradient descent',
    text: 'So I think gradient descent is like walking downhill in fog — you only feel the slope under your feet and take a small step. Is that right?',
  },
  { id: 'demo0', parent: 'seed0', title: 'Backpropagation summary', text: 'Write me a summary of backpropagation for my exam' },
  { id: 'demo1', parent: 'seed2', title: 'Loss function', text: 'Quiz me on the loss function' },
  { id: 'demo2', parent: null, title: 'Overfitting', text: 'I think overfitting is when the model memorizes the training data instead of learning the pattern' },
  { id: 'demo3', parent: 'seed2', title: 'Learning rate', text: 'Give me a hint: how does the learning rate affect training?' },
  { id: 'demo4', parent: 'demo2', title: 'Dropout', text: 'What is dropout?' },
];

const KNOWN = new Map<string, Known>();
const PARENTS = new Map<string, IdealParents>();
{
  const sets: Record<string, { id: string; parent: string | null; title: string; text: string }[]> = { demo: DEMO };
  for (const [name, c] of Object.entries(cases as unknown as Record<string, { prompts: { id: string; parent: string | null; title: string; text: string }[] }>)) {
    // The 15-prompt case is a subset of the 25-prompt one (same ids and texts).
    if (name !== 'impl15') sets[name] = c.prompts;
  }
  for (const [set, prompts] of Object.entries(sets)) {
    PARENTS.set(set, Object.fromEntries(prompts.map((p) => [p.id, p.parent])));
    for (const p of prompts) KNOWN.set(titleKey(p.text), { set, id: p.id, parent: p.parent, title: p.title });
  }
}

const known = (text: string) => KNOWN.get(titleKey(text));

const SMALL_TALK = /^(?:(?:thanks?(?: you)?|thx|ty|ok(?:ay)?|k|cool|great|nice|awesome|perfect|got it|i see|alright|sure|hi|hello|hey|bye|good|yes|no|yep|nope|so much|a lot)[\s!.?,:)]*)+$/i;
const FOLLOW = /^(?:why|how so|how come|and\b|what about|so\b|then\b|but\b|really|what do you mean|can you give an example|example)/i;
const BROAD = /^(?:what (?:is|are)|explain|give me an overview|introduce|tell me about|what's)\b/i;

/** Content words, lowercased, with plural and -ing/-ed cut off. */
const stems = (text: string) =>
  new Set(
    contentWords(text).map((w) =>
      w
        .toLowerCase()
        .replace(/(?:ing|ed|es|s)$/, '')
        .replace(/[’']$/, ''),
    ),
  );

function overlap(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let n = 0;
  for (const x of a) if (b.has(x)) n++;
  return n / Math.min(a.size, b.size);
}

export function scriptedJudge(input: TreeJudgeInput): TreeJudgement {
  const text = input.prompt.text;
  const me = known(text);
  const last = input.nodes.at(-1);
  if (!me && SMALL_TALK.test(text.trim())) return { node: false, title: '', rootFit: 1, asChildOf: {}, asParentOf: {} };

  const words = stems(text);
  const asksBroadly = BROAD.test(text.trim());
  const followUp = !me && !asksBroadly && (words.size === 0 || FOLLOW.test(text.trim()) || (words.size <= 1 && text.length < 25));
  const broad = !followUp && (asksBroadly || (words.size > 0 && words.size <= 2));
  const mine = followUp && input.before ? new Set([...words, ...stems(input.before)]) : words;

  const asChildOf: Record<string, number> = {};
  const asParentOf: Record<string, number> = {};
  for (const n of input.nodes) {
    const other = known(n.text);
    if (me && other) {
      // Two prompts of the same scripted session: the oracle. Of two different sessions: unrelated.
      const P = PARENTS.get(me.set)!;
      asChildOf[n.id] = other.set === me.set ? oraclePair(P, other.id, me.id) : 1;
      asParentOf[n.id] = other.set === me.set ? oraclePair(P, me.id, other.id) : 1;
      continue;
    }
    const s = overlap(mine, new Set([...stems(n.text), ...stems(n.title)]));
    const otherBroad = BROAD.test(n.text.trim());
    asChildOf[n.id] = followUp && n.id === last?.id ? 5 : s >= 0.5 ? (broad ? 3 : 5) : s >= 0.25 ? 3 : s > 0 ? 2 : 1;
    asParentOf[n.id] = s >= 0.5 && broad && !otherBroad ? 5 : s >= 0.25 ? 3 : 1;
  }
  const rootFit = me ? oracleRoot(PARENTS.get(me.set)!, me.id) : followUp ? 1 : broad ? 5 : 3;
  const title = me?.title ?? cleanTitle(null, text, { before: input.before ?? undefined, fallback: last?.title });
  return { node: true, title, rootFit, asChildOf, asParentOf };
}
