# Specification: tree-building logic of HCI Milestone 3 (jonas6101/HCI-M3)

All paths are relative to the clone `.../scratchpad/m3/repo` (branch `implementation`, HEAD 7eaf1a9)
unless they start with `fold/` (branch `origin/fold`, 0848f6c, exported to `.../scratchpad/m3/fold`).

Sections marked **[repo]** state what the repository defines. **[check]** is my own verification.
**[suggestion]** is advice of mine, not part of M3.

## 0. Read this first

1. M3 is not an LLM or heuristic classifier. It is an **integer program (slot assignment)** that,
   on every new student prompt, re-places **all** prompts into a **fixed-size sidebar tree**.
2. **No LLM exists in the repo.** Fit scores come from an "oracle" derived from a hand-written ideal
   tree. Titles are hand-written. The LLM judge is only specified (docs/PLAN.md, Phase 6), not built.
   There is **no runtime prompt to copy**.
3. **One node = one student prompt.** No concept/topic nodes, no synthetic parents, no assistant
   answers in the tree, no "attach this message to an existing node".
4. **Two variants** exist (Section 1.1). Same maths, different template and test case. Which one was
   submitted cannot be determined from the repo (no PDF in either).
5. "Arbor" and per-chat knowledge trees are not mentioned. The repo speaks of a sidebar tree of the
   prompts of a study session.

## 1. Files

### 1.1 Branches

| | `implementation` (default, origin/HEAD) | `fold` |
|---|---|---|
| Last commit | 2 Dec 16:45 | 2 Dec 15:24 (branched from c6ca908, 14:57) |
| Template R/b/D | 4 / 3 / 3 = 52 slots | 2 / 4 / 3 = 42 slots, 3 visible per list |
| Fold ("more" row) | no | yes |
| Case | 25 prompts (+ unused 15-prompt version) | 10 prompts |
| Group number in report draft | "Group XX (TODO)" | "Group 19" |
| Self-description | full code base, plan, outputs | "the simplest version that meets every requirement" (fold/docs/PLAN.md) |

`implementation` got five more commits after `fold` was cut, including rewriting the submission text
"for the Milestone 3 instructions".

### 1.2 `implementation`

| Path | What it is |
|---|---|
| `README.md`, `CLAUDE.md` | overview, run instructions, conventions |
| `docs/PLAN.md` | implementation plan; Section 4 = formulation, Phase 6 (l.394-406) = LLM judge spec |
| `config.yaml` | all parameter values |
| `src/prompttree/template.py` | slots, navigation time T(s), move distance d |
| `src/prompttree/model.py` | assignment, validation, session, scores, per-step state |
| `src/prompttree/judge.py` | oracle judge |
| `src/prompttree/ip.py` | the Gurobi model, greedy mode, decoding |
| `src/prompttree/baselines.py` | chronological and human-replay methods |
| `src/prompttree/simulate.py`, `metrics.py`, `result.py` | session loop, what-if sweeps, metrics |
| `src/prompttree/viz.py`, `export.py` | matplotlib figures, JSON export for the M4 prototype |
| `data/ideal_tree.yaml` | 25-prompt case: ideal tree, arrival order, revisits (marked DRAFT) |
| `data/ideal_tree_15.yaml` | 15-prompt version |
| `data/human_incremental.csv` | template for a human-made design, **never filled** |
| `data/scores/oracle.json` | stored oracle scores |
| `report/draft_report.md` | draft of the submission PDF (newest write-up) |
| `report/formulation_v2_draft.md` | full derivation of formulation v2, results (Section 11) |
| `report/{assumptions,outline,references,blog_assets}.md` | parameter justifications, outline, sources |
| `deliverables/UIOptimization/` | `ui_optimization.ipynb` (executed submission), `utils.py`, `visualization.py` (generated from src), `session_data.json`, `requirements.txt` |
| `notebooks/01_data, 02_pipeline, 03_simulation.ipynb` | development notebooks |
| `outputs/figures/*.png`, `outputs/tables/*` | figures and result tables (current, v2) |
| `outputs/runs/oracle/<method>/step_XX.json` | per-step records. **STALE**: formulation v1 numbers (`w`, `parts`) |
| `prototype_export/<method>/session.json` | tree after every step (committed in the v1 era; IP trees still match v2, see 4.4) |
| `scripts/build_submission.py`, `make_notebooks.py` | build tooling |
| `tests/test_ip.py`, `test_template.py` | unit tests, including a 3-prompt worked example |
| `.env.example`, `reference/.gitkeep` | unused LLM key name; the course notebook is missing |

