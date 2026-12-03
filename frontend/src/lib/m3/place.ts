import { childSlot, compareSlots, parentSlot, positionOf, slotsOf, V2, type Params, type Template } from './template';

/**
 * One M3 step (`research/m3-tree/SPEC_M3_TREE.md` §3.3–3.5): a new prompt arrives and ALL prompts
 * of the chat are placed again into the slot template, maximising
 *
 *   J = alpha * Σ edgeFit(p)                       r(p) in a root slot, a(parent prompt, p) otherwise
 *     - beta  * Σ f[p] * T(slot p)                 navigation time, weighted by how often p was read
 *     - mu    * Σ_old w[p] * d(slot p, old slot p)  moving what the student has seen (w = f)
 *     - F     * [any old prompt moved]
 *
 * subject to: one slot per prompt, one prompt per slot, no prompt under an empty slot, lists fill
 * from the top, a child's fit under its parent ≥ tau (no minimum for roots), capacity R/b/D.
 * Fits are the judge's 1..5 scores rescaled: a = (score - 1) / 4.
 *
 * M3 solves this as an integer program with Gurobi. Here it is solved in the browser, without a
 * solver (ADR-18, the one departure from the integer program):
 *   1. every way to add the new prompt to the old tree: into any position of any list (later
 *      siblings shift down), or taking an existing prompt's place and adopting it as its child;
 *   2. from the best of these, a steepest-ascent local search with compound moves: move a subtree
 *      to any position of any list, swap two subtrees, put one prompt in another's place and
 *      adopt that one as a child;
 *   3. a depth-first branch and bound over the slots, seeded with that result, proves it optimal
 *      or finds a better tree, within a node budget (always finishes for small chats).
 * `exact` says whether step 3 finished. The fixtures of M3 (3, 10, 15 and 25 prompts) are
 * reproduced step by step; `place.test.ts` also compares it with brute force on random instances.
 */

export type Action = 'new_tree' | 'branch' | 'restructure' | 'full';

export interface PlaceInput {
  template: Template;
  params?: Params;
  /** The current tree: prompt id → slot id (placed prompts only). */
  old: Record<string, string>;
  /** The new prompt. */
  add: string;
  /** Judge score 1..5: fit of q as the root of a tree. */
  root: (q: string) => number;
  /** Judge score 1..5: fit of `child` as a child of `parent`. A pair without a score counts as 1. */
  pair: (parent: string, child: string) => number;
  /** How often the student re-read p so far (f = w = 1 + revisits). */
  revisits?: (p: string) => number;
  /** false: old prompts stay where they are (M3's `greedy`, "the simple rule"). */
  allowMoves?: boolean;
  /** Search nodes the exact step may visit (default 60 000). */
  budget?: number;
  /**
   * Milliseconds the whole step may take (default 150): the local search stops at 60 % of it, the
   * exact step at 100 %, each keeping the best tree found so far. Never reached by the M3 cases.
   */
  timeLimitMs?: number;
}

export interface Move {
  id: string;
  from: string;
  to: string;
}

export interface PlaceResult {
  action: Action;
  /** The new tree (unchanged for `full`: the new prompt is not placed). */
  assignment: Record<string, string>;
  moves: Move[];
  /** The prompt the new one hangs under (null: a root, or not placed). */
  parent: string | null;
  objective: number;
  /** The branch and bound finished: the tree is optimal. */
  exact: boolean;
}

const EPS = 1e-9;

/** Compiled instance: prompts are indices 0..n-1, the new prompt is n-1; slots are indices. */
interface Model {
  n: number;
  ids: string[];
  /** Prompt indices in the caller's order of `old` (chronological in the app), the new one last. */
  byAge: number[];
  r: Float64Array;
  /** a[p * n + q]: fit of q under p. */
  a: Float64Array;
  f: Float64Array;
  /** Old slot index per prompt, -1 for the new prompt. */
  old: Int32Array;
  // slots
  R: number;
  b: number;
  D: number;
  T: Float64Array;
  sk: Int32Array;
  sparent: Int32Array;
  sn: Int32Array;
  sdepth: Int32Array;
  /** child slot index of (slot, k-1); roots at rootSlot[k-1]. */
  child: Int32Array;
  rootSlot: Int32Array;
  slotIds: string[];
  p: Params;
}

