# Arbor: project status (28 Nov 2026)

A snapshot for the team: what Arbor can do today, what's still open before the study, and which
decisions are blocking. The binding source stays `IMPLEMENTATION_PLAN.md` (ADRs §3, API §4,
milestones §6, open questions §7). This file only summarises it and goes out of date with the next merge.

**Short version:** the hi-fi prototype runs live. It has Claude through our relay, accounts, the
thought linter, navigation with the radial menu and a full usage log. The core milestone **M4**
(per-concept turn analysis and tree generation) has **not started**. The A/B comparison is
**still undecided**. The study design is due at the TA on **Dec 4**, and feature freeze is **Dec 5**.
There are 7 days left.

---

## Dates

| Date | What | Days left |
|---|---|---|
| Dec 3 | Course M3 hand-in | 5 |
| Dec 4 (or 8) | Study design to the TA | 6 |
| **Dec 5** | **Feature freeze** (our date) | 7 |
| Dec 6–8 | Pilot | 8 |
| Dec 9–14 | Study | 11 |
| Dec 17 | Course deliverables | 19 |

## Live and health

- **App:** <https://hci-2026-group-19.pages.dev> (Cloudflare Pages, deploys from `main`/`frontend/`)
- **Backend:** <https://hci-backend.leon-grass.workers.dev> (FastAPI on Python Workers + D1 `hci-grp19`)
- **`main`:** `991b723` (26 Nov), the click and hover heatmap merge
- **Tests on `main` (run 28 Nov):** backend `pytest` 214 passed; frontend `vitest` 579 passed in 48 files.
- **D1 migrations:** 0001–0003 are applied to `hci-grp19` (0002/0003 on 20 Nov). Nothing is pending.
- **Secrets:** `FAST_API_KEY` set on 20 Nov, so the fast-model score works on the live site.

## Milestones

Status: ✅ done · 🟡 partial · ⬜ not started

| | Milestone | State |
|---|---|---|
| ✅ | **M0** Foundations and spikes | D1 from the Python Worker, SSE passthrough, raw-HTTP Anthropic, vitest, `domain.ts` |
| ✅ | **M1** Store refactor and provider seam | normalized multi-conversation store, async `turn.ts`, `ScriptedProvider`, error/retry/stop |
| ✅ | **M2** Persistence and multi-conversation | sessions, sync queue, chat history and revisit, `?demo=1` |
| ✅ | **M2b** Navigation and radial menu | `lib/nav.ts` hash routing (ADR-13), hold-alt pie menu (8 slices) |
| ✅ | **M3** Live chat via backend Claude | `/ai/complete` relay (Bedrock EU), budget check, tutor prompt, veil with streaming |
| ⬜ | **M4** Turn analysis and tree generation (**core**) | nothing built: `turnAnalysis` schema, evidence offsets, graph merge, per-concept relabel, `/learn` seeding, `OrganizationPolicy`, planner, `eval:analyze` |
| ⬜ | **M5** Mastery (BKT) and study mode | waits for M4 |
| 🟡 | **M6** Study instrumentation and conditions | usage log, `/logs` page, CSV export and heatmap are done. Still open: `StudyConfig` (`?pid&cond`), conditions, task boundaries, `quiz_answer`, `score_shown`, draft id, task script, pilot checklist |
| ✅ | **M7** Bring your own key | Anthropic + OpenAI-compatible providers, model sheet, error mapping |
| 🟡 | **M8** First run, accounts, calmer composer | done: live by default, accounts, welcome screen, composer/linter rework. Open: the login and CPU-time part of T-39, a rate limit on `/auth/login` |
| 🟡 | **M9** Linter v2 | 136-prompt set and `eval:linter` are done (rules 68 % / κ 0.52, naive Bayes 57 % / κ 0.35; **draft labels, not team-rated yet**). The word filter is ported to TS as the instant tier. Open: two raters plus κ, the fast-model eval run, the ADR-15 decision |
| ⬜ | **M10** Semantic guess grading (ADR-16) | planned |
| ⬜ | **M11** UI refinement (U1 guided tour) | planned |
| ⬜ | **M12** Course materials + instant overview (ADR-17, proposed) | plan only; brainstorm first |
| ⬜ | **R** Research track (R1–R5) | the thinking-filter research (round 2) is merged. The forest-building work lives on branches (below) |

## Work on branches, not merged

| Branch | Last commit | What |
|---|---|---|
| `forest-building-research` | 26 Nov | Course M3: forest-building optimisation. Data model, IP solver with tests, baselines, simulation, notebooks 01–06, an LLM judge, app export (~8.9k lines under `research/forest-building/`) |
| `forest-building-research-zsy` | 27 Nov | A second M3 line: topic-forest optimisation with groups, a Haiku judge, F1 evaluation, draft report, retrieval-time objective. **It has no common history with `main`**, so it has to be rebased or copied in before it can be merged |
| `live-chat` | 16 Nov | 4 commits ahead, older than M3. Probably superseded; check before pruning |

The M3 result has to be in the prototype for the study (TA, 24 Nov). In practice, the planner
parameters from one of these branches have to reach `M4`/`M6` (`planner-params.json`).

## Decisions blocking the next steps

1. **Primary A/B comparison (plan §7 Q2, Q9, Q10; ADR-9).** This is the most urgent decision,
   because the TA gets the study design on Dec 4. The candidates:
   - `split-chats` vs `split-trees` (organisation policy, same M3 trigger). This one needs M4 and the planner.
   - score shown vs hidden (Salomon, 17 Nov). It's cheap, since the linter already exists.
   - pane view: tree vs outline
   - thinking-feedback variant

   The TA said any key feature may be the independent variable, as long as the M3 result is in the prototype.
2. **Study topic and seed subject (Q4).** One fixed topic for everyone is the recommended option.
3. **Consent and data (Q6).** Transcripts land in D1, so the protocol needs a consent line.
4. **Course materials in the study (Q11).** Is M12a in or out before the freeze?
5. **ADR-15 / ADR-16 / ADR-17** are still *proposed*.

## Suggested order for the 7 days to freeze

1. Pick the primary A/B now. The choice decides whether M4 is on the critical path or not.
2. **M6 core, whatever the choice:** `lib/study.ts` + `study/conditions.ts`, sending `pid`/`cond`
   on `POST /session`, `task_start`/`task_end`, `score_shown`, draft id. Without these the export
   can't be split into A/B (see `research/usage-log.md`).
3. If the comparison is `split-chats`/`split-trees`: a minimal M4 (analysis, graph merge,
   `OrganizationPolicy`) plus the M3 planner parameters from a forest-building branch.
4. Study task script and pilot checklist (a full run in under 20 min, the export opens in pandas).
5. Leave M10–M12 until after the study, unless the team decides otherwise.

## Known small debts

- No rate limit on `/api/auth/login` (needed before the site is shared widely).
- The intro button says "11 concepts", but there are 12 (M11).
- Linter labels are a draft until two team members have rated them. Say so wherever the numbers are quoted.
- Remote branches pile up (about 30 merged ones). Prune them after the study, with the team's OK.
