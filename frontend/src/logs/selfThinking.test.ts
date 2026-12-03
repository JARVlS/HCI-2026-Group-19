import { describe, expect, it } from 'vitest';
import { analyse, chatsFrom, csvCell, matrixCsv, metricsCsv, peopleFrom, personName, prototypeOf, trend, type Chat } from './selfThinking';
import type { AdminEvent, AdminVisit } from './visit';

let n = 0;
function ev(type: string, payload: Record<string, unknown>, more: Partial<AdminEvent> = {}): AdminEvent {
  const id = `e${String(++n).padStart(4, '0')}`;
  const at = new Date(Date.UTC(2026, 11, 1, 10, 0, n)).toISOString();
  return { id, userId: 'u1', condition: null, type, payload, clientTs: at, serverTs: at, ...more };
}
const sent = (messageId: string, thinking: number | null, more: Record<string, unknown> = {}, event: Partial<AdminEvent> = {}) =>
  ev('turn_sent', { conversationId: 'c1', messageId, thinking, prototype: 'live', ...more }, event);
const score = (userMessageId: string, percent: number | null, more: Record<string, unknown> = {}) =>
  ev('score', { conversationId: 'c1', userMessageId, key: 'thinking', percent, prototype: 'live', ...more });

describe('series from events', () => {
  it('takes the thinking score of each message, else the percent at sending; messages without either are gaps', () => {
    const { chats } = chatsFrom([sent('m1', 10), score('m1', 70), sent('m2', 40), sent('m3', null), sent('m4', null), score('m4', 0)]);
    expect(chats).toHaveLength(1);
    expect(chats[0]).toMatchObject({ userId: 'u1', conversationId: 'c1', prototype: 'live', label: 'A1', sent: 4, values: [70, 40, 0], gaps: 1, mixed: false });
  });

  it('a failed score falls back and never replaces a number; a later number does', () => {
    const { chats } = chatsFrom([sent('m1', 20), score('m1', null, { failed: true }), sent('m2', null), score('m2', 30), score('m2', null), score('m2', 35)]);
    expect(chats[0].values).toEqual([20, 35]);
  });

  it('ignores guess and answer scores, relabels and values outside 0..100', () => {
    const { chats } = chatsFrom([
      sent('m1', 20),
      score('m1', 90, { key: 'guess' }),
      score('m1', 95, { key: 'correct' }),
      ev('relabel', { conversationId: 'c1', messageId: 'm1', to: 'own' }),
      sent('m2', 250),
    ]);
    expect(chats[0]).toMatchObject({ values: [20], gaps: 1, sent: 2 });
  });

  it('leaves squirrel ideas sent unchanged out of the series and counts them; edited ones stay', () => {
    const { chats } = chatsFrom([
      sent('m1', 20, { squirrel: null }),
      sent('m2', null, { squirrel: 'unchanged' }),
      score('m2', 100),
      sent('m3', 60, { squirrel: 'edited' }),
      sent('m4', null, { squirrel: 'unchanged' }),
    ]);
    expect(chats[0]).toMatchObject({ values: [20, 60], sent: 4, gaps: 0, squirrel: 2, prototype: 'live' });
  });

  it('orders by the time of sending, not by the order of the events, and counts a message once', () => {
    const first = sent('m1', 1);
    const second = sent('m2', 2);
    const again = sent('m1', 99);
    expect(chatsFrom([again, second, first]).chats[0]).toMatchObject({ values: [1, 2], sent: 2 });
  });

  it('keeps chats apart by user and conversation, numbered per prototype in the order they began', () => {
    const { chats, unplaced } = chatsFrom([
      sent('m1', 1),
      sent('m1', 2, { prototype: 'nolive' }, { userId: 'u2' }),
      sent('m3', 3, { conversationId: 'c2' }),
      sent('m4', 4, { conversationId: undefined }),
    ]);
    expect(chats.map((c) => [c.label, c.userId, c.conversationId, c.values])).toEqual([
      ['A1', 'u1', 'c1', [1]],
      ['B1', 'u2', 'c1', [2]],
      ['A2', 'u1', 'c2', [3]],
    ]);
    expect(unplaced).toBe(1);
  });

  it('a score counts only for its own user', () => {
    const theirs = ev('score', { userMessageId: 'm1', key: 'thinking', percent: 90 }, { userId: 'u2' });
    expect(chatsFrom([sent('m1', 20), theirs]).chats[0].values).toEqual([20]);
  });

  it('reads the prototype from the payload, else from the condition, else unknown', () => {
    expect(prototypeOf({ payload: { prototype: 'nolive' }, condition: 'live' })).toBe('nolive');
    expect(prototypeOf({ payload: {}, condition: 'live' })).toBe('live');
    expect(prototypeOf({ payload: {}, condition: 'A' })).toBe('unknown');
    expect(prototypeOf({ payload: {}, condition: null })).toBe('unknown');
  });

  it('a chat with some old events takes the prototype the others name; both prototypes make it unknown', () => {
    const old = chatsFrom([sent('m1', 1, { prototype: undefined }), sent('m2', 2, { prototype: 'nolive' })]).chats[0];
    expect(old).toMatchObject({ prototype: 'nolive', mixed: false });
    const both = chatsFrom([sent('m1', 1), sent('m2', 2, { prototype: 'nolive' })]).chats[0];
    expect(both).toMatchObject({ prototype: 'unknown', mixed: true, label: 'U1' });
  });

  it('nothing in, nothing out', () => {
    expect(chatsFrom([])).toEqual({ chats: [], unplaced: 0 });
  });
});

