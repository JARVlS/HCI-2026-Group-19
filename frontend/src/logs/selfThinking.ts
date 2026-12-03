import { dba, dtw } from './dtw';
import type { AdminEvent, AdminVisit } from './visit';

/**
 * The self-thinking analysis of the logs page, as pure functions: the events of the log → one
 * series per chat (the thinking percent of each sent message, in send order) → per-chat numbers,
 * a DTW barycenter per prototype, the pairwise DTW matrix and the CSV files.
 * Only the fast judge's thinking score counts: a relabel is self-report and changes nothing here,
 * and the scores of guesses and answers ('guess', 'correct') are about something else.
 * A squirrel idea sent as it was (`turn_sent.squirrel` 'unchanged') is not the student's thinking:
 * it is in no series, and counted.
 */

/** The event types the analysis loads. */
export const DTW_TYPES = ['turn_sent', 'score'] as const;

export type Prototype = 'live' | 'nolive' | 'unknown';
export const PROTOTYPES = ['live', 'nolive', 'unknown'] as const satisfies readonly Prototype[];
/** The two compared; 'unknown' chats are listed but have no mean curve. */
export const COMPARED = ['live', 'nolive'] as const;
export type Compared = (typeof COMPARED)[number];

export const PROTOTYPE_NAME: Record<Prototype, string> = { live: 'A · live feedback', nolive: 'B · no live feedback', unknown: 'unknown prototype' };
const LETTER: Record<Prototype, string> = { live: 'A', nolive: 'B', unknown: 'U' };

export interface Chat {
  key: string;
  /** Short name used in the list, the matrix and the CSV: A1, B3, U1. Stays when the filter changes. */
  label: string;
  userId: string;
  conversationId: string;
  prototype: Prototype;
  /** Its events name both prototypes (then it counts as unknown). */
  mixed: boolean;
  /** Sent messages. */
  sent: number;
  /** Thinking percent (0..100) of the scored messages, in send order. */
  values: number[];
  /** Sent messages without any thinking score: left out of `values`. */
  gaps: number;
  /** Squirrel ideas sent unchanged: left out of `values`, whatever their score (not in `gaps`). */
  squirrel: number;
}

const text = (v: unknown) => (typeof v === 'string' && v ? v : null);
const percent = (v: unknown) => (typeof v === 'number' && v >= 0 && v <= 100 ? v : null);
const isCompared = (v: unknown): v is Compared => v === 'live' || v === 'nolive';

/** The event's `payload.prototype`; older events: its `condition` when that is one of the two. */
export function prototypeOf(e: Pick<AdminEvent, 'payload' | 'condition'>): Prototype {
  const p = e.payload.prototype ?? e.condition;
  return isCompared(p) ? p : 'unknown';
}

const seqOf = (e: AdminEvent) => (typeof e.payload.seq === 'number' ? e.payload.seq : 0);
const byTime = (a: AdminEvent, b: AdminEvent) => a.clientTs.localeCompare(b.clientTs) || seqOf(a) - seqOf(b) || a.id.localeCompare(b.id);

export interface Extracted {
  chats: Chat[];
  /** Sent messages whose event names no chat or no message: not in any series. */
  unplaced: number;
}

/**
 * One chat per (userId, conversationId) with a `turn_sent`. A message's value is its latest
 * successful `score` event with key 'thinking', else `turn_sent.thinking`, else it is a gap.
 */
export function chatsFrom(events: readonly AdminEvent[]): Extracted {
  const ordered = [...events].sort(byTime);
  const scores = new Map<string, { value: number; prototype: Prototype }>();
  for (const e of ordered) {
    if (e.type !== 'score' || e.payload.key !== 'thinking') continue;
    const message = text(e.payload.userMessageId);
    const value = percent(e.payload.percent);
    // A failed score (percent null) never overwrites a number; a later number replaces an earlier one.
    if (message && value !== null) scores.set(JSON.stringify([e.userId, message]), { value, prototype: prototypeOf(e) });
  }

  const chats = new Map<string, Chat & { seen: Set<string>; named: Set<Compared> }>();
  let unplaced = 0;
  for (const e of ordered) {
    if (e.type !== 'turn_sent') continue;
    const conversationId = text(e.payload.conversationId);
    const message = text(e.payload.messageId);
    if (!conversationId || !message) {
      unplaced++;
      continue;
    }
    const key = JSON.stringify([e.userId, conversationId]);
    let chat = chats.get(key);
    if (!chat) {
      chat = { key, label: '', userId: e.userId, conversationId, prototype: 'unknown', mixed: false, sent: 0, values: [], gaps: 0, squirrel: 0, seen: new Set(), named: new Set() };
      chats.set(key, chat);
    }
    if (chat.seen.has(message)) continue;
    chat.seen.add(message);
    chat.sent++;
    const score = scores.get(JSON.stringify([e.userId, message]));
    const value = score?.value ?? percent(e.payload.thinking);
    if (e.payload.squirrel === 'unchanged') chat.squirrel++;
    else if (value === null) chat.gaps++;
    else chat.values.push(value);
    for (const p of [prototypeOf(e), score?.prototype]) if (isCompared(p)) chat.named.add(p);
  }

  // In the order the chats began (the map's order), numbered within their prototype.
  const numbered: Record<Prototype, number> = { live: 0, nolive: 0, unknown: 0 };
  return {
    unplaced,
    chats: [...chats.values()].map(({ seen: _seen, named, ...chat }) => {
      const prototype: Prototype = named.size === 1 ? [...named][0] : 'unknown';
      return { ...chat, prototype, mixed: named.size > 1, label: `${LETTER[prototype]}${++numbered[prototype]}` };
    }),
  };
}

