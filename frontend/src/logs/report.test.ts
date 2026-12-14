import { describe, expect, it } from 'vitest';
import { csvRecords, parseCsv } from './csvParse';
import { activeMs, buildReport, chronological, debriefOf, eventsFromCsv, STUDY_DEFAULTS, turnsOf, usersFromCsv, type ReportOptions, type UserRow } from './report';
import { compare, median, sd, uOf } from './stats';
import type { AdminEvent } from './visit';
import { crc32, zip } from './zip';

let n = 0;
/** An event at `sec` seconds after 10 Dec 2026 10:00 UTC (in the study window). */
function ev(type: string, payload: Record<string, unknown>, more: Partial<AdminEvent> & { sec?: number } = {}): AdminEvent {
  const { sec, ...rest } = more;
  const id = `e${String(++n).padStart(5, '0')}`;
  const at = new Date(Date.UTC(2026, 11, 10, 10, 0, 0) + (sec ?? n) * 1000).toISOString();
  return { id, userId: 'u1', condition: null, type, payload: { visit: 'v1', design: 'ascii', prototype: 'live', ...payload }, clientTs: at, serverTs: at, ...rest };
}

describe('csv', () => {
  it('reads quoted cells with commas, quotes, line breaks, CRLF and a BOM', () => {
    expect(parseCsv('﻿a,b\r\n"x, y","say ""hi""\nthere"\r\n1,\r\n')).toEqual([
      ['a', 'b'],
      ['x, y', 'say "hi"\nthere'],
      ['1', ''],
    ]);
    expect(csvRecords('id,payload_json\n1,"{""a"":1}"\n')).toEqual([{ id: '1', payload_json: '{"a":1}' }]);
  });

  it('turns the events export into AdminEvents; a broken payload is kept as _raw', () => {
    const text = 'id,user_id,condition,type,payload_json,client_ts,server_ts\n' + 'e1,u1,live,turn_sent,"{""messageId"":""m1""}",2026-12-10T10:00:00Z,2026-12-10T10:00:01Z\n' + 'e2,u1,,x,not json,2026-12-10T10:00:00Z,2026-12-10T10:00:01Z\n';
    const [a, b] = eventsFromCsv(text);
    expect(a).toEqual({ id: 'e1', userId: 'u1', condition: 'live', type: 'turn_sent', payload: { messageId: 'm1' }, clientTs: '2026-12-10T10:00:00Z', serverTs: '2026-12-10T10:00:01Z' });
    expect(b.payload).toEqual({ _raw: 'not json' });
    expect(b.condition).toBeNull();
  });
});

describe('zip', () => {
  it('crc32 matches the standard check value', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
  });

  it('writes local headers, a central directory and the end record, with the texts stored as they are', () => {
    const bytes = zip([
      { name: 'a.txt', text: 'hello' },
      { name: 'dir/ü.csv', text: 'x,y\n' },
    ]);
    const view = new DataView(bytes.buffer);
    expect(view.getUint32(0, true)).toBe(0x04034b50);
    const end = bytes.length - 22;
    expect(view.getUint32(end, true)).toBe(0x06054b50);
    expect(view.getUint16(end + 10, true)).toBe(2);
    const centralAt = view.getUint32(end + 16, true);
    expect(view.getUint32(centralAt, true)).toBe(0x02014b50);
    expect(new TextDecoder().decode(bytes.slice(30 + 5, 30 + 5 + 5))).toBe('hello');
    expect(new TextDecoder().decode(bytes)).toContain('dir/ü.csv');
  });
});

