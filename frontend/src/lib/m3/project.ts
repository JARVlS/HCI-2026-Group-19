import type { ConceptAttempt, Conversation, Id, Message } from '../domain';
import { MODE_SCORE } from '../modes';
import type { Branch, Leaf, TreeData } from '../types';
import { hasNode, isPlaced, templateOf, type TreeMessage } from './node';
import { compareSlots, parentSlot, positionOf } from './template';

/**
 * M3 trees → the render contract (ADR-18). The tree of a chat is the placement of its prompts:
 *   each root slot is a tree, titled by its root prompt (`TreeData.root`);
 *   the root's children are the branches, each itself a prompt (`Branch.node`);
 *   their children (depth 3) are the leaves;
 *   lists in slot order; every node exactly once; ids are message ids, so a restructure moves
 *   the same nodes (object constancy). Fold variant: items past `visible` are `folded`.
 */

export const M3_TREE_PREFIX = 'm3:';
export const isM3Tree = (id: string) => id.startsWith(M3_TREE_PREFIX);

/** Who did the thinking in a prompt, as a leaf score: its label (the scores refine the label). */
export const promptScore = (m: Message) => MODE_SCORE[m.classification?.mode ?? 'together'];

function leafOf(m: TreeMessage, active: boolean, visible?: number): Leaf {
  const folded = visible !== undefined && positionOf(m.tree.slot!) > visible;
  return {
    id: m.id,
    label: m.tree.title ?? m.text.slice(0, 34),
    score: promptScore(m),
    ...(!m.classification && { unrated: true }),
    messageId: m.id,
    count: 1,
    refs: [{ conversationId: m.conversationId, messageId: m.id, at: m.createdAt }],
    here: active || undefined,
    conceptIds: m.conceptIds,
    ...(folded && { folded }),
  };
}

/**
 * The trees of one chat, in root-slot order. `subjects`: the subjects that exist; a chat whose
 * subject is missing grows its trees in the grove `other` (they would not be drawn otherwise).
 */
export function chatTrees(conv: Conversation, list: Message[], active: boolean, subjects?: ReadonlySet<Id>): TreeData[] {
  const placed = list.filter(isPlaced).sort((a, b) => compareSlots(a.tree.slot, b.tree.slot));
  if (!placed.length) return [];
  const { template } = templateOf(list);
  const visible = template.visible;
  const at = new Map(placed.map((m) => [m.tree.slot, m]));
  const kids = new Map<string, TreeMessage[]>();
  for (const m of placed) {
    const ps = parentSlot(m.tree.slot);
    if (ps && at.has(ps)) kids.set(ps, [...(kids.get(ps) ?? []), m]);
  }
  return placed
    .filter((m) => !parentSlot(m.tree.slot))
    .map((root) => {
      const members: TreeMessage[] = [root];
      const branches: Branch[] = (kids.get(root.tree.slot!) ?? []).map((child) => {
        const leaves = kids.get(child.tree.slot!) ?? [];
        members.push(child, ...leaves);
        const node = leafOf(child, active, visible);
        return { id: child.id, label: node.label, node, leaves: leaves.map((l) => leafOf(l, active, visible)) };
      });
      const updatedAt = members.reduce((t, m) => (m.createdAt > t ? m.createdAt : t), root.createdAt);
      return {
        id: `${M3_TREE_PREFIX}${root.id}`,
        title: root.tree.title ?? root.text.slice(0, 34),
        grove: conv.subjectId && (!subjects || subjects.has(conv.subjectId)) ? conv.subjectId : 'other',
        updatedAt,
        live: active || undefined,
        branches,
        root: leafOf(root, active, visible),
        m3: { conversationId: conv.id, ...(visible !== undefined && { visible }) },
      };
    });
}

/** Every loaded chat's M3 trees. */
export function m3Forest(conversations: Record<Id, Conversation>, messagesByConv: Record<Id, Message[]>, activeId: Id): TreeData[] {
  return Object.values(conversations).flatMap((c) => chatTrees(c, messagesByConv[c.id] ?? [], c.id === activeId));
}

/** Ids of the messages that belong to the M3 trees (any status): they stay out of the concept trees. */
export function m3MessageIds(messagesByConv: Record<Id, Message[]>): Set<Id> {
  const out = new Set<Id>();
  for (const list of Object.values(messagesByConv)) for (const m of list) if (hasNode(m)) out.add(m.id);
  return out;
}

/** The concept trees' attempts: without the prompts the M3 trees show. */
export const legacyAttempts = (attempts: ConceptAttempt[], m3: Set<Id>) => (m3.size ? attempts.filter((a) => !m3.has(a.messageId)) : attempts);

/** A chat's prompts that are not (yet) in its tree: on their way, failed, or left out because the tree is full. */
export function notPlaced(list: Message[]): TreeMessage[] {
  return list.filter((m): m is TreeMessage => hasNode(m) && (m.tree.status === 'placing' || m.tree.status === 'failed' || m.tree.status === 'full'));
}

/** The chat's trees, the one with its newest placed prompt first, then by slot. */
export function orderForPane(trees: TreeData[], list: Message[]): TreeData[] {
  const newest = list.filter(isPlaced).at(-1);
  if (!newest) return trees;
  const rootSlot = newest.tree.slot.split('.')[0];
  const root = list.find((m) => isPlaced(m) && m.tree.slot === rootSlot);
  const first = trees.find((t) => t.id === `${M3_TREE_PREFIX}${root?.id}`);
  return first ? [first, ...trees.filter((t) => t !== first)] : trees;
}

/**
 * What a message lights up in the tree when it is hovered (brushing): an M3 prompt its own node,
 * a reply its prompt's node; a message before the M3 trees its concepts.
 */
export function brushIds(m: Message, list: Message[]): string[] {
  if (m.role === 'user') return isPlaced(m) ? [m.id] : m.conceptIds;
  const i = list.findIndex((x) => x.id === m.id);
  const prompt = i > 0 ? list[i - 1] : undefined;
  return prompt?.role === 'user' && isPlaced(prompt) ? [prompt.id] : m.conceptIds;
}

/** A node (root, branch prompt or leaf) of any tree, by id. */
export function findNode(trees: TreeData[], id: string): Leaf | undefined {
  for (const t of trees) {
    if (t.root?.id === id) return t.root;
    for (const b of t.branches) {
      if (b.node?.id === id) return b.node;
      const l = b.leaves.find((x) => x.id === id);
      if (l) return l;
    }
  }
  return undefined;
}

/**
 * What the trees depend on in the messages, as a string: a prompt's node, label and concepts.
 * The store recomputes its projections when it changes (not when a reply streams).
 */
export function treeSignature(messagesByConv: Record<Id, Message[]>): string {
  const parts: string[] = [];
  for (const [conv, list] of Object.entries(messagesByConv)) {
    parts.push(conv);
    for (const m of list) {
      if (m.role !== 'user' || !m.tree) continue;
      const t = m.tree;
      parts.push(`${m.id}|${t.status}|${t.slot ?? ''}|${t.title ?? ''}|${t.revisits ?? 0}|${m.classification?.mode ?? ''}|${m.conceptIds.join(',')}`);
    }
  }
  return parts.join(';');
}
