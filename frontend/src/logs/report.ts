import { csvRecords } from './csvParse';
import { analyse, chatsFrom, csvCell, matrixCsv, metricsCsv, prototypeOf, type People } from './selfThinking';
import { compare, mean, median, sd, type Comparison } from './stats';
import { inOrder, type AdminEvent } from './visit';
import type { ZipFile } from './zip';

/**
 * The export for the final report, as pure functions: the backend's whole `events`, `users` and
 * `usage` tables (CSV) → the study window and its participants → tidy tables (one row per sent
 * message, one per participant, the debrief, the group comparisons) and a README that says how
 * every number was made. research/usage-log.md is the reference for the measures.
 *
 * Without "include texts" nothing in the zip carries a message, reply, draft or comment: the
 * tables can be shared inside the team and the numbers quoted in the report.
 */

export interface ReportOptions {
  /** First day (YYYY-MM-DD, local midnight), or null: from the first event. */
  from: string | null;
  /** Last day, inclusive (YYYY-MM-DD), or null: up to now. */
  to: string | null;
  /** When prototype A got the linter tip (ISO): A's turns before and after are told apart. */
  tipAt: string;
  /** Leave out users without a participant id (team tests, guests on the live site). */
  onlyParticipants: boolean;
  /** Participant ids to leave out (pilots, team members), any case. */
  exclude: string[];
  /** Add the texts to turns.csv and the raw tables to the zip. Private: never share or commit. */
  includeTexts: boolean;
  /** Fewest scored messages for a chat in the DTW files (as on the page). */
  dtwMinMessages: number;
}

export const STUDY_DEFAULTS: ReportOptions = {
  from: '2026-12-09',
  to: null,
  tipAt: '2026-12-13T12:00:00Z',
  onlyParticipants: true,
  exclude: [],
  includeTexts: false,
  dtwMinMessages: 3,
};

export interface UserRow {
  id: string;
  participantId: string | null;
  condition: string | null;
  createdAt: string;
}
export interface UsageRow {
  userId: string;
  day: string;
  task: string;
  inputTokens: number;
  outputTokens: number;
}

/* ---------- reading the export ---------- */

const orNull = (s: string | undefined) => (s ? s : null);

export function eventsFromCsv(text: string): AdminEvent[] {
  return csvRecords(text).map((r) => {
    let payload: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(r.payload_json);
      payload = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : { _raw: r.payload_json };
    } catch {
      payload = { _raw: r.payload_json };
    }
    return { id: r.id, userId: r.user_id, condition: orNull(r.condition), type: r.type, payload, clientTs: r.client_ts, serverTs: r.server_ts };
  });
}

export const usersFromCsv = (text: string): UserRow[] =>
  csvRecords(text).map((r) => ({ id: r.id, participantId: orNull(r.participant_id?.trim()), condition: orNull(r.condition), createdAt: r.created_at }));

export const usageFromCsv = (text: string): UsageRow[] =>
  csvRecords(text).map((r) => ({ userId: r.user_id, day: r.day, task: r.task, inputTokens: Number(r.input_tokens) || 0, outputTokens: Number(r.output_tokens) || 0 }));

/* ---------- small helpers ---------- */

type Cell = string | number | null;
const csv = (header: string[], rows: Cell[][]) => [header, ...rows].map((r) => r.map(csvCell).join(',') + '\n').join('');
const str = (v: unknown) => (typeof v === 'string' && v ? v : null);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const pct = (v: unknown) => (typeof v === 'number' && v >= 0 && v <= 100 ? v : null);
const present = (xs: readonly (number | null)[]) => xs.filter((x): x is number => x !== null);
const ratio = (a: number, b: number) => (b > 0 ? a / b : null);
const count = (events: readonly AdminEvent[], type: string) => events.filter((e) => e.type === type).length;
const ts = (e: AdminEvent) => Date.parse(e.clientTs) || Date.parse(e.serverTs) || 0;
const visitOf = (e: AdminEvent) => str(e.payload.visit) ?? '';
const designOf = (e: AdminEvent) => str(e.payload.design);
const MODES = ['own', 'together', 'ai'] as const;

/** Events of several visits in the order they happened: visits by their first event, each in `seq` order (`seq` restarts per visit). */
export function chronological(events: readonly AdminEvent[]): AdminEvent[] {
  const visits = new Map<string, AdminEvent[]>();
  for (const e of events) visits.set(visitOf(e), [...(visits.get(visitOf(e)) ?? []), e]);
  const start = (list: readonly AdminEvent[]) => Math.min(...list.map(ts));
  return [...visits.values()]
    .map((list) => ({ list: inOrder(list), at: start(list) }))
    .sort((a, b) => a.at - b.at)
    .flatMap((v) => v.list);
}
/** p values keep 4 significant digits (csvCell would round 0.0004 to 0). */
const pValue = (p: number | null) => (p === null ? null : Number(p.toPrecision(4)).toString());
const isMode = (v: unknown): v is (typeof MODES)[number] => MODES.includes(v as never);