describe('stats', () => {
  it('describes', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 2, 3])).toBe(2.5);
    expect(sd([2, 4, 4, 4, 5, 5, 7, 9])).toBeCloseTo(2.138, 3);
    expect(sd([1])).toBeNull();
  });

  it('counts U with ties as halves', () => {
    expect(uOf([3, 4], [1, 3])).toBe(3.5);
  });

  it('gives the exact two-sided p of a complete separation', () => {
    // 4 vs 4, all A above all B: 2 of the 70 splits are as extreme → p = 2/70.
    const c = compare([10, 11, 12, 13], [1, 2, 3, 4]);
    expect(c.method).toBe('exact');
    expect(c.u).toBe(16);
    expect(c.r).toBe(1);
    expect(c.pU).toBeCloseTo(2 / 70, 10);
    expect(c.pPerm).toBeCloseTo(2 / 70, 10);
    expect(c.diff).toBe(9);
    expect(c.diffLow!).toBeLessThanOrEqual(9);
    expect(c.diffHigh!).toBeGreaterThanOrEqual(9);
  });

  it('gives p = 1 for identical groups and is the same on every run', () => {
    const c = compare([1, 2, 3], [1, 2, 3]);
    expect(c.pU).toBe(1);
    expect(c.r).toBe(0);
    expect(compare([5, 1, 7, 3], [2, 2, 9])).toEqual(compare([5, 1, 7, 3], [2, 2, 9]));
  });

  it('samples splits (seeded) when there are too many to enumerate', () => {
    const a = Array.from({ length: 20 }, (_, i) => i + 5);
    const b = Array.from({ length: 20 }, (_, i) => i);
    const c = compare(a, b);
    expect(c.method).toBe('random');
    expect(c.pU!).toBeGreaterThan(0);
    expect(c.pU!).toBeLessThan(0.2);
  });

  it('does not test with fewer than 2 on a side', () => {
    expect(compare([1], [2, 3])).toMatchObject({ pU: null, method: null, meanA: 1, meanB: 2.5 });
  });
});

describe('ordering', () => {
  it('orders by seq inside a visit and visits by their first event (seq restarts per visit)', () => {
    const a1 = ev('x', { visit: 'va', seq: 1 }, { sec: 10 });
    const a2 = ev('x', { visit: 'va', seq: 2 }, { sec: 9 }); // device clock went back: seq wins
    const b1 = ev('x', { visit: 'vb', seq: 1 }, { sec: 100 });
    expect(chronological([b1, a2, a1]).map((e) => e.id)).toEqual([a1.id, a2.id, b1.id]);
  });
});

describe('turns', () => {
  const who = { participant: 'p1', userId: 'u1', group: 'A' as const };
  const tip = Date.UTC(2026, 11, 13, 12);

  it('joins everything logged about a sent message', () => {
    const events = [
      ev('draft_rated', { percent: 20, seq: 1, tip: null }),
      ev('draft_rated', { percent: 60, seq: 2, tip: 'guess' }),
      ev('turn_sent', { messageId: 'm1', conversationId: 'c1', text: 'why?', chars: 4, words: 1, thinking: 55, mode: 'together', squirrel: null, quizAnswer: false, seq: 3 }),
      ev('compose', { messageId: 'm1', ms: 5000, keys: 10, deletes: 2, pastes: 0, pastedChars: 0, chars: 4, seq: 4 }),
      ev('reply_first', { messageId: 'r1', userMessageId: 'm1', ms: 800, seq: 5 }),
      ev('reply_done', { messageId: 'r1', userMessageId: 'm1', ms: 3000, model: 'claude-sonnet-5-5', chars: 120, text: 'because', stopped: false, seq: 6 }),
      ev('score', { userMessageId: 'm1', key: 'thinking', percent: 70, seq: 7 }),
      ev('analysis_shown', { userMessageId: 'm1', mode: 'own', seq: 8 }),
      ev('relabel', { messageId: 'm1', from: 'own', to: 'ai', seq: 9 }),
      ev('reveal', { messageId: 'r1', guess: 'x', ms: 100, seq: 10 }),
    ];
    const [t] = turnsOf(events, who, tip);
    expect(t).toMatchObject({
      messageId: 'm1',
      tipPeriod: 'before',
      chatN: 1,
      turnN: 1,
      thinking: 70,
      thinkingFrom: 'score',
      counted: true,
      mode: 'own',
      relabelTo: 'ai',
      composeMs: 5000,
      keys: 10,
      deletes: 2,
      draftsRated: 2,
      firstDraft: 20,
      lastDraft: 60,
      tips: ['guess'],
      replyFirstMs: 800,
      replyDoneMs: 3000,
      replyModel: 'claude-sonnet-5-5',
      veil: 'guess',
      text: 'why?',
      reply: 'because',
    });
  });

  it('ties drafts to the next send in the same visit only, numbers chats and turns, and dedupes', () => {
    const events = [
      ev('draft_rated', { percent: 10, seq: 1 }),
      ev('turn_sent', { messageId: 'm1', conversationId: 'c1', thinking: 10, seq: 2 }),
      ev('turn_sent', { messageId: 'm1', conversationId: 'c1', thinking: 10, seq: 3 }),
      ev('turn_sent', { messageId: 'm2', conversationId: 'c2', thinking: 30, squirrel: 'unchanged', seq: 4 }),
      ev('turn_sent', { messageId: 'm3', conversationId: 'c1', thinking: null, seq: 5 }),
    ];
    const turns = turnsOf(events, who, Date.UTC(2026, 0, 1));
    expect(turns.map((t) => [t.messageId, t.chatN, t.turnN, t.draftsRated, t.counted, t.thinkingFrom, t.tipPeriod])).toEqual([
      ['m1', 1, 1, 1, true, 'send', 'after'],
      ['m2', 2, 1, 0, false, 'send', 'after'],
      ['m3', 1, 2, 0, true, null, 'after'],
    ]);
  });
});

