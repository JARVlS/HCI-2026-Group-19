import { describe, expect, it } from 'vitest';
import cases from './fixtures/m3cases.json';
import { oraclePair, oracleRoot, type IdealParents } from './oracle';
import { place } from './place';
import type { Template } from './template';
import { rng } from './testing';

/**
 * Runtime of one step at about 25 and 50 prompts (ADR-18: well under 200 ms per step, never
 * freezing the UI). 25: the M3 case. 50: a synthetic session that fills the 52-slot template
 * (4 topics × 3 subtopics × 3 questions), oracle scores with M3's judge noise (±1 with p = 0.2),
 * shuffled arrival and random revisits. The numbers are printed; the assertions are generous so a
 * slow CI machine does not fail them.
 */

function session(n: number, seed: number) {
  const r = rng(seed);
  const P: IdealParents = {};
  const ids: string[] = [];
  for (let t = 0; t < 4; t++) {
    const root = `t${t}`;
    P[root] = null;
    ids.push(root);
    for (let c = 0; c < 3; c++) {
      const mid = `t${t}c${c}`;
      P[mid] = root;
      ids.push(mid);
      for (let g = 0; g < 3; g++) {
        P[`${mid}g${g}`] = mid;
        ids.push(`${mid}g${g}`);
      }
    }
  }
  const chosen = ids.slice(0, n);
  // Shuffle, but a root tends to come before its children (as in a real session).
  const arrival = chosen
    .map((id) => ({ id, k: (id.split(/[cg]/).length - 1) + r() * 1.6 }))
    .sort((a, b) => a.k - b.k)
    .map((x) => x.id);
  const noise = new Map<string, number>();
  const noisy = (key: string, v: number) => {
    if (!noise.has(key)) noise.set(key, r() < 0.2 ? (r() < 0.5 ? -1 : 1) : 0);
    return Math.max(1, Math.min(5, v + noise.get(key)!));
  };
  const revisits = new Map(chosen.map((id) => [id, r() < 0.2 ? 1 + Math.floor(r() * 3) : 0]));
  return {
    arrival,
    root: (q: string) => noisy(`r${q}`, oracleRoot(P, q)),
    pair: (p: string, q: string) => noisy(`${p}>${q}`, oraclePair(P, p, q)),
    revisits: (q: string) => revisits.get(q) ?? 0,
  };
}

function time(steps: { arrival: string[]; root: (q: string) => number; pair: (p: string, q: string) => number; revisits: (q: string) => number }, template: Template) {
  let tree: Record<string, string> = {};
  const ms: number[] = [];
  let exact = 0;
  let full = 0;
  for (const id of steps.arrival) {
    const t0 = performance.now();
    const res = place({ template, old: tree, add: id, root: steps.root, pair: steps.pair, revisits: steps.revisits });
    ms.push(performance.now() - t0);
    if (res.exact) exact++;
    if (res.action === 'full') full++;
    tree = res.assignment;
  }
  const sorted = [...ms].sort((a, b) => a - b);
  return { max: sorted.at(-1)!, p50: sorted[Math.floor(sorted.length / 2)], total: ms.reduce((a, b) => a + b, 0), exact, steps: ms.length, full, last: ms.at(-1)! };
}

describe('place runtime', () => {
  it('25 prompts (M3 case) and 50 prompts (synthetic, noisy judge)', () => {
    const c = (cases as unknown as Record<string, { prompts: { id: string; parent: string | null }[]; arrival: string[]; revisits: [number, string][] }>).impl25;
    const P: IdealParents = Object.fromEntries(c.prompts.map((p) => [p.id, p.parent]));
    // warm up the JIT
    time({ arrival: c.arrival, root: (q) => oracleRoot(P, q), pair: (p, q) => oraclePair(P, p, q), revisits: () => 0 }, { R: 4, b: 3, D: 3 });
    const r25 = time({ arrival: c.arrival, root: (q) => oracleRoot(P, q), pair: (p, q) => oraclePair(P, p, q), revisits: (p) => c.revisits.filter(([, q]) => q === p).length }, { R: 4, b: 3, D: 3 });
    const r50 = [1, 2, 3].map((seed) => time(session(50, seed), { R: 4, b: 3, D: 3 }));
    const r40fold = time(session(40, 7), { R: 2, b: 4, D: 3, visible: 3 });
    const fmt = (x: ReturnType<typeof time>) => `max ${x.max.toFixed(1)} ms, median ${x.p50.toFixed(1)} ms, last ${x.last.toFixed(1)} ms, proven optimal ${x.exact}/${x.steps}, full ${x.full}`;
    console.info(`[m3 place] 25 prompts: ${fmt(r25)}`);
    r50.forEach((x, i) => console.info(`[m3 place] 50 prompts, seed ${i + 1}: ${fmt(x)}`));
    console.info(`[m3 place] 40 prompts, fold template: ${fmt(r40fold)}`);
    expect(r25.max).toBeLessThan(1000);
    for (const x of r50) expect(x.max).toBeLessThan(2000);
  }, 60_000);
});
