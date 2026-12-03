import { ProviderError, type JsonTasks, type Provider, type QuizInput } from '../ai/provider';
import type { Idea, QuizCard } from '../ai/schemas/squirrel';
import type { Id } from './domain';
import { cut, type UsageEvent } from './events';
import { proactive } from './idle';
import { matchTopic, quizItems, rankForRecall, type QuizItem } from './recall';
import { FALLEN, ratedStability, stabilityOf, type Rating } from './retention';
import { latestReviews, type ReviewLog } from './reviews';
import { inputFor, originOf, type SquirrelOrigin } from './squirrelText';
import { isBusy, type State } from './state';
import type { TreeData } from './types';

/*
 * What the squirrel does with the model (without React): ideas for the chat as it stands, and the
 * quiz. When it speaks up on its own is `idle.ts`; the designs draw its state.
 *
 * Cost: one `suggest` call per chat state, whether it works or not; one `quiz` call per question.
 * A used-up budget or MAX_FAILURES failures in a row end the squirrel's own calls for the visit,
 * without a word; a quiz the student asks for still tries.
 */

export type QuizSource = 'idle' | 'button' | 'radial' | 'command' | 'tip' | 'leaf' | 'forest';
export type QuizClose = 'esc' | 'close' | 'view' | 'replaced';
/** `empty`: nothing left to ask about in this round. */
export type QuizStage = 'loading' | 'question' | 'answer' | 'graded' | 'empty' | 'failed';

export interface QuizView {
  /** New for every question, so a design can tell them apart. */
  id: number;
  source: QuizSource;
  stage: QuizStage;
  /** 1 for the first question, +1 for every "another". */
  round: number;
  /** null: a topic after `/quiz` that is on no tree, so there is nothing to schedule. */
  leafId: Id | null;
  label: string;
  topic: string | null;
  card?: QuizCard;
  rating?: Rating;
  /** After grading: days until the leaf falls from the tree. */
  days?: number | null;
  error?: string;
}

export interface Ideas {
  /** The chat state they were made for (`chatState`). */
  key: string;
  items: Idea[];
  model?: string;
  shown: boolean;
  dismissed: boolean;
}

export interface SquirrelState {
  /** Per chat. */
  ideas: Record<Id, Ideas>;
  quiz: QuizView | null;
}

export const MAX_FAILURES = 3;
/** A call slower than this is given up. */
export const CALL_TIMEOUT_MS = 20_000;
/** How many messages `suggest` sees. */
const RECENT = 4;
/** Ideas remembered to recognise a sent message by. */
const MAX_OFFERED = 60;

export const BUDGET_LINE = 'the budget for live answers is used up, so no new questions for now.';
export const FAILED_LINE = 'i couldn’t think of a question just now.';

/**
 * The open chat as the squirrel reads it, with a key that changes with it. null: nothing to say
 * something about yet (loading, empty, a reply on its way, failed or still veiled). The draft is
 * never part of it: prototype B must not react to it (`study/conditions.ts`).
 */
export function chatState(s: State): { conversationId: Id; key: string; recent: { role: 'user' | 'assistant'; text: string }[] } | null {
  const conversationId = s.session.activeConversationId;
  const all = s.domain.messagesByConv[conversationId];
  if (s.session.boot !== 'ready' || s.session.chatLoad[conversationId] || isBusy(s.session.turn) || !all) return null;
  const last = all.at(-1);
  if (!last || last.role !== 'assistant' || last.error || last.streaming || last.veiled || !last.text.trim()) return null;
  const messages = all.filter((m) => !m.error && m.text.trim());
  if (!messages.some((m) => m.role === 'user')) return null;
  return {
    conversationId,
    key: `${conversationId}:${all.length}:${last.id}:${last.text.length}`,
    recent: messages.slice(-RECENT).map((m) => ({ role: m.role, text: m.text })),
  };
}

export interface SquirrelDeps {
  getState: () => State;
  provider: () => Provider;
  /** Every tree, projected. */
  forest: () => TreeData[];
  reviews: ReviewLog;
  track: (e: UsageEvent) => void;
  toast: (text: string) => void;
  now?: () => number;
}

