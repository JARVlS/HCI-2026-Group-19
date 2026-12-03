"""Build the compact M3 fixture for the frontend tests from the YAML cases and the verified re-implementation."""
import json, sys, yaml
S = sys.argv[1]; out = sys.argv[2]
cases = {"impl25": f"{S}/repo/data/ideal_tree.yaml", "impl15": f"{S}/repo/data/ideal_tree_15.yaml",
         "fold10": f"{S}/fold/deliverables/UIOptimization/session.yaml"}
fx = json.load(open(f"{S}/fixtures_reimpl.json"))
res = {}
for name, path in cases.items():
    d = yaml.safe_load(open(path))
    prompts = []
    def walk(n, par):
        prompts.append({"id": n["id"], "parent": par, "title": n["title"], "text": n["text"]})
        for c in n.get("children", []): walk(c, n["id"])
    for t in d["trees"]: walk(t, None)
    f = fx[name]
    def steps(m):
        return [{"step": r["step"], "new": r["new"], "action": r["action"], "moves": r["moves"], "slot": r["slot"],
                 "tree": r["tree"], "objective": r["objective"]} for r in f[m]]
    res[name] = {"template": f["template"], "prompts": prompts,
                 "arrival": [e["id"] for e in d["arrival_order"]],
                 "expect": {e["id"]: e["expect"] for e in d["arrival_order"]},
                 "revisits": f["revisits"], "ip": steps("ip"), "greedy": steps("greedy")}
json.dump(res, open(out, "w"), indent=0, separators=(",", ":"))
