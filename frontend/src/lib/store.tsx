import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { KeySnapshot } from '../ai/own/keys';
import type { TestReport } from '../ai/own/provider';
import type { Role } from '../ai/own/setup';
import type { Provider } from '../ai/provider';
import { isLiveChoice } from '../ai/providers';
import { study, studyStorage } from '../study/current';
import { createApp, save, SETTINGS_KEY, type StoreAction } from './app';
import type { Conversation, Id, ISO, Message } from './domain';
import type { ScoreFn } from './draftScore';
import type { UsageEvent } from './events';
import { bindHistory } from './history';
import type { NavVia, View } from './nav';
import type { App, NavOptions } from './app';
import { conversationsOfTree, treeOfConcept, treesOfConversation } from './links';
import { remoteBackend } from './live';
import { chatTrees, legacyAttempts, m3MessageIds, notPlaced, orderForPane, treeSignature } from './m3/project';
import type { TreeMessage } from './m3/node';
import { crossRoots, projectForest, treeNodes, type CrossRoots } from './project';
import type { Review } from './retention';
import { latestReviews } from './reviews';
import type { SquirrelState } from './squirrel';
import { session } from './session';
import { activeConversation, activeMessages, isBusy, type State } from './state';
import type { SyncStatus } from './sync';
import { dayGroup, type DayGroup } from './time';
import type { Grove, TreeData } from './types';

export type { State } from './state';
export type { StoreAction } from './app';

/* ───────────── Derived data ───────────── */

/** A tree a chat grew, as its crown: the scores of the leaves that chat touched. */
export interface Crown {
  treeId: Id;
  title: string;
  scores: number[];
}

export interface ChatListItem {
  id: Id;
  title: string;
  updatedAt: string;
  /** The tree this chat grew most recently (for its glyph), if any. */
  treeId: Id | null;
  /** Every tree this chat grew. */
  crowns: Crown[];
  active: boolean;
}

/** A chat a tree was grown in. */
export interface GrownIn {
  id: Id;
  title: string;
  lastAt: ISO;
  /** Scores of the leaves of the tree that this chat touched. */
  scores: number[];
}

function groveRowsOf(groves: Grove[]): string[][] {
  const ids = groves.map((g) => g.id);
  const k = Math.floor(ids.length / 2);
  return k ? [ids.slice(0, k), ids.slice(k)] : [ids];
}

function tabStorage() {
  try {
    return globalThis.sessionStorage ?? null;
  } catch {
    return null;
  }
}

function urlParams() {
  try {
    return new URLSearchParams(window.location.search);
  } catch {
    return new URLSearchParams();
  }
}

/* ───────────── Context ───────────── */

