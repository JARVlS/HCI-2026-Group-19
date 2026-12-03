import { describe, expect, it } from 'vitest';
import { place, type PlaceInput } from './place';
import type { Template } from './template';
import { bruteForce, randomSession } from './testing';

/**
 * `place` against brute force (`testing.ts`) on random small instances (random judge scores,
 * revisits, a random sequence of steps), and the same with the exact step switched off (budget 0),
 * to measure the local search alone.
 */

describe('place vs brute force (random instances)', () => {
  const templates: Template[] = [
    { R: 2, b: 2, D: 3 },
    { R: 4, b: 3, D: 3 },
    { R: 2, b: 4, D: 3, visible: 3 },
    { R: 1, b: 2, D: 2 },
  ];

  it('the full method is optimal on every step of 60 random sessions of up to 5 prompts', () => {
    let steps = 0;
    for (let seed = 1; seed <= 60; seed++) {
      const s = randomSession(seed, 5, templates[seed % templates.length]);
      let tree: Record<string, string> = {};
      for (const id of s.ids) {
        const input: PlaceInput = { template: s.template, old: tree, add: id, root: s.root, pair: s.pair, revisits: s.revisits };
        const got = place(input);
        const want = bruteForce(input);
        if (want.tree === null) expect(got.action).toBe('full');
        else expect(got.objective).toBeCloseTo(want.best, 9);
        expect(got.exact).toBe(true);
        tree = got.assignment;
        steps++;
      }
    }
    expect(steps).toBe(300);
  }, 60_000);

  it('the local search alone (no exact step) misses the optimum rarely on 6-prompt steps (gap measured and printed)', () => {
    let worst = 0;
    let worstAbs = 0;
    let missed = 0;
    let total = 0;
    for (let seed = 100; seed < 115; seed++) {
      const s = randomSession(seed, 6, templates[seed % 3]);
      let tree: Record<string, string> = {};
      for (const id of s.ids) {
        const input: PlaceInput = { template: s.template, old: tree, add: id, root: s.root, pair: s.pair, revisits: s.revisits };
        const want = bruteForce(input);
        const heur = place({ ...input, budget: 0 });
        if (want.tree) {
          const gap = (want.best - heur.objective) / Math.max(1, Math.abs(want.best));
          worst = Math.max(worst, gap);
          worstAbs = Math.max(worstAbs, want.best - heur.objective);
          if (gap > 1e-9) missed++;
          total++;
        }
        tree = place(input).assignment;
      }
    }
    console.info(`[m3 place] local search alone: ${missed}/${total} steps below the optimum, worst gap ${worstAbs.toFixed(3)} (${(worst * 100).toFixed(1)} % of max(1, |J|))`);
    expect(missed / total).toBeLessThan(0.05);
  }, 120_000);
});