function compile(input: PlaceInput): Model {
  const p = input.params ?? V2;
  const S = slotsOf(input.template, p);
  const olds = Object.keys(input.old).sort((x, y) => compareSlots(input.old[x], input.old[y]));
  const ids = [...olds, input.add];
  const n = ids.length;
  const byAge = [...Object.keys(input.old), input.add].map((id) => ids.indexOf(id));
  const r = new Float64Array(n);
  const a = new Float64Array(n * n);
  const f = new Float64Array(n);
  const scale = (raw: number | undefined) => ((raw ?? 1) - 1) / 4;
  for (let i = 0; i < n; i++) {
    r[i] = scale(input.root(ids[i]));
    f[i] = 1 + (input.revisits?.(ids[i]) ?? 0);
    for (let j = 0; j < n; j++) a[i * n + j] = i === j ? 0 : scale(input.pair(ids[i], ids[j]));
  }
  const slotIds = S.list.map((s) => s.id);
  const index = new Map(slotIds.map((s, i) => [s, i]));
  const m = slotIds.length;
  const { R, b, D } = input.template;
  const child = new Int32Array(m * b).fill(-1);
  const rootSlot = new Int32Array(R);
  const T = new Float64Array(m);
  const sk = new Int32Array(m);
  const sparent = new Int32Array(m);
  const sn = new Int32Array(m);
  const sdepth = new Int32Array(m);
  S.list.forEach((s, i) => {
    T[i] = s.T;
    sk[i] = s.k;
    sn[i] = s.n;
    sdepth[i] = s.depth;
    sparent[i] = s.parent ? index.get(s.parent)! : -1;
    if (s.parent) child[index.get(s.parent)! * b + s.k - 1] = i;
    else rootSlot[s.k - 1] = i;
  });
  const old = new Int32Array(n).fill(-1);
  olds.forEach((id, i) => {
    const s = index.get(input.old[id]);
    if (s === undefined) throw new Error(`m3: slot ${input.old[id]} of ${id} is not in the template`);
    old[i] = s;
  });
  return { n, ids, byAge, r, a, f, old, R, b, D, T, sk, sparent, sn, sdepth, child, rootSlot, slotIds, p };
}

/* ───────────── The tree as ordered lists ───────────── */

/** Owner -1 is the root list; owner i ≥ 0 is prompt i's list of children. -2: not placed. */
class Forest {
  readonly roots: number[] = [];
  readonly kids: number[][];
  readonly par: Int32Array;

  constructor(n: number) {
    this.kids = Array.from({ length: n }, () => []);
    this.par = new Int32Array(n).fill(-2);
  }

  list(owner: number) {
    return owner === -1 ? this.roots : this.kids[owner];
  }

  clone(): Forest {
    const c = new Forest(this.kids.length);
    c.roots.push(...this.roots);
    this.kids.forEach((k, i) => c.kids[i].push(...k));
    c.par.set(this.par);
    return c;
  }

  detach(x: number): [number, number] {
    const owner = this.par[x];
    const l = this.list(owner);
    const i = l.indexOf(x);
    l.splice(i, 1);
    this.par[x] = -2;
    return [owner, i];
  }

  insert(x: number, owner: number, i: number) {
    this.list(owner).splice(i, 0, x);
    this.par[x] = owner;
  }

  /** Is `a` an ancestor of `x` (or x itself)? */
  above(a: number, x: number): boolean {
    for (let c = x; c >= 0; c = this.par[c]) if (c === a) return true;
    return false;
  }

  placed(x: number) {
    return this.par[x] !== -2;
  }
}

/* ───────────── Objective ───────────── */

