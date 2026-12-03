"""Independent re-implementation of the M3 tree logic from the written spec (HiGHS via scipy).

Reads only YAML/JSON data from the cloned repo; imports and executes nothing from it.
Usage: python -I reimpl.py <m3 dir>
"""
import json
import math
import sys

import numpy as np
import yaml
from scipy.optimize import Bounds, LinearConstraint, milp

ALPHA, BETA, MU, F_COST, TAU = 1.0, 0.25, 0.3, 0.2, 0.25
T_R, T_C, FB = 0.25, 0.07, 0.22


def slots(R, b, D, visible):
    def L(k):
        return T_C + T_R * k + FB * math.log2(2 * k + 1)

    def ell(k):
        return L(k) if k <= visible else L(visible + 1) + L(k - visible)

    out, level = {}, [(f"S{k}", None, k, ell(k)) for k in range(1, R + 1)]
    for d in range(1, D + 1):
        for sid, par, k, T in level:
            prev = None if k == 1 else (f"S{k-1}" if par is None else f"{par}.{k-1}")
            out[sid] = dict(parent=par, k=k, prev=prev, T=T, n=R if par is None else b)
        if d < D:
            level = [(f"{s}.{k}", s, k, T + ell(k)) for s, _, _, T in level for k in range(1, b + 1)]
    return out


def dist(S, s, s0):
    if s == s0:
        return 0.0
    if S[s]["parent"] == S[s0]["parent"]:
        return abs(S[s]["k"] - S[s0]["k"]) / S[s0]["n"]
    return 1.0


def load(path):
    d = yaml.safe_load(open(path))
    parent, title = {}, {}

    def walk(n, par):
        parent[n["id"]], title[n["id"]] = par, n["title"]
        for c in n.get("children", []):
            walk(c, n["id"])

    for t in d["trees"]:
        walk(t, None)
    return dict(parent=parent, title=title, arrival=[e["id"] for e in d["arrival_order"]],
                expect={e["id"]: e["expect"] for e in d["arrival_order"]},
                revisits=[(r["step"], r["prompt"]) for r in d["revisits"]])


def ancestors(P, q):
    out = []
    while P[q] is not None:
        q = P[q]
        out.append(q)
    return out


def fit_raw(P, p, q):
    if P[q] == p:
        return 5
    if p in ancestors(P, q):
        return 4
    if q in ancestors(P, p):
        return 1
    root = lambda v: ([v] + ancestors(P, v))[-1]
    return 3 if root(p) == root(q) else 1


def a_(P, p, q):
    return 0.0 if p == q else (fit_raw(P, p, q) - 1) / 4


def r_(P, q):
    return ((5 if P[q] is None else 2) - 1) / 4


def parts(S, P, tree, old, f):
    at = {s: p for p, s in tree.items()}
    fit = sum(r_(P, p) if S[s]["parent"] is None else a_(P, at[S[s]["parent"]], p) for p, s in tree.items())
    nav = sum(f.get(p, 1) * S[s]["T"] for p, s in tree.items())
    moved = [p for p in old if tree[p] != old[p]]
    move = sum(f[p] * dist(S, tree[p], old[p]) for p in moved)
    return ALPHA * fit - BETA * nav - MU * move - (F_COST if moved else 0)


def solve(S, P, old, new, f, greedy, cuts=()):
    ps, ss = list(old) + [new], list(S)
    np_, ns = len(ps), len(ss)
    X = lambda i, j: i * ns + j
    G = lambda j: np_ * ns + j
    Z = np_ * ns + ns
    nv = Z + 1
    sidx = {s: j for j, s in enumerate(ss)}
    c = np.zeros(nv)  # minimise the negative objective
    for i, p in enumerate(ps):
        for j, s in enumerate(ss):
            v = BETA * f[p] * S[s]["T"]
            if p in old:
                v += MU * f[p] * dist(S, s, old[p])
            c[X(i, j)] = v
    for j in range(ns):
        c[G(j)] = -ALPHA
    c[Z] = F_COST
    rows, lo, hi = [], [], []

    def add(coefs, l, h):
        row = np.zeros(nv)
        for k, v in coefs:
            row[k] += v
        rows.append(row)
        lo.append(l)
        hi.append(h)

    occ = lambda j, sgn=1: [(X(i, j), sgn) for i in range(np_)]
    for i in range(np_):
        add([(X(i, j), 1) for j in range(ns)], 1, 1)
    for j, s in enumerate(ss):
        add(occ(j), -np.inf, 1)
        sl = S[s]
        if sl["parent"]:
            add(occ(j) + occ(sidx[sl["parent"]], -1), -np.inf, 0)
        if sl["prev"]:
            add(occ(j) + occ(sidx[sl["prev"]], -1), -np.inf, 0)
        for i, q in enumerate(ps):
            if sl["parent"]:
                par = sidx[sl["parent"]]
                add([(G(j), 1), (X(i, j), 1)] + [(X(h, par), -a_(P, p, q)) for h, p in enumerate(ps)],
                    -np.inf, 1)
            else:
                add([(G(j), 1), (X(i, j), 1)], -np.inf, r_(P, q) + 1)
        add([(G(j), 1)] + occ(j, -1), -np.inf, 0)
        if sl["parent"]:
            add([(G(j), 1)] + occ(j, -TAU), 0, np.inf)
    for i, p in enumerate(ps):
        if p in old:
            add([(X(i, sidx[old[p]]), -1), (Z, -1)], -np.inf, -1)
            if greedy:
                add([(X(i, sidx[old[p]]), 1)], 1, 1)
    for tree in cuts:  # forbid an already found tree
        add([(X(i, sidx[tree[p]]), 1) for i, p in enumerate(ps)], -np.inf, np_ - 1)
    integrality = np.ones(nv)
    for j in range(ns):
        integrality[G(j)] = 0
    res = milp(c, constraints=LinearConstraint(np.array(rows), lo, hi), integrality=integrality,
               bounds=Bounds(0, 1), options={"mip_rel_gap": 0.0, "time_limit": 120})
    if res.x is None:
        return None
    return {p: ss[j] for i, p in enumerate(ps) for j in range(ns) if res.x[X(i, j)] > 0.5}