/** Local midnight of a YYYY-MM-DD day; `next` gives the midnight after it (for an inclusive last day). */
export function dayStart(day: string, next = false): number {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d + (next ? 1 : 0)).getTime();
}

/** The study group as the report names it. */
export type Group = 'A' | 'B' | 'mixed' | 'unknown';
const GROUP_OF = { live: 'A', nolive: 'B' } as const;

/* ---------- turns ---------- */

export interface Turn {
  participant: string;
  userId: string;
  group: Group;
  /** A only: sent before or after the tip went live. */
  tipPeriod: 'before' | 'after' | null;
  conversationId: string | null;
  chatN: number;
  turnN: number;
  messageId: string;
  clientTs: string;
  chars: number | null;
  words: number | null;
  /** The judge's thinking percent: the latest successful `score`, else the rating at send. */
  thinking: number | null;
  thinkingFrom: 'score' | 'send' | null;
  /** In the thinking means: false for a squirrel idea sent unchanged (not the student's thinking). */
  counted: boolean;
  mode: string | null;
  relabelTo: string | null;
  squirrel: string | null;
  quizAnswer: boolean;
  composeMs: number | null;
  keys: number | null;
  deletes: number | null;
  pastes: number | null;
  pastedChars: number | null;
  draftsRated: number;
  firstDraft: number | null;
  lastDraft: number | null;
  tips: string[];
  replyFirstMs: number | null;
  replyDoneMs: number | null;
  replyModel: string | null;
  replyChars: number | null;
  error: string | null;
  veil: 'guess' | 'skip' | null;
  text: string | null;
  reply: string | null;
}

/** One user's sent messages with everything logged about each, in send order. */
export function turnsOf(events: readonly AdminEvent[], who: { participant: string; userId: string; group: Group }, tipAt: number): Turn[] {
  const ordered = chronological(events);
  const score = new Map<string, number>();
  const mode = new Map<string, string>();
  const relabel = new Map<string, string>();
  const compose = new Map<string, Record<string, unknown>>();
  const replyFirst = new Map<string, number | null>();
  const replyDone = new Map<string, Record<string, unknown>>();
  const replyOf = new Map<string, string>(); // reply message id → user message id
  const error = new Map<string, string>();
  const veil = new Map<string, 'guess' | 'skip'>(); // user message id → what happened to its veiled reply
  for (const e of ordered) {
    const p = e.payload;
    const id = str(p.userMessageId);
    if (e.type === 'score' && p.key === 'thinking' && id && pct(p.percent) !== null) score.set(id, p.percent as number);
    else if (e.type === 'analysis_shown' && id && isMode(p.mode)) mode.set(id, p.mode);
    else if (e.type === 'compose' && str(p.messageId)) compose.set(p.messageId as string, p);
    else if (e.type === 'reply_first' && id) {
      replyFirst.set(id, num(p.ms));
      if (str(p.messageId)) replyOf.set(p.messageId as string, id);
    } else if (e.type === 'reply_done' && id) {
      replyDone.set(id, p);
      if (str(p.messageId)) replyOf.set(p.messageId as string, id);
    } else if (e.type === 'turn_error' && id) error.set(id, str(p.error) ?? '?');
  }
  for (const e of ordered) {
    const p = e.payload;
    const target = str(p.messageId);
    if (!target) continue;
    if (e.type === 'relabel' && isMode(p.to)) {
      // A relabel names the message that was labelled: the user's own message.
      relabel.set(target, p.to);
    } else if (e.type === 'reveal' || e.type === 'veil_skip') {
      const user = replyOf.get(target);
      if (user) veil.set(user, e.type === 'reveal' ? 'guess' : 'skip');
    }
  }

  const turns: Turn[] = [];
  const seen = new Set<string>();
  const drafts = new Map<string, AdminEvent[]>(); // per visit: rated drafts since its last send
  const chats = new Map<string, { n: number; turns: number }>();
  for (const e of ordered) {
    const visit = visitOf(e);
    if (e.type === 'draft_rated') {
      drafts.set(visit, [...(drafts.get(visit) ?? []), e]);
      continue;
    }
    if (e.type !== 'turn_sent') continue;
    const p = e.payload;
    const messageId = str(p.messageId);
    const rated = drafts.get(visit) ?? [];
    drafts.set(visit, []);
    if (!messageId || seen.has(messageId)) continue;
    seen.add(messageId);
    const conversationId = str(p.conversationId);
    const chatKey = conversationId ?? '';
    const chat = chats.get(chatKey) ?? { n: chats.size + 1, turns: 0 };
    chat.turns++;
    chats.set(chatKey, chat);
    const scored = score.get(messageId);
    const thinking = scored ?? pct(p.thinking);
    const c = compose.get(messageId);
    const done = replyDone.get(messageId);
    const ratedPct = present(rated.map((d) => pct(d.payload.percent)));
    turns.push({
      ...who,
      tipPeriod: who.group === 'A' ? (ts(e) < tipAt ? 'before' : 'after') : null,
      conversationId,
      chatN: chat.n,
      turnN: chat.turns,
      messageId,
      clientTs: e.clientTs,
      chars: num(p.chars),
      words: num(p.words),
      thinking,
      thinkingFrom: scored !== undefined ? 'score' : thinking !== null ? 'send' : null,
      counted: p.squirrel !== 'unchanged',
      mode: mode.get(messageId) ?? (isMode(p.mode) ? p.mode : null),
      relabelTo: relabel.get(messageId) ?? null,
      squirrel: str(p.squirrel),
      quizAnswer: p.quizAnswer === true,
      composeMs: num(c?.ms),
      keys: num(c?.keys),
      deletes: num(c?.deletes),
      pastes: num(c?.pastes),
      pastedChars: num(c?.pastedChars),
      draftsRated: rated.length,
      firstDraft: ratedPct.length ? ratedPct[0] : null,
      lastDraft: ratedPct.length ? ratedPct[ratedPct.length - 1] : null,
      tips: [...new Set(rated.flatMap((d) => str(d.payload.tip) ?? []))],
      replyFirstMs: replyFirst.get(messageId) ?? null,
      replyDoneMs: num(done?.ms),
      replyModel: str(done?.model),
      replyChars: num(done?.chars),
      error: error.get(messageId) ?? null,
      veil: veil.get(messageId) ?? null,
      text: str(p.text),
      reply: str(done?.text),
    });
  }
  return turns;
}

