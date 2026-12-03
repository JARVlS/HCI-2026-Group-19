import type { AnalyzeInput, ChatRequest, Provider, ScoreInput, ScoreResult, TurnContext } from '../ai/provider';
import { isAbort, ProviderError } from '../ai/provider';
import type { TurnAnalysis } from '../ai/schemas/turnAnalysis';
import type { Id, ISO, Message } from './domain';
import { resolveEvidence } from './evidence';
import { mergeAnalysis } from './graph';
import { placeInTree } from './m3/placer';
import { treeOfConcept, treesOfConversation } from './links';
import { subjectOf } from './planner';
import { OTHER_BRANCH, projectForest } from './project';
import { looksLikeQuizAnswer } from './quiz';
import { scoredLabel } from './scores';
import { findMessage, type Action, type State } from './state';
import type { SquirrelOrigin } from './squirrelText';
import type { Classification, Score, ScoreKey } from './types';

/**
 * One chat turn, end to end (IMPLEMENTATION_PLAN.md, M1):
 *   `user` → the fast score (waited for briefly) → provider.chat (streamed deltas, AbortController) → `assistantDone`
 *   and, in parallel, provider.json('analyze') → merge into the graph → `analysisDone`.
 * The analysis is applied once the reply has started (or ended), so leaves grow when the answer
 * appears, as in the prototype. Saving is not done here: in live mode `sync.ts` sees every state
 * change and queues what changed (M2).
 *
 * Fast and slow (ADR-6): the model is the only judge. A provider with `score` asks a fast model
 * whether the student thought along (`thinking`), reading the message after the tutor's previous
 * one. The message appears at once; the chat request waits up to SEND_WAIT_MS for that score, so
 * the tutor and predict → reveal can use it, and goes out without a label if it does not come (it
 * lands later). Once the reply is complete the fast model says whether an own claim that the
 * analysis found gradable is right (`correct`). A guess revealed at predict → reveal gets both
 * questions once the reply is complete (`scoreGuess`). Scores land on the user message as they
 * arrive; `scores.ts` turns them into the label and the attempts' numbers. Like the analysis, they
 * are not stopped by the stop key, and a failed score never fails the turn.
 *
 * All effects go through `deps`, so tests run it with a fake provider and a plain reducer.
 */

export interface TurnDeps {
  provider: Provider;
  dispatch: (a: Action) => void;
  /** Must return the state after every dispatch so far (synchronous store). */
  getState: () => State;
  newId?: () => Id;
  now?: () => ISO;
  /** Tests: SEND_WAIT_MS. */
  sendWaitMs?: number;
}

export type ThinkingInput = Extract<ScoreInput, { question: 'thinking' }>;

export interface SendInput {
  text: string;
  /** Predict → reveal is on: hide the reply behind the veil if the judge reads the message as delegated. */
  veilDelegated?: boolean;
  /**
   * The fast model's thinking score of exactly this text after this previous message, rated while it
   * was typed (`draftScore.ts`): it lands on the message at once and the turn does not ask again.
   */
  thinking?: ScoreResult;
  /** The composer's call for exactly this text, still on its way: the turn takes it over instead of asking twice. */
  rating?: Promise<ScoreResult>;
  /** The text is a squirrel idea, as it was or edited (usage log). */
  squirrel?: SquirrelOrigin;
}

/** How many earlier turns the analysis sees (ADR-6). */
const RECENT_TURNS = 6;
/** How long the chat request waits for the thinking score of the message just sent, before it goes without one. */
export const SEND_WAIT_MS = 2500;

/**
 * The only context of a thinking score: the tutor's last reply the student could read before the
 * message (not a failed or half-streamed one, nor one still veiled). null: there is none.
 */
export function previousReply(before: Pick<Message, 'role' | 'text' | 'error' | 'streaming' | 'veiled'>[]): string | null {
  const last = [...before].reverse().find((m) => m.role === 'assistant' && !m.error && !m.streaming && !m.veiled && m.text.trim());
  return last?.text ?? null;
}

/** What a message stores of a score: the number and the model, nothing else. */
const stored = ({ p, model }: ScoreResult): Score => (model ? { p, model } : { p });

const defaults = (deps: TurnDeps) => ({
  newId: deps.newId ?? (() => crypto.randomUUID()),
  now: deps.now ?? (() => new Date().toISOString()),
});