export const mean = (values: readonly number[]) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : null);

/** Mean of the second half minus mean of the first (an odd middle message is in neither); null under 2 values. */
export function trend(values: readonly number[]): number | null {
  const half = Math.floor(values.length / 2);
  return half ? mean(values.slice(-half))! - mean(values.slice(0, half))! : null;
}

export interface Row {
  chat: Chat;
  mean: number;
  trend: number | null;
  /** Normalised DTW distance to each prototype's barycenter; null when that group has no chat. */
  to: Record<Compared, number | null>;
}

export interface Group {
  prototype: Compared;
  chats: number;
  users: number;
  /** Mean of the chats' means (each chat counts once). */
  mean: number | null;
  /** Mean of the chats' trends, over the chats that have one. */
  trend: number | null;
  barycenter: number[] | null;
}

export interface Pairs {
  mean: number | null;
  pairs: number;
}

export interface Analysis {
  /** The chats with enough scored messages, grouped: A, then B, then unknown. */
  rows: Row[];
  /** How many chats the filter left out. */
  hidden: number;
  groups: Record<Compared, Group>;
  /** Normalised DTW between rows i and j. */
  matrix: number[][];
  /** Means over the distinct pairs of chats. */
  within: Record<Compared, Pairs>;
  between: Pairs;
}

export function analyse(chats: readonly Chat[], minMessages: number): Analysis {
  const min = Math.max(1, minMessages);
  const shown = PROTOTYPES.flatMap((p) => chats.filter((c) => c.prototype === p && c.values.length >= min));
  const present = (xs: (number | null)[]) => xs.filter((x): x is number => x !== null);
  const group = (prototype: Compared): Group => {
    const own = shown.filter((c) => c.prototype === prototype);
    return {
      prototype,
      chats: own.length,
      users: new Set(own.map((c) => c.userId)).size,
      mean: mean(present(own.map((c) => mean(c.values)))),
      trend: mean(present(own.map((c) => trend(c.values)))),
      barycenter: dba(own.map((c) => c.values)),
    };
  };
  const groups = { live: group('live'), nolive: group('nolive') };
  const distanceTo = (values: number[], center: number[] | null) => (center ? dtw(values, center)!.normalized : null);
  const rows = shown.map((chat) => ({
    chat,
    mean: mean(chat.values)!,
    trend: trend(chat.values),
    to: { live: distanceTo(chat.values, groups.live.barycenter), nolive: distanceTo(chat.values, groups.nolive.barycenter) },
  }));

  const matrix = shown.map(() => shown.map(() => 0));
  const sums = { live: [] as number[], nolive: [] as number[], between: [] as number[] };
  for (let i = 0; i < shown.length; i++)
    for (let j = i + 1; j < shown.length; j++) {
      const d = dtw(shown[i].values, shown[j].values)!.normalized;
      matrix[i][j] = matrix[j][i] = d;
      const [a, b] = [shown[i].prototype, shown[j].prototype];
      if (a === 'unknown' || b === 'unknown') continue;
      sums[a === b ? a : 'between'].push(d);
    }
  const pairs = (xs: number[]): Pairs => ({ mean: mean(xs), pairs: xs.length });
  return {
    rows,
    hidden: chats.length - shown.length,
    groups,
    matrix,
    within: { live: pairs(sums.live), nolive: pairs(sums.nolive) },
    between: pairs(sums.between),
  };
}

/** Who a user id is: the participant id and username of their visits (events carry neither). */
export type People = Map<string, { participantId: string | null; username: string | null }>;

export function peopleFrom(visits: readonly AdminVisit[]): People {
  const people: People = new Map();
  for (const v of visits) {
    const known = people.get(v.userId);
    people.set(v.userId, { participantId: known?.participantId ?? v.participantId, username: known?.username ?? v.username });
  }
  return people;
}

/** The participant id, else the username, else the start of the user id. */
export function personName(people: People, userId: string): string {
  const p = people.get(userId);
  return p?.participantId ?? p?.username ?? userId.slice(0, 8);
}

/**
 * One CSV cell. Participant ids come from the url, so a text that a spreadsheet would read as a
 * formula gets a leading apostrophe. Numbers keep at most 3 decimals.
 */
export function csvCell(v: string | number | null): string {
  if (v === null) return '';
  if (typeof v === 'number') return String(Math.round(v * 1000) / 1000);
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[",\n\r]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

const csv = (rows: (string | number | null)[][]) => rows.map((r) => r.map(csvCell).join(',') + '\n').join('');

/** One line per shown chat. No usernames and no texts: exports are for the analysis. */
export function metricsCsv(a: Analysis, people: People): string {
  return csv([
    ['chat', 'prototype', 'mixed_prototypes', 'user_id', 'participant_id', 'conversation_id', 'messages_sent', 'messages_scored', 'gaps', 'squirrel_left_out', 'mean_thinking', 'trend', 'dtw_to_live', 'dtw_to_nolive', 'series'],
    ...a.rows.map(({ chat, mean, trend, to }) => [
      chat.label,
      chat.prototype,
      chat.mixed ? 1 : 0,
      chat.userId,
      people.get(chat.userId)?.participantId ?? null,
      chat.conversationId,
      chat.sent,
      chat.values.length,
      chat.gaps,
      chat.squirrel,
      mean,
      trend,
      to.live,
      to.nolive,
      chat.values.join(' '),
    ]),
  ]);
}

/** The square matrix of normalised DTW distances, rows and columns named as in the list. */
export function matrixCsv(a: Analysis): string {
  return csv([['chat', 'prototype', ...a.rows.map((r) => r.chat.label)], ...a.rows.map((r, i) => [r.chat.label, r.chat.prototype, ...a.matrix[i]])]);
}