/* ---------- time ---------- */

/**
 * Active minutes in the app: per visit, the stretches from one event to the next while the tab is
 * visible and the visitor not idle (as the logs page's pane time). Idle starts after 60 s without
 * input, so up to a minute before each idle stretch counts. Debrief visits are left out.
 */
export function activeMs(events: readonly AdminEvent[]): number {
  const visits = new Map<string, AdminEvent[]>();
  for (const e of events) visits.set(visitOf(e), [...(visits.get(visitOf(e)) ?? []), e]);
  let total = 0;
  for (const list of visits.values()) {
    if (list.some((e) => designOf(e) === 'debrief')) continue;
    const ordered = inOrder(list);
    let visible = ordered.find((e) => e.type === 'page_hidden' || e.type === 'page_visible')?.type !== 'page_visible';
    let idle = false;
    let at: number | null = null;
    for (const e of ordered) {
      const t = ts(e);
      if (at !== null && visible && !idle) total += Math.max(0, t - at);
      at = t;
      if (e.type === 'page_hidden' || e.type === 'page_visible') visible = e.type === 'page_visible';
      else if (e.type === 'idle_start' || e.type === 'idle_end') idle = e.type === 'idle_start';
    }
  }
  return total;
}

/* ---------- the debrief ---------- */

export interface DebriefTopic {
  topic: string;
  detail: number | null;
  correctness: number | null;
  questions: number | null;
  early: boolean | null;
  answers: number;
  answerDetail: number | null;
  answerCorrectness: number | null;
  answerChars: number | null;
  answerMs: number | null;
  model: string | null;
  comment: string | null;
}

/** Per topic: the last grade, and the answers' grades and lengths. */
export function debriefOf(events: readonly AdminEvent[]): { topics: DebriefTopic[]; items: Map<number, { value: number; text: string; comment: string | null }>; ms: number | null } {
  const ordered = chronological(events.filter((e) => e.type.startsWith('debrief_')));
  const topics = new Map<string, DebriefTopic & { turns: AdminEvent[]; grades: AdminEvent[] }>();
  const get = (topic: string) => {
    let t = topics.get(topic);
    if (!t) {
      t = { topic, detail: null, correctness: null, questions: null, early: null, answers: 0, answerDetail: null, answerCorrectness: null, answerChars: null, answerMs: null, model: null, comment: null, turns: [], grades: [] };
      topics.set(topic, t);
    }
    return t;
  };
  const items = new Map<number, { value: number; text: string; comment: string | null }>();
  let ms: number | null = null;
  for (const e of ordered) {
    const p = e.payload;
    const topic = str(p.topic);
    if (e.type === 'debrief_turn' && topic) get(topic).turns.push(e);
    else if (e.type === 'debrief_answer_grade' && topic) get(topic).grades.push(e);
    else if (e.type === 'debrief_close' && topic) Object.assign(get(topic), { questions: num(p.questions), early: p.early === true });
    else if (e.type === 'debrief_grade' && topic) Object.assign(get(topic), { detail: num(p.detail), correctness: num(p.correctness), model: str(p.model), comment: str(p.comment) });
    else if (e.type === 'debrief_item' && num(p.item) !== null && num(p.value) !== null) items.set(p.item as number, { value: p.value as number, text: str(p.text) ?? '', comment: str(p.comment) });
    else if (e.type === 'debrief_done') ms = num(p.ms);
  }
  return {
    items,
    ms,
    topics: [...topics.values()].map(({ turns, grades, ...t }) => ({
      ...t,
      answers: turns.length,
      answerDetail: mean(present(grades.map((g) => num(g.payload.detail)))),
      answerCorrectness: mean(present(grades.map((g) => num(g.payload.correctness)))),
      answerChars: mean(present(turns.map((g) => num(g.payload.chars)))),
      answerMs: median(present(turns.map((g) => num(g.payload.ms)))),
    })),
  };
}