/** J of a forest, or -Infinity if it breaks a rule. Every prompt in `need` must be placed. */
function evaluate(M: Model, F: Forest, slotOut?: Int32Array): number {
  const { p, r, a, f, old, n, T, sk, sparent, sn, child, rootSlot, b, R, D } = M;
  if (F.roots.length > R) return -Infinity;
  let J = 0;
  let moved = false;
  let count = 0;
  const visit = (list: number[], slotParent: number, parentNode: number, depth: number): boolean => {
    if (list.length > (parentNode < 0 ? R : b)) return false;
    for (let j = 0; j < list.length; j++) {
      const x = list[j];
      const s = parentNode < 0 ? rootSlot[j] : child[slotParent * b + j];
      const fit = parentNode < 0 ? r[x] : a[parentNode * n + x];
      if (parentNode >= 0 && fit < p.tau - EPS) return false;
      J += p.alpha * fit - p.beta * f[x] * T[s];
      const o = old[x];
      if (o >= 0 && o !== s) {
        moved = true;
        J -= p.mu * f[x] * (sparent[o] === sparent[s] ? Math.abs(sk[s] - sk[o]) / sn[o] : 1);
      }
      if (slotOut) slotOut[x] = s;
      count++;
      const kids = F.kids[x];
      if (kids.length) {
        if (depth >= D) return false;
        if (!visit(kids, s, x, depth + 1)) return false;
      }
    }
    return true;
  };
  if (!visit(F.roots, -1, -1, 1)) return -Infinity;
  if (count !== n) return -Infinity;
  return J - (moved ? p.F : 0);
}

function movedCount(M: Model, F: Forest): number {
  const slot = new Int32Array(M.n);
  evaluate(M, F, slot);
  let c = 0;
  for (let i = 0; i < M.n; i++) if (M.old[i] >= 0 && M.old[i] !== slot[i]) c++;
  return c;
}

/**
 * Better: higher J. Ties (M3 leaves them to the solver; none occur in its cases): fewer moved
 * prompts, then the older prompt in the earlier slot (chronological where the objective is indifferent).
 */
function better(M: Model, J: number, F: Forest, bestJ: number, best: Forest | null): boolean {
  if (!best || J > bestJ + EPS) return true;
  if (J < bestJ - EPS) return false;
  const mf = movedCount(M, F);
  const mb = movedCount(M, best);
  if (mf !== mb) return mf < mb;
  const sf = new Int32Array(M.n);
  const sb = new Int32Array(M.n);
  evaluate(M, F, sf);
  evaluate(M, best, sb);
  for (const i of M.byAge) {
    const c = compareSlots(M.slotIds[sf[i]], M.slotIds[sb[i]]);
    if (c) return c < 0;
  }
  return false;
}

/* ───────────── Starting points: ways to add the new prompt ───────────── */

function fromOld(M: Model): Forest {
  const F = new Forest(M.n);
  const bySlot = new Map<number, number>();
  for (let i = 0; i < M.n; i++) if (M.old[i] >= 0) bySlot.set(M.old[i], i);
  // Slots are listed roots first, then breadth first: parents come before children.
  for (let s = 0; s < M.slotIds.length; s++) {
    const x = bySlot.get(s);
    if (x === undefined) continue;
    const ps = M.sparent[s];
    const owner = ps < 0 ? -1 : bySlot.get(ps);
    if (owner === undefined) throw new Error('m3: a prompt sits under an empty slot');
    F.list(owner).push(x);
    F.par[x] = owner;
  }
  return F;
}

/** Every list a subtree can go to: the root list and each placed prompt's children. */
const owners = (F: Forest) => [-1, ...F.par.reduce<number[]>((o, p, i) => (p !== -2 ? [...o, i] : o), [])];

interface Scored {
  F: Forest;
  J: number;
}

