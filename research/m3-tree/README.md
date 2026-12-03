# M3 tree-building logic: spec and fixtures

What Arbor's trees are built from since 3 Dec 2026 (IMPLEMENTATION_PLAN.md, ADR-18): the
tree-building logic of our HCI Milestone 3 (team repo `jonas6101/HCI-M3`, branches
`implementation` and `fold`), ported to TypeScript in `frontend/src/lib/m3/`.

| File | What it is |
|---|---|
| `SPEC_M3_TREE.md` | The specification of M3's logic, written from the M3 repo (formulation v2, both branches, the worked examples, what M3 leaves open). Read this first. |
| `data/impl25.yaml`, `data/impl15.yaml` | The 25- and 15-prompt cases of branch `implementation` (`data/ideal_tree*.yaml` there): ideal tree, arrival order, revisits. |
| `data/fold10.yaml` | The 10-prompt case of branch `fold` (`deliverables/UIOptimization/session.yaml`). |
| `data/config.yaml` | M3's parameters (v2): template, navigation model, weights, tau. |
| `fixtures_reimpl.json` | Every step of the three cases for the methods `chronological`, `greedy` and `ip`, from an independent re-implementation with an exact MILP solver (HiGHS). It reproduces the objective sums, parent accuracies and restructure steps the M3 repo reports, and the committed exports of the 25- and 10-prompt cases tree for tree. |
| `tools/reimpl.py` | That re-implementation (Python, scipy/HiGHS). It reads the YAML cases; written against the M3 clone's paths (`repo/data/…`, `fold/…`). |
| `tools/mkfix.py` | Builds `frontend/src/lib/m3/fixtures/m3cases.json` (the compact fixture the frontend tests use) from the YAML cases and `fixtures_reimpl.json`. |

The frontend tests (`frontend/src/lib/m3/place.test.ts`) replay every step of the three cases with
the oracle judge and check tree, action, moves and objective against these fixtures, plus the
3-prompt worked example of M3's `tests/test_ip.py`.