### 1.3 `fold`

`deliverables/UIOptimization/{ui_optimization.ipynb (source of the IP), utils.py, visualization.py,
session.yaml, export/ip_session.json, requirements.txt}`, `report/draft_report.md`, `docs/PLAN.md`,
`tests/test_utils.py`.

## 2. Result and conclusion [repo]

**Winner: `ip`** (judge + full integer program that may move earlier prompts), over `greedy` (same
objective, old prompts frozen) and `chronological` (breadth-first filling, no judge).
The `human` design is required by the assignment but was **never filled in**. There was no user study;
the evidence is a scripted simulation.

`implementation`, 25 prompts (`outputs/tables/summary_oracle.csv`, `report/draft_report.md` l.213-220):

| Method | Objective, sum over steps | Parent accuracy | Same-tree F1 | Nav time [s] | Moved | Intended action |
|---|---|---|---|---|---|---|
| chronological | -85.5 | 0.08 | 0.34 | 67.2 | 0 | 19/25 |
| greedy | 93.5 | 0.76 | 0.93 | 72.4 | 0 | 22/25 |
| **ip** | **119.1** | **1.00** | **1.00** | 71.9 | 3 | **25/25** |

15 prompts (`report/formulation_v2_draft.md` l.254-256): chronological -12.4 / 0.13, greedy 47.5 / 0.73,
ip 56.3 / 1.00.

`fold`, 10 prompts (`fold/report/draft_report.md`, Section 4.3): chronological 5.4 / 0.20; greedy
19.0 / 0.70 with **2 prompts unplaced**; ip 25.1 / 1.00 with 3 moved prompts.

Evidence and caveats as the authors state them:
- IP differs from greedy only in restructure steps: a broad question arrives after its follow-up and
  the IP moves the follow-up under it (25-case steps 5, 17, 21; margins 0.275, 0.056, 0.145).
- Judge noise (+-1 with p = 0.2, 5 seeds): parent accuracy ip 0.90 +- 0.10, greedy 0.74 +- 0.05.
- mu x beta grid: for mu <= 0.32 and beta <= 0.14 the IP reaches the ideal tree; for mu >= 0.80 it
  never moves anything; large beta pulls prompts up under wrong parents (at beta = 1, mu = 0.05:
  45 moves). The default mu = 0.3 is close to the first repair threshold (about 0.36 at step 17).
- Flatter template 6/5/2: faster navigation, accuracy drops to 0.44 for both methods.
- **Accuracy 1.00 is circular**: the oracle scores come from the same ideal tree used for evaluation.
  It does not show that any real judge produces a good tree.

## 3. The algorithm [repo]

### 3.1 Pipeline (docs/PLAN.md l.49-53)

```
new prompt + current tree -> judge (pairwise fit scores + title) -> IP -> new assignment + action
```
"The judge only scores; the IP decides." It runs once per **new prompt**, never on clicks or answers.

### 3.2 Data structures

```
Slot       { id, parent|null, k (1-based position in list), prev|null, depth, path[], T seconds }
slot ids   S1..SR (roots), S2.3 (3rd child of S2), S2.3.1
Tree       slot_of: { promptId -> slotId }            // the entire tree state
Scores     pair[(p,q)] in 1..5   // fit of q as a CHILD of p
           root[q]     in 1..5   // fit of q as the ROOT of a tree
           titles[q]             // all three are write-once (model.py l.242-249)
StepState  { step, new, old: slot_of (= s0), f, w, template, titles }
StepResult { step, new, action, assignment, moves:[(prompt, from, to)], parent, parts, status }
```
Rescaling: `a(p,q) = (pair[(p,q)] - 1)/4`, `a(p,p) = 0`, `r(q) = (root[q] - 1)/4`.

Export format for the prototype (`export.py` l.14-27; `fold/.../utils.py` `export_run`):
```json
{"method":"ip","score_source":"oracle","template":{"R":4,"b":3,"D":3},
 "prompts":{"p01":{"title":"...","text":"..."}},
 "steps":[{"step":2,"new_prompt":"p02","action":"restructure",
           "moves":[{"prompt":"p01","from":"S1","to":"S1.1"}],
           "tree":[{"slot":"S1","parent_slot":null,"prompt_id":"p02","title":"..."}]}]}
```
`fold` drops `score_source`, adds `template.visible` and per node `position`, `folded`.