function starts(M: Model, base: Forest, allowMoves: boolean): Scored[] {
  const x = M.n - 1;
  const out: Scored[] = [];
  const consider = (F: Forest) => {
    const J = evaluate(M, F);
    if (J > -Infinity) out.push({ F: F.clone(), J });
  };
  for (const owner of owners(base)) {
    const l = base.list(owner);
    // Greedy keeps old prompts in place: only the end of a list.
    for (let i = allowMoves ? 0 : l.length; i <= l.length; i++) {
      base.insert(x, owner, i);
      consider(base);
      base.detach(x);
    }
  }
  if (!allowMoves) return out;
  // The new prompt takes y's place and adopts y (with its subtree) as its first child.
  for (let y = 0; y < M.n - 1; y++) {
    const F = base.clone();
    const [owner, i] = F.detach(y);
    F.insert(x, owner, i);
    F.insert(y, x, 0);
    consider(F);
  }
  // A full root list: move a root under another prompt first, then open a new tree.
  if (base.roots.length >= M.R) {
    for (const y of [...base.roots]) {
      for (const owner of owners(base)) {
        if (owner === -1 || base.above(y, owner)) continue;
        const F = base.clone();
        F.detach(y);
        const l = F.list(owner);
        for (let i = 0; i <= l.length; i++) {
          F.insert(y, owner, i);
          F.insert(x, -1, F.roots.length);
          consider(F);
          F.detach(x);
          F.detach(y);
        }
      }
    }
  }
  return out;
}

/* ───────────── Local search ───────────── */

/** x and y trade places, each taking over the other's children (works for a parent and its child too). */
function relabel(F: Forest, x: number, y: number): Forest {
  const G = F.clone();
  const swap = (v: number) => (v === x ? y : v === y ? x : v);
  for (let i = 0; i < G.roots.length; i++) G.roots[i] = swap(F.roots[i]);
  for (let i = 0; i < G.kids.length; i++) G.kids[i] = F.kids[swap(i)].map(swap);
  for (let i = 0; i < G.par.length; i++) {
    const p = F.par[swap(i)];
    G.par[i] = p < 0 ? p : swap(p);
  }
  return G;
}

type Step =
  | { kind: 'move'; x: number; owner: number; i: number }
  | { kind: 'swap'; x: number; y: number }
  | { kind: 'relabel'; x: number; y: number }
  | { kind: 'adopt'; x: number; y: number; i: number };

/** Swap two subtrees in place (neither inside the other). Its own inverse. */
function swapSubtrees(F: Forest, x: number, y: number) {
  const ox = F.par[x];
  const oy = F.par[y];
  const lx = F.list(ox);
  const ly = F.list(oy);
  const ix = lx.indexOf(x);
  const iy = ly.indexOf(y);
  lx[ix] = y;
  ly[iy] = x;
  F.par[x] = oy;
  F.par[y] = ox;
}

/** x takes y's place and adopts y as its i-th child. Returns the undo. */
function adopt(F: Forest, x: number, y: number, i: number): () => void {
  const [ox, ix] = F.detach(x);
  const [oy, iy] = F.detach(y);
  F.insert(x, oy, iy);
  F.insert(y, x, i);
  return () => {
    F.detach(y);
    F.detach(x);
    F.insert(y, oy, iy);
    F.insert(x, ox, ix);
  };
}

function apply(F: Forest, s: Step): Forest {
  if (s.kind === 'relabel') return relabel(F, s.x, s.y);
  const G = F.clone();
  if (s.kind === 'move') {
    G.detach(s.x);
    G.insert(s.x, s.owner, s.i);
  } else if (s.kind === 'swap') swapSubtrees(G, s.x, s.y);
  else adopt(G, s.x, s.y, s.i);
  return G;
}

/** Levels below x (0 for a prompt without children). */
function height(F: Forest, x: number): number {
  let h = 0;
  for (const c of F.kids[x]) h = Math.max(h, 1 + height(F, c));
  return h;
}

function depth(F: Forest, x: number): number {
  let d = 1;
  for (let c = F.par[x]; c >= 0; c = F.par[c]) d++;
  return d;
}

/**
 * Steepest ascent over the four kinds of step. Steps that obviously break a rule (a full list, a
 * fit below tau, too deep) are skipped before they are scored.
 */