type Target = Pick<QuizView, 'leafId' | 'label' | 'topic'> & { item?: QuizItem };

const targetOf = (item: QuizItem): Target => ({ leafId: item.leafId, label: item.label, topic: item.treeTitle, item });

export class Squirrel {
  private state: SquirrelState = { ideas: {}, quiz: null };
  private readonly listeners = new Set<() => void>();
  /** Chat states `suggest` was called for. */
  private readonly asked = new Set<string>();
  private offered: Idea[] = [];
  /** Questions made for a quiz that did not show after all (the student came back). */
  private readonly prepared = new Map<Id, QuizCard>();
  private failures = 0;
  private broke = false;
  /** A new world (`reset`): answers still on their way are dropped. */
  private epoch = 0;
  private quizzes = 0;
  private call: AbortController | null = null;
  private offering = false;
  private seen = new Set<Id>();
  private times = { shown: 0, revealed: 0 };

  constructor(private readonly deps: SquirrelDeps) {}

  readonly snapshot = () => this.state;
  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  private set(patch: Partial<SquirrelState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((l) => l());
  }

  private now() {
    return this.deps.now?.() ?? Date.now();
  }

  /**
   * Another world (demo ↔ live) or model: forget everything but the reviews, and the ideas it has
   * shown (one of them may still be in the prompt).
   */
  reset() {
    this.epoch++;
    this.call?.abort();
    this.call = null;
    this.asked.clear();
    this.prepared.clear();
    this.failures = 0;
    this.broke = false;
    this.offering = false;
    this.set({ ideas: {}, quiz: null });
  }