### 3.3 Structure rules (hard constraints)

| ID | Rule |
|---|---|
| C1 | every prompt is in exactly one slot |
| C2 | at most one prompt per slot |
| C3 | no prompt under an empty slot |
| C4 | sibling lists (and the root list) fill from the top, no gaps |
| C8 | a child's fit under its parent prompt is >= tau = 0.25 (raw score >= 2). **No minimum for roots** |
| capacity | at most R roots, b children per node, depth D (given by the slot set) |
| C9 | z = 1 if any old prompt leaves its slot |

Node types: only root slot vs. child slot; any prompt can be either, and can change between them.

Sibling order is the slot index. It is not chronological as a rule: it follows from navigation time
(position 1 is cheapest, so often re-read prompts are pulled to the front) and from move costs.
A new prompt normally takes the first free position of its list.

### 3.4 Objective (maximise) (`ip.py` l.68-72)

```
J = alpha * sum over placed prompts of edgeFit
  - beta  * sum over p in P      f[p] * T(slot[p])
  - mu    * sum over p in P_old  w[p] * d(slot[p], s0[p])
  - F     * [any old prompt moved]

edgeFit(p) = r(p)                    if p is in a root slot
           = a(prompt in parent slot, p)   otherwise
f[p] = 1 + number of revisits of p so far      w[p] = f[p]
```
A revisit logged for step t happens just before prompt t arrives and counts at step t
(`model.py`, `make_state`, l.329-346). "Revisit" = the student re-reads an earlier answer.
The draft says real revisits would come from a click log; this is not implemented.

| Parameter | Value | Meaning |
|---|---|---|
| alpha | 1.0 | per unit of fit (one judge step = 0.25) |
| beta | 0.25 | per second of navigation time |
| mu | 0.3 | per unit of w * d |
| F | 0.2 | once per step with any move |
| tau | 0.25 | minimum child-parent fit |
| t_r, tau_C, fitts_a, fitts_b | 0.25, 0.07, 0, 0.22 | navigation model |
| Gurobi | time limit 10 s, seed 42 | |

Note: `Params()` defaults in `src/prompttree/model.py` (l.266-283) are old **v1 test values**
(beta 0.1, t_c 1.0, t_r 0.5, fitts_b 0). Use `config.yaml` (v2). In `fold`, `Params()` already holds v2.

**Navigation time** (`template.py` l.84-111):
```
L(k) = tau_C + fitts_a + t_r*k + fitts_b*log2(2k+1)
T(s) = sum of L(k) over every slot on the path to s
```
L(1..4) = 0.669, 1.081, 1.438, 1.767. T: S1 .669, S2 1.081, S3 1.438, S4 1.767, S1.1 1.337,
S1.2 1.750, S1.3 2.106, S1.1.1 2.006.

**Fold variant** (`fold/.../utils.py` l.45-59): with `visible = 3`, a position k > 3 costs
`L(4) + L(k-3)` instead of `L(k)`. T(S1.4) = 3.105. Only T changes; constraints and objective do not.
In the UI, items beyond the third sit behind a "▸ more" row. With b = 4 that is at most one item.
Which child is folded is simply which one sits in position 4.

**Move distance** (`template.py` l.72-81):
```
d(s,s0) = 0                          if s == s0
        = |k(s) - k(s0)| / n         same parent SLOT   (n = R for the root list, else b)
        = 1                          otherwise
```
Distances are by slot, not by parent prompt: when a node moves, its descendants are rewritten into
the new slots and each counts as a move with d = 1.

### 3.5 One step

```
on new prompt n:
  scores: root[n], title[n]; for each existing p: pair[(p,n)], pair[(n,p)]   # never re-scored
  state : old = current slot_of; f, w from the revisit log
  solve : slot_of* = argmax J over all assignments of old + n satisfying 3.3
  if infeasible:                       action = "full"; tree unchanged; n stays unplaced for good
  elif some old prompt changed slot:   action = "restructure"; moves listed
  elif slot_of*[n] is a root slot:     action = "new_tree"
  else:                                action = "branch"   # child of the prompt in the parent slot
  current tree = slot_of*
```
(decoding: `ip.py` l.101-113, docs/PLAN.md l.219-226)

