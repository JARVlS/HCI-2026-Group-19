import { describe, expect, it } from 'vitest';
import { asciiOutline, asciiTree } from '../asciiTree';
import type { Conversation, Message } from '../domain';
import { treeNodes } from '../project';
import cases from './fixtures/m3cases.json';
import type { PromptNode } from './node';
import { brushIds, chatTrees, findNode, legacyAttempts, m3MessageIds, notPlaced, orderForPane, treeSignature } from './project';

type Case = { prompts: { id: string; title: string; text: string }[]; ip: { tree: Record<string, string> }[] };
const CASES = cases as unknown as Record<string, Case>;
const conv: Conversation = { id: 'c1', title: 'Exam prep', subjectId: 'ml', studyMode: false, createdAt: '', updatedAt: '' };

/** The final tree of an M3 case as messages of one chat. */
function chat(name: string, template: PromptNode['template']): Message[] {
  const c = CASES[name];
  const final = c.ip.at(-1)!.tree;
  return c.prompts.map((p, i) => ({
    id: p.id,
    role: 'user' as const,
    text: p.text,
    conceptIds: [`k-${p.id}`],
    conversationId: 'c1',
    createdAt: new Date(Date.UTC(2026, 11, 3, 10, i)).toISOString(),
    classification: { mode: (['own', 'together', 'ai'] as const)[i % 3], confidence: 1, reasons: [] },
    tree: { status: 'placed' as const, slot: final[p.id], title: p.title, template },
  }));
}

