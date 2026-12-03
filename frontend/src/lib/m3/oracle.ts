/**
 * M3's oracle judge (`judge.py` l.19-58; SPEC §3.6): fit scores derived from a hand-made ideal tree.
 *   pair(p, q) = 5 if p is q's ideal parent, 4 if p is a higher ancestor of q, 1 if q is an
 *                ancestor of p, 3 if both are in the same ideal tree, 1 otherwise
 *   root(q)    = 5 for an ideal root, else 2
 * Used by the tests (the M3 fixtures) and by the scripted provider's demo judge.
 */
export type IdealParents = Record<string, string | null>;

function ancestors(P: IdealParents, q: string): string[] {
  const out: string[] = [];
  for (let c = P[q]; c != null; c = P[c]) out.push(c);
  return out;
}

const rootOf = (P: IdealParents, q: string) => ancestors(P, q).at(-1) ?? q;

export function oraclePair(P: IdealParents, p: string, q: string): number {
  if (p === q) return 1;
  if (P[q] === p) return 5;
  if (ancestors(P, q).includes(p)) return 4;
  if (ancestors(P, p).includes(q)) return 1;
  return rootOf(P, p) === rootOf(P, q) ? 3 : 1;
}

export const oracleRoot = (P: IdealParents, q: string) => (P[q] == null ? 5 : 2);