function climb(M: Model, start: Scored, deadline: number): Scored {
  let F = start.F.clone();
  let J = start.J;
  const { n, a, p, R, b, D } = M;
  const fitOk = (parent: number, x: number) => parent < 0 || a[parent * n + x] >= p.tau - EPS;
  for (let round = 0; round < 50 && performance.now() < deadline; round++) {
    let bestJ = J;
    let best: Step | null = null;
    const offer = (gJ: number, s: () => Step) => {
      if (gJ > bestJ + EPS) {
        bestJ = gJ;
        best = s();
      }
    };
    const placed: number[] = [];
    for (let i = 0; i < n; i++) if (F.placed(i)) placed.push(i);
    const dep = new Int32Array(n);
    const hei = new Int32Array(n);
    for (const x of placed) {
      dep[x] = depth(F, x);
      hei[x] = height(F, x);
    }
    const lists = [-1, ...placed];
    // Move a subtree to any position of any list.
    for (const x of placed) {
      const [o0, i0] = F.detach(x);
      for (const owner of lists) {
        if (!fitOk(owner, x)) continue;
        if (owner >= 0 && (F.above(x, owner) || dep[owner] + 1 + hei[x] > D)) continue;
        const l = F.list(owner);
        if (l.length >= (owner < 0 ? R : b)) continue;
        for (let i = 0; i <= l.length; i++) {
          if (owner === o0 && i === i0) continue;
          F.insert(x, owner, i);
          offer(evaluate(M, F), () => ({ kind: 'move', x, owner, i }));
          F.detach(x);
        }
      }
      F.insert(x, o0, i0);
    }
    if (performance.now() > deadline) break;
    for (let u = 0; u < placed.length; u++) {
      for (let v = u + 1; v < placed.length; v++) {
        const x = placed[u];
        const y = placed[v];
        // Swap two subtrees.
        if (!F.above(x, y) && !F.above(y, x) && fitOk(F.par[y], x) && fitOk(F.par[x], y)) {
          swapSubtrees(F, x, y);
          offer(evaluate(M, F), () => ({ kind: 'swap', x, y }));
          swapSubtrees(F, x, y);
        }
        // Two prompts trade places; the children stay in their slots (so they change parent, not slot).
        const G = relabel(F, x, y);
        offer(evaluate(M, G), () => ({ kind: 'relabel', x, y }));
      }
    }
    if (performance.now() > deadline) break;
    // x takes y's place and adopts y as a child (any position among x's children).
    for (const x of placed) {
      for (const y of placed) {
        if (x === y || F.above(x, y) || !fitOk(x, y) || F.kids[x].length >= b) continue;
        const py = F.par[y] === x ? F.par[x] : F.par[y];
        if (!fitOk(py, x)) continue;
        const undo = adopt(F, x, y, 0);
        F.detach(y);
        for (let i = 0; i <= F.kids[x].length; i++) {
          F.insert(y, x, i);
          offer(evaluate(M, F), () => ({ kind: 'adopt', x, y, i }));
          F.detach(y);
        }
        F.insert(y, x, 0);
        undo();
      }
    }
    if (!best) break;
    F = apply(F, best);
    J = bestJ;
  }
  return { F, J };
}

/* ───────────── Exact: branch and bound over the slots ───────────── */