/* ---------- participants ---------- */

export interface Participant {
  participant: string;
  userId: string;
  participantId: string | null;
  group: Group;
  /** A: 'A-before-tip', 'A-after-tip' or 'A-both'; else the group. */
  groupDetail: string;
  condition: string | null;
  first: string;
  last: string;
  measures: Record<string, number | null>;
  turns: Turn[];
  debrief: ReturnType<typeof debriefOf>;
}

/** The per-participant measures, in column order, with what each one is. */
export const MEASURES: [name: string, what: string][] = [
  ['visits', 'app visits (page loads) in the window, debrief visits not counted'],
  ['active_min', 'minutes visible and not idle in the app (see activeMs)'],
  ['chats', 'chats with at least one sent message'],
  ['turns', 'sent messages'],
  ['turns_scored', 'sent messages with a thinking percent that count (squirrel ideas sent unchanged do not)'],
  ['mean_thinking', 'PRIMARY. mean thinking percent over the counted scored messages (the judge, 0..100)'],
  ['median_thinking', 'median of the same'],
  ['share_own', 'share of messages with a label judged own (of those with a label)'],
  ['share_together', 'share judged together'],
  ['share_ai', 'share judged ai (delegated)'],
  ['relabels', 'labels the participant changed by hand'],
  ['mean_words', 'mean words per sent message'],
  ['revision', 'deletes ÷ key presses over all composed messages'],
  ['pasted_share', 'pasted characters ÷ characters over all composed messages'],
  ['compose_s_median', 'median seconds from first key to send'],
  ['drafts_abandoned', 'drafts emptied by hand'],
  ['drafts_rated', 'live draft ratings (prototype A only)'],
  ['draft_rework', 'mean of (last − first) draft rating over messages with 2+ rated drafts (A only)'],
  ['tips_seen', 'messages whose rated drafts showed a tip (A only, from 13 Dec 12:00 UTC)'],
  ['squirrel_shown', 'squirrel idea sets shown'],
  ['squirrel_clicked', 'squirrel ideas put into the prompt'],
  ['squirrel_sent_unchanged', 'squirrel ideas sent as they were'],
  ['squirrel_sent_edited', 'squirrel ideas sent after editing'],
  ['quiz_shown', 'quiz questions shown'],
  ['quiz_answered', 'quiz questions graded'],
  ['veil_guesses', 'veiled replies revealed after a guess'],
  ['veil_skips', 'veiled replies revealed without a guess'],
  ['view_changes', 'tree/outline switches'],
  ['pane_actions', 'actions in the knowledge pane'],
  ['pane_actions_per_min', 'pane actions per active minute'],
  ['radial_opens', 'radial menu opened'],
  ['radial_cancel_rate', 'radial cancels ÷ opens'],
  ['radial_choice_ms_median', 'median ms to choose in the radial menu'],
  ['reply_first_ms_median', 'median ms from send to the first text of the reply'],
  ['turn_errors', 'failed replies'],
  ['client_errors', 'uncaught errors in the page'],
  ['events_dropped', 'events lost when the browser queue overflowed (report if > 0)'],
  ['tokens_in', 'model input tokens (usage table, days in the window)'],
  ['tokens_out', 'model output tokens'],
  ['debrief_topics', 'debrief topics with a grade'],
  ['debrief_detail', 'mean debrief detail grade (1–5, the chat model) over topics'],
  ['debrief_correctness', 'mean debrief correctness grade (1–5) over topics'],
  ['debrief_answers', 'answers given in the debrief'],
  ['debrief_min', 'minutes the debrief took'],
];

function groupOf(events: readonly AdminEvent[], condition: string | null): Group {
  const named = new Set(events.map(prototypeOf).filter((p) => p !== 'unknown'));
  if (named.size > 1) return 'mixed';
  const p = named.size ? [...named][0] : condition;
  return p === 'live' || p === 'nolive' ? GROUP_OF[p] : 'unknown';
}