def run(sess, S, method, check_ties=False):
    P, tree, total, recs = sess["parent"], {}, 0.0, []
    for t, new in enumerate(sess["arrival"], 1):
        old = dict(tree)
        f = {p: 1.0 + sum(1 for s, q in sess["revisits"] if q == p and s <= t) for p in list(old) + [new]}
        if method == "chronological":
            free = [s for s in S if s not in old.values()]
            res = {**old, new: free[0]} if free else None
        else:
            res = solve(S, P, old, new, f, method == "greedy")
        ties = []
        if res is None:  # unplaced; the repo still scores the unchanged tree for this step
            action, moves = "full", []
            val = parts(S, P, tree, old, f)
            total += val
        else:
            tree = res
            moves = [[p, old[p], tree[p]] for p in old if tree[p] != old[p]]
            action = "restructure" if moves else "new_tree" if S[tree[new]]["parent"] is None else "branch"
            val = parts(S, P, tree, old, f)
            total += val
            if check_ties and method == "ip":
                other = solve(S, P, old, new, f, False, cuts=[res])
                if other and parts(S, P, other, old, f) > val - 1e-7:
                    ties.append(other)
        if method == "chronological" and res is not None:
            action = "new_tree" if S[tree[new]]["parent"] is None else "branch"
        recs.append(dict(step=t, new=new, action=action, moves=moves, slot=tree.get(new), tree=dict(tree),
                         objective=round(val, 4), tied_alternative=ties))
    at = {s: p for p, s in tree.items()}
    parent_of = {p: at.get(S[s]["parent"]) for p, s in tree.items()}
    acc = sum(1 for p in sess["arrival"] if p in tree and parent_of[p] == P[p]) / len(sess["arrival"])
    return recs, total, acc


def main():
    root = sys.argv[1]
    cases = {
        "impl25": (f"{root}/repo/data/ideal_tree.yaml", (4, 3, 3, 99)),
        "impl15": (f"{root}/repo/data/ideal_tree_15.yaml", (4, 3, 3, 99)),
        "fold10": (f"{root}/fold/deliverables/UIOptimization/session.yaml", (2, 4, 3, 3)),
    }
    exports = {"impl25": f"{root}/repo/prototype_export/ip/session.json",
               "fold10": f"{root}/fold/deliverables/UIOptimization/export/ip_session.json"}
    fixtures = {}
    for name, (path, shape) in cases.items():
        sess, S = load(path), slots(*shape)
        fixtures[name] = {"template": dict(zip(("R", "b", "D", "visible"), shape)),
                          "revisits": sess["revisits"], "titles": sess["title"]}
        for method in ("chronological", "greedy", "ip"):
            recs, total, acc = run(sess, S, method, check_ties=True)
            wrong_action = [r["step"] for r in recs if r["action"] != sess["expect"][r["new"]]]
            print(f"{name:7} {method:13} sum={total:9.3f} parent_acc={acc:.2f} "
                  f"actions!=expected at {len(wrong_action)} steps "
                  f"restructures={[r['step'] for r in recs if r['action'] == 'restructure']} "
                  f"ties={[r['step'] for r in recs if r['tied_alternative']]}", flush=True)
            fixtures[name][method] = recs
            if method == "ip" and name in exports:
                exp = json.load(open(exports[name]))["steps"]
                diff = [r["step"] for r, e in zip(recs, exp)
                        if r["tree"] != {n["prompt_id"]: n["slot"] for n in e["tree"]}]
                print(f"{name:7} steps whose tree differs from the committed export: {diff}")
    json.dump(fixtures, open(f"{root}/fixtures_reimpl.json", "w"), indent=1)


main()
