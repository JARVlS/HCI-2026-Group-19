import type { Provider, TreeJudgeInput } from '../../ai/provider';
import { isAbort } from '../../ai/provider';
import type { TreeJudgement } from '../../ai/schemas/tree';
import type { Id, Message } from '../domain';
import type { Action, State } from '../state';
import { cleanTitle, uniqueTitle } from './names';
import { hasNode, isPlaced, pairScore, templateOf, type PromptNode } from './node';
import { place, type PlaceResult } from './place';
import { parentSlot, type TemplateName } from './template';

/**
 * The M3 step in the app (ADR-18): every new prompt of a chat is judged (`tree` task: title and
 * fit scores) and then the whole chat is placed again (`place.ts`).
 *
 * Order: prompts are placed strictly in the order they were sent, one chat at a time. Each chat has
 * a queue; a prompt waits for every earlier prompt of its chat, so a second message sent before
 * the first one's judge answered is still placed second. A failed judge call is tried again
 * (TRIES times); if it still fails, the prompt is marked `failed` and nothing after it is placed
 * until it is: the next prompt sent (or the retry button under the tree) tries it again first.
 * Nothing is ever placed without a judgement.
 */

export interface PlacerDeps {
  provider: Provider;
  dispatch: (a: Action) => void;
  getState: () => State;
  /** Wait between judge tries in ms (tests: 0). */
  retryDelayMs?: number;
  /** The template for a chat that has none yet (default: `defaultTemplate()`). */
  template?: TemplateName;
}

/** Judge calls per attempt to place a prompt. */
export const TRIES = 2;

const queues = new WeakMap<() => State, Map<Id, Promise<void>>>();

/** A new user message is in the store: give it a node and queue its placement. */
export function placeInTree(deps: PlacerDeps, user: Message): Promise<void> {
  const list = deps.getState().domain.messagesByConv[user.conversationId] ?? [];
  const name = list.some((m) => m.tree?.template) ? templateOf(list).name : (deps.template ?? templateOf(list).name);
  deps.dispatch({ type: 'treeNode', messageId: user.id, node: { status: 'placing', template: name } });
  return schedulePlacing(deps, user.conversationId);
}

/** Place what is waiting in a chat (after a failure, or prompts left from an earlier visit). */
export function schedulePlacing(deps: PlacerDeps, conversationId: Id): Promise<void> {
  let byChat = queues.get(deps.getState);
  if (!byChat) queues.set(deps.getState, (byChat = new Map()));
  const next = (byChat.get(conversationId) ?? Promise.resolve()).then(() => drain(deps, conversationId)).catch((e) => console.error('[arbor tree] placing failed', e));
  byChat.set(conversationId, next);
  return next;
}

/** Prompts of a chat that wait: placing or failed, oldest first. */
export const waiting = (list: Message[]) => list.filter((m) => hasNode(m) && (m.tree.status === 'placing' || m.tree.status === 'failed'));