export async function sendTurn(deps: TurnDeps, input: SendInput, signal: AbortSignal): Promise<void> {
  const { newId, now } = defaults(deps);
  const text = input.text.trim();
  if (!text) return;
  const conversationId = deps.getState().session.activeConversationId;
  const scores = input.thinking && { thinking: stored(input.thinking) };
  const user: Message = {
    id: newId(),
    role: 'user',
    text,
    // A score from the composer labels the message at once, as a score landing later would. Without
    // one it has no label yet: never an invented one.
    ...(scores && { classification: scoredLabel(undefined, scores), scores }),
    conceptIds: [],
    conversationId,
    createdAt: now(),
    analysis: 'pending',
    provider: deps.provider.kind,
  };
  deps.dispatch({ type: 'user', msg: user, ...(input.squirrel && { squirrel: input.squirrel }) });
  // The prompt's place in its chat's tree (ADR-18): judged and placed in send order, beside the reply.
  void placeInTree(deps, user);
  await reply(deps, user, Boolean(input.veilDelegated), signal, input.rating);
}

/** Run the failed turn again: same user message, fresh reply. */
export async function retryTurn(deps: TurnDeps, signal: AbortSignal): Promise<void> {
  const { turn, activeConversationId } = deps.getState().session;
  if (turn.status !== 'error' || !turn.userMessageId || turn.conversationId !== activeConversationId) return;
  const user = deps.getState().domain.messagesByConv[activeConversationId]?.find((m) => m.id === turn.userMessageId);
  if (!user) return;
  deps.dispatch({ type: 'retryStart', conversationId: activeConversationId, userMessageId: user.id });
  await reply(deps, user, false, signal);
}

/** `rating`: the composer's score call for exactly this text, still on its way. */
async function reply(deps: TurnDeps, user: Message, veilDelegated: boolean, signal: AbortSignal, rating?: Promise<ScoreResult>) {
  const { newId, now } = defaults(deps);
  const { provider, dispatch } = deps;
  const conversationId = user.conversationId;
  const before = deps.getState();
  const context = turnContext(before, conversationId, user);
  const transcript = (before.domain.messagesByConv[conversationId] ?? []).filter((m) => !m.error);
  const upto = transcript.slice(0, transcript.findIndex((m) => m.id === user.id) + 1);

  // The analysis is not stopped by the stop key: the user's message stands, and so does its label.
  const analysis = user.analysis === 'done' ? null : runAnalysis(provider, analyzeInput(before, user, context, upto));
  // The fast score runs beside it (again on a retry, if it failed the first time).
  const ask: ScoreInput = { question: 'thinking', text: user.text, previous: previousReply(upto.slice(0, -1)) };
  const thinking = user.scores?.thinking === undefined || user.scores.thinking === 'failed' ? scoreThinking(deps, user, ask, rating) : null;
  // Applied once; every caller gets the same promise, so the end of the turn waits until it is in.
  let applying: Promise<void> | null = null;
  const apply = () =>
    (applying ??= (async () => {
      if (!analysis) return;
      const r = await analysis;
      if (r.ok) dispatch({ type: 'analysisDone', patch: patchOf(deps.getState(), user, r.value, context, provider, newId) });
      else dispatch({ type: 'analysisFailed', conversationId, userMessageId: user.id });
    })());

  // Give the judge a moment, so the tutor and the veil go by its label (stop ends the wait too).
  if (thinking) await within(thinking, deps.sendWaitMs ?? SEND_WAIT_MS, signal);
  const mode = findMessage(deps.getState().domain, user.id)?.msg.classification?.mode ?? null;
  const veil = veilDelegated && mode === 'ai';

  const req: ChatRequest = { conversationId, messages: upto.map((m) => ({ role: m.role, text: m.text })), context: { ...context, mode } };
  let assistantId: Id | null = null;
  let text = '';
  const start = (first: string) => {
    assistantId = newId();
    dispatch({
      type: 'assistantStart',
      userMessageId: user.id,
      msg: {
        id: assistantId,
        role: 'assistant',
        text: first,
        conceptIds: [],
        streaming: true,
        veiled: veil || undefined,
        conversationId,
        createdAt: now(),
        provider: provider.kind,
      },
    });
    void apply();
  };

  let complete = false;
  let guessed: Promise<unknown> | null = null;
  try {
    if (signal.aborted) throw new ProviderError('stopped', 'aborted');
    const result = await provider.chat(
      req,
      (delta) => {
        text += delta;
        if (!assistantId) start(text);
        else dispatch({ type: 'stream', conversationId, id: assistantId, text });
      },
      signal,
    );
    if (!assistantId) start(result.text);
    dispatch({ type: 'assistantDone', conversationId, id: assistantId!, text: result.text || text, pendingQuiz: result.pendingQuiz, reflectOn: result.reflectOn, model: result.model });
    complete = true;
  } catch (e) {
    if (signal.aborted || isAbort(e)) {
      if (assistantId) dispatch({ type: 'assistantDone', conversationId, id: assistantId, text, stopped: true });
      else dispatch({ type: 'turnStopped', conversationId, userMessageId: user.id });
    } else {
      dispatch({ type: 'turnError', conversationId, userMessageId: user.id, assistantMessageId: assistantId ?? undefined, error: errorText(e) });
    }
  } finally {
    // A guess revealed while the reply streamed is scored as soon as the reply is over.
    guessed = scoreGuess(deps, assistantId);
    await apply();
  }
  // With the analysis applied, an own claim it found gradable is graded against the complete
  // reply. A veiled reply is graded through its guess instead.
  const graded = complete && !veil ? gradeClaim(deps, user.id, assistantId) : null;
  await Promise.all([thinking, guessed, graded]);
}

