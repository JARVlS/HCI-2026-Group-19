import { describe, expect, it } from 'vitest';
import { ProviderError } from '../provider';
import { toTreeJudgement, TREE_SCHEMA } from '../schemas/tree';
import { treeCall, TREE_SYSTEM } from './tree';

const input = {
  conversationId: 'c',
  prompt: { id: 'new', text: 'why?' },
  before: `${'x'.repeat(900)} Do you see why the gradient shrinks?`,
  nodes: [
    { id: 'm1', title: 'Backpropagation', text: 'What is backpropagation and why do we need it?' },
    { id: 'm2', title: 'Vanishing gradients', text: `Why do my gradients vanish? ${'long '.repeat(80)}` },
  ],
};

describe('tree judge prompt (ADR-18)', () => {
  it('names existing prompts by short aliases, cuts texts, and gives the tutor tail for the new prompt only', () => {
    const call = treeCall(input);
    expect(call.user).toMatch(/^n1 \| /m);
    expect(call.user).toMatch(/^n2 \| /m);
    expect(call.user).not.toContain('m1 |');
    expect(call.user).toContain('Do you see why the gradient shrinks?');
    expect(call.user).not.toContain('x'.repeat(500));
    expect(call.user.length).toBeLessThan(1600);
    expect(call.user.trim().endsWith('why?')).toBe(true);
    expect(call.schema).toBe(TREE_SCHEMA);
  });

  it('the scale is defined at every step, 2 included, and generic titles are ruled out', () => {
    for (const s of ['5 = ', '4 = ', '3 = ', '2 = ', '1 = ']) expect(TREE_SYSTEM).toContain(s);
    expect(TREE_SYSTEM).toMatch(/2 = loosely related.*lowest score at which/);
    expect(TREE_SYSTEM).toContain('Side question');
  });

  it('rootFit is judged against the existing prompts: a follow-up that fits under one is capped (17 Dec)', () => {
    expect(TREE_SYSTEM).toContain('Judge it against the existing prompts, not in isolation');
    expect(TREE_SYSTEM).toMatch(/4 or 5 in asChildOf, rootFit is at most 2/);
    expect(TREE_SYSTEM).toMatch(/highest is 3, rootFit is at most 3/);
  });

  it('the shuffle is fixed per prompt (M3: shuffled with a fixed seed)', () => {
    const many = { ...input, nodes: Array.from({ length: 8 }, (_, i) => ({ id: `m${i}`, title: `T${i}`, text: `text ${i}` })) };
    expect(treeCall(many).user).toBe(treeCall(many).user);
  });

  it('reads the answer: aliases back to ids, scores clamped to 1..5, unknown ids dropped', () => {
    const call = treeCall(input);
    const alias = (id: string) => call.user.match(new RegExp(`^(n\\d) \\| ${id === 'm1' ? 'Backpropagation' : 'Vanishing gradients'}`, 'm'))![1];
    const j = call.read({
      node: true,
      title: 'Why gradients shrink',
      rootFit: 1,
      asChildOf: [
        { id: alias('m2'), fit: 5 },
        { id: alias('m1'), fit: 7 },
        { id: 'n99', fit: 3 },
      ],
      asParentOf: [{ id: alias('m1'), fit: 0.4 }],
    });
    expect(j).toEqual({ node: true, title: 'Why gradients shrink', rootFit: 1, asChildOf: { m2: 5, m1: 5 }, asParentOf: { m1: 1 } });
  });

  it('an answer that does not fit is a ProviderError(invalid_output)', () => {
    for (const bad of [null, [], { node: 'yes', title: '', rootFit: 3, asChildOf: [], asParentOf: [] }, { node: true, title: 'x', rootFit: 'high', asChildOf: [], asParentOf: [] }, { node: true, title: 'x', rootFit: 3, asChildOf: {}, asParentOf: [] }]) {
      expect(() => toTreeJudgement(bad, new Map()), JSON.stringify(bad)).toThrow(ProviderError);
    }
  });
});
