import { describe, expect, it } from 'vitest';
import { memoryStorage } from '../test/storage';
import { CONDITIONS, conditionBadge, parseCondition } from './conditions';
import { NO_STUDY, resolveStudy, scopedStorage, sessionRequest, STUDY_KEY } from './study';

const url = (q: string) => new URLSearchParams(q);

describe('conditions', () => {
  it('A is live feedback, B is none; the URL takes a, b, live and nolive', () => {
    expect([CONDITIONS.live.prototype, CONDITIONS.live.liveFeedback, CONDITIONS.nolive.prototype, CONDITIONS.nolive.liveFeedback]).toEqual(['A', true, 'B', false]);
    expect(['a', 'A', 'live', ' b ', 'nolive', 'NoLive', 'c', '', null].map((x) => parseCondition(x))).toEqual(['live', 'live', 'live', 'nolive', 'nolive', 'nolive', null, null, null]);
  });

  it('the badge of the logs page', () => {
    expect([conditionBadge('live'), conditionBadge('nolive'), conditionBadge('B'), conditionBadge('split'), conditionBadge(null), conditionBadge(3)]).toEqual([
      'A · live feedback',
      'B · no live feedback',
      'B · no live feedback',
      null,
      null,
      null,
    ]);
  });
});

describe('which participant, which prototype', () => {
  it('nothing given: the live prototype, not assigned, nothing saved or sent', () => {
    const s = memoryStorage();
    expect(resolveStudy(url('intro=0'), s)).toEqual(NO_STUDY);
    expect(NO_STUDY.condition).toBe('live');
    expect(s.getItem(STUDY_KEY)).toBeNull();
    expect(sessionRequest(NO_STUDY)).toEqual({});
  });

  it('?cond and ?pid are saved, so a reload keeps them', () => {
    const s = memoryStorage();
    const given = resolveStudy(url('cond=b&pid=P07-k3x9'), s);
    expect(given).toEqual({ condition: 'nolive', participantId: 'P07-k3x9', assigned: true });
    expect(resolveStudy(url(''), s)).toEqual(given);
    expect(sessionRequest(given)).toEqual({ participantId: 'P07-k3x9', condition: 'nolive' });
  });

  it('a new participant without a condition gets the default, not the last one; the same participant keeps theirs', () => {
    const s = memoryStorage();
    resolveStudy(url('cond=b&pid=P01'), s);
    expect(resolveStudy(url('pid=P01'), s).condition).toBe('nolive');
    expect(resolveStudy(url('pid=P02'), s)).toEqual({ condition: 'live', participantId: 'P02', assigned: true });
    expect(resolveStudy(url('cond=b'), s)).toEqual({ condition: 'nolive', participantId: 'P02', assigned: true });
  });

  it('a condition alone (team testing); junk is ignored; ?cond=off forgets the study', () => {
    const s = memoryStorage();
    expect(resolveStudy(url('cond=c'), s)).toEqual(NO_STUDY);
    expect(resolveStudy(url('cond=nolive'), s)).toEqual({ condition: 'nolive', participantId: null, assigned: true });
    expect(sessionRequest(resolveStudy(url(''), s))).toEqual({ condition: 'nolive' });
    expect(resolveStudy(url('cond=off'), s)).toEqual(NO_STUDY);
    expect(resolveStudy(url(''), s)).toEqual(NO_STUDY);
  });

  it('a long participant id is cut to what the backend takes; broken or missing storage does not break', () => {
    expect(resolveStudy(url(`pid=${'x'.repeat(100)}`), null).participantId).toHaveLength(64);
    const broken = memoryStorage();
    broken.setItem(STUDY_KEY, '{not json');
    expect(resolveStudy(url(''), broken)).toEqual(NO_STUDY);
    expect(resolveStudy(url('cond=b'), null).condition).toBe('nolive');
  });
});

describe('storage per participant', () => {
  it('outside a study the keys are as they were: existing users keep their token', () => {
    const raw = memoryStorage();
    raw.setItem('arbor.session.v1', 'old-token');
    expect(scopedStorage(raw, NO_STUDY).getItem('arbor.session.v1')).toBe('old-token');
  });

  it("another participant or condition never sees a stored token", () => {
    const raw = memoryStorage();
    raw.setItem('arbor.session.v1', 'old-token');
    const of = (q: string) => scopedStorage(raw, resolveStudy(url(q), null));
    expect(of('pid=P01&cond=a').getItem('arbor.session.v1')).toBeNull();
    of('pid=P01&cond=a').setItem('arbor.session.v1', 'token-p01');
    expect(of('pid=P01&cond=a').getItem('arbor.session.v1')).toBe('token-p01');
    expect(of('pid=P02&cond=a').getItem('arbor.session.v1')).toBeNull();
    expect(of('pid=P01&cond=b').getItem('arbor.session.v1')).toBeNull();
    expect(raw.getItem('arbor.session.v1')).toBe('old-token');
    of('pid=P01&cond=a').removeItem('arbor.session.v1');
    expect(of('pid=P01&cond=a').getItem('arbor.session.v1')).toBeNull();
    expect(raw.getItem('arbor.session.v1')).toBe('old-token');
  });
});