Parent choice is therefore not a separate rule: it is whatever maximises J globally.

**Greedy variant** (`allow_moves=False`, the "simple rule"). Old prompts are fixed. Equivalent closed
form (repo tests assert equality with brute force; `result.py` `candidate_scores`):
```
candidates = free slots whose parent and previous sibling are occupied
value(s)   = fit - 0.25 * T(s)          # alpha=1, f[n]=1 for a new prompt
             fit = r(n) for a root slot, a(parentPrompt, n) otherwise
drop child candidates with a < 0.25
pick max; none left -> "full"
```
There is no "new branch vs. new tree" threshold beyond this: a child slot beats a root slot when
`a(p,n) - r(n) > 0.25 * (T(child) - T(root))`.

**Chronological variant**: first free slot in breadth-first order (S1..SR, S1.1, ...), no judge.

**When the IP restructures** [repo, `report/assumptions.md` l.38-44]: a follow-up sitting as a root
(fit .25) moved under its late-arriving parent (fit 1.0) gains .75, costs about .17 navigation, plus
`mu*w + F = 0.5` if never re-read. One extra re-read of that follow-up is enough to block the repair
in the 25-case (`report/outline.md`, limitations).
Fold case: one re-read of a folded topic makes unfolding it worthwhile when its follow-up arrives.

### 3.6 Judge (fit scores)

**Implemented: oracle** (`judge.py` l.19-58; `fold/.../utils.py` l.260-284), from a hand-made tree:

| pair[(p,q)] | condition |
|---|---|
| 5 | p is q's ideal parent |
| 4 | p is a higher ideal ancestor of q |
| 1 | q is an ancestor of p |
| 3 | otherwise in the same ideal tree (siblings, cousins) |
| 1 | different trees |

root[q] = 5 if q is an ideal root, else 2.
Consequence: siblings get 3 (a = 0.5), which passes tau.

**Specified, not implemented: LLM judge.** Verbatim, `docs/PLAN.md` lines 396-402:

> - `LLMJudge`: input is the new prompt and all existing prompts (id, title, text), shuffled with a fixed seed. Output, validated with Pydantic:
>   ```json
>   {"prompt_id": "p02", "title": "Backpropagation", "root_fit": 5,
>    "as_child_of":  [{"prompt_id": "p01", "fit": 2}],
>    "as_parent_of": [{"prompt_id": "p01", "fit": 5}]}
>   ```
>   Scale 1 to 5. `root_fit`: 5 = broad question that opens a topic, 1 = only makes sense as a follow-up. `as_child_of`: 5 = direct follow-up or more specific question about p's subject, 3 = same broader topic but a sibling rather than a child, 1 = unrelated or broader than p. Temperature 0, schema enforced, one retry on parse failure, every call cached by hash of (model, template version, input).

(`as_child_of[p]` -> pair[(p, new)]; `as_parent_of[p]` -> pair[(new, p)].) This is a description,
not a finished prompt. No provider or model was chosen.

Note the mismatch: under the LLM scale 1 means "unrelated or broader" and is forbidden by tau; 2 is
undefined but allowed.

### 3.7 Naming

- docs/PLAN.md l.28: "Each tree node holds exactly one prompt, shown by a short title."
- The title comes from the judge, once, when the prompt arrives, and is never changed
  (`judge.py` `score_new`, `model.py` `put_title`). In practice it is hand-written in the YAML.
- **No naming rules, length limit or title prompt exist.** Observed [check]: 25-case titles average
  2.9 words (1-5), at most 31 characters; noun phrases ("Vanishing gradients",
  "Adam vs. SGD", "Chain rule: 2-layer example"). The 2.9-word figure also feeds t_r.
- There are no branch names: a branch is identified by the title of its root prompt.

### 3.8 Follow-ups, side questions, returns, merges

| Situation | Behaviour |
|---|---|
| Follow-up | no special detection; high pair score makes it a child |
| Follow-up before its broad question | placed as a root (or under the best existing node), repaired later by a restructure |
| Side question / new topic | all child fits < tau -> only root slots are feasible -> new tree (or the IP frees a root slot by moving a root under another, if fit allows) |
| Return to an earlier topic with a NEW prompt | an ordinary new prompt; goes wherever fit + cost is best. No chronology or "current node" exists |
| Re-reading an old answer | raises f and w: pulls it forward, makes it costlier to move. Takes effect at the next new prompt |
| Repeated / duplicate question | a second node. **No merging, dedup or attaching** |
| Parent already has b children | slot pressure: child goes elsewhere, another is folded (fold), or subtrees are rearranged |
| Template full | "full": prompt not shown |
| Delete / rename / manual drag / user correction | not covered |
| Cross-chat tree | not covered |