function exact(M: Model, incumbent: Scored | null, budget: number, deadline: number): { best: Scored | null; done: boolean } {
  const { n, p, r, a, f, old, T, sk, sparent, sn, slotIds, b } = M;
  const m = slotIds.length;
  // Optimistic value of each prompt: best fit it could have anywhere, cheapest slot, no move cost.
  const maxFit = new Float64Array(n);
  for (let q = 0; q < n; q++) {
    let best = r[q];
    for (let s = 0; s < n; s++) if (s !== q && a[s * n + q] >= p.tau - EPS) best = Math.max(best, a[s * n + q]);
    maxFit[q] = best;
  }
  const optimistic = new Float64Array(n);
  for (let q = 0; q < n; q++) {
    let best = -Infinity;
    for (let s = 0; s < m; s++) {
      const fit = sparent[s] < 0 ? r[q] : maxFit[q];
      let v = p.alpha * fit - p.beta * f[q] * T[s];
      const o = old[q];
      if (o >= 0 && o !== s) v -= p.mu * f[q] * (sparent[o] === sparent[s] ? Math.abs(sk[s] - sk[o]) / sn[o] : 1);
      if (v > best) best = v;
    }
    optimistic[q] = best;
  }
  const occupant = new Int32Array(m).fill(-1);
  const slotOf = new Int32Array(n).fill(-1);
  let bestJ = incumbent ? incumbent.J : -Infinity;
  let bestSlots: Int32Array | null = null;
  let nodes = 0;
  let aborted = false;
  let remaining = 0;
  for (let q = 0; q < n; q++) remaining += optimistic[q];

  // Slot order: roots, then breadth first (parents before children, previous siblings first).
  const rec = (s: number, J: number, left: number, moved: boolean, rest: number) => {
    if (aborted) return;
    if (++nodes > budget || ((nodes & 1023) === 0 && performance.now() > deadline)) {
      aborted = true;
      return;
    }
    if (left === 0) {
      const total = J - (moved ? p.F : 0);
      if (total > bestJ + EPS) {
        bestJ = total;
        bestSlots = slotOf.slice();
      }
      return;
    }
    if (s >= m) return;
    if (J + rest - (moved ? p.F : 0) <= bestJ + EPS) return;
    const ps = sparent[s];
    const prevFree = sk[s] > 1 && occupant[s - 1] < 0;
    const parentFree = ps >= 0 && occupant[ps] < 0;
    if (prevFree || parentFree) return rec(s + 1, J, left, moved, rest);
    const parent = ps >= 0 ? occupant[ps] : -1;
    for (let q = 0; q < n; q++) {
      if (slotOf[q] >= 0) continue;
      const fit = parent < 0 ? r[q] : a[parent * n + q];
      if (parent >= 0 && fit < p.tau - EPS) continue;
      let v = p.alpha * fit - p.beta * f[q] * T[s];
      const o = old[q];
      const mv = o >= 0 && o !== s;
      if (mv) v -= p.mu * f[q] * (sparent[o] === sparent[s] ? Math.abs(sk[s] - sk[o]) / sn[o] : 1);
      occupant[s] = q;
      slotOf[q] = s;
      rec(s + 1, J + v, left - 1, moved || mv, rest - optimistic[q]);
      occupant[s] = -1;
      slotOf[q] = -1;
      if (aborted) return;
    }
    rec(s + 1, J, left, moved, rest);
  };
  void b;
  rec(0, 0, n, false, remaining);
  if (!bestSlots) return { best: incumbent, done: !aborted };
  // Rebuild a forest from the slots.
  const F = new Forest(n);
  const found = bestSlots as Int32Array;
  const at = new Map<number, number>();
  for (let q = 0; q < n; q++) at.set(found[q], q);
  for (let s = 0; s < m; s++) {
    const q = at.get(s);
    if (q === undefined) continue;
    const owner = sparent[s] < 0 ? -1 : at.get(sparent[s])!;
    F.list(owner).push(q);
    F.par[q] = owner;
  }
  return { best: { F, J: evaluate(M, F) }, done: !aborted };
}

/**
 * Ties (equal J, equal number of moved prompts): swap sibling subtrees so that an older prompt
 * comes before a newer one where the objective does not care. Deterministic, and chronological.
 */
function polish(M: Model, start: Scored): Scored {
  const F = start.F.clone();
  const age = new Int32Array(M.n);
  M.byAge.forEach((i, k) => (age[i] = k));
  const moved = movedCount(M, F);
  for (let changed = true, guard = 0; changed && guard < 100; guard++) {
    changed = false;
    for (const owner of [-1, ...F.par.reduce<number[]>((o, p, i) => (p !== -2 ? [...o, i] : o), [])]) {
      const l = F.list(owner);
      for (let i = 0; i < l.length; i++)
        for (let j = i + 1; j < l.length; j++) {
          const x = l[i];
          const y = l[j];
          if (age[y] >= age[x]) continue;
          swapSubtrees(F, x, y);
          if (Math.abs(evaluate(M, F) - start.J) <= EPS && movedCount(M, F) <= moved) changed = true;
          else swapSubtrees(F, x, y);
        }
    }
  }
  return { F, J: evaluate(M, F) };
}

/* ───────────── The step ───────────── */