  private async ask<K extends 'suggest' | 'quiz'>(task: K, input: JsonTasks[K]['input'], controller = new AbortController()) {
    const timer = setTimeout(() => controller.abort(), CALL_TIMEOUT_MS);
    try {
      const out = await this.deps.provider().json(task, input, controller.signal);
      this.failures = 0;
      return out;
    } catch (e) {
      const code = e instanceof ProviderError ? e.code : null;
      if (code === 'budget_exceeded' || code === 'auth' || code === 'model') this.broke = true;
      else if (code !== 'aborted' && ++this.failures >= MAX_FAILURES) this.broke = true;
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }

  /* ───────── Ideas ───────── */

  /** The student has been quiet: ideas for the chat as it stands, once per chat state. */
  async suggest(): Promise<void> {
    const s = this.deps.getState();
    const chat = chatState(s);
    if (!chat || !proactive(s.settings) || this.broke || this.asked.has(chat.key)) return;
    this.asked.add(chat.key);
    const epoch = this.epoch;
    try {
      const { items, model } = await this.ask('suggest', { recent: chat.recent });
      if (epoch !== this.epoch) return;
      this.set({ ideas: { ...this.state.ideas, [chat.conversationId]: { key: chat.key, items, model, shown: false, dismissed: false } } });
    } catch {
      /* quiet: this chat state gets no ideas */
    }
  }

  /** The ideas to show now: for the open chat as it stands, so stale ones are gone. */
  ideas(): Ideas | null {
    const s = this.deps.getState();
    const chat = chatState(s);
    const ideas = chat && this.state.ideas[chat.conversationId];
    return ideas && ideas.key === chat.key && !ideas.dismissed && proactive(s.settings) ? ideas : null;
  }

  private patchIdeas(patch: Partial<Ideas>) {
    const ideas = this.ideas();
    if (!ideas) return;
    const id = this.deps.getState().session.activeConversationId;
    this.set({ ideas: { ...this.state.ideas, [id]: { ...ideas, ...patch } } });
  }

  /** The ideas are on screen. */
  ideasShown() {
    const ideas = this.ideas();
    if (!ideas || ideas.shown) return;
    this.offered = [...this.offered, ...ideas.items].slice(-MAX_OFFERED);
    this.deps.track({
      type: 'suggest_shown',
      payload: { count: ideas.items.length, kinds: ideas.items.map((i) => i.kind), labels: ideas.items.map((i) => i.label), prompts: ideas.items.map((i) => i.prompt), model: ideas.model ?? null },
    });
    this.patchIdeas({ shown: true });
  }

  /** An idea was clicked: the text for the prompt (nothing is sent). `draftChars`: what the prompt held. */
  pick(index: number, draftChars: number): string | null {
    const idea = this.ideas()?.items[index];
    if (!idea) return null;
    this.deps.track({ type: 'suggest_click', payload: { index, kind: idea.kind, label: idea.label, prompt: idea.prompt, draftChars } });
    this.patchIdeas({ dismissed: true });
    return inputFor(idea);
  }

  dismissIdeas() {
    this.patchIdeas({ dismissed: true });
  }

  /** Is a message about to be sent the squirrel's own words? */
  originOf(text: string): SquirrelOrigin {
    return originOf(text, this.offered);
  }

  /* ───────── Quiz ───────── */

  private items() {
    return quizItems(this.deps.forest());
  }

  private ranked(exclude?: ReadonlySet<Id>, restMs?: number) {
    return rankForRecall(this.items(), latestReviews(this.deps.reviews.snapshot()), this.now(), { exclude, restMs });
  }

  private input(target: Target): QuizInput {
    const { item } = target;
    const messages = (item?.conversationId && this.deps.getState().domain.messagesByConv[item.conversationId]) || [];
    const i = messages.findIndex((m) => m.id === item?.messageId);
    // The exchange that grew the leaf, as far as it is loaded (never a veiled or broken reply).
    const context = i < 0 ? [] : messages.slice(i, i + 2).filter((m) => !m.error && !m.veiled && !m.streaming && m.text.trim());
    return { leafId: target.leafId, label: target.label, topic: target.topic, context: context.map((m) => ({ role: m.role, text: m.text })) };
  }

  /**
   * Open the quiz by hand: on a leaf, on a topic (`/quiz …`), else on what would fade soonest.
   * Works with the squirrel hidden or nudges off, not with arbor paused. False: nothing opened.
   */
  openQuiz(source: QuizSource, { leafId, topic }: { leafId?: Id; topic?: string } = {}): boolean {
    if (!this.deps.getState().settings.enabled) {
      this.deps.toast('arbor is paused. /resume to be quizzed.');
      return false;
    }
    let target: Target | undefined;
    if (topic?.trim()) {
      const item = matchTopic(this.items(), topic);
      target = item ? targetOf(item) : { leafId: null, label: topic.trim(), topic: null };
    } else {
      // By hand, something recently reviewed is better than nothing.
      const item = leafId ? this.items().find((i) => i.leafId === leafId) : (this.ranked()[0] ?? this.ranked(undefined, 0)[0]);
      target = item && targetOf(item);
    }
    if (!target) {
      this.deps.toast('nothing to quiz yet. learn about something first.');
      return false;
    }
    this.closeQuiz('replaced');
    this.seen = new Set();
    void this.start(source, target, 1);
    return true;
  }

  /** What the squirrel would quiz on by itself; null: nothing is due. */
  due(): QuizItem | null {
    return this.ranked()[0] ?? null;
  }

  /**
   * The long quiet: make a question for what would fade soonest, and show it when it is there, if
   * `stillQuiet` then. True: a question is being made (or was ready).
   */
  offerQuiz(stillQuiet: () => boolean): boolean {
    const item = proactive(this.deps.getState().settings) && !this.broke && !this.state.quiz && !this.offering ? this.due() : null;
    if (!item) return false;
    const target = targetOf(item);
    const epoch = this.epoch;
    const show = (card: QuizCard) => {
      if (epoch !== this.epoch) return;
      if (this.state.quiz || !stillQuiet()) return void this.prepared.set(item.leafId, card);
      this.seen = new Set();
      void this.start('idle', target, 1, card);
    };
    const ready = this.prepared.get(item.leafId);
    if (ready) {
      show(ready);
      return true;
    }
    this.offering = true;
    this.ask('quiz', this.input(target))
      .then(show, () => {
        /* quiet: no quiz this time */
      })
      .finally(() => (this.offering = false));
    return true;
  }

  private async start(source: QuizSource, target: Target, round: number, card?: QuizCard) {
    const id = ++this.quizzes;
    const { leafId, label, topic } = target;
    const quiz: QuizView = { id, source, round, leafId, label, topic, stage: 'loading' };
    const ready = card ?? (leafId ? this.prepared.get(leafId) : undefined);
    if (ready) return this.show(quiz, ready);
    this.set({ quiz });
    const controller = (this.call = new AbortController());
    try {
      const made = await this.ask('quiz', this.input(target), controller);
      if (this.state.quiz?.id === id) this.show(quiz, made);
    } catch (e) {
      if (this.state.quiz?.id !== id) return;
      const budget = e instanceof ProviderError && e.code === 'budget_exceeded';
      this.set({ quiz: { ...quiz, stage: 'failed', error: budget ? BUDGET_LINE : FAILED_LINE } });
    }
  }

  private show(quiz: QuizView, card: QuizCard) {
    if (quiz.leafId) {
      this.prepared.delete(quiz.leafId);
      this.seen.add(quiz.leafId);
    }
    this.times.shown = this.now();
    const item = quiz.leafId ? this.items().find((i) => i.leafId === quiz.leafId) : undefined;
    this.deps.track({
      type: 'quiz_shown',
      payload: {
        source: quiz.source,
        round: quiz.round,
        leafId: quiz.leafId,
        label: cut(quiz.label),
        question: card.question,
        model: card.model ?? null,
        stability: item ? Math.round(this.stabilityNow(item) * 10) / 10 : null,
      },
    });
    this.set({ quiz: { ...quiz, card, stage: 'question' } });
  }

  private stabilityNow(item: QuizItem) {
    return stabilityOf(item.score, item.visits, latestReviews(this.deps.reviews.snapshot()).get(item.leafId), item.touchedAt);
  }

  reveal() {
    const quiz = this.state.quiz;
    if (quiz?.stage !== 'question') return;
    this.times.revealed = this.now();
    this.set({ quiz: { ...quiz, stage: 'answer' } });
  }

  /** The student says how easy it was: the leaf's forgetting curve follows (`retention.ts`). Nothing else changes. */
  grade(rating: Rating) {
    const quiz = this.state.quiz;
    if (quiz?.stage !== 'answer') return;
    const now = this.now();
    const item = quiz.leafId ? this.items().find((i) => i.leafId === quiz.leafId) : undefined;
    const stability = item ? ratedStability(this.stabilityNow(item), rating) : null;
    if (item && stability !== null) this.deps.reviews.add({ leafId: item.leafId, at: new Date(now).toISOString(), rating, stability });
    this.deps.track({
      type: 'quiz_answered',
      payload: {
        source: quiz.source,
        round: quiz.round,
        leafId: quiz.leafId,
        rating,
        ms: now - this.times.shown,
        revealMs: this.times.revealed - this.times.shown,
        stability: stability === null ? null : Math.round(stability * 10) / 10,
      },
    });
    this.set({ quiz: { ...quiz, stage: 'graded', rating, days: stability === null ? null : Math.max(1, Math.round(stability * Math.log(1 / FALLEN))) } });
  }

  /** The next one due that this round has not asked yet. */
  another() {
    const quiz = this.state.quiz;
    if (!quiz || !['graded', 'failed'].includes(quiz.stage)) return;
    if (quiz.leafId) this.seen.add(quiz.leafId);
    const item = this.ranked(this.seen)[0];
    if (!item) return this.set({ quiz: { ...quiz, stage: 'empty' } });
    void this.start(quiz.source, targetOf(item), quiz.round + 1);
  }

  closeQuiz(how: QuizClose) {
    const quiz = this.state.quiz;
    if (!quiz) return;
    this.call?.abort();
    this.call = null;
    // Closing after grading is not turning the quiz down.
    if (quiz.stage === 'loading' || quiz.stage === 'question' || quiz.stage === 'answer') {
      this.deps.track({
        type: 'quiz_dismissed',
        payload: { source: quiz.source, round: quiz.round, leafId: quiz.leafId, stage: quiz.stage, how, ms: quiz.stage === 'loading' ? null : this.now() - this.times.shown },
      });
    }
    this.set({ quiz: null });
  }
}