## 4. Worked examples (test fixtures)

### 4.1 Repo sources

| Fixture | Path |
|---|---|
| 3-prompt hand example with exact objectives | `docs/PLAN.md` l.360-363, `tests/test_ip.py` |
| 10-prompt case | `fold/deliverables/UIOptimization/session.yaml`, expected export `.../export/ip_session.json`, `fold/tests/test_utils.py` |
| 25-prompt case | `data/ideal_tree.yaml`, `prototype_export/{ip,greedy,chronological}/session.json`, `outputs/tables/actions_oracle.csv` |
| 15-prompt case | `data/ideal_tree_15.yaml` (no committed export) |
| Step-by-step trees of all three cases from my re-implementation | `.../scratchpad/m3/fixtures_reimpl.json` [check] |

### 4.2 Three-prompt example (`tests/test_ip.py` l.15-70)

**Uses v1 constants**: t_c=1.0, t_r=0.5, fitts_b=0 (T: S1 1.5, S2 2.0, S1.1 3.0, S1.1.1 4.5),
alpha=1, beta=0.1, mu=0.3, F=0.2, tau=0, template 4/3/3, all f = w = 1.
Already rescaled: r = {p1: .25, p2: 1.0, p3: .25}; a[p2,p1]=1.0, a[p1,p2]=.25, a[p2,p3]=.75,
a[p1,p3]=.5, all others 0.

| Step | State | Expected |
|---|---|---|
| 1 | empty | p1 -> S1, new_tree |
| 2 | p1@S1 | restructure: p2@S1, p1@S1.1; J = 1.05 |
| 2, mu=0.6 | p1@S1 | p2@S2, no move; J = 0.90 |
| 2, greedy | p1@S1 | p2@S2 |
| 3 | p2@S1, p1@S1.1 | p3@S1.2, branch; J = 1.95 |
| 3, beta=0.5 | same | p3@S2 |
| 3, tau=0.8 | same | p3 in a root slot |

### 4.3 Ten-prompt fold case (v2 values, R=2 b=4 D=3 visible=3, oracle)

Ideal: Deep learning(q02) [ Backpropagation(q01) [Chain rule(q04)], Optimizers(q03) [LR for Adam(q07)],
Overfitting(q05), Activation functions(q06) [Vanishing gradients(q08)] ];
French Revolution(q09) [ Revolution and Europe(q10) ].
Revisits: q06 before step 7 and before step 8.

| Step | Prompt | IP action, slot | Moves | J | Greedy |
|---|---|---|---|---|---|
| 1 | q01 Backpropagation | new_tree S1 | | 0.083 | S1 |
| 2 | q02 Deep learning | restructure S1 | q01 S1->S1.1 | 0.998 | new_tree S2 |
| 3 | q03 Optimizers (Adam) | branch S1.2 | | 2.061 | S2.1 |
| 4 | q04 Chain rule | branch S1.1.1 | | 2.560 | S1.1 |
| 5 | q05 Overfitting | branch S1.3 | | 3.033 | S2.2 |
| 6 | q06 Activation functions | branch S1.4 (folded) | | 3.257 | S2.3 |
| 7 | q07 LR for Adam | branch S1.2.1 | | 2.876 | S2.1.1 |
| 8 | q08 Vanishing gradients | restructure S1.3.1 | q05 S1.3->S1.4; q06 S1.4->S1.3 | 2.405 | S2.3.1 |
| 9 | q09 French Revolution | new_tree S2 | | 3.635 | full |
| 10 | q10 Revolution and Europe | branch S2.1 | | 4.198 | full |

Final IP tree:
```
S1 Deep learning
  S1.1 Backpropagation            S1.1.1 Chain rule, step by step
  S1.2 Optimizers (Adam)          S1.2.1 Learning rate for Adam
  S1.3 Activation functions       S1.3.1 Vanishing gradients
  S1.4 Overfitting  (behind "more")
S2 French Revolution
  S2.1 Revolution and Europe
```
(The greedy "sum 19.0" includes, for each "full" step, the value of the unchanged tree.)

