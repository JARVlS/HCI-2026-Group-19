import { broken, valueOf, type PlaceInput } from './place';
import { childSlot, type Template } from './template';

/**
 * Test helpers for `place` (not used by the app): a seeded random generator, random judge scores
 * for a session, and brute force over every tree. Brute force enumerates every parent function and
 * every sibling order, builds the slots and scores them with `valueOf`, so it shares no search
 * code with `place`. Practical up to 6 prompts.
 */

export function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function permutations<T>(xs: T[]): T[][] {
  if (xs.length <= 1) return [xs];
  return xs.flatMap((x, i) => permutations([...xs.slice(0, i), ...xs.slice(i + 1)]).map((rest) => [x, ...rest]));
}

/** Every valid tree of `ids` in `template`: the best J (and how many trees exist). */
export function bruteForce(input: PlaceInput): { best: number; tree: Record<string, string> | null } {
  const ids = [...Object.keys(input.old), input.add];
  const n = ids.length;
  let best = -Infinity;
  let bestTree: Record<string, string> | null = null;
  const parent = new Array<number>(n).fill(-1);
  const rec = (i: number) => {
    if (i === n) {
      // acyclic?
      for (let x = 0; x < n; x++) {
        let c = parent[x];
        let steps = 0;
        while (c >= 0 && steps <= n) {
          c = parent[c];
          steps++;
        }
        if (steps > n) return;
      }
      const kids = Array.from({ length: n + 1 }, () => [] as number[]);
      for (let x = 0; x < n; x++) kids[parent[x] < 0 ? n : parent[x]].push(x);
      if (kids[n].length > input.template.R || kids.slice(0, n).some((k) => k.length > input.template.b)) return;
      const lists = kids.map((k, owner) => ({ owner, perms: permutations(k) }));
      const choice = new Array<number>(lists.length).fill(0);
      const assign = () => {
        const tree: Record<string, string> = {};
        const walk = (owner: number, slot: string | null): boolean => {
          const order = lists[owner].perms[choice[owner]];
          for (let k = 0; k < order.length; k++) {
            const s = childSlot(slot, k + 1);
            if (s.split('.').length > input.template.D) return false;
            tree[ids[order[k]]] = s;
            if (!walk(order[k], s)) return false;
          }
          return true;
        };
        if (!walk(n, null)) return;
        if (broken(tree, input.template, input.pair)) return;
        const v = valueOf(input, tree);
        if (v > best + 1e-12) {
          best = v;
          bestTree = tree;
        }
      };
      const loop = (j: number) => {
        if (j === lists.length) return assign();
        for (let c = 0; c < lists[j].perms.length; c++) {
          choice[j] = c;
          loop(j + 1);
        }
      };
      loop(0);
      return;
    }
    for (let p = -1; p < n; p++) {
      if (p === i) continue;
      parent[i] = p;
      rec(i + 1);
    }
  };
  rec(0);
  return { best, tree: bestTree };
}

export function randomSession(seed: number, n: number, template: Template) {
  const r = rng(seed);
  const ids = Array.from({ length: n }, (_, i) => `q${i}`);
  // Scores with some structure (topics) plus noise, as a judge would give.
  const topic = ids.map(() => Math.floor(r() * 3));
  const root: Record<string, number> = {};
  const pair: Record<string, number> = {};
  for (const q of ids) root[q] = 1 + Math.floor(r() * 5);
  for (const p of ids)
    for (const q of ids) {
      if (p === q) continue;
      const base = topic[ids.indexOf(p)] === topic[ids.indexOf(q)] ? 3 : 1;
      pair[`${p}>${q}`] = Math.max(1, Math.min(5, base + Math.floor(r() * 3) - (r() < 0.3 ? 1 : 0)));
    }
  const revisits: Record<string, number> = {};
  for (const q of ids) revisits[q] = r() < 0.25 ? 1 + Math.floor(r() * 3) : 0;
  return { ids, template, root: (q: string) => root[q], pair: (p: string, q: string) => pair[`${p}>${q}`] ?? 1, revisits: (q: string) => revisits[q] };
}