describe('trend', () => {
  it('is the second half minus the first, leaving out an odd middle', () => {
    expect(trend([20, 40, 60, 80])).toBe(40);
    expect(trend([10, 99, 90])).toBe(80);
    expect(trend([80, 20])).toBe(-60);
    expect(trend([50])).toBeNull();
    expect(trend([])).toBeNull();
  });
});

const chat = (label: string, values: number[], prototype: Chat['prototype'] = 'live', userId = label): Chat => ({
  key: label,
  label,
  userId,
  conversationId: `c-${label}`,
  prototype,
  mixed: false,
  sent: values.length,
  values,
  gaps: 0,
  squirrel: 0,
});

describe('analyse', () => {
  const chats = [chat('B1', [50, 50], 'nolive'), chat('A1', [10, 10]), chat('A2', [20, 20], 'live', 'A1'), chat('A3', [99])];

  it('filters by scored messages and groups A before B', () => {
    const a = analyse(chats, 2);
    expect(a.rows.map((r) => r.chat.label)).toEqual(['A1', 'A2', 'B1']);
    expect(a.hidden).toBe(1);
    expect(a.groups.live).toMatchObject({ chats: 2, users: 1, mean: 15, trend: 0, barycenter: [15, 15] });
    expect(a.groups.nolive).toMatchObject({ chats: 1, users: 1, mean: 50, barycenter: [50, 50] });
  });

  it('gives each chat its distance to both barycenters, and the matrix with its means', () => {
    const a = analyse(chats, 2);
    expect(a.rows[0].to).toEqual({ live: 5, nolive: 40 });
    expect(a.rows[2].to).toEqual({ live: 35, nolive: 0 });
    expect(a.matrix).toEqual([
      [0, 10, 40],
      [10, 0, 30],
      [40, 30, 0],
    ]);
    expect(a.within.live).toEqual({ mean: 10, pairs: 1 });
    expect(a.within.nolive).toEqual({ mean: null, pairs: 0 });
    expect(a.between).toEqual({ mean: 35, pairs: 2 });
  });

  it('lists unknown chats without letting them into a mean', () => {
    const a = analyse([chat('A1', [10]), chat('U1', [90], 'unknown')], 1);
    expect(a.rows.map((r) => r.chat.label)).toEqual(['A1', 'U1']);
    expect(a.rows[1].to).toEqual({ live: 80, nolive: null });
    expect(a.groups.live.mean).toBe(10);
    expect(a.between).toEqual({ mean: null, pairs: 0 });
  });

  it('survives no chats, chats of one message and chats of none', () => {
    expect(analyse([], 3)).toMatchObject({ rows: [], hidden: 0, matrix: [], between: { mean: null, pairs: 0 } });
    expect(analyse([chat('A1', [])], 0)).toMatchObject({ rows: [], hidden: 1 });
    const one = analyse([chat('A1', [30])], 1);
    expect(one.rows[0]).toMatchObject({ mean: 30, trend: null, to: { live: 0, nolive: null } });
    expect(one.groups.live.trend).toBeNull();
  });
});

describe('names and csv', () => {
  const visit = (userId: string, participantId: string | null, username: string | null): AdminVisit => ({
    visit: 'v',
    userId,
    participantId,
    condition: null,
    username,
    design: null,
    first: '',
    last: '',
    lastServerTs: '',
    events: 1,
    turns: 0,
  });

  it('names a user by participant id, else username, else the start of the user id', () => {
    const people = peopleFrom([visit('u1', 'P01', 'sam'), visit('u2', null, 'kim')]);
    expect(['u1', 'u2', '0123456789'].map((u) => personName(people, u))).toEqual(['P01', 'kim', '01234567']);
  });

  it('quotes cells and defuses spreadsheet formulas, but not negative numbers', () => {
    expect(csvCell('a,"b"')).toBe('"a,""b"""');
    expect(csvCell('=1+1')).toBe("'=1+1");
    expect(csvCell('@x')).toBe("'@x");
    expect(csvCell(-12.34567)).toBe('-12.346');
    expect(csvCell(null)).toBe('');
  });

  it('writes one line per chat and a square matrix', () => {
    const a = analyse([chat('A1', [10, 10]), chat('B1', [50, 40], 'nolive')], 1);
    const metrics = metricsCsv(a, peopleFrom([visit('A1', '=cmd', null)])).split('\n');
    expect(metrics[0]).toBe('chat,prototype,mixed_prototypes,user_id,participant_id,conversation_id,messages_sent,messages_scored,gaps,squirrel_left_out,mean_thinking,trend,dtw_to_live,dtw_to_nolive,series');
    expect(metrics[1]).toBe("A1,live,0,A1,'=cmd,c-A1,2,2,0,0,10,0,0,35,10 10");
    expect(metrics).toHaveLength(4);
    expect(matrixCsv(a)).toBe('chat,prototype,A1,B1\nA1,live,0,35\nB1,nolive,35,0\n');
  });
});