interface Ctx {
  state: State;
  dispatch: (a: StoreAction) => void;
  /** demo: the scripted world, nothing saved · live: the user's own chats, saved (IMPLEMENTATION_PLAN.md M2). */
  mode: 'demo' | 'live';
  /** Live mode: what is not saved yet. */
  sync: SyncStatus;
  /** The active chat and its messages. */
  conversation: Conversation;
  messages: Message[];
  /** True while a reply is on its way. */
  busy: boolean;
  /** The tree the pane shows: the active chat's most recent tree (or the one picked in the pane). */
  activeTree: TreeData;
  /** Every tree the active chat grew, most recent first (or its subject's latest tree, if it grew none yet). */
  activeTrees: TreeData[];
  /** Only the trees the active chat really grew, most recent first. */
  grownTrees: TreeData[];
  /** Every tree, for the forest. */
  forestTrees: TreeData[];
  /** Roots between trees (shared concepts, splits, chats), matched by concept id. */
  roots: CrossRoots;
  groves: Grove[];
  groveRows: string[][];
  /** All chats, most recent first, grouped like a chat app's sidebar. */
  chats: { label: DayGroup; items: ChatListItem[] }[];
  /** The chats a tree was grown in, most recent first. */
  grownIn: (treeId: Id) => GrownIn[];
  demoPrompts: string[];
  /** Can the assistant quiz the user on this concept? */
  canQuiz: (conceptId: Id) => boolean;
  /** The squirrel's ideas and quiz (`lib/squirrel.ts`), and their current state. */
  squirrel: App['squirrel'];
  squirrelState: SquirrelState;
  /** The latest quiz review of each leaf, for the forgetting model (`retention.ts`). Kept in this browser. */
  reviews: Map<Id, Review>;
  /** Send a message (`SendInput` in `turn.ts`: predict → reveal, the composer's rating). Returns the new message's id (undefined: not sent). */
  send: App['send'];
  /**
   * The study's prototype A (true, the default) or B (`study/conditions.ts`). False: nothing may
   * react to a draft's thinking, no score line and no draft scoring; everything after send is the same.
   */
  liveFeedback: boolean;
  /** The fast model's rating, for the composer's live score (`draftScore.ts`); null without live feedback, or when the provider gives no scores. */
  scoreDraft: ScoreFn | null;
  /** Stop the reply that is streaming. */
  stop: () => void;
  /** Run the failed turn again. */
  retry: () => void;
  /** Scroll to a message of the active chat and flash it. */
  jumpTo: (messageId: string) => void;
  /** Open a chat (any chat) and, given a message, jump to it. */
  openChat: (id: Id, messageId?: Id) => void;
  /** The one way to change the view (ADR-13, `nav.ts`). */
  navigate: (to: View, o: NavOptions) => void;
  /** Leave an overlay: back in the history if the previous entry is the app's, else to `fallback` (the chat). */
  back: (fallback?: View, via?: NavVia) => void;
  newChat: () => void;
  /** Rename the active chat. */
  renameChat: (title: string) => void;
  /** Load a chat's messages without opening it (live mode). */
  loadChat: (id: Id) => void;
  /** Try a failed load again. */
  retryLoad: () => void;
  toast: (text: string) => void;
  finishOnboarding: () => void;
  /** The guided tour (M11 U1): start or resume it, move to a step, leave it (`lib/app.ts`). */
  startTour: App['startTour'];
  tourTo: App['tourTo'];
  endTour: App['endTour'];
  /** Settings → model (provider `own`): the keys on this device, test connection, model lists. */
  own: OwnControls;
  /** Usage log (`events.ts`): an event only the design knows. A no-op in the demo; never throws. */
  track: (e: UsageEvent) => void;
  /** The active chat's prompts that are not in its tree (yet): placing, failed, or left out because it is full (ADR-18). */
  unplaced: TreeMessage[];
  /** Try the failed placements of the active chat again. */
  retryPlacing: () => void;
  /** The student opened a prompt from a tree (M3's revisit; debounced, counts at the next prompt). */
  revisit: (messageId: Id) => void;
}

export interface OwnControls extends KeySnapshot {
  setKey: (role: Role, key: string) => void;
  setRemember: (on: boolean) => void;
  test: (signal: AbortSignal) => Promise<TestReport>;
  models: (role: Role, signal?: AbortSignal) => Promise<string[]>;
}

const StoreContext = createContext<Ctx | null>(null);

