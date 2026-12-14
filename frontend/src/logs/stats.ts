/**
 * The few statistics the report export needs, as pure functions: descriptives, the Mann-Whitney U
 * test with rank-biserial r, a permutation test on the difference of means and a bootstrap interval
 * for it. With the study's sample (about a dozen people) the exact tests enumerate every split of
 * the pooled values; larger samples fall back to a seeded random sample of splits, so the same data
 * always gives the same numbers. Check the primary result in a stats package too.
 */

export const mean = (xs: readonly number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

export function sd(xs: readonly number[]): number | null {
  if (xs.length < 2) return null;
  const m = mean(xs)!;
  return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1));
}

export function median(xs: readonly number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const h = Math.floor(s.length / 2);
  return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2;
}

/** A small seeded generator (mulberry32): the same seed, the same sequence. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** U of `a`: pairs with a > b, ties counting a half. */
export function uOf(a: readonly number[], b: readonly number[]): number {
  let u = 0;
  for (const x of a) for (const y of b) u += x > y ? 1 : x === y ? 0.5 : 0;
  return u;
}

function binomial(n: number, k: number): number {
  let r = 1;
  for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i;
  return Math.round(r);
}

/** Exact enumeration up to this many splits; above it, this many random ones. */
export const EXACT_MAX = 300_000;
export const RANDOM_SPLITS = 20_000;

export interface Comparison {
  nA: number;
  nB: number;
  meanA: number | null;
  meanB: number | null;
  /** meanA − meanB. */
  diff: number | null;
  /** 95% percentile bootstrap interval of `diff` (resampling within each group). */
  diffLow: number | null;
  diffHigh: number | null;
  u: number | null;
  /** Two-sided p of U, from the same splits as `pPerm`. */
  pU: number | null;
  /** Rank-biserial r = 2U/(nA·nB) − 1: +1 every A above every B, −1 the other way. */
  r: number | null;
  /** Two-sided permutation p of the difference of means. */
  pPerm: number | null;
  /** 'exact': every split enumerated; 'random': RANDOM_SPLITS seeded splits. */
  method: 'exact' | 'random' | null;
}

const EPS = 1e-9;

/** A vs. B: needs at least 2 values on each side for the tests, 1 for the means. */
export function compare(a: readonly number[], b: readonly number[], seed = 19): Comparison {
  const meanA = mean(a);
  const meanB = mean(b);
  const base: Comparison = { nA: a.length, nB: b.length, meanA, meanB, diff: meanA !== null && meanB !== null ? meanA - meanB : null, diffLow: null, diffHigh: null, u: null, pU: null, r: null, pPerm: null, method: null };
  if (a.length < 2 || b.length < 2) return base;

  const pooled = [...a, ...b];
  const n = pooled.length;
  const k = a.length;
  const total = pooled.reduce((s, x) => s + x, 0);
  const u = uOf(a, b);
  const uMid = (a.length * b.length) / 2;
  const diff = base.diff!;
  const uDev = Math.abs(u - uMid);
  const diffDev = Math.abs(diff);

  // Every split of the pooled values into k for A and the rest for B (or a random sample of them).
  let splits = 0;
  let asExtremeU = 0;
  let asExtremeDiff = 0;
  const visit = (idx: number[]) => {
    const inA = new Set(idx);
    const sa: number[] = [];
    const sb: number[] = [];
    pooled.forEach((x, i) => (inA.has(i) ? sa : sb).push(x));
    const sumA = sa.reduce((s, x) => s + x, 0);
    const d = sumA / k - (total - sumA) / (n - k);
    if (Math.abs(uOf(sa, sb) - uMid) >= uDev - EPS) asExtremeU++;
    if (Math.abs(d) >= diffDev - EPS) asExtremeDiff++;
    splits++;
  };
  const exact = binomial(n, k) <= EXACT_MAX;
  if (exact) {
    const idx = Array.from({ length: k }, (_, i) => i);
    for (;;) {
      visit(idx);
      let i = k - 1;
      while (i >= 0 && idx[i] === n - k + i) i--;
      if (i < 0) break;
      idx[i]++;
      for (let j = i + 1; j < k; j++) idx[j] = idx[j - 1] + 1;
    }
  } else {
    const rand = rng(seed);
    const order = Array.from({ length: n }, (_, i) => i);
    for (let s = 0; s < RANDOM_SPLITS; s++) {
      for (let i = n - 1; i > 0; i--) {
        const j = Math.floor(rand() * (i + 1));
        [order[i], order[j]] = [order[j], order[i]];
      }
      visit(order.slice(0, k));
    }
  }

  // Bootstrap of the difference of means.
  const rand = rng(seed + 1);
  const pick = (xs: readonly number[]) => {
    let s = 0;
    for (let i = 0; i < xs.length; i++) s += xs[Math.floor(rand() * xs.length)];
    return s / xs.length;
  };
  const boots = Array.from({ length: 5000 }, () => pick(a) - pick(b)).sort((x, y) => x - y);

  return {
    ...base,
    diffLow: boots[Math.floor(0.025 * boots.length)],
    diffHigh: boots[Math.ceil(0.975 * boots.length) - 1],
    u,
    pU: asExtremeU / splits,
    r: (2 * u) / (a.length * b.length) - 1,
    pPerm: asExtremeDiff / splits,
    method: exact ? 'exact' : 'random',
  };
}