function measuresOf(events: readonly AdminEvent[], turns: readonly Turn[], usage: readonly UsageRow[], debrief: ReturnType<typeof debriefOf>): Record<string, number | null> {
  const counted = present(turns.filter((t) => t.counted).map((t) => t.thinking));
  const labelled = turns.filter((t) => t.mode !== null);
  const share = (m: string) => ratio(labelled.filter((t) => t.mode === m).length, labelled.length);
  const composed = turns.filter((t) => t.keys !== null);
  const sum = (xs: readonly (number | null)[]) => present(xs).reduce((a, b) => a + b, 0);
  const reworked = turns.filter((t) => t.draftsRated >= 2 && t.firstDraft !== null && t.lastDraft !== null);
  const appVisits = new Set(events.filter((e) => designOf(e) !== 'debrief').map(visitOf));
  const active = activeMs(events);
  const radialOpens = count(events, 'radial_open');
  const radialNav = events.filter((e) => e.type === 'nav' && (e.payload.via === 'radial' || e.payload.via === 'radial_flick'));
  const paneActions = count(events, 'pane_action');
  const graded = debrief.topics.filter((t) => t.detail !== null);
  const composeMs = median(present(turns.map((t) => t.composeMs)));
  return {
    visits: appVisits.size,
    active_min: active / 60_000,
    chats: new Set(turns.map((t) => t.conversationId)).size,
    turns: turns.length,
    turns_scored: counted.length,
    mean_thinking: mean(counted),
    median_thinking: median(counted),
    share_own: share('own'),
    share_together: share('together'),
    share_ai: share('ai'),
    relabels: count(events, 'relabel'),
    mean_words: mean(present(turns.map((t) => t.words))),
    revision: ratio(sum(composed.map((t) => t.deletes)), sum(composed.map((t) => t.keys))),
    pasted_share: ratio(sum(composed.map((t) => t.pastedChars)), sum(composed.map((t) => t.chars))),
    compose_s_median: composeMs === null ? null : composeMs / 1000,
    drafts_abandoned: count(events, 'draft_abandoned'),
    drafts_rated: count(events, 'draft_rated'),
    draft_rework: mean(reworked.map((t) => t.lastDraft! - t.firstDraft!)),
    tips_seen: turns.filter((t) => t.tips.length > 0).length,
    squirrel_shown: count(events, 'suggest_shown'),
    squirrel_clicked: count(events, 'suggest_click'),
    squirrel_sent_unchanged: turns.filter((t) => t.squirrel === 'unchanged').length,
    squirrel_sent_edited: turns.filter((t) => t.squirrel === 'edited').length,
    quiz_shown: count(events, 'quiz_shown'),
    quiz_answered: count(events, 'quiz_answered'),
    veil_guesses: turns.filter((t) => t.veil === 'guess').length,
    veil_skips: turns.filter((t) => t.veil === 'skip').length,
    view_changes: count(events, 'view_change'),
    pane_actions: paneActions,
    pane_actions_per_min: active > 0 ? paneActions / (active / 60_000) : null,
    radial_opens: radialOpens,
    radial_cancel_rate: ratio(count(events, 'radial_cancel'), radialOpens),
    radial_choice_ms_median: median(present(radialNav.map((e) => num(e.payload.ms)))),
    reply_first_ms_median: median(present(turns.map((t) => t.replyFirstMs))),
    turn_errors: turns.filter((t) => t.error !== null).length,
    client_errors: count(events, 'client_error'),
    events_dropped: sum(events.filter((e) => e.type === 'events_dropped').map((e) => num(e.payload.count))),
    tokens_in: usage.length ? sum(usage.map((u) => u.inputTokens)) : null,
    tokens_out: usage.length ? sum(usage.map((u) => u.outputTokens)) : null,
    debrief_topics: graded.length,
    debrief_detail: mean(present(graded.map((t) => t.detail))),
    debrief_correctness: mean(present(graded.map((t) => t.correctness))),
    debrief_answers: debrief.topics.reduce((n, t) => n + t.answers, 0),
    debrief_min: debrief.ms === null ? null : debrief.ms / 60_000,
  };
}

/* ---------- the whole report ---------- */

export interface Dropped {
  userId: string;
  participantId: string | null;
  reason: 'no participant id' | 'excluded' | 'mixed prototypes' | 'unknown prototype';
  events: number;
}

export interface Report {
  files: ZipFile[];
  participants: Participant[];
  dropped: Dropped[];
  /** The primary comparison (mean_thinking, A vs. B), for the page. */
  primary: Comparison;
  window: { from: string | null; to: string | null };
}

/** Comparisons in groups.csv: the label, which A participants, and B. */
const COMPARISONS: [label: string, a: (p: Participant) => boolean][] = [
  ['A vs B', (p) => p.group === 'A'],
  ['A before tip vs B', (p) => p.groupDetail === 'A-before-tip'],
  ['A after tip vs B', (p) => p.groupDetail === 'A-after-tip'],
];
/** The measures compared between the groups; the first is the primary one, the rest exploratory. */
const COMPARED = ['mean_thinking', 'share_ai', 'share_own', 'share_together', 'turns', 'mean_words', 'revision', 'pasted_share', 'active_min', 'squirrel_clicked', 'pane_actions_per_min', 'radial_cancel_rate', 'debrief_detail', 'debrief_correctness'];

