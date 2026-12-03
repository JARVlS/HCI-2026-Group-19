import { describe, expect, it } from 'vitest';
import cases from './fixtures/m3cases.json';
import { oraclePair, oracleRoot, type IdealParents } from './oracle';
import { broken, place, valueOf, type PlaceInput } from './place';
import { slotsOf, V2, type Params, type Template } from './template';

/**
 * The M3 fixtures (`research/m3-tree/`): the 3-prompt worked example of `tests/test_ip.py` with its
 * v1 constants, and the 10-, 15- and 25-prompt cases step by step as the verified re-implementation
 * (HiGHS) computed them. Scores come from the oracle judge, so nothing here depends on an LLM.
 */

type Case = {
  template: Template & { visible: number };
  prompts: { id: string; parent: string | null; title: string; text: string }[];
  arrival: string[];
  revisits: [number, string][];
  ip: Step[];
  greedy: Step[];
};
type Step = { step: number; new: string; action: string; moves: [string, string, string][]; slot: string | null; tree: Record<string, string>; objective: number };

const CASES = cases as unknown as Record<'impl25' | 'impl15' | 'fold10', Case>;

/** The fixtures store `visible: 99` for "no fold". */
const templateOf = (c: Case): Template => (c.template.visible >= 99 ? { R: c.template.R, b: c.template.b, D: c.template.D } : c.template);

function run(c: Case, allowMoves: boolean) {
  const P: IdealParents = Object.fromEntries(c.prompts.map((p) => [p.id, p.parent]));
  let tree: Record<string, string> = {};
  const out = [];
  for (const [i, id] of c.arrival.entries()) {
    const step = i + 1;
    const revisits = (p: string) => c.revisits.filter(([s, q]) => q === p && s <= step).length;
    const r = place({ template: templateOf(c), old: tree, add: id, root: (q) => oracleRoot(P, q), pair: (p, q) => oraclePair(P, p, q), revisits, allowMoves });
    tree = r.assignment;
    out.push(r);
  }
  return out;
}

describe('slot template', () => {
  it('navigation times match M3 (template.py, SPEC §3.4)', () => {
    const S = slotsOf({ R: 4, b: 3, D: 3 });
    const T = (id: string) => S.byId.get(id)!.T;
    expect(T('S1')).toBeCloseTo(0.669, 3);
    expect(T('S2')).toBeCloseTo(1.081, 3);
    expect(T('S3')).toBeCloseTo(1.438, 3);
    expect(T('S4')).toBeCloseTo(1.767, 3);
    expect(T('S1.1')).toBeCloseTo(1.337, 3);
    expect(T('S1.2')).toBeCloseTo(1.75, 3);
    expect(T('S1.3')).toBeCloseTo(2.106, 3);
    expect(T('S1.1.1')).toBeCloseTo(2.006, 3);
    expect(S.list).toHaveLength(52);
  });

  it('the fold variant charges the "more" row: T(S1.4) = 3.105, 42 slots', () => {
    const S = slotsOf({ R: 2, b: 4, D: 3, visible: 3 });
    expect(S.byId.get('S1.4')!.T).toBeCloseTo(3.105, 3);
    expect(S.list).toHaveLength(42);
  });
});