/** Resolve once `work` has settled, `ms` have passed or `signal` fires, whichever is first. */
function within(work: Promise<unknown>, ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done, { once: true });
    void work.then(done, done);
  });
}

/** Asking again would not help. */
const FINAL = new Set(['unrated', 'no_scores', 'budget_exceeded', 'auth', 'model']);
const final = (e: unknown) => e instanceof ProviderError && FINAL.has(e.code);

/**
 * One fast score call. 'pending' is set at once (synchronously, so a second caller sees it), and
 * the score or the failure lands on the user message. Never rejects: a failed score is shown on
 * the message and leaves the analysis's numbers in place. A provider without a judgement for it
 * (the demo's fixture) leaves no score at all. `first`: a call already on its way for this input.
 * The thinking score is asked once more after a failure that may pass, so every sent message ends
 * up with one in the data.
 */
function score(deps: TurnDeps, userMessageId: Id, key: ScoreKey, input: ScoreInput, first?: Promise<ScoreResult>): Promise<void> {
  const { provider, dispatch } = deps;
  dispatch({ type: 'score', userMessageId, key, value: 'pending' });
  const call = () => provider.score!(input, new AbortController().signal);
  let answer = first ?? call();
  if (key === 'thinking') answer = answer.catch((e) => (final(e) ? Promise.reject(e) : call()));
  return answer.then(
    (r) => dispatch({ type: 'score', userMessageId, key, value: stored(r) }),
    (e) => dispatch({ type: 'score', userMessageId, key, value: e instanceof ProviderError && e.code === 'unrated' ? null : 'failed' }),
  );
}

/** How much did the student think along in this message? */
function scoreThinking(deps: TurnDeps, user: Message, input: ScoreInput, first?: Promise<ScoreResult>) {
  if (!deps.provider.score) return null;
  return score(deps, user.id, 'thinking', input, first);
}

/** An own claim the analysis found gradable: is it right, judged against the complete reply? */
function gradeClaim(deps: TurnDeps, userMessageId: Id, replyId: Id | null) {
  if (!replyId) return null;
  const { domain } = deps.getState();
  const user = findMessage(domain, userMessageId)?.msg;
  const reply = findMessage(domain, replyId)?.msg;
  const gradable = domain.attempts.some((a) => a.messageId === userMessageId && !a.supersededBy && a.correctness !== null);
  if (!user?.scores || !reply || !gradable || user.scores.correct !== undefined) return null;
  return score(deps, userMessageId, 'correct', { question: 'correct', statement: user.text, reference: reply.text });
}

/**
 * Predict → reveal with a scoring provider: once the reply is complete, a revealed guess gets two
 * questions: did the student think along in it (with their prompt as context; "no idea" scores
 * low), and is it right, judged against the reply. A stopped or failed reply is not the full
 * answer, so then there is no "right". Runs once per guess, from whichever comes last: the end of
 * the reply or the reveal.
 */
export function scoreGuess(deps: TurnDeps, replyId: Id | null): Promise<unknown> | null {
  if (!replyId || !deps.provider.score) return null;
  const { domain } = deps.getState();
  const found = findMessage(domain, replyId);
  if (!found) return null;
  const reply = found.msg;
  const user = domain.messagesByConv[found.conversationId].slice(0, found.index).filter((m) => m.role === 'user').at(-1);
  if (!reply.guess || reply.streaming || !user?.scores || user.scores.guess !== undefined) return null;
  return Promise.all([
    score(deps, user.id, 'guess', { question: 'guess', prompt: user.text, guess: reply.guess }),
    reply.stopped || reply.error ? null : score(deps, user.id, 'correct', { question: 'correct', statement: reply.guess, reference: reply.text }),
  ]);
}

