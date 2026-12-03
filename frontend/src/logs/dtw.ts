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

/** The index of the series with the smallest summed DTW cost to all the others (the first on a tie). */
function medoid(series: readonly (readonly number[])[]): number {
  const sums = series.map(() => 0);
  for (let i = 0; i < series.length; i++)
    for (let j = i + 1; j < series.length; j++) {
      const d = dtw(series[i], series[j], squared)!.distance;
      sums[i] += d;
      sums[j] += d;
    }
  return sums.indexOf(Math.min(...sums));
}

/**
 * DTW barycenter averaging (Petitjean, Ketterlin and Gançarski 2011): start at the medoid; align
 * every series to the current average; replace each point of the average by the mean of the values
 * matched to it; repeat until it stops moving. As in the paper it aligns with squared differences,
 * which is what makes the mean the right update. The result has the medoid's length. Empty series
 * are left out; null when nothing is left.
 */
export function dba(series: readonly (readonly number[])[], iterations = 30): number[] | null {
  const all = series.filter((s) => s.length > 0);
  if (!all.length) return null;
  let center = [...all[medoid(all)]];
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