describe('the 3-prompt worked example (tests/test_ip.py, v1 constants)', () => {
  const V1: Params = { ...V2, t_r: 0.5, tau_C: 1.0, fitts_b: 0, beta: 0.1, tau: 0 };
  const T = { R: 4, b: 3, D: 3 };
  const raw = (fit: number) => 1 + 4 * fit;
  const a: Record<string, number> = { 'p2>p1': 1.0, 'p1>p2': 0.25, 'p2>p3': 0.75, 'p1>p3': 0.5 };
  const r: Record<string, number> = { p1: 0.25, p2: 1.0, p3: 0.25 };
  const base = (over: Partial<PlaceInput> = {}): PlaceInput => ({
    template: T,
    params: V1,
    old: {},
    add: 'p1',
    root: (q) => raw(r[q]),
    pair: (p, q) => raw(a[`${p}>${q}`] ?? 0),
    ...over,
  });

  it('step 1: p1 opens the first tree', () => {
    const res = place(base());
    expect(res.assignment).toEqual({ p1: 'S1' });
    expect(res.action).toBe('new_tree');
  });

  it('step 2: restructure, p2 at S1 adopts p1; J = 1.05', () => {
    const res = place(base({ old: { p1: 'S1' }, add: 'p2' }));
    expect(res.assignment).toEqual({ p2: 'S1', p1: 'S1.1' });
    expect(res.action).toBe('restructure');
    expect(res.moves).toEqual([{ id: 'p1', from: 'S1', to: 'S1.1' }]);
    expect(res.objective).toBeCloseTo(1.05, 9);
    expect(res.exact).toBe(true);
  });

  it('step 2 with mu = 0.6: no move, J = 0.90', () => {
    const res = place(base({ old: { p1: 'S1' }, add: 'p2', params: { ...V1, mu: 0.6 } }));
    expect(res.assignment).toEqual({ p1: 'S1', p2: 'S2' });
    expect(res.action).toBe('new_tree');
    expect(res.objective).toBeCloseTo(0.9, 9);
  });

  it('step 2 greedy: p2 opens S2', () => {
    const res = place(base({ old: { p1: 'S1' }, add: 'p2', allowMoves: false }));
    expect(res.assignment.p2).toBe('S2');
    expect(res.moves).toEqual([]);
  });

  it('step 3: p3 branches under p2 at S1.2; J = 1.95; beta = 0.5 sends it to S2; tau = 0.8 to a root', () => {
    const old = { p2: 'S1', p1: 'S1.1' };
    const res = place(base({ old, add: 'p3' }));
    expect(res.assignment.p3).toBe('S1.2');
    expect(res.action).toBe('branch');
    expect(res.parent).toBe('p2');
    expect(res.objective).toBeCloseTo(1.95, 9);
    expect(place(base({ old, add: 'p3', params: { ...V1, beta: 0.5 } })).assignment.p3).toBe('S2');
    expect(place(base({ old, add: 'p3', params: { ...V1, tau: 0.8 } })).assignment.p3).toMatch(/^S\d$/);
  });

  it('a full template: greedy returns full and keeps the tree', () => {
    const res = place(base({ template: { R: 1, b: 1, D: 2 }, old: { p2: 'S1', p1: 'S1.1' }, add: 'p3', allowMoves: false }));
    expect(res.action).toBe('full');
    expect(res.assignment).toEqual({ p2: 'S1', p1: 'S1.1' });
  });
});

describe.each(['fold10', 'impl15', 'impl25'] as const)('M3 case %s, step by step', (name) => {
  const c = CASES[name];

  it('ip: every step equals the verified solution (tree, action, moves, J)', () => {
    const got = run(c, true);
    got.forEach((r, i) => {
      const want = c.ip[i];
      expect({ step: want.step, tree: r.assignment, action: r.action }).toEqual({ step: want.step, tree: want.tree, action: want.action });
      expect(r.moves.map((m) => [m.id, m.from, m.to])).toEqual(want.moves);
      expect(r.objective).toBeCloseTo(want.objective, 3);
      const P = Object.fromEntries(c.prompts.map((p) => [p.id, p.parent]));
      expect(broken(r.assignment, templateOf(c), (p, q) => oraclePair(P, p, q))).toBeNull();
    });
  });

  it('greedy (old prompts fixed): every step has the verified objective and action, and the same tree up to a tie', () => {
    const got = run(c, false);
    let tied = false;
    got.forEach((r, i) => {
      const want = c.greedy[i];
      expect(r.action, `step ${want.step}`).toBe(want.action);
      expect(r.objective, `step ${want.step}`).toBeCloseTo(want.objective, 3);
      // The 25-prompt case has one tie (step 24: p24 at S4.1.3 or S4.3.1, same J); the
      // re-implementation's solver picked the other one, so the trees differ from there on.
      const same = (x: Record<string, string>, y: Record<string, string>) => JSON.stringify(Object.entries(x).sort()) === JSON.stringify(Object.entries(y).sort());
      if (!same(r.assignment, want.tree) && !tied) {
        expect(`${name} step ${want.step}`).toBe('impl25 step 24');
        tied = true;
      }
      if (!tied) expect(r.assignment).toEqual(want.tree);
    });
  });
});

describe('valueOf', () => {
  it('scores the unchanged tree of a full step as M3 does (fold10 greedy step 9)', () => {
    const c = CASES.fold10;
    const P: IdealParents = Object.fromEntries(c.prompts.map((p) => [p.id, p.parent]));
    const step8 = c.greedy[7].tree;
    const v = valueOf({ template: templateOf(c), old: step8, root: (q) => oracleRoot(P, q), pair: (p, q) => oraclePair(P, p, q), revisits: (p) => (p === 'q06' ? 2 : 0) }, step8);
    expect(v).toBeCloseTo(c.greedy[8].objective, 3);
  });
});