export function place(input: PlaceInput): PlaceResult {
  const t0 = performance.now();
  const limit = input.timeLimitMs ?? 150;
  const M = compile(input);
  const allowMoves = input.allowMoves ?? true;
  const base = fromOld(M);
  const oldAssignment = { ...input.old };
  const unchanged = (): PlaceResult => ({ action: 'full', assignment: oldAssignment, moves: [], parent: null, objective: valueOf(input, oldAssignment), exact: true });

  const candidates = starts(M, base, allowMoves).sort((x, y) => y.J - x.J);
  let best: Scored | null = null;
  const take = (c: Scored) => {
    if (better(M, c.J, c.F, best?.J ?? -Infinity, best?.F ?? null)) best = c;
  };
  if (!allowMoves) {
    candidates.forEach(take);
  } else {
    // Local search from the best few starts (they differ in kind: shifts, adoptions, new trees).
    for (const c of candidates.slice(0, 3)) take(climb(M, c, t0 + 0.6 * limit));
  }
  let isExact = !allowMoves;
  if (allowMoves) {
    const ex = exact(M, best, input.budget ?? 60_000, t0 + limit);
    if (ex.best) take(ex.best);
    isExact = ex.done;
  }
  if (!best) return { ...unchanged(), exact: isExact };
  const chosen = allowMoves ? polish(M, best as Scored) : (best as Scored);
  const slot = new Int32Array(M.n);
  evaluate(M, chosen.F, slot);
  const assignment: Record<string, string> = {};
  for (let i = 0; i < M.n; i++) assignment[M.ids[i]] = M.slotIds[slot[i]];
  const moves: Move[] = [];
  for (let i = 0; i < M.n - 1; i++) if (assignment[M.ids[i]] !== input.old[M.ids[i]]) moves.push({ id: M.ids[i], from: input.old[M.ids[i]], to: assignment[M.ids[i]] });
  const ps = parentSlot(assignment[input.add]);
  const parent = ps ? (Object.keys(assignment).find((id) => assignment[id] === ps) ?? null) : null;
  const action: Action = moves.length ? 'restructure' : ps ? 'branch' : 'new_tree';
  return { action, assignment, moves, parent, objective: chosen.J, exact: isExact };
}

/**
 * J of a given tree against the old one (prompts in `tree`; `input.old` gives the move costs).
 * Used for reporting the value of an unchanged tree in a `full` step, as M3 does, and by tests.
 */
export function valueOf(input: Omit<PlaceInput, 'add'> & { add?: string }, tree: Record<string, string>): number {
  const p = input.params ?? V2;
  const S = slotsOf(input.template, p);
  const at = new Map(Object.entries(tree).map(([id, s]) => [s, id]));
  const fit = (raw: number | undefined) => ((raw ?? 1) - 1) / 4;
  let J = 0;
  let moved = false;
  for (const [id, s] of Object.entries(tree)) {
    const slot = S.byId.get(s)!;
    const f = 1 + (input.revisits?.(id) ?? 0);
    const ps = parentSlot(s);
    J += p.alpha * (ps ? fit(input.pair(at.get(ps)!, id)) : fit(input.root(id))) - p.beta * f * slot.T;
    const o = input.old[id];
    if (o !== undefined && o !== s) {
      moved = true;
      const os = S.byId.get(o)!;
      J -= p.mu * f * (os.parent === slot.parent ? Math.abs(slot.k - os.k) / os.n : 1);
    }
  }
  return J - (moved ? p.F : 0);
}

/** Check the hard rules of a tree (C1–C4, C8, capacity). Returns the first broken rule, or null. */
export function broken(tree: Record<string, string>, template: Template, pair: PlaceInput['pair'], tau = V2.tau): string | null {
  const S = slotsOf(template);
  const at = new Map<string, string>();
  for (const [id, s] of Object.entries(tree)) {
    if (!S.byId.has(s)) return `${id}: no slot ${s}`;
    if (at.has(s)) return `${s}: two prompts`;
    at.set(s, id);
  }
  for (const [s, id] of at) {
    const ps = parentSlot(s);
    if (ps && !at.has(ps)) return `${id}: under the empty slot ${ps}`;
    const k = positionOf(s);
    if (k > 1 && !at.has(childSlot(ps, k - 1))) return `${id}: gap before ${s}`;
    if (ps && (pair(at.get(ps)!, id) - 1) / 4 < tau - EPS) return `${id}: fit under ${at.get(ps)} below tau`;
  }
  return null;
}
