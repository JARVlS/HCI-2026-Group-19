/**
 * The M3 slot template (HCI Milestone 3, `research/m3-tree/SPEC_M3_TREE.md` §3.2–3.4): a fixed
 * sidebar tree of R root slots, b child slots per slot and depth D. Slot ids are paths of
 * 1-based positions: `S2` (second root), `S2.3` (its third child), `S2.3.1`.
 *
 * Navigation time (`template.py` l.84-111): reading and pointing at the k-th item of a list costs
 *   L(k) = tau_C + fitts_a + t_r*k + fitts_b*log2(2k+1)
 * and T(s) sums L over every list on the path to s. In the `fold` variant only `visible` items of a
 * list are shown, the rest sit behind a "▸ more" row: position k > visible costs L(visible+1) + L(k-visible).
 *
 * Move distance (`template.py` l.72-81): 0 for the same slot, |k - k0| / n within the same parent
 * slot (n = R for the root list, b otherwise), 1 for anything else.
 */

export interface Template {
  /** Root slots (trees per chat). */
  R: number;
  /** Child slots per node. */
  b: number;
  /** Depth (a root is depth 1). */
  D: number;
  /** Fold variant: items per list before a "▸ more" row. Omitted: every item is visible. */
  visible?: number;
}

/** The `implementation` branch of M3 (default): 4 / 3 / 3 = 52 slots. */
export const IMPLEMENTATION: Template = { R: 4, b: 3, D: 3 };
/** The `fold` branch of M3: 2 / 4 / 3 = 42 slots, 3 visible per list. */
export const FOLD: Template = { R: 2, b: 4, D: 3, visible: 3 };

export const TEMPLATES = { implementation: IMPLEMENTATION, fold: FOLD } as const;
export type TemplateName = keyof typeof TEMPLATES;

/** The user-behaviour constants of T(s) (config.yaml `user`). */
export interface NavParams {
  t_r: number;
  tau_C: number;
  fitts_a: number;
  fitts_b: number;
}

/** The objective's weights and the minimum child fit (config.yaml `weights`, `tau`). */
export interface Weights {
  alpha: number;
  beta: number;
  mu: number;
  F: number;
  tau: number;
}

export type Params = NavParams & Weights;

/** M3 formulation v2, the values of `config.yaml` on both branches. */
export const V2: Params = { t_r: 0.25, tau_C: 0.07, fitts_a: 0, fitts_b: 0.22, alpha: 1, beta: 0.25, mu: 0.3, F: 0.2, tau: 0.25 };

export interface Slot {
  id: string;
  parent: string | null;
  /** 1-based position in its list. */
  k: number;
  /** 1 for a root. */
  depth: number;
  /** Navigation time in seconds. */
  T: number;
  /** Length of its list (R for roots, b otherwise): the denominator of the move distance. */
  n: number;
}

export interface Slots {
  template: Template;
  byId: Map<string, Slot>;
  /** Every slot, roots first, then breadth first. */
  list: Slot[];
}

const cache = new Map<string, Slots>();

/** Cost of reading and pointing at position k of a list. */
export function listCost(k: number, p: NavParams, visible = Infinity): number {
  const L = (j: number) => p.tau_C + p.fitts_a + p.t_r * j + p.fitts_b * Math.log2(2 * j + 1);
  return k <= visible ? L(k) : L(visible + 1) + L(k - visible);
}

export function slotsOf(t: Template, p: NavParams = V2): Slots {
  const key = JSON.stringify([t, p.t_r, p.tau_C, p.fitts_a, p.fitts_b]);
  const hit = cache.get(key);
  if (hit) return hit;
  const list: Slot[] = [];
  let level: Slot[] = [];
  for (let k = 1; k <= t.R; k++) level.push({ id: `S${k}`, parent: null, k, depth: 1, T: listCost(k, p, t.visible), n: t.R });
  for (let d = 1; d <= t.D; d++) {
    list.push(...level);
    if (d === t.D) break;
    const next: Slot[] = [];
    for (const s of level) for (let k = 1; k <= t.b; k++) next.push({ id: `${s.id}.${k}`, parent: s.id, k, depth: d + 1, T: s.T + listCost(k, p, t.visible), n: t.b });
    level = next;
  }
  const out: Slots = { template: t, byId: new Map(list.map((s) => [s.id, s])), list };
  cache.set(key, out);
  return out;
}

/** Move distance between two slots. */
export function distance(S: Slots, s: string, s0: string): number {
  if (s === s0) return 0;
  const a = S.byId.get(s);
  const b = S.byId.get(s0);
  if (!a || !b) return 1;
  return a.parent === b.parent ? Math.abs(a.k - b.k) / b.n : 1;
}

/** Slot id of the k-th (1-based) item of a list: the root list (parent null) or the children of `parent`. */
export const childSlot = (parent: string | null, k: number) => (parent ? `${parent}.${k}` : `S${k}`);

/** The parent slot of a slot id, or null for a root slot. */
export const parentSlot = (slot: string) => {
  const i = slot.lastIndexOf('.');
  return i < 0 ? null : slot.slice(0, i);
};

/** 1-based position of a slot in its list. */
export const positionOf = (slot: string) => Number(slot.slice(slot.lastIndexOf('.') + 1).replace(/^S/, ''));

/** Depth of a slot (1 for a root). */
export const depthOf = (slot: string) => slot.split('.').length;

/** Compare two slot ids in reading order (S1, S1.1, S1.1.1, S1.2, …, S2). */
export function compareSlots(a: string, b: string): number {
  const x = a.slice(1).split('.').map(Number);
  const y = b.slice(1).split('.').map(Number);
  for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return x[i] - y[i];
  return x.length - y.length;
}