describe('M3 projection', () => {
  it('the 25-prompt final tree: 3 trees titled by their roots, branches = children, leaves = grandchildren, every prompt once, slot order', () => {
    const trees = chatTrees(conv, chat('impl25', 'implementation'), true);
    expect(trees.map((t) => t.title)).toEqual(['Backpropagation', 'Optimizers: SGD, momentum, Adam', 'Overfitting']);
    const [a] = trees;
    expect(a.id).toBe('m3:p05');
    expect(a.root).toMatchObject({ id: 'p05', messageId: 'p05', label: 'Backpropagation' });
    expect(a.branches.map((b) => [b.label, b.leaves.map((l) => l.label)])).toEqual([
      ['Chain rule in backprop', ['Chain rule: 2-layer example']],
      ['Vanishing gradients', ['ReLU vs. vanishing gradients', 'Xavier / He initialization']],
      ['Gradient checking', ['Epsilon for gradient check']],
    ]);
    const all = trees.flatMap(treeNodes).map((l) => l.id);
    expect(all).toHaveLength(25);
    expect(new Set(all).size).toBe(25);
    // Glyph: the prompt's who-did-the-thinking label.
    const p01 = chat('impl25', 'implementation').find((m) => m.id === 'p01')!;
    expect(a.branches[0].node!.score).toBe({ own: 1, together: 0.5, ai: 0 }[p01.classification!.mode]);
    expect(a.grove).toBe('ml');
    expect(a.m3).toEqual({ conversationId: 'c1' });
  });

  it('the fold variant marks the 4th child as folded; the layout shows "▸ 1 more" until it is opened', () => {
    const [dl, fr] = chatTrees(conv, chat('fold10', 'fold'), false);
    expect([dl.title, fr.title]).toEqual(['Deep learning', 'French Revolution']);
    expect(dl.branches.map((b) => [b.label, Boolean(b.node!.folded)])).toEqual([
      ['Backpropagation', false],
      ['Optimizers (Adam)', false],
      ['Activation functions', false],
      ['Overfitting', true],
    ]);
    const closed = asciiTree(dl, 80)!;
    const labels = (l: typeof closed) => l.nodes.map((n) => `${n.kind}:${n.label}`);
    expect(labels(closed)).toContain('more:▸ 1 more');
    expect(labels(closed)).not.toContain('branch:Overfitting');
    const open = asciiTree(dl, 80, new Set([dl.id]))!;
    expect(labels(open)).toContain('branch:Overfitting');
    expect(labels(open)).toContain('more:▾ less');
    // The root is a node of its own, where the title was; the title line is empty.
    expect(closed.nodes.find((n) => n.kind === 'root')).toMatchObject({ id: 'q02', messageId: 'q02', label: 'Deep learning', prompt: true });
    expect(closed.title.text).toBe('');
    expect(closed.meta.text).toMatch(/^8 prompts · /);
    const outline = asciiOutline(dl, 60)!;
    expect(outline.nodes.filter((n) => n.kind === 'root').map((n) => n.r)).toEqual([0]);
    expect(outline.nodes.filter((n) => n.kind === 'branch').every((n) => n.messageId)).toBe(true);
  });

  it('a chat whose subject is missing grows its trees in the grove "other"', () => {
    expect(chatTrees(conv, chat('fold10', 'fold'), false, new Set(['ml']))[0].grove).toBe('ml');
    expect(chatTrees(conv, chat('fold10', 'fold'), false, new Set())[0].grove).toBe('other');
  });

  it('a tree with only its root prompt is laid out (a seedling), not dropped', () => {
    const [t] = chatTrees(conv, chat('fold10', 'fold').slice(0, 1).map((m) => ({ ...m, tree: { ...m.tree!, slot: 'S1' } })), true);
    expect(t.branches).toEqual([]);
    expect(asciiTree(t, 60)!.nodes.map((n) => n.kind)).toEqual(['root']);
    expect(asciiOutline(t, 60)!.meta.text).toMatch(/^1 prompt · /);
  });

  it('the pane opens on the tree of the newest prompt; nodes are found by id; brushing goes to the prompt', () => {
    const list = chat('impl25', 'implementation');
    const trees = chatTrees(conv, list, true);
    // The newest prompt (p25, under p11 in the overfitting tree) decides which tree comes first.
    expect(orderForPane(trees, list).map((t) => t.title)[0]).toBe('Overfitting');
    expect(findNode(trees, 'p01')?.label).toBe('Chain rule in backprop');
    expect(findNode(trees, 'p05')?.label).toBe('Backpropagation');
    const reply: Message = { id: 'r1', role: 'assistant', text: 'x', conceptIds: ['k-p01'], conversationId: 'c1', createdAt: '' };
    const p01 = list.find((m) => m.id === 'p01')!;
    const withReply = [p01, reply];
    expect(brushIds(p01, withReply)).toEqual(['p01']);
    expect(brushIds(reply, withReply)).toEqual(['p01']);
    const old: Message = { ...p01, id: 'old', tree: undefined };
    expect(brushIds(old, [old])).toEqual(['k-p01']);
  });

  it('prompts of the M3 trees stay out of the concept trees; waiting and full prompts are listed', () => {
    const list = chat('fold10', 'fold');
    list[9] = { ...list[9], tree: { status: 'full', title: 'Revolution and Europe' } };
    list[8] = { ...list[8], tree: { status: 'placing' } };
    const ids = m3MessageIds({ c1: list });
    const attempts = [{ messageId: 'q01' }, { messageId: 'old' }] as Parameters<typeof legacyAttempts>[0];
    expect(legacyAttempts(attempts, ids).map((a) => a.messageId)).toEqual(['old']);
    expect(notPlaced(list).map((m) => [m.id, m.tree.status])).toEqual([
      ['q09', 'placing'],
      ['q10', 'full'],
    ]);
  });

  it('the signature changes with a node, a label or concepts, not with a streamed reply', () => {
    const list = chat('fold10', 'fold');
    const reply: Message = { id: 'r', role: 'assistant', text: 'a', conceptIds: [], conversationId: 'c1', createdAt: '' };
    const a = treeSignature({ c1: [...list, reply] });
    expect(treeSignature({ c1: [...list, { ...reply, text: 'ab' }] })).toBe(a);
    expect(treeSignature({ c1: [{ ...list[0], tree: { ...list[0].tree!, revisits: 1 } }, ...list.slice(1), reply] })).not.toBe(a);
  });
});