export function StoreProvider({ children, provider: given }: { children: ReactNode; provider?: Provider }) {
  const [app] = useState(() =>
    createApp({
      params: urlParams(),
      storage: studyStorage,
      study,
      session: tabStorage(),
      backend: remoteBackend(session),
      build: import.meta.env.VITE_DEFAULT_PROVIDER,
      provider: given,
      hash: typeof window === 'undefined' ? '' : window.location.hash,
      page: typeof window === 'undefined' ? null : { win: window, doc: document },
    }),
  );
  const { store } = app;
  const state = useSyncExternalStore(store.subscribe, store.getState);
  const sync = useSyncExternalStore(app.queue.subscribe, app.queue.status);
  const keys = useSyncExternalStore(app.keys.subscribe, app.keys.snapshot);
  const squirrelState = useSyncExternalStore(app.squirrel.subscribe, app.squirrel.snapshot);
  const reviewLog = useSyncExternalStore(app.reviews.subscribe, app.reviews.snapshot);
  const reviews = useMemo(() => latestReviews(reviewLog), [reviewLog]);
  const own = useMemo<OwnControls>(
    () => ({
      ...keys,
      setKey: app.keys.setKey,
      setRemember: app.keys.setRemember,
      test: (signal) => app.own.test(signal),
      models: (role, signal) => app.own.listModels(role, signal),
    }),
    [app, keys],
  );
  const initialSettings = useRef(state.settings);

  useEffect(() => app.start(), [app]);
  useEffect(() => (typeof window === 'undefined' ? undefined : bindHistory(app, window)), [app]);

  // Persist only changes the user makes (not URL-parameter overrides on load). The provider is saved in `dispatch`.
  useEffect(() => {
    if (state.settings === initialSettings.current) return;
    const { provider: _, ...rest } = state.settings;
    save(studyStorage, SETTINGS_KEY, JSON.stringify(rest));
  }, [state.settings]);

  useEffect(() => () => app.stop(), [app]);

  const choice = state.settings.provider;
  // `app.provider()` follows the setting, so `choice` keys the memo.
  const provider = useMemo(() => app.provider(), [app, choice]);
  const canQuiz = useCallback((id: Id) => (provider.canQuiz ? provider.canQuiz(id) : true), [provider]);
  // `own` switches its scores on and off in settings without a new provider: `canScore` keys the memo too.
  const canScore = Boolean(provider.score);
  const scoreDraft = useMemo(() => app.scoreDraft(), [app, provider, canScore]);

  // Projections. They depend only on the domain entities, so streaming text does not recompute them.
  // The M3 trees (ADR-18) live on the user messages: they recompute when a prompt's node, label or
  // concepts change (`treeSignature`), not with every streamed character of a reply.
  const { concepts, attempts, trees, edges, conversations } = state.domain;
  const activeId = state.session.activeConversationId;
  const signature = treeSignature(state.domain.messagesByConv);
  const treeMessages = useMemo(() => state.domain.messagesByConv, [signature]); // eslint-disable-line react-hooks/exhaustive-deps
  const graph = useMemo(() => {
    const membership = treeOfConcept(trees, concepts);
    const conv = conversations[activeId];
    // Prompts placed by M3 are not also leaves of the concept trees.
    const legacy = legacyAttempts(attempts, m3MessageIds(treeMessages));
    const touched = treesOfConversation(activeId, { attempts: legacy, membership });
    // Concept trees that lost every leaf to the M3 trees are not shown.
    const projected = projectForest(trees, concepts, legacy, { conversationId: activeId }).filter((t) => t.branches.length);
    const subjects = new Set(Object.values(concepts).filter((c) => c.kind === 'subject' && !c.deletedAt).map((c) => c.id));
    const m3ByChat = new Map(Object.values(conversations).map((c) => [c.id, chatTrees(c, treeMessages[c.id] ?? [], c.id === activeId, subjects)]));
    const mine = orderForPane(m3ByChat.get(activeId) ?? [], treeMessages[activeId] ?? []);
    const touchedLegacy = touched.filter((id) => projected.some((t) => t.id === id));
    // A chat that has not grown anything yet shows its subject's most recent tree.
    const fallback =
      mine.length || touchedLegacy.length
        ? []
        : projected
            .filter((t) => conv?.subjectId && t.grove === conv.subjectId)
            .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
            .slice(0, 1)
            .map((t) => t.id);
    const live = new Set([...touchedLegacy, ...fallback]);
    const forestTrees = [...projected.map((t) => (live.has(t.id) ? { ...t, live: true } : t)), ...[...m3ByChat.values()].flat()];
    const byId = new Map(forestTrees.map((t) => [t.id, t]));
    const grownTrees = [...mine, ...touchedLegacy.flatMap((id) => byId.get(id) ?? [])];
    const activeTrees = grownTrees.length ? grownTrees : fallback.flatMap((id) => byId.get(id) ?? []);
    const groveIds = new Set(forestTrees.map((t) => t.grove));
    const groves: Grove[] = Object.values(concepts)
      .filter((c) => c.kind === 'subject' && !c.deletedAt && groveIds.has(c.id))
      .map((c) => ({ id: c.id, label: c.label }));
    if (groveIds.has('other')) groves.push({ id: 'other', label: 'Other' });

    // Node scores by id, and per chat the nodes it touched in each tree (its crowns).
    const score = new Map<Id, number>();
    const crowns = new Map<Id, Crown[]>();
    for (const t of forestTrees) {
      const mineIn = new Map<Id, number[]>();
      for (const l of treeNodes(t)) {
        score.set(l.id, l.score);
        for (const c of new Set((l.refs ?? []).map((r) => r.conversationId))) mineIn.set(c, [...(mineIn.get(c) ?? []), l.score]);
      }
      for (const [c, scores] of mineIn) crowns.set(c, [...(crowns.get(c) ?? []), { treeId: t.id, title: t.title, scores }]);
    }

    const chats = new Map<DayGroup, ChatListItem[]>();
    for (const c of Object.values(conversations).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))) {
      const g = dayGroup(c.updatedAt);
      const own = c.id === activeId ? activeTrees[0]?.id : (m3ByChat.get(c.id)?.[0]?.id ?? treesOfConversation(c.id, { attempts: legacy, membership })[0]);
      const treeId = own ?? null;
      chats.set(g, [...(chats.get(g) ?? []), { id: c.id, title: c.title, updatedAt: c.updatedAt, treeId, crowns: crowns.get(c.id) ?? [], active: c.id === activeId }]);
    }
    const grownIn = (treeId: Id): GrownIn[] => {
      const t = byId.get(treeId);
      if (t?.m3) {
        const c = conversations[t.m3.conversationId];
        return c ? [{ id: c.id, title: c.title, lastAt: t.updatedAt, scores: treeNodes(t).map((l) => l.score) }] : [];
      }
      return conversationsOfTree(treeId, { attempts: legacy, membership }).flatMap((g) => {
        const c = conversations[g.conversationId];
        return c ? [{ id: c.id, title: c.title, lastAt: g.lastAt, scores: g.conceptIds.flatMap((id) => score.get(id) ?? []) }] : [];
      });
    };
    return {
      forestTrees,
      activeTrees,
      grownTrees,
      roots: crossRoots(forestTrees, edges, trees, attempts, conversations),
      groves,
      groveRows: groveRowsOf(groves),
      chats: [...chats.entries()].map(([label, items]) => ({ label, items })),
      grownIn,
    };
  }, [concepts, attempts, trees, edges, conversations, activeId, treeMessages]);
  const unplaced = useMemo(() => notPlaced(treeMessages[activeId] ?? []), [treeMessages, activeId]);

  const conversation = activeConversation(state) ?? { id: activeId, title: 'New chat', subjectId: null, studyMode: false, createdAt: '', updatedAt: '' };
  const messages = activeMessages(state);
  const paneTreeId = state.ui.paneTreeId;
  const activeTree = useMemo<TreeData>(
    () =>
      graph.activeTrees.find((t) => t.id === paneTreeId) ??
      graph.activeTrees[0] ?? { id: `new:${conversation.id}`, title: conversation.title, grove: conversation.subjectId ?? 'other', updatedAt: conversation.updatedAt, live: true, branches: [] },
    [graph.activeTrees, paneTreeId, conversation.id, conversation.title, conversation.subjectId, conversation.updatedAt],
  );

  const busy = isBusy(state.session.turn);
  const value = useMemo<Ctx>(
    () => ({
      state,
      dispatch: app.dispatch,
      mode: isLiveChoice(choice) ? 'live' : 'demo',
      sync,
      conversation,
      messages,
      busy,
      activeTree,
      ...graph,
      demoPrompts: provider.demoPrompts ?? state.session.demoPrompts,
      canQuiz,
      squirrel: app.squirrel,
      squirrelState,
      reviews,
      send: app.send,
      liveFeedback: app.liveFeedback,
      scoreDraft,
      stop: app.stop,
      retry: app.retry,
      jumpTo: app.jumpTo,
      openChat: app.openChat,
      navigate: app.navigate,
      back: app.back,
      newChat: app.newChat,
      renameChat: app.renameChat,
      loadChat: app.loadChat,
      retryLoad: app.retryLoad,
      toast: app.toast,
      finishOnboarding: app.finishOnboarding,
      startTour: app.startTour,
      tourTo: app.tourTo,
      endTour: app.endTour,
      own,
      track: app.track,
      unplaced,
      retryPlacing: app.retryPlacing,
      revisit: app.revisit,
    }),
    [app, state, choice, sync, conversation, messages, busy, activeTree, graph, provider, canQuiz, scoreDraft, own, squirrelState, reviews, unplaced],
  );
  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore() {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error('useStore outside StoreProvider');
  return ctx;
}