describe('active time', () => {
  it('counts visible, non-idle stretches and leaves debrief visits out', () => {
    const events = [
      ev('session_start', { seq: 1 }, { sec: 0 }),
      ev('click', { seq: 2 }, { sec: 30 }),
      ev('page_hidden', { seq: 3 }, { sec: 40 }),
      ev('page_visible', { seq: 4 }, { sec: 100 }),
      ev('idle_start', { seq: 5 }, { sec: 110 }),
      ev('idle_end', { seq: 6, ms: 200_000 }, { sec: 400 }),
      ev('click', { seq: 7 }, { sec: 405 }),
      ev('debrief_start', { visit: 'vd', design: 'debrief', seq: 1 }, { sec: 500 }),
      ev('debrief_done', { visit: 'vd', design: 'debrief', seq: 2, ms: 600_000 }, { sec: 1100 }),
    ];
    // 0→30→40 visible (40 s), 100→110 (10 s), 400→405 (5 s).
    expect(activeMs(events)).toBe(55_000);
  });
});

describe('debrief', () => {
  it('takes the last grade per topic, the answers and the items', () => {
    const d = debriefOf([
      ev('debrief_turn', { topic: 'trees', n: 1, chars: 100, ms: 20_000, seq: 1 }),
      ev('debrief_turn', { topic: 'trees', n: 2, chars: 50, ms: 10_000, seq: 2 }),
      ev('debrief_answer_grade', { topic: 'trees', n: 1, detail: 4, correctness: 5, seq: 3 }),
      ev('debrief_answer_grade', { topic: 'trees', n: 2, detail: 2, correctness: 3, seq: 4 }),
      ev('debrief_close', { topic: 'trees', questions: 2, early: false, seq: 5 }),
      ev('debrief_grade', { topic: 'trees', detail: 2, correctness: 3, model: 'm', comment: 'first', seq: 6 }),
      ev('debrief_grade', { topic: 'trees', detail: 3, correctness: 4, model: 'm', comment: 'again', seq: 7 }),
      ev('debrief_item', { item: 1, text: 'useful?', value: 4, comment: '', seq: 8 }),
      ev('debrief_done', { ms: 300_000, seq: 9 }),
    ]);
    expect(d.topics).toEqual([
      expect.objectContaining({ topic: 'trees', detail: 3, correctness: 4, questions: 2, early: false, answers: 2, answerDetail: 3, answerCorrectness: 4, answerChars: 75, answerMs: 15_000, comment: 'again' }),
    ]);
    expect(d.items.get(1)).toMatchObject({ value: 4, text: 'useful?' });
    expect(d.ms).toBe(300_000);
  });
});