export function buildReport(events: readonly AdminEvent[], users: readonly UserRow[], usage: readonly UsageRow[], o: ReportOptions, now = new Date(), raw?: { events: string; users: string; usage: string }): Report {
  const from = o.from ? dayStart(o.from) : -Infinity;
  const to = o.to ? dayStart(o.to, true) : Infinity;
  const tipAt = Date.parse(o.tipAt);
  const exclude = new Set(o.exclude.map((x) => x.trim().toLowerCase()).filter(Boolean));
  const userById = new Map(users.map((u) => [u.id, u]));

  const byUser = new Map<string, AdminEvent[]>();
  for (const e of events) {
    const t = ts(e);
    if (t < from || t >= to) continue;
    byUser.set(e.userId, [...(byUser.get(e.userId) ?? []), e]);
  }

  const participants: Participant[] = [];
  const dropped: Dropped[] = [];
  const fromDay = o.from ?? '';
  const toDay = o.to ?? '9999-12-31';
  for (const [userId, list] of byUser) {
    const user = userById.get(userId);
    const participantId = user?.participantId ?? null;
    const drop = (reason: Dropped['reason']) => dropped.push({ userId, participantId, reason, events: list.length });
    if (o.onlyParticipants && !participantId) {
      drop('no participant id');
      continue;
    }
    if (participantId && exclude.has(participantId.toLowerCase())) {
      drop('excluded');
      continue;
    }
    const group = groupOf(list, user?.condition ?? null);
    if (group === 'mixed' || group === 'unknown') {
      drop(group === 'mixed' ? 'mixed prototypes' : 'unknown prototype');
      continue;
    }
    const participant = participantId ?? `user-${userId.slice(0, 8)}`;
    const turns = turnsOf(list, { participant, userId, group }, tipAt);
    const debrief = debriefOf(list);
    const periods = new Set(turns.map((t) => t.tipPeriod));
    const groupDetail = group === 'B' ? 'B' : periods.has('before') && periods.has('after') ? 'A-both' : periods.has('after') ? 'A-after-tip' : 'A-before-tip';
    const times = list.map(ts);
    const myUsage = usage.filter((u) => u.userId === userId && u.day >= fromDay && u.day <= toDay);
    participants.push({
      participant,
      userId,
      participantId,
      group,
      groupDetail,
      condition: user?.condition ?? null,
      first: new Date(Math.min(...times)).toISOString(),
      last: new Date(Math.max(...times)).toISOString(),
      measures: measuresOf(list, turns, myUsage, debrief),
      turns,
      debrief,
    });
  }
  participants.sort((a, b) => a.group.localeCompare(b.group) || a.participant.localeCompare(b.participant, undefined, { numeric: true }));

  /* turns.csv */
  const turnHeader = [
    'participant', 'group', 'tip_period', 'chat', 'turn', 'conversation_id', 'message_id', 'client_ts', 'chars', 'words', 'thinking', 'thinking_from', 'counted', 'mode', 'relabel_to', 'squirrel', 'quiz_answer',
    'compose_ms', 'keys', 'deletes', 'pastes', 'pasted_chars', 'drafts_rated', 'first_draft', 'last_draft', 'tips', 'reply_first_ms', 'reply_done_ms', 'reply_model', 'reply_chars', 'error', 'veil',
    ...(o.includeTexts ? ['text', 'reply'] : []),
  ];
  const turnRows = participants.flatMap((p) =>
    p.turns.map((t): Cell[] => [
      t.participant, t.group, t.tipPeriod, t.chatN, t.turnN, t.conversationId, t.messageId, t.clientTs, t.chars, t.words, t.thinking, t.thinkingFrom, t.counted ? 1 : 0, t.mode, t.relabelTo, t.squirrel, t.quizAnswer ? 1 : 0,
      t.composeMs, t.keys, t.deletes, t.pastes, t.pastedChars, t.draftsRated, t.firstDraft, t.lastDraft, t.tips.join(' ') || null, t.replyFirstMs, t.replyDoneMs, t.replyModel, t.replyChars, t.error, t.veil,
      ...(o.includeTexts ? [t.text, t.reply] : []),
    ]),
  );

  /* participants.csv: the measures, then the debrief's rating items as item_<n>. */
  const itemNumbers = [...new Set(participants.flatMap((p) => [...p.debrief.items.keys()]))].sort((a, b) => a - b);
  const participantHeader = ['participant', 'user_id', 'group', 'group_detail', 'condition', 'first', 'last', ...MEASURES.map(([m]) => m), ...itemNumbers.map((n) => `item_${n}`)];
  const participantRows = participants.map((p): Cell[] => [
    p.participant, p.userId, p.group, p.groupDetail, p.condition, p.first, p.last,
    ...MEASURES.map(([m]) => p.measures[m]),
    ...itemNumbers.map((n) => p.debrief.items.get(n)?.value ?? null),
  ]);

  /* debrief.csv and debrief_items.csv */
  const debriefRows = participants.flatMap((p) =>
    p.debrief.topics.map((t): Cell[] => [p.participant, p.group, p.groupDetail, t.topic, t.detail, t.correctness, t.questions, t.early === null ? null : t.early ? 1 : 0, t.answers, t.answerDetail, t.answerCorrectness, t.answerChars, t.answerMs, t.model, ...(o.includeTexts ? [t.comment] : [])]),
  );
  const itemTexts = new Map<number, string>();
  for (const p of participants) for (const [n, it] of p.debrief.items) if (!itemTexts.has(n)) itemTexts.set(n, it.text);
  const itemRows = participants.flatMap((p) => [...p.debrief.items].sort(([a], [b]) => a - b).map(([n, it]): Cell[] => [p.participant, p.group, p.groupDetail, n, it.value, ...(o.includeTexts ? [it.comment] : [])]));

  /* groups.csv: descriptives per group, then the comparisons. */
  const groups = ['A', 'A-before-tip', 'A-after-tip', 'A-both', 'B'];
  const members = (g: string) => participants.filter((p) => (g === 'A' ? p.group === 'A' : p.groupDetail === g));
  const descRows: Cell[][] = [];
  for (const m of ['mean_thinking', ...COMPARED.slice(1), ...MEASURES.map(([x]) => x).filter((x) => !COMPARED.includes(x))]) {
    for (const g of groups) {
      const xs = present(members(g).map((p) => p.measures[m]));
      if (!members(g).length) continue;
      descRows.push([m, g, xs.length, mean(xs), sd(xs), median(xs), xs.length ? Math.min(...xs) : null, xs.length ? Math.max(...xs) : null]);
    }
  }
  const B = participants.filter((p) => p.group === 'B');
  const compareRows: Cell[][] = [];
  let primary: Comparison | null = null;
  for (const [label, isA] of COMPARISONS) {
    const A = participants.filter(isA);
    for (const m of COMPARED) {
      const c = compare(present(A.map((p) => p.measures[m])), present(B.map((p) => p.measures[m])));
      if (label === 'A vs B' && m === 'mean_thinking') primary = c;
      compareRows.push([label, m, m === 'mean_thinking' && label === 'A vs B' ? 'primary' : 'exploratory', c.nA, c.nB, c.meanA, c.meanB, c.diff, c.diffLow, c.diffHigh, c.u, pValue(c.pU), c.r, pValue(c.pPerm), c.method]);
    }
  }

  /* The DTW files, as the page makes them, over the same participants. */
  const kept = new Set(participants.map((p) => p.userId));
  const keptEvents = [...byUser].flatMap(([u, list]) => (kept.has(u) ? list : []));
  const people: People = new Map(participants.map((p) => [p.userId, { participantId: p.participantId, username: null }]));
  const dtw = analyse(chatsFrom(keptEvents).chats, o.dtwMinMessages);

  const files: ZipFile[] = [
    { name: 'README.txt', text: readme(o, participants, dropped, primary!, now, { turns: turnRows.length, items: itemTexts }) },
    { name: 'participants.csv', text: csv(participantHeader, participantRows) },
    { name: 'turns.csv', text: csv(turnHeader, turnRows) },
    { name: 'groups.csv', text: csv(['measure', 'group', 'n', 'mean', 'sd', 'median', 'min', 'max'], descRows) },
    {
      name: 'comparisons.csv',
      text: csv(['comparison', 'measure', 'role', 'n_a', 'n_b', 'mean_a', 'mean_b', 'diff', 'diff_ci_low', 'diff_ci_high', 'u', 'p_u', 'rank_biserial_r', 'p_perm', 'method'], compareRows),
    },
    { name: 'debrief.csv', text: csv(['participant', 'group', 'group_detail', 'topic', 'detail', 'correctness', 'questions', 'early', 'answers', 'answer_detail_mean', 'answer_correctness_mean', 'answer_chars_mean', 'answer_ms_median', 'model', ...(o.includeTexts ? ['comment'] : [])], debriefRows) },
    { name: 'debrief_items.csv', text: csv(['participant', 'group', 'group_detail', 'item', 'value', ...(o.includeTexts ? ['comment'] : [])], itemRows) },
    { name: 'dtw-chats.csv', text: metricsCsv(dtw, people) },
    { name: 'dtw-distances.csv', text: matrixCsv(dtw) },
    { name: 'dropped.csv', text: csv(['user_id', 'participant_id', 'reason', 'events_in_window'], dropped.map((d) => [d.userId, d.participantId, d.reason, d.events])) },
  ];
  if (o.includeTexts && raw) files.push({ name: 'raw/events.csv', text: raw.events }, { name: 'raw/users.csv', text: raw.users }, { name: 'raw/usage.csv', text: raw.usage });
  return { files, participants, dropped, primary: primary!, window: { from: o.from, to: o.to } };
}

