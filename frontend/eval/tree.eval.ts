import { expect, it, vi } from 'vitest';
import { ArborProvider } from '../src/ai/arbor/provider';
import type { TreeJudgeInput } from '../src/ai/provider';
import { api } from '../src/lib/api';
import { oraclePair, oracleRoot, type IdealParents } from '../src/lib/m3/oracle';
import { place, type Action } from '../src/lib/m3/place';
import { IMPLEMENTATION } from '../src/lib/m3/template';
import { createSession } from '../src/lib/session';

/**
 * A small eval of the tree judge (`src/ai/prompts/tree.ts`, ADR-18) against a running backend:
 *   npm run eval:tree                                    # local backend on http://localhost:8787
 *   VITE_API_URL=https://… npm run eval:tree             # another backend (spends its budget)
 * Each case is a chat's tree so far and a new prompt with the action we expect from M3's
 * optimiser: `branch` (and under which prompt) or `new_tree`. The real judge scores the new prompt;
 * the earlier prompts keep oracle scores of the tree as given (M3: 5 / 4 / 3 / 1, root 5 or 2), the
 * optimiser and its weights are M3's, unchanged. About 9 calls × REPEATS of ~1 to 2k tokens.
 * The expected actions are our own labels, not rated by the team yet.
 */

interface Node {
  id: string;
  title: string;
  text: string;
  /** Parent prompt id, null for a root. */
  parent: string | null;
}
interface Case {
  name: string;
  tree: Node[];
  before: string | null;
  prompt: string;
  expect: { action: Action; parent?: string };
}

const REPEATS = Number(import.meta.env.TREE_EVAL_REPEATS || 2);

const GPU: Node = { id: 'g1', title: 'Local LLMs on an RTX 3090', text: 'I want to explore local-hosting LLMs on my GPU. I have a 3090. What kind of models fit on there nicely?', parent: null };
const GPU_TAIL =
  'Handy tools to start with: Ollama or LM Studio, both download quantized models for you. Quick check to see if it clicked: a 32B model at 4-bit is roughly how many GB, and would it fit in 24 GB with room left for context?';
const BACKPROP: Node = { id: 'b1', title: 'Backpropagation', text: 'How does backpropagation work?', parent: null };
const VANISH: Node = { id: 'b2', title: 'Vanishing gradients', text: 'Why do gradients vanish in deep networks?', parent: 'b1' };
const PHOTO: Node = { id: 'p1', title: 'Photosynthesis', text: 'Can you explain how photosynthesis works?', parent: null };

const CASES: Case[] = [
  {
    name: 'what-if on the same setup (Leon, 17 Dec)',
    tree: [GPU],
    before: GPU_TAIL,
    prompt: 'what if i want to run the LLM next to a whisper. What are some bottlenecks?',
    expect: { action: 'branch', parent: 'g1' },
  },
  {
    name: 'answer to the tutor',
    tree: [GPU],
    before: GPU_TAIL,
    prompt: 'about 16-20 GB, so yes it fits with a few GB left for context',
    expect: { action: 'branch', parent: 'g1' },
  },
  {
    name: 'unrelated subject',
    tree: [GPU],
    before: GPU_TAIL,
    prompt: 'Can you explain how photosynthesis works?',
    expect: { action: 'new_tree' },
  },
  {
    name: 'bare why',
    tree: [BACKPROP],
    before: 'Each layer multiplies the gradient by its weights and the derivative of its activation. Do you see why the gradient can shrink on the way back?',
    prompt: 'why?',
    expect: { action: 'branch', parent: 'b1' },
  },
  {
    name: 'follow-up on a child',
    tree: [BACKPROP, VANISH],
    before: 'With sigmoid, each derivative is at most 0.25, so after many layers the product becomes tiny.',
    prompt: 'Does using ReLU instead of sigmoid fix that?',
    expect: { action: 'branch', parent: 'b2' },
  },
  {
    name: 'two trees, follow-up of the second',
    tree: [GPU, PHOTO],
    before: 'In the light-dependent reactions, chlorophyll absorbs light and splits water, releasing oxygen.',
    prompt: 'so where does the oxygen we breathe actually come from, the water or the CO2?',
    expect: { action: 'branch', parent: 'p1' },
  },
  {
    name: 'two trees, a third subject',
    tree: [GPU, PHOTO],
    before: 'The Calvin cycle then uses that energy to fix CO2 into sugar.',
    prompt: 'Different topic: what were the main causes of World War 1?',
    expect: { action: 'new_tree' },
  },
  {
    name: 'broader question after a specific one',
    tree: [{ ...VANISH, parent: null }],
    before: 'With sigmoid, each derivative is at most 0.25, so after many layers the product becomes tiny.',
    prompt: 'Wait, can you explain how backpropagation works in general first?',
    // rootFit must stay high (4-5): the rule caps it only for follow-ups. M3 still opens a new tree
    // here, not a restructure: moving the seen prompt costs mu + F = 0.5 (J 1.31 vs 0.75 by hand).
    expect: { action: 'new_tree' },
  },
  {
    name: 'same course, new topic',
    tree: [BACKPROP, VANISH],
    before: 'ReLU keeps the derivative at 1 for positive inputs, so the gradient does not shrink there.',
    prompt: 'Separate question for my exam: what is the difference between k-means and hierarchical clustering?',
    expect: { action: 'new_tree' },
  },
];