describe('the report', () => {
  const users: UserRow[] = [
    { id: 'ua', participantId: 'P1', condition: 'live', createdAt: '' },
    { id: 'ua2', participantId: 'P3', condition: 'live', createdAt: '' },
    { id: 'ub', participantId: 'P2', condition: 'nolive', createdAt: '' },
    { id: 'ub2', participantId: 'P4', condition: 'nolive', createdAt: '' },
    { id: 'team', participantId: null, condition: null, createdAt: '' },
    { id: 'pilot', participantId: 'pilot1', condition: 'live', createdAt: '' },
  ];
  const send = (userId: string, prototype: string, id: string, thinking: number, mode: string, sec?: number) =>
    ev('turn_sent', { messageId: id, conversationId: `c-${userId}`, thinking, mode, words: 5, chars: 20, text: `secret ${id}`, prototype }, { userId, sec });
  const events = [
    send('ua', 'live', 'a1', 80, 'own'),
    send('ua', 'live', 'a2', 60, 'own'),
    send('ua2', 'live', 'a3', 70, 'together', 4 * 86400),
    send('ub', 'nolive', 'b1', 30, 'ai'),
    send('ub', 'nolive', 'b2', 20, 'ai'),
    send('ub2', 'nolive', 'b3', 40, 'together'),
    send('team', 'live', 't1', 99, 'own'),
    send('pilot', 'live', 'p1', 99, 'own'),
    // Before the window: not counted.
    ev('turn_sent', { messageId: 'old', thinking: 0, prototype: 'live' }, { userId: 'ua', sec: -5 * 86400 }),
  ];
  const opts: ReportOptions = { ...STUDY_DEFAULTS, exclude: ['PILOT1'] };
  const report = buildReport(events, users, [{ userId: 'ua', day: '2026-12-10', task: 'chat', inputTokens: 100, outputTokens: 10 }], opts, new Date('2026-12-14T20:00:00Z'));
  const file = (name: string) => report.files.find((f) => f.name === name)!.text;

  it('keeps the participants in the window, splits A by the tip and says who was left out', () => {
    expect(report.participants.map((p) => [p.participant, p.group, p.groupDetail])).toEqual([
      ['P1', 'A', 'A-before-tip'],
      ['P3', 'A', 'A-after-tip'],
      ['P2', 'B', 'B'],
      ['P4', 'B', 'B'],
    ]);
    expect(report.dropped.map((d) => [d.userId, d.reason]).sort()).toEqual([
      ['pilot', 'excluded'],
      ['team', 'no participant id'],
    ]);
    const p1 = report.participants[0];
    expect(p1.turns).toHaveLength(2);
    expect(p1.measures).toMatchObject({ turns: 2, mean_thinking: 70, share_own: 1, share_ai: 0, tokens_in: 100 });
  });

  it('compares A and B on the primary measure', () => {
    expect(report.primary).toMatchObject({ nA: 2, nB: 2, meanA: 70, meanB: 32.5, method: 'exact' });
    expect(file('comparisons.csv')).toContain('A vs B,mean_thinking,primary,2,2,70,32.5,37.5');
  });

  it('carries no texts unless asked, and then the raw tables too', () => {
    const all = report.files.map((f) => f.text).join('\n');
    expect(all).not.toContain('secret');
    expect(report.files.some((f) => f.name.startsWith('raw/'))).toBe(false);
    const priv = buildReport(events, users, [], { ...opts, includeTexts: true }, new Date(), { events: 'E', users: 'U', usage: 'X' });
    expect(priv.files.find((f) => f.name === 'turns.csv')!.text).toContain('secret a1');
    expect(priv.files.map((f) => f.name)).toEqual(expect.arrayContaining(['raw/events.csv', 'raw/users.csv', 'raw/usage.csv']));
  });

  it('writes one row per participant and per turn, and a readme with the counts', () => {
    expect(csvRecords(file('participants.csv'))).toHaveLength(4);
    expect(csvRecords(file('turns.csv'))).toHaveLength(6);
    expect(file('README.txt')).toContain('participants:  4 — A 2 (before tip 1, after tip 1, both 0), B 2');
    expect(file('README.txt')).toContain('texts:         none');
  });

  it('can keep users without a participant id', () => {
    const r = buildReport(events, usersFromCsv('id,participant_id,condition,created_at\nteam,,,\n'), [], { ...opts, onlyParticipants: false }, new Date());
    expect(r.participants.map((p) => p.participant)).toContain('user-team');
  });
});
