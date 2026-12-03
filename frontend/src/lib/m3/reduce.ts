import type { Id, ISO, Message } from '../domain';
import type { DomainState } from '../state';
import type { PromptNode } from './node';
import type { Action as PlaceAction } from './place';

/**
 * The store actions of the M3 trees (ADR-18) and how they change the domain. Pure; `state.ts`
 * hands these three actions to `treeReducer`. Effects (the judge, the placement) are in `placer.ts`.
 */
export type TreeAction =
  /** A prompt's node changes state (placing, failed, full, skip). */
  | { type: 'treeNode'; messageId: Id; node: PromptNode }
  /** A prompt was placed: its node, and the new slot of every older prompt that moved. */
  | {
      type: 'treePlaced';
      conversationId: Id;
      messageId: Id;
      node: PromptNode;
      action: Exclude<PlaceAction, 'full'>;
      moves: { id: Id; from: string; to: string }[];
      exact: boolean;
      objective: number;
    }
  /** The student re-read a prompt from the tree (counted at most once per REVISIT_GAP_MS). */
  | { type: 'treeRevisit'; messageId: Id; at: ISO };

/** Two openings of the same node within this time count as one revisit. */
export const REVISIT_GAP_MS = 30_000;

function mapConversation(d: DomainState, conversationId: Id, f: (m: Message) => Message): DomainState {
  const list = d.messagesByConv[conversationId];
  if (!list) return d;
  let changed = false;
  const next = list.map((m) => {
    const n = f(m);
    if (n !== m) changed = true;
    return n;
  });
  return changed ? { ...d, messagesByConv: { ...d.messagesByConv, [conversationId]: next } } : d;
}

function conversationOf(d: DomainState, messageId: Id): Id | null {
  for (const [id, list] of Object.entries(d.messagesByConv)) if (list.some((m) => m.id === messageId)) return id;
  return null;
}

/** Would counting a revisit now be a new one (not within REVISIT_GAP_MS of the last)? */
export function countsAsRevisit(node: PromptNode | undefined, at: ISO): boolean {
  if (node?.status !== 'placed') return false;
  return !node.seenAt || Date.parse(at) - Date.parse(node.seenAt) >= REVISIT_GAP_MS;
}

export function treeReducer(d: DomainState, a: TreeAction): DomainState {
  switch (a.type) {
    case 'treeNode': {
      const conv = conversationOf(d, a.messageId);
      if (!conv) return d;
      return mapConversation(d, conv, (m) => (m.id === a.messageId ? { ...m, tree: a.node } : m));
    }
    case 'treePlaced': {
      const to = new Map(a.moves.map((m) => [m.id, m.to]));
      return mapConversation(d, a.conversationId, (m) => {
        if (m.id === a.messageId) return { ...m, tree: a.node };
        const slot = to.get(m.id);
        return slot && m.tree ? { ...m, tree: { ...m.tree, slot } } : m;
      });
    }
    case 'treeRevisit': {
      const conv = conversationOf(d, a.messageId);
      if (!conv) return d;
      return mapConversation(d, conv, (m) =>
        m.id === a.messageId && countsAsRevisit(m.tree, a.at) ? { ...m, tree: { ...m.tree!, revisits: (m.tree!.revisits ?? 0) + 1, seenAt: a.at } } : m,
      );
    }
  }
}