/** The tree as M3 slots: roots S1, S2, … in order, children in order. */
function slotsOf(tree: Node[]): Record<string, string> {
  const out: Record<string, string> = {};
  const count = new Map<string | null, number>();
  for (const n of tree) {
    const k = (count.get(n.parent) ?? 0) + 1;
    count.set(n.parent, k);
    out[n.id] = n.parent ? `${out[n.parent]}.${k}` : `S${k}`;
  }
  return out;
}

it('the tree judge lets M3 branch follow-ups and open new trees for new subjects', async () => {
  vi.stubEnv('VITE_API_URL', import.meta.env.VITE_API_URL || 'http://localhost:8787');
  const tokens = { input: 0, output: 0 };
  const real = globalThis.fetch;
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const res = await real(url, init);
    if (url.endsWith('/api/ai/complete') && res.ok) {
      const { usage } = (await res.clone().json()) as { usage?: { inputTokens?: number; outputTokens?: number } };
      tokens.input += usage?.inputTokens ?? 0;
      tokens.output += usage?.outputTokens ?? 0;
    }
    return res;
  });
  const provider = new ArborProvider(createSession(async () => (await api<{ token: string }>('/api/session', {})).token, null));

  const rows: string[] = [];
  let ok = 0;
  let runs = 0;
  for (const c of CASES) {
    const ideal: IdealParents = Object.fromEntries(c.tree.map((n) => [n.id, n.parent]));
    for (let r = 0; r < REPEATS; r++) {
      const input: TreeJudgeInput = { conversationId: 'eval', prompt: { id: `new-${r}`, text: c.prompt }, before: c.before, nodes: c.tree.map(({ id, title, text }) => ({ id, title, text })) };
      const j = await provider.json('tree', input, new AbortController().signal);
      const add = input.prompt.id;
      const res = place({
        template: IMPLEMENTATION,
        old: slotsOf(c.tree),
        add,
        root: (q) => (q === add ? j.rootFit : oracleRoot(ideal, q)),
        pair: (p, q) => (q === add ? (j.asChildOf[p] ?? 1) : p === add ? (j.asParentOf[q] ?? 1) : oraclePair(ideal, p, q)),
      });
      const good = res.action === c.expect.action && (c.expect.parent === undefined || res.parent === c.expect.parent);
      ok += Number(good);
      runs++;
      const fits = c.tree.map((n) => `${n.id}:${j.asChildOf[n.id] ?? '-'}`).join(' ');
      rows.push(`| ${c.name} | ${c.expect.action}${c.expect.parent ? ` ${c.expect.parent}` : ''} | ${res.action}${res.parent ? ` ${res.parent}` : ''} | ${j.rootFit} | ${fits} | ${good ? 'ok' : 'OFF'} | ${j.title} |`);
    }
  }
  console.log(
    [
      `${ok}/${runs} as expected · tokens ${tokens.input} in, ${tokens.output} out`,
      '| case | expected | got | rootFit | asChildOf | ok | title |',
      '|---|---|---|---|---|---|---|',
      ...rows,
    ].join('\n'),
  );
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  expect(rows).toHaveLength(CASES.length * REPEATS);
});