/** Reveal a veiled reply, with or without a guess. With a scoring provider the guess is scored (see `scoreGuess`). */
export async function revealTurn(deps: TurnDeps, replyId: Id, guess: string): Promise<void> {
  deps.dispatch({ type: 'reveal', id: replyId, guess });
  await scoreGuess(deps, replyId);
}

async function runAnalysis(provider: Provider, input: AnalyzeInput): Promise<{ ok: true; value: TurnAnalysis } | { ok: false; error: unknown }> {
  try {
    return { ok: true, value: await provider.json('analyze', input, new AbortController().signal) };
  } catch (error) {
    return { ok: false, error };
  }
}

export const isQuizAnswer = (provider: Provider, text: string, quizId: Id | null) =>
  Boolean(quizId) && (provider.isQuizAnswer ? provider.isQuizAnswer(text, quizId!) : looksLikeQuizAnswer(text, quizId));

export const DAILY_BUDGET = 'Your daily budget for live answers is used up. It resets at midnight UTC. Until then, switch to the scripted demo in settings.';
export const PROJECT_BUDGET =
  'The project’s budget for live answers is used up (all users together). It does not reset by itself. Switch to the scripted demo in settings.';

/** What the error line under a failed turn says. A used-up budget gets a sentence, not the raw error. */
export function errorText(e: unknown): string {
  if (e instanceof ProviderError && e.code === 'budget_exceeded') return /\b(project|total)\b/i.test(e.message) ? PROJECT_BUDGET : DAILY_BUDGET;
  return (e instanceof Error ? e.message : String(e)) || 'something went wrong';
}

/** What the assistant should know about this turn. */
export function turnContext(s: State, conversationId: Id, user: Message): TurnContext {
  const pendingQuiz = conversationId === s.session.activeConversationId ? s.session.pendingQuiz : null;
  const { trees, concepts, attempts } = s.domain;
  const membership = treeOfConcept(trees, concepts);
  const mine = new Set(treesOfConversation(conversationId, { attempts, membership }));
  const known = projectForest(trees.filter((t) => mine.has(t.id)), concepts, attempts)
    .flatMap((t) => t.branches.filter((b) => b.id !== OTHER_BRANCH.id).flatMap((b) => b.leaves))
    .map((l) => ({ id: l.id, label: l.label, score: l.score }));
  return {
    mode: user.classification?.mode ?? null,
    pendingQuiz,
    known,
    nudge: s.settings.enabled ? s.settings.nudge : 'off',
    studyMode: s.domain.conversations[conversationId]?.studyMode ?? false,
  };
}

function analyzeInput(s: State, user: Message, context: TurnContext, upto: Message[]): AnalyzeInput {
  const conv = s.domain.conversations[user.conversationId];
  const subjectId = conv?.subjectId ?? null;
  // The subject's part of the graph; a chat without a subject yet sees the subjects to pick from.
  const graph = Object.values(s.domain.concepts)
    .filter((c) => !c.deletedAt && (subjectId ? subjectOf(c.id, s.domain.concepts) === subjectId : c.kind === 'subject'))
    .map(({ id, label, kind, parentId }) => ({ id, label, kind, parentId }));
  return {
    conversationId: user.conversationId,
    text: user.text,
    recent: upto.slice(0, -1).slice(-RECENT_TURNS * 2).map((m) => ({ role: m.role, text: m.text })),
    context,
    graph,
    subjectId,
  };
}

function patchOf(s: State, user: Message, a: TurnAnalysis, context: TurnContext, provider: Provider, newId: () => Id) {
  const { concepts, trees, attempts, conversations } = s.domain;
  const conv = conversations[user.conversationId];
  const membership = treeOfConcept(trees, concepts);
  const home = treesOfConversation(user.conversationId, { attempts, membership })[0];
  const fallbackParentId = trees.find((t) => t.id === home)?.rootConceptId ?? conv?.subjectId ?? null;
  const quiz = context.pendingQuiz && isQuizAnswer(provider, user.text, context.pendingQuiz);
  const merged = mergeAnalysis(concepts, a, {
    conversationId: user.conversationId,
    messageId: user.id,
    text: user.text,
    now: user.createdAt,
    newId,
    source: quiz ? 'quiz' : 'prompt',
    fallbackParentId,
  });
  const classification: Classification | undefined = a.message && {
    mode: a.message.mode,
    confidence: a.message.confidence,
    reasons: a.message.reasons,
    evidence: resolveEvidence(user.text, a.message.evidence),
  };
  return { conversationId: user.conversationId, userMessageId: user.id, classification, ...merged, now: new Date().toISOString() };
}
