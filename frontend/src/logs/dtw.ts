/**
 * Dynamic Time Warping and DTW barycenter averaging for the self-thinking curves of the logs page
 * (research/usage-log.md, "Self-thinking curves"). Pure: number series in, numbers out.
 */

export type Cost = (x: number, y: number) => number;

export const absolute: Cost = (x, y) => Math.abs(x - y);
const squared: Cost = (x, y) => (x - y) ** 2;

export interface Alignment {
  /** Sum of the costs along the warping path. */
  distance: number;
  /** `distance` / path length: comparable between series of different lengths. */
  normalized: number;
  /** Matched index pairs [i in a, j in b], from [0, 0] to the two last indexes. */
  path: [number, number][];
}

const SAME = 1e-9;

/**
 * Classic DTW (steps: one on in a, in b, or in both; no window). Of the paths with the same lowest
 * cost the shortest is taken, so `normalized` is the same for (a, b) and (b, a).
 * null when a series is empty: there is nothing to align.
 */
export function dtw(a: readonly number[], b: readonly number[], cost: Cost = absolute): Alignment | null {
  const n = a.length;
  const m = b.length;
  if (!n || !m) return null;
  const total = new Float64Array(n * m);
  const length = new Int32Array(n * m);
  const back = new Int32Array(n * m).fill(-1);
  for (let i = 0; i < n; i++)
    for (let j = 0; j < m; j++) {
      const k = i * m + j;
      let best = -1;
      // The diagonal first: it wins a full tie.
      for (const p of [i && j ? k - m - 1 : -1, i ? k - m : -1, j ? k - 1 : -1]) {
        if (p < 0) continue;
        if (best < 0 || total[p] < total[best] - SAME || (total[p] <= total[best] + SAME && length[p] < length[best])) best = p;
      }
      total[k] = cost(a[i], b[j]) + (best < 0 ? 0 : total[best]);
      length[k] = 1 + (best < 0 ? 0 : length[best]);
      back[k] = best;
    }
  const path: [number, number][] = [];
  for (let k = n * m - 1; k >= 0; k = back[k]) path.push([Math.floor(k / m), k % m]);
  path.reverse();
  const distance = total[n * m - 1];
  return { distance, normalized: distance / path.length, path };
}

/**
 * The index of the series with the smallest summed DTW cost to all the others (the first on a tie),
 * among those `allowed` (default: all).
 */
function medoid(series: readonly (readonly number[])[], allowed: (s: readonly number[]) => boolean = () => true): number {
  const sums = series.map(() => 0);
  for (let i = 0; i < series.length; i++)
    for (let j = i + 1; j < series.length; j++) {
      const d = dtw(series[i], series[j], squared)!.distance;
      sums[i] += d;
      sums[j] += d;
    }
  let best = -1;
  for (let i = 0; i < series.length; i++) if (allowed(series[i]) && (best < 0 || sums[i] < sums[best])) best = i;
  return best;
}

/**
 * How long the mean curve is: the most messages that at least two series reached (the second
 * longest length), so the curve runs as far as there is something to average, but not along a
 * single chat's tail. One series: its own length.
 */
export function meanLength(series: readonly (readonly number[])[]): number {
  const lengths = series.map((s) => s.length).sort((a, b) => b - a);
  return lengths.length > 1 ? lengths[1] : (lengths[0] ?? 0);
}

/**
 * DTW barycenter averaging (Petitjean, Ketterlin and Gançarski 2011): start at a typical series;
 * align every series to the current average; replace each point of the average by the mean of the
 * values matched to it; repeat until it stops moving. As in the paper it aligns with squared
 * differences, which is what makes the mean the right update. DBA keeps the length it starts with,
 * so the start sets it: the medoid of the series that reach `meanLength`, cut to that length (the
 * plain medoid tends to be a short chat, and the curve stopped early). Empty series are left out;
 * null when nothing is left.
 */
export function dba(series: readonly (readonly number[])[], iterations = 30): number[] | null {
  const all = series.filter((s) => s.length > 0);
  if (!all.length) return null;
  const length = meanLength(all);
  let center = all[medoid(all, (s) => s.length >= length)].slice(0, length);
  for (let round = 0; round < iterations; round++) {
    const sum = center.map(() => 0);
    const count = center.map(() => 0);
    for (const s of all)
      for (const [i, j] of dtw(center, s, squared)!.path) {
        sum[i] += s[j];
        count[i]++;
      }
    const next = sum.map((x, i) => x / count[i]);
    const moved = Math.max(...next.map((x, i) => Math.abs(x - center[i])));
    center = next;
    if (moved < 1e-6) break;
  }
  return center;
}