/* ---------- README ---------- */

const f = (v: number | null, digits = 1) => (v === null ? '—' : v.toFixed(digits));
const p3 = (v: number | null) => (v === null ? '—' : v < 0.001 ? '< .001' : v.toFixed(3));

function readme(o: ReportOptions, ps: readonly Participant[], dropped: readonly Dropped[], primary: Comparison, now: Date, extra: { turns: number; items: Map<number, string> }): string {
  const n = (g: string) => ps.filter((p) => (g === 'A' ? p.group === 'A' : p.groupDetail === g)).length;
  const reasons = [...new Set(dropped.map((d) => d.reason))].map((r) => `${r}: ${dropped.filter((d) => d.reason === r).length}`).join(', ') || 'none';
  const dropTotal = ps.reduce((s, p) => s + (p.measures.events_dropped ?? 0), 0);
  const lines = [
    'ARBOR STUDY EXPORT (HCI 2026, group 19)',
    '',
    `made:          ${now.toISOString()} from the logs page (frontend/src/logs/report.ts)`,
    `window:        ${o.from ?? 'first event'} … ${o.to ?? 'now'} (days in the exporting browser's time zone, by client time)`,
    `participants:  ${ps.length} — A ${n('A')} (before tip ${n('A-before-tip')}, after tip ${n('A-after-tip')}, both ${n('A-both')}), B ${n('B')}`,
    `sent messages: ${extra.turns}`,
    `left out:      ${dropped.length} users (${reasons}); see dropped.csv`,
    `only users with a participant id: ${o.onlyParticipants ? 'yes' : 'no'}; excluded ids: ${o.exclude.length ? o.exclude.join(', ') : 'none'}`,
    `tip went live: ${o.tipAt} (A's turns before it saw no tip)`,
    `texts:         ${o.includeTexts ? 'INCLUDED — private: participants’ own words. Never share, upload or commit this zip.' : 'none (numbers, labels and ids only)'}`,
    `events lost in browsers (events_dropped): ${dropTotal}`,
    '',
    'PRIMARY RESULT (mean thinking percent per participant, A vs B)',
    `  A: n=${primary.nA}, mean ${f(primary.meanA)}   B: n=${primary.nB}, mean ${f(primary.meanB)}`,
    `  difference A−B ${f(primary.diff)} pp, 95% bootstrap CI [${f(primary.diffLow)}, ${f(primary.diffHigh)}]`,
    `  Mann-Whitney U ${f(primary.u, 1)}, p ${p3(primary.pU)}, rank-biserial r ${f(primary.r, 2)}; permutation p (means) ${p3(primary.pPerm)} (${primary.method ?? 'too few to test'})`,
    '  Descriptive check, not a substitute for the analysis: re-run the primary test in a stats package.',
    '',
    'FILES',
    '  participants.csv   one row per participant: group, the measures below, debrief items (item_<n>, 1–5)',
    '  turns.csv          one row per sent message, everything logged about it',
    '  groups.csv         per measure and group: n, mean, sd, median, min, max',
    '  comparisons.csv    A vs B (and A before / after the tip vs B) per measure: means, difference with',
    '                     95% bootstrap CI, Mann-Whitney U and its p, rank-biserial r, permutation p',
    '  debrief.csv        one row per participant and debrief topic: grades (1–5) and the answers',
    '  debrief_items.csv  one row per participant and rating item',
    '  dtw-chats.csv, dtw-distances.csv   the self-thinking (DTW) files of the logs page, same participants',
    `                     (chats with at least ${o.dtwMinMessages} scored messages)`,
    '  dropped.csv        users with events in the window who are not in the analysis, and why',
    ...(o.includeTexts ? ['  raw/               the backend’s whole events, users and usage tables as exported (all users, all time)'] : []),
    '',
    'GROUPS',
    '  A = prototype "live" (live feedback while writing), B = "nolive". Taken from each event’s',
    '  payload.prototype (older events: the user’s condition). A user whose events name both is left out.',
    '  A-before-tip / A-after-tip: all of the participant’s messages were sent before / after the tip went',
    '  live; A-both: some of each. "A vs B" uses every A participant.',
    '',
    'MEASURES (participants.csv)',
    ...MEASURES.map(([m, what]) => `  ${m.padEnd(26)} ${what}`),
    '',
    'TURNS (turns.csv)',
    '  thinking       the judge’s percent: the latest successful score event (key thinking), else the rating at send',
    '  thinking_from  score | send',
    '  counted        0 for a squirrel idea sent unchanged: in no thinking mean (as in the DTW view)',
    '  mode           the label after the analysis (own / together / ai), else the label at send',
    '  relabel_to     the label the participant set by hand, if any',
    '  first_draft, last_draft   the first and last live rating of the draft (A only). Drafts are tied to a',
    '                 message by order: rated drafts in the same visit since the previous send',
    '  tips           tip ids shown with the rated drafts',
    '  veil           guess | skip: the reply was veiled and revealed with or without a guess',
    '',
    'CAVEATS FOR THE REPORT',
    '  - No task markers are in the live log: the task cannot be told from free exploring; times are whole visits.',
    '  - The thinking percent is our own judge (a model); its labels were checked against a draft label set.',
    '  - A changed mid-study: the linter tip went live at the time above. Report A before/after or name it.',
    '  - Before 13 Dec every task ran on Sonnet 5; reply_model in turns.csv names the model per reply.',
    '  - Small n: report effect sizes with their intervals; everything but the primary result is exploratory.',
    '  - Texts are cut at 8,000 characters in the log (chars keeps the real length).',
    ...(extra.items.size ? ['', 'DEBRIEF ITEMS', ...[...extra.items].sort(([a], [b]) => a - b).map(([k, text]) => `  item_${k}: ${text}`)] : []),
    '',
  ];
  return lines.join('\n');
}
