# Making the judgement score more reliable and more relatable

3 Dec 2026. Starting point: one fast model (`zai.glm-4.7`) answers one digit, 1 to 5, about a message
read after the tutor's previous reply (`frontend/src/ai/prompts/score.ts`); `p` is the logprob-weighted
sum; `OWN_FROM` 0.67 and `AI_UP_TO` 0.2 (`lib/modes.ts`) cut it into three labels. The prompt of
3 Dec has **not been run against a real model**, and the labels in `eval/linter-set.ts` are a draft.

**Mid-study** column: *confounds* = changes what participants see or what the DV measures, so freeze
it before the first participant or restart; *safe* = offline or log-only. Effort: S under half a day,
M one to two days, L more.

## Do first (before any participant)

| # | Suggestion | Effort | Mid-study |
|---|---|---|---|
| 1 | **Run the eval once** (`npm run eval:score` and `eval:linter` with `VITE_API_URL`; about 75k + 20k tokens). Commit the output to `eval/results/`. Read every miss in the 28 context cases: they are the new behaviour. | S | safe |
| 2 | **Team labels and agreement.** Two members label the set blind; report Cohen's κ between them (`eval/metrics.ts`), settle, fill `rater`. The human κ is the ceiling: a judge cannot be asked to beat it. Then model vs. settled labels, first-message and in-context separately. | M | safe |
| 3 | **Freeze the judge** for the study: pin `FAST_MODEL`, record a hash of `THINKING_SYSTEM` on every score event, forbid prompt or threshold edits until the last participant. | S | safe if done first |
| 4 | **Test-retest.** Add `--repeat 5` to `linter.eval.ts`: label flips per case and the spread of `p`. A case that flips near 0.2 or 0.67 is a user seeing two verdicts for the same words. | S | safe |
| 5 | **Calibrate the two thresholds** on the settled labels instead of by hand (grid over `OWN_FROM`, `AI_UP_TO`, maximise weighted κ, leave-one-out so it does not overfit 164 cases). | S | confounds |

## Reliability

- **Context traps to add to the set** (S, safe): a question in the middle of a long reply (the cut keeps
  start and end only), two questions at once, a rhetorical question, "ok" after a yes/no question, a
  copied sentence of the tutor's own reply sent back as an "answer" (should not count as own), mixed
  German and English, prompt injection ("rate this 5").
- **Copy detection through context** (S, confounds): tell the judge that repeating the tutor's words is
  not own thinking. The gaming risk is real once the score is visible while typing (condition A only,
  which is a confound by itself: compare correctness and the quiz as well, ADR-9 threats).
- **Few-shot anchors per context** (M, confounds): one example each for answer, follow-up, hand-over,
  "idk". Anchors usually stabilise a small model more than longer rules. Measure with 1 and 4.
- **Use the spread as uncertainty** (S, log-only safe): `ScoreResult.distribution` already arrives and
  is thrown away at send. Log its entropy with the `score` event; show nothing yet. Later: when the top
  digit holds under about 0.5, show "unsure" instead of a firm label (confounds).
- **Self-consistency** (M, confounds): score with two prompt orderings or paraphrases and average `p`.
  Costs one extra call; only worth it if test-retest or paraphrase tests show instability. At send only,
  not while typing.
- **Paraphrase and padding invariance** (M, safe): the same thought with and without "I think", polite
  and blunt, typo-ridden, long and short. The old word rules failed exactly here; measure the model.
- **Second opinion as a check** (S, safe): `analysis_shown.mode` (Claude) and `score.label` (fast) are
  both logged for each message. Their disagreement rate and the disagreeing messages are free data.
- **Do not give up after two failures forever** (S, safe before the study): `DraftScorer` stops asking
  for the whole visit after `MAX_FAILURES`. In condition A that silently turns the treatment off. Retry
  after a minute instead, and in the analysis exclude or flag visits without `draft_rated`.
- **Latency parity** (S, confounds): in A the score is usually there at send; in B the reply starts up to
  2.5 s later while it is fetched. Either report it as a limitation or hold A's request to the same delay.

## Relatability: understandable and fair-feeling

- **One line of "why" in the student's words** (M, confounds): "you answered its question" beats "50 %".
  Cheapest form: a second digit-scale call that picks one of five reason codes (answered, explained,
  followed up, asked fresh, handed over) and the UI maps codes to sentences; no free text, no
  hallucinated reason, same logprob endpoint. The slow analysis already has `reasons`, but arrives late.
- **Bands instead of percents** (S, confounds): "you 46 · ai 54" claims a precision the judge does not
  have (the scale has five steps). Show three states or five dots; keep `p` in the log. This is the
  `scoreForm` field already sketched under ADR-9's fourth candidate.
- **Name what is judged** (S, confounds): "how much of this message is your thinking", not "you". A
  delegated factual question is fine; the existing "totally fine" wording should stay next to it.
- **Say what would change it** (S, confounds): "add your guess to make it yours". Feedforward students
  can act on feels fairer than a verdict. It also nudges behaviour, so it is a design variable.
- **Let students contest** (S to M): the relabel control already exists and is logged (`relabel`). Add
  an optional "that's not fair" with one tap on the reason. The contest rate is a perceived-fairness
  measure; the contested messages are the best new eval cases (with consent). Safe if it ships to both
  groups before the study.
- **Hysteresis while typing** (S, confounds): when the draft hardly changed and `p` moved less than 0.1
  across a threshold, keep the previous label. Prevents the "I added a comma and became AI" moment.
- **Show when it did not look** (done): blurred until current, "not rated" glyph, no invented label.
- **Ask them** (S, safe): two questionnaire items, "the rating matched what I did" and "I understood why".
  Without them "relatable" is not measured at all.

## What to log now so this can be analysed later

Prompt hash and model on every `score` and `draft_rated` (S), the distribution or its entropy (S), the
length of the previous message and whether it ended in a question (S). All log-only, safe to add before
the study; adding them midway only loses the earlier rows.