async function drain(deps: PlacerDeps, conversationId: Id) {
  for (;;) {
    const head = waiting(deps.getState().domain.messagesByConv[conversationId] ?? [])[0];
    if (!head) return;
    if (!(await placeOne(deps, conversationId, head.id))) return;
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** What the judge sees: the chat's placed prompts, the tutor's reply before the new prompt. */
export function judgeInput(list: Message[], messageId: Id): TreeJudgeInput | null {
  const i = list.findIndex((m) => m.id === messageId);
  if (i < 0) return null;
  const user = list[i];
  const prev = list[i - 1];
  const before = prev?.role === 'assistant' && !prev.error && prev.text.trim() ? prev.text : null;
  const nodes = list.filter(isPlaced).map((m) => ({ id: m.id, title: m.tree.title ?? '', text: m.text }));
  return { conversationId: user.conversationId, prompt: { id: user.id, text: user.text }, before, nodes };
}

async function judge(deps: PlacerDeps, input: TreeJudgeInput): Promise<TreeJudgement | null> {
  for (let t = 0; t < TRIES; t++) {
    if (t > 0) await sleep(deps.retryDelayMs ?? 1500);
    try {
      const j = await deps.provider.json('tree', input, new AbortController().signal);
      // Providers validate the answer; this only guards against a provider that does not.
      if (typeof j?.node === 'boolean' && typeof j.rootFit === 'number' && j.asChildOf && j.asParentOf) return j;
      console.warn('[arbor tree] the judge answered without a judgement');
    } catch (e) {
      if (!isAbort(e)) console.warn('[arbor tree] judge failed', e);
    }
  }
  return null;
}

/** Judge and place one prompt. false: the judge failed (the prompt is marked, later ones wait). */
async function placeOne(deps: PlacerDeps, conversationId: Id, messageId: Id): Promise<boolean> {
  const before = deps.getState().domain.messagesByConv[conversationId] ?? [];
  const input = judgeInput(before, messageId);
  const msg = before.find((m) => m.id === messageId);
  if (!input || !msg?.tree) return true;
  if (msg.tree.status === 'failed') deps.dispatch({ type: 'treeNode', messageId, node: { ...msg.tree, status: 'placing' } });
  const j = await judge(deps, input);

  // The world may have changed meanwhile (another chat opened, demo ↔ live): read it again.
  const list = deps.getState().domain.messagesByConv[conversationId] ?? [];
  const now = list.find((m) => m.id === messageId);
  if (!now?.tree) return true;
  if (!j) {
    deps.dispatch({ type: 'treeNode', messageId, node: { ...now.tree, status: 'failed', tries: (now.tree.tries ?? 0) + TRIES } });
    return false;
  }
  const d = decide(list, now, input, j);
  if (d.kind !== 'placed') {
    deps.dispatch({ type: 'treeNode', messageId, node: d.node });
    return true;
  }
  deps.dispatch({
    type: 'treePlaced',
    conversationId,
    messageId,
    node: d.node,
    action: d.res.action as Exclude<PlaceResult['action'], 'full'>,
    moves: d.res.moves,
    exact: d.res.exact,
    objective: d.res.objective,
  });
  const toast = restructureToast(d.res, d.byId);
  if (toast) deps.dispatch({ type: 'toast', text: toast });
  return true;
}

export type Decision =
  | { kind: 'skip' | 'full'; node: PromptNode }
  | { kind: 'placed'; node: PromptNode; res: PlaceResult; byId: Map<Id, Message> };

/**
 * What a judgement does to a chat (pure): the prompt's title (validated, unique in the chat), its
 * write-once scores, and its place — or skip (small talk) or full. `msg` is the prompt with its
 * current node; `list` the chat as it is now.
 */
export function decide(list: Message[], msg: Message, input: TreeJudgeInput, j: TreeJudgement): Decision {
  const messageId = msg.id;
  const placed = list.filter(isPlaced);
  const last = placed.at(-1);
  const title = uniqueTitle(
    cleanTitle(j.title, msg.text, { before: input.before ?? undefined, fallback: last?.tree.title }),
    list.flatMap((m) => (m.id !== messageId && m.tree?.title && m.tree.status !== 'skip' ? [m.tree.title] : [])),
    msg.text,
  );
  const base: PromptNode = { ...(msg.tree ?? { status: 'placing' }), title, tries: undefined };
  if (!j.node) return { kind: 'skip', node: { ...base, status: 'skip' } };
  const fit: Record<Id, [number, number]> = {};
  for (const p of input.nodes) if (placed.some((m) => m.id === p.id)) fit[p.id] = [j.asChildOf[p.id] ?? 1, j.asParentOf[p.id] ?? 1];
  const node: PromptNode = { ...base, root: j.rootFit, fit };
  const byId = new Map<Id, Message>([...placed.map((m) => [m.id, m] as const), [messageId, { ...msg, tree: node }]]);
  const { template } = templateOf(list);
  let res: PlaceResult;
  try {
    res = place({
      template,
      old: Object.fromEntries(placed.map((m) => [m.id, m.tree.slot!])),
      add: messageId,
      root: (q) => byId.get(q)?.tree?.root ?? 1,
      pair: (p, q) => pairScore(byId, p, q),
      revisits: (q) => byId.get(q)?.tree?.revisits ?? 0,
    });
  } catch (e) {
    // A stored tree that no longer fits the template (should not happen): do not lose the prompt.
    console.error('[arbor tree] could not place', e);
    return { kind: 'full', node: { ...node, status: 'full' } };
  }
  if (res.action === 'full') return { kind: 'full', node: { ...node, status: 'full' } };
  return { kind: 'placed', node: { ...node, status: 'placed', slot: res.assignment[messageId] }, res, byId };
}

/**
 * Place every prompt of a chat at once with a synchronous judge (the demo's seed chat): the same
 * steps as the queue, in order. Returns the chat with its nodes.
 */
export function placeAllSync(list: Message[], judge: (input: TreeJudgeInput) => TreeJudgement, template: TemplateName): Message[] {
  let out = list;
  for (const m of list) {
    if (m.role !== 'user') continue;
    const msg: Message = { ...m, tree: { status: 'placing', template } };
    out = out.map((x) => (x.id === m.id ? msg : x));
    const input = judgeInput(out, m.id)!;
    const d = decide(out, msg, input, judge(input));
    const slots = d.kind === 'placed' ? new Map(d.res.moves.map((mv) => [mv.id, mv.to])) : new Map<Id, string>();
    out = out.map((x) => (x.id === m.id ? { ...x, tree: d.node } : slots.has(x.id) && x.tree ? { ...x, tree: { ...x.tree, slot: slots.get(x.id) } } : x));
  }
  return out;
}

const q = (s: string | undefined) => `“${(s ?? 'a prompt').toLowerCase()}”`;

/** "moved “chain rule” under “backpropagation”" for a restructure; null otherwise. */
export function restructureToast(res: PlaceResult, byId: Map<Id, Message>): string | null {
  if (res.action !== 'restructure' || !res.moves.length) return null;
  const at = new Map(Object.entries(res.assignment).map(([id, s]) => [s, id]));
  const title = (id: Id | undefined) => (id ? byId.get(id)?.tree?.title : undefined);
  const parentOf = (slot: string) => {
    const ps = parentSlot(slot);
    return ps ? at.get(ps) : undefined;
  };
  // The moves that changed a prompt's parent (not only its position in a list); only the top of a moved subtree.
  const reparented = res.moves.filter((m) => {
    const before = parentSlot(m.from);
    const after = parentSlot(m.to);
    if (before === after) return false;
    return !res.moves.some((o) => o !== m && m.from.startsWith(`${o.from}.`));
  });
  const main = reparented[0];
  if (!main) {
    const names = res.moves.slice(0, 2).map((m) => q(title(m.id)));
    return `reordered ${names.join(' and ')}`;
  }
  const parent = parentOf(main.to);
  const more = reparented.length > 1 ? ` (+${reparented.length - 1} more)` : '';
  return parent ? `moved ${q(title(main.id))} under ${q(title(parent))}${more}` : `moved ${q(title(main.id))} to its own tree${more}`;
}