### 4.4 25- and 15-prompt cases (R=4 b=3 D=3)

25-case restructures: step 5 p05: p01 S1->S1.1; step 17 p17: p12 S3.3->S3.3.1 (p17 takes S3.3);
step 21 p21: p15 S2.3->S2.3.1 (p21 takes S2.3). All other steps are new_tree/branch.
Revisits (step, prompt): (9,p06) (12,p06) (14,p10) (16,p06) (20,p06).

Final IP tree (= ideal tree):
```
S1 p05   S1.1 p01 [p06]      S1.2 p07 [p16, p22]   S1.3 p13 [p18]
S2 p02   S2.1 p03 [p14]      S2.2 p04 [p10, p20]   S2.3 p21 [p15]
S3 p08   S3.1 p09 [p19]      S3.2 p11 [p23, p25]   S3.3 p17 [p12, p24]
```
Final greedy tree:
```
S1 p01   S1.1 p06
S2 p02   S2.1 p03 [p14, p21]   S2.2 p04 [p10, p20]   S2.3 p15
S3 p05   S3.1 p07 [p16, p22]   S3.2 p13 [p18]
S4 p08   S4.1 p09 [p17, p19]   S4.2 p11 [p23, p25]   S4.3 p12 [p24]
```
15-case: IP restructures at step 5 (p01 S1->S1.1) and step 14 (p17: p12 S3.3->S3.3.1).

[check] I re-implemented Sections 3.3-3.6 from scratch (scipy/HiGHS, `tools/reimpl.py`, no repo code
run). It reproduces all objective sums, parent accuracies and restructure steps for the three methods
and cases; every IP tree equals the committed export for the 25- and 10-prompt cases; no IP step had
a second optimal tree. The repo's own tests and notebooks were not run.

## 5. Ambiguous or left open

1. **Which variant counts** (`implementation` 4/3/3 vs. `fold` 2/4/3 + "more"). Ask the group.
2. **LLM judge**: no model, no final prompt, no validation. Behaviour with real, noisy, uncalibrated
   scores is untested apart from +-1 noise on oracle scores. Weights are calibrated to the judge step.
3. **Titles**: no generation rule.
4. **Scale**: Gurobi's pip licence allows 2,000 variables/constraints = 32 prompts at 52 slots
   (41 for 42 slots, by the size formula). The notebook log says "Restricted license - for
   non-production use only". Template capacity itself is 52 / 42; overflow behaviour is just "full".
   Sizes: 4/3/3: 52|P|+53 vars, 54|P|+234 constraints; fold: 42|P|+43, 44|P|+194.
5. **Revisit detection** in a live product is undefined (what counts as a re-read, debounce, decay).
   w = f never decays, so old items lock in.
6. **Scores are write-once**; later context never revises them.
7. **Subtree moves** are over-penalised (counted by slot, not by parent prompt).
8. **No sibling/topic coherence term**; only parent-child fit is scored.
9. **Myopic**: one step at a time; a late repair can cost more moves than an early one.
10. **Tie-breaking** is left to the solver (none occurred in the three cases).
11. **How the M4 prototype uses it**: the repo only says it replays the exported trees of the scripted
    session ("The prototype later loads the exported result"). Live optimisation in the app is not
    specified. docs/PLAN.md l.447 requires the M4 A/B test to include the `ip` variant; the comparison
    method is the group's open choice.
12. **Human-made design** and the course notebook are missing; report drafts still carry TODOs.

## 6. Porting notes [suggestion]

- Keep three separate pieces: `judge(newPrompt, existing) -> {title, rootFit, asChildOf, asParentOf}`,
  a pure `place(tree, scores, revisits, template) -> {tree, action, moves}`, and the renderer.
- `place` needs no Gurobi to be correct: any exact solver of Section 3.3/3.4 will do. In my check,
  single-threaded HiGHS through scipy took under 1 s for most steps but up to 7.9 s at 17-21 prompts
  (Gurobi in the repo: about 0.1 s). For a live app, either use a server-side solver with a time limit
  or a heuristic search (best greedy slot, plus "move old node(s) under the new one" and sibling
  swaps), tested against the fixtures. A heuristic is a departure from M3 and should be stated.
- For a deterministic demo, replaying an exported `session.json` is the cheapest route and matches
  what the repo intends.
- Use the fixtures with injected oracle scores, so tests do not depend on an LLM.
