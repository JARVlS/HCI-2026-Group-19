import type { Id, ISO, Message } from '../domain';
import { TEMPLATES, type Template, type TemplateName } from './template';

/**
 * What the tree knows about one student prompt (ADR-18). Stored on the user message as its extra
 * field `tree` (the backend keeps a message's extra fields in `meta_json`, so no schema change):
 * a restructure that moves an older prompt changes that older message, which is saved again.
 * A message without `tree` was sent before the M3 trees (3 Dec 2026): it keeps its concept tree.
 */
export interface PromptNode {
  /**
   * placing: the judge is on its way (or waits for an earlier prompt) · failed: the judge failed;
   * it is tried again before the next prompt is placed · placed: in the tree at `slot` ·
   * full: no slot left (M3's "full"), never placed · skip: small talk, not a node.
   */
  status: 'placing' | 'failed' | 'placed' | 'full' | 'skip';
  slot?: string;
  title?: string;
  /** Judge score 1..5 as a tree's root (write-once). */
  root?: number;
  /** Per earlier prompt of the chat: [fit of this prompt as its child, fit of it as this prompt's child], 1..5 (write-once). */
  fit?: Record<Id, [number, number]>;
  /** Times the student re-read it from the tree (M3's revisits: f = w = 1 + revisits). */
  revisits?: number;
  /** When the last counted revisit was (they are debounced). */
  seenAt?: ISO;
  /** The chat's template (all prompts of a chat use the one its first prompt used). */
  template?: TemplateName;
  /** Failed judge calls so far. */
  tries?: number;
}

export type TreeMessage = Message & { tree: PromptNode };

export const hasNode = (m: Message): m is TreeMessage => m.role === 'user' && m.tree !== undefined;
export const isPlaced = (m: Message): m is TreeMessage & { tree: { slot: string } } => hasNode(m) && m.tree.status === 'placed' && Boolean(m.tree.slot);

/** The template new chats use. `?tree=fold` (read once) switches to M3's fold variant, for demos and tests. */
export function defaultTemplate(): TemplateName {
  try {
    return new URLSearchParams(globalThis.location?.search ?? '').get('tree') === 'fold' ? 'fold' : 'implementation';
  } catch {
    return 'implementation';
  }
}

/** The template of a chat: the one its first prompt with a node used, else the default. */
export function templateOf(messages: Message[]): { name: TemplateName; template: Template } {
  const name = messages.find((m) => hasNode(m) && m.tree.template)?.tree?.template ?? defaultTemplate();
  return { name, template: TEMPLATES[name] ?? TEMPLATES.implementation };
}

/** Fit of `child` as a child of `parent` (raw 1..5), from whichever of the two was judged later; 1 if neither has it. */
export function pairScore(byId: Map<Id, Message>, parent: Id, child: Id): number {
  const c = byId.get(child)?.tree?.fit?.[parent];
  if (c) return c[0];
  const p = byId.get(parent)?.tree?.fit?.[child];
  if (p) return p[1];
  return 1;
}
