# Arbor — high-fidelity prototype

Arbor is a web app for learning with LLM chats. It looks like an overlay on a chat, and it does two things:

1. **Awareness: who is doing the thinking?** A model labels every prompt as *your thinking* ●, *thinking together* ◑ or *delegated to AI* ○, reading it in the light of the tutor's last reply. Arbor can hide the answer to a delegated prompt until you have guessed (predict → reveal).
2. **Organisation: a knowledge tree, zoomable to a forest.** Each prompt you send becomes a node of the chat's tree, with a short name, placed where it fits best by our HCI Milestone 3 (see [Knowledge trees](#knowledge-trees-our-m3-adr-18)): a broad question opens a tree, a follow-up hangs under what it follows, and a later broad question can take earlier ones under it. Filled glyphs are prompts where you did the thinking; hollow ones are the AI's. Zoom out to see all your trees as a forest, grouped into groves and connected by roots (shared concepts). Chats from before 3 Dec 2026 keep their concept trees (one leaf per concept).

The prototype shows Arbor on top of a generic chat app: the ascii design as a chat with a sidebar (hide / show it with the panel icon). The answers come from one of two providers: the **scripted** assistant ("Wizard of Oz"), which runs offline and behaves the same way for every test participant, or **live** Claude through the group's backend (see [Live answers](#live-answers-provider-arbor)). In live mode your chats, trees and labels are saved on the backend and come back on the next visit; the scripted demo saves nothing (see [Demo and live](#demo-and-live-what-is-saved-where)). The plan for the rest (full turn analysis, study setup) is in [`../IMPLEMENTATION_PLAN.md`](../IMPLEMENTATION_PLAN.md).

## Design

Arbor has one design, **ascii**: everything on one character grid, in one monospace voice. Minimal chrome, keyboard first, and a set of interaction concepts built for the medium (see below). The conversation, the judge and the scripted assistant live in one store (`src/lib/`, `src/data/`); the UI is `src/designs/ascii/`. The first iteration, the **classic** design (a mock browser with an SVG tree and forest), was removed on 13 Dec 2026 (plan §9 S5); it is in the git history before that date. A saved `design: classic` loads as ascii.

### Interaction concepts in the ASCII style

Press `?` in the app for the same list, each with a *try it* button that sets up the demo.

| # | Concept | Principle | What happens |
|---|---|---|---|
| 01 | **Thought linter** | Explainable feedback | A model judges who did the thinking, in the light of the tutor's last reply. While you type, one line of fixed height above the prompt shows its live score (you ↔ ai) and, below the top score, a tip on how to put more of your own thinking in (*try: say what you already know*, `src/lib/tips.ts`), else what sending will do, so nothing moves (ADR-14). The line is blurred until the score of exactly what is in the prompt has landed: pause, or end the sentence. The glyph next to a sent message keeps the label. |
| 02 | **Modeline** | Ambient awareness, calm technology | Like vim's `-- INSERT --`, the status bar lists the keys that work in this moment and says what is going on; the global keys on its right (`t` outline/tree, `f` forest, `c` chats, `[` `]` time, `?` concepts) are also buttons that do the same as the key (`useGlobalAction` in `ui.tsx`; logged as a click plus the view change with `via: click`, not as a `shortcut`); with live feedback (prototype A) it also says who is thinking in the rated draft, and the caret takes that colour. |
| 03 | **Predict → reveal** | Desirable difficulty, generation effect | With nudges on *active*, the answer to a prompt the judge reads as delegating arrives veiled (`░░░`): its shape is visible, its words are not. Type a hunch and reveal it, and a decode sweep uncovers the answer with the words you already had highlighted; the prompt becomes *thinking together* (live: the guess is scored instead, see [Fast and slow](#fast-and-slow-how-a-turn-is-judged)). Or just press ↵. It is never blocked. |
| 04 | **Two views, one tree** | Multiple views, object constancy | `t` switches between the growing plant and a `tree`-command outline. Every leaf keeps its identity and glides to its new place. |
| 05 | **Forgetting scrubber** | Feedforward of consequences | Drag time forward (`[` `]`): letters drop out of labels and forgotten leaves fall to the ground. What you delegated falls first. An illustrative Ebbinghaus-style model (`src/lib/retention.ts`), labelled as such. |
| 06 | **Semantic zoom** | Overview first, zoom & filter, details on demand | Pinch out or press `f`: the camera pulls back from your tree to the forest, where every chat is a crown of glyphs. Hover a tree and labelled roots run to chats that share a concept; zoom in for the full tree and a "revisit, most faded first" list. |
| 07 | **Drawn links** | Brushing & linking | Hover a message and a line is drawn in box characters to the leaves it grew; hover a leaf and the line finds its message, pointing up or down if it is scrolled away. |
| 08 | **Relabel in place** | User control, error recovery | Click the glyph next to a message: the analysis's reasons, with your own words underlined where it quotes them, and you can relabel it. The tree regrows. |
| 09 | **Command line** | Flexibility & efficiency, recognition over recall | `/` lists every command with what it does (`/quiz`, `/hint`, `/forest`, `/time 1w`, `/why`, `/nudge`, `/model`, …). `tab` cycles demo prompts; the faint hint for it above the prompt only shows while the prompt (a drawn box) has focus, so nobody clicks it for the input. |
| 10 | **Squirrel** | Ambient presence, non-judgmental tone, details on demand, retrieval practice | A squirrel in characters holds an acorn in the glyph language, lifts it when an answer is veiled and hops when you think for yourself. On its own it moves only when something changes. Hover it and it notices you once (ear twitch, blink, a ripple down the tail); poke it and it tosses its acorn and cycles through tips, each with an action: the leaf that is least yours (*quiz me*), what would fade (*skip ahead*), the forest. Poke it too often and it gets dizzy. After a quiet moment it offers things to ask or explore, after a longer one it quizzes you on what would fade next: see [The squirrel](#the-squirrel). |
| 11 | **Chats ↔ trees ↔ leaves** | Two-way links, information scent | Every chat is kept. `c` (or `/chats`) lists them by day, each with the crowns of the trees it grew; `/new` starts one, `/title` renames it. A chat names the trees it grew under its title; a tree in the forest lists the chats it was *grown in*; a leaf touched by several messages lists them (chat · snippet · date). Pick one and you land in that chat, on that message. |
| 12 | **Radial navigation** | Marking menu (Kurtenbach & Buxton), Fitts's law, novice → expert | Hold `alt` (`option` on a Mac) and a pie of eight slices opens at the pointer, each slice holding its label: ↑ chat · ↗ chats · → tree · ↘ forest · ↓ quiz · ↙ concepts · ← settings · ↖ new chat. Point toward one and let go; release in the centre (the hub, 40 px) or `esc` to cancel. The places never move, so the hand learns them, and experts flick (alt + a quick move + release) without the ring ever being drawn. Rest on *chats* and the five most recent other chats fan out. While it is open, arrows or `1`–`8` pick and ↵ confirms. On touch, press and hold on empty space. Typing is safe: AltGr (`@ { \| [` on Swiss and German keyboards), option + a key (option+⌫) and alt+tab never open it. See [Navigation](#navigation). |

## Run it

```bash
npm install
npm run dev        # → http://localhost:5173
npm run build      # type-check (tsc) + static build in dist/
npm test           # unit tests (vitest); npm run test:watch while developing
```

Requires Node 22.12+ (`.node-version` pins 22).

Tests sit next to the code they test (`src/lib/*.test.ts`). `ai/prompts/score.test.ts` pins what the judge is asked.

## Deploy (Cloudflare Pages)

The app is the Cloudflare Pages project `hci-2026-group-19` (see `wrangler.toml`), connected to this GitHub repo: every push to `main` builds and deploys it, and other branches get preview URLs. The live prototype is at https://hci-2026-group-19.pages.dev; append the URL parameters below to set up test conditions.

Pages project settings: root directory `frontend`, build command `npm run build`, output directory `dist`. Two build-time variables. Production builds take their defaults from `vite.config.ts` (a variable set in the Pages project settings wins); `npm run dev` uses `.env.development`:

| Variable | Meaning |
|---|---|
| `VITE_API_URL` | Base URL of the backend Worker (`https://hci-backend.leon-grass.workers.dev`; locally `http://localhost:8787`) |
| `VITE_DEFAULT_PROVIDER` | `scripted` or `arbor`: where answers come from until a visitor picks in settings. Production builds use `arbor` since 17 Nov 2026 (live Claude, M8; see the comment in `vite.config.ts`). Local `npm run dev` keeps `scripted` unless `.env.development.local` sets it |

## Live answers (provider `arbor`)

Where answers come from is a setting: **answers: scripted | live | own model** in the settings of both designs, `/provider scripted|arbor|own` in the ASCII style, or `?provider=arbor` / `?provider=own` / `?provider=scripted` for one visit (*own model*: see [Your own model](#your-own-model-provider-own)). `?demo=1` beats everything else; then the URL parameter beats the saved choice, which beats the build default (`VITE_DEFAULT_PROVIDER`). Only a choice made in settings is saved (localStorage `arbor.provider.v1`). The choice is also the mode: switching between demo and live stops a running reply and loads the other world at once (live: your saved chats; scripted: the demo); between `arbor` and `own` your chats stay and the next message goes to the other models.

With `arbor`, the answers are Claude through the backend relay (`../backend/docs/api.md`). The frontend writes the prompts and schemas; the backend picks the model, caps the tokens and keeps the budgets.

- **Session:** the first call creates an anonymous session (`POST /api/session`). The token stays in localStorage (`arbor.session.v1`); after a 401 (database reset) a new one is made once and the call repeats.
- **Chat:** streamed over SSE. The tutor prompt (`src/ai/prompts/chat.ts`) follows the judge's label for your message (none yet: it explains and reacts to your own idea first) (your own reasoning: it reacts to it first; exploring: it explains and hands a question back; delegating: it answers fully; a hint request: a hint only), the nudge level (off or Arbor paused: a plain assistant) and study mode. `esc` (or `/stop`) cancels the request itself.
- **Analysis:** after each message one structured call (`src/ai/prompts/analyze.ts`, schema in `src/ai/schemas/turnAnalysis.ts`) labels who did the thinking, with reasons and quoted evidence, and names up to three concepts, each an existing node of your graph or a new one. That is what grows the leaves; the first message of a chat also picks its subject (the grove). An answer that does not fit the schema counts as a failed analysis, and the score's label stays.
- **Start:** your saved chats load and the one you changed last opens (see below). The `tab` prompts are three generic ones instead of the script's.
- **Errors:** a failed reply shows `! failed · <why> · r retry`. A used-up budget says whether it is your daily budget (resets at midnight UTC) or the project's total budget.
- **Predict → reveal** works on the stream: the answer keeps arriving under the veil, and a reveal shows what is there so far while the rest streams in. A guess is scored once the reply is complete (see [Fast and slow](#fast-and-slow-how-a-turn-is-judged)).

Leaf quizzes (`q`, the squirrel's *quiz me*, the forest, `/quiz`) open the squirrel's [quiz card](#the-squirrel), which you grade yourself. Not in live mode yet: a quiz in the chat whose answer the tutor grades (M5); *make it yours* → *quiz me* sends a plain chat message. Also not yet: "make it yours" after an answer, and sending study events. Since 3 Dec 2026 the trees of new prompts come from M3 (ADR-18), with one more model call per prompt (the tree judge).

Live mode needs a backend with the persistence routes (`GET /api/state`, `PUT /api/sync`, `GET /api/conversations/:id/messages`, M2 backend and its migration `0002`). Without them the start shows *could not load your chats*. To run both locally (the backend's CORS allows exactly `http://localhost:5173`):

```bash
cd ../backend && uv run pywrangler d1 migrations apply hci-grp19 --local && uv run pywrangler dev   # once per checkout, then just `dev`
cd ../frontend && npm run dev -- --port 5173 --strictPort    # .env.development points at http://localhost:8787
# then open http://localhost:5173/?provider=arbor&intro=0
```

Against the deployed backend (once it has the M2 routes): `VITE_API_URL=https://hci-backend.leon-grass.workers.dev npm run dev -- --port 5173 --strictPort`.

Every live message costs tokens from the group's budget: one chat call, one analysis call and one small score call (two more for a graded claim or a revealed guess). Measured on 17 Nov at the start of a chat: about 540 tokens for the reply, 2,560 for the analysis, 250 to 500 for each score. The reply and the analysis grow as the chat and the graph grow, because the transcript is sent again each time. The live rating while you type adds one score call per pause, and a draft it rated is sent without the score call (see [Fast and slow](#fast-and-slow-how-a-turn-is-judged)).

## Your own model (provider `own`)

*answers: own model* in settings (or `?provider=own`, or `/provider own`) is live mode with your own model: your chats are still saved on the group's backend and come back as with `arbor`, but every model call goes from your browser straight to an endpoint you choose, with your key. The group's backend sees the saving and loading calls (`/api/session`, `/api/state`, `/api/sync`, messages) and the usage log (`/api/events`, which carries your messages, drafts and guesses too, see [Usage log](#usage-log)), never a model call and never your key (the log has only the host of each endpoint). Set it up in settings → answers → own model → *set up your model*, or `/model` (code: `src/ai/own/`, the sheet: `src/designs/ascii/Model.tsx`).

**Three roles, one connection each.** A turn makes three kinds of model calls, and each can go somewhere else:

| Role | What it does | What the endpoint needs |
|---|---|---|
| chat | the tutor's streamed reply | streaming chat |
| analysis | who did the thinking, which concepts grow on the tree | JSON output (a JSON schema, or prompt mode, see below) |
| scores | the fast *thought along* and *is it right* percent | token probabilities (`logprobs`, `top_logprobs`); Claude has none and states its likelihoods instead (below) |

Analysis and scores can be *same as chat*; scores can be *off* (then turns keep the analysis's own numbers, as with any provider without scores) or any role can stay on the *group backend*. Anthropic is not offered for scores, and *same as chat* with an Anthropic chat says so in the sheet.

**Presets** fill in the base URL and a suggested model; every field stays editable, and *list* asks the endpoint for its models (`GET {base}/models`, Anthropic `GET {base}/v1/models`) to pick from:

| Preset | Base URL | Format | Key |
|---|---|---|---|
| anthropic | `https://api.anthropic.com` (model `claude-sonnet-5-5`) | Anthropic Messages API, with `anthropic-dangerous-direct-browser-access: true` | needed |
| openai | `https://api.openai.com/v1` (`gpt-4.1-mini`) | OpenAI chat completions | needed |
| openrouter | `https://openrouter.ai/api/v1` (`openai/gpt-4.1-mini`) | OpenAI chat completions | needed |
| groq | `https://api.groq.com/openai/v1` (`llama-3.3-70b-versatile`) | OpenAI chat completions | needed |
| ollama | `http://localhost:11434/v1` (`llama3.2`) | OpenAI chat completions | none |
| lm studio | `http://localhost:1234/v1` (whatever is loaded) | OpenAI chat completions | none |
| custom | yours (a self-hosted vLLM or LiteLLM, any OpenAI-compatible server) | OpenAI chat completions | optional |

The Anthropic requests have the same shape as the backend's (`backend/src/llm.py`): `anthropic-version: 2026-10-21`, JSON through `output_config.format`, no `temperature`, no `thinking`, no `effort`. Scores on an OpenAI-compatible endpoint work like the backend's fast slot (`backend/src/scoring.py`): one token with its top 20 logprobs, tokens matched to the scale's digits after trimming whitespace, each digit's share of their summed probability; if the digits hold less than half of the first token (e.g. `openai.gpt-oss-20b` starts with a control token) or there are no logprobs, the model *cannot give scores*.

**Scores with an Anthropic key (13 Dec 2026):** Claude's API returns no token probabilities, so Claude is asked for them: the same prompt and scale (`ai/prompts/score.ts`), with the *single digit* line swapped for one JSON object holding a likelihood per rating, constrained by `output_config.format`, at `effort: low` (asked again without `effort` if a model rejects it). The likelihoods are normalised to sum 1 and weighed into the same expected value (`statedScoreCall`, `statedDistribution`, `Anthropic.score`). *Scores: same as chat* on Anthropic uses `claude-haiku-5-5` (the preset's `scoreModel`), so a draft's rating stays fast; picking anthropic for scores directly suggests it too. Stated likelihoods are less calibrated than token probabilities, and Claude is a different judge than the backend's `zai.glm-4.7`: these percents are not comparable with the study's, and the settings sheet says so. The model id is logged with each rating (`draft_rated.model`, the `score` events), so own-model scores can be told apart in the analysis.

**Structured output on OpenAI-compatible endpoints:** the analysis asks with `response_format: { type: 'json_schema', … strict: true }`. If the endpoint refuses that (a 400 about `response_format`) or ignores it and answers in prose, that endpoint and model switch to **prompt mode** for the rest of the visit: the schema goes into the system prompt with "answer with one JSON object", the answer is parsed (a `<think>` block or a code fence around it is dropped), and an answer that is not valid JSON or does not fit the schema gets one repair retry; after that the analysis fails like any other (the score's label stays).

**Keys stay on this device:** one per role, in sessionStorage (`arbor.keys.v1`, gone when the tab closes) unless you tick *remember on this device*, which moves them to localStorage. They are never sent to the group's backend, never part of the settings (`arbor.settings.v1` holds the rest of the setup: preset, base URL, model per role), never in saved chats (messages carry the model's name, as with `arbor`) and never in an error message (an endpoint's error text is shown with the key replaced by `[key]`).

**Test connection** runs one tiny call per role, in parallel (a few hundred tokens): a streamed hello for chat, a small structured answer for analysis (enum, nullable field, list of objects: the features the turn analysis uses), a score of a right statement for scores. Each role then says *works · model · time* (analysis: *json schema* or *prompt mode*; scores: how right it rated the right statement) or what failed and how to fix it. Roles on the group backend and scores that are off are not tested.

**When it fails**, the message says what to fix (in the failed turn's line, and per role in test connection):

| What happened | What you see |
|---|---|
| no answer, or blocked by CORS (the browser does not say which) | *did not answer, or did not allow this page to call it*, with the fix for the preset: Ollama: start it with `OLLAMA_ORIGINS=https://hci-2026-group-19.pages.dev` (the page's own address); LM Studio: switch on CORS in its server settings; your own server: CORS headers for this page, and HTTPS unless it runs on your computer (or a tunnel such as `cloudflared`). Chrome asks for local network access the first time a hosted page calls `localhost`: allow it |
| an `http://` endpoint that is not on your computer, from the HTTPS site | refused before the call: the browser blocks it (mixed content); give the server HTTPS or use a tunnel |
| 401 or 403 | the key was refused; check it |
| 404, or "model not found" | the model name (or the base URL, which usually ends in `/v1`), with the models the endpoint lists |
| 429 | the provider's limit; wait or check your plan |
| no logprobs | *cannot give scores*: set scores to off or to the group backend |

**What was tested, and what was not (17 Nov):** in a browser against a local stand-in that forwards to Amazon Bedrock, which speaks both formats: OpenAI-compatible with `zai.glm-4.7` and `qwen.qwen3-32b` (streaming, `json_schema`, logprobs), Anthropic-format with `anthropic.claude-haiku-4-5` and `anthropic.claude-sonnet-5` (test connection on both), a full turn in each format (reply, leaf, percent, saved; no `/api/ai/*` request), a wrong model name, an Ollama that is not running, and `openai.gpt-oss-20b` for scores. Not tested with real keys or servers: OpenAI, OpenRouter, Groq, Anthropic's own API, Ollama, LM Studio, a remote server behind HTTPS and CORS, and Chrome's local network prompt on the hosted site. The prompt-mode fallback is covered by unit tests only: no stand-in model refused `json_schema`.

## Fast and slow: how a turn is judged

Three judges look at every message, from fast to slow:

The model is the only judge (ADR-6, amended 3 Dec 2026): no word rules, no word filter, no underlines while typing. Until it has judged, there is no label: a message shows *you ◌* (rating…, or not rated), never an invented mode.

1. **Live score, while you type** (ASCII design, `src/lib/draftScore.ts`): the fast model rates the draft on the same scale and with the same context as a sent message (below). It is asked after a pause of 1.2 s (`PAUSE_MS`) and at once when the draft ends a sentence (`.`, `!`, `?`, a closing quote or space may follow), never on every keystroke, never twice for the same text after the same message, and never for a command; a keystroke aborts the call in flight. Until the score of exactly the current text has landed, the score line (label, bar, numbers) is **blurred** past reading, with the hint *pause or end with a full stop*; screen readers hear no score then. A call over 5 s is given up quietly; after 2 failed calls in a row the visit stops asking and the line says the live score is not available. An own model without token probabilities, or with scores off, has no live score and says so. *Cost:* one call per pause or sentence, about 400 to 700 tokens (a long tutor reply is cut to 1,200 characters).
   **At send:** a rating of exactly this text goes with the message, and a call still on its way is handed over. Otherwise the message appears at once and the chat request waits up to 2.5 s (`SEND_WAIT_MS`, `src/lib/turn.ts`) for the score, so the tutor prompt and predict → reveal go by the model's judgement; if it does not come in time, the request goes without a label and without a veil, and the score lands on the message later. A failed score call is asked once more. *Stop* works during the wait.
   **The demo** (`?demo=1`) has no model: `src/data/demoRatings.ts` holds fixture ratings of the demo's own prompts (demo data, labelled as such in the UI, not a judge). Anything else is *not rated in demo*: no label, no leaf.
2. **The thinking score of a message** (`Provider.score`, prompts and scales in `src/ai/prompts/score.ts`): the fast model (`zai.glm-4.7`) rates the message, read after the **tutor's previous message and nothing else** (start and end of a long reply are kept, so a question at its end survives), on a **rating scale**: *how much of the thinking in this message is the student's own?*, from 1 = none (hands the work over: a summary, a solution, a bare fact) through 2 = little (a why or how question without an own idea), 3 = some (asks for a hint or a quiz, or a vague idea) and 4 = much (an own claim, guess or prediction) to 5 = all (own reasoning or a worked attempt). Whether the student is right does not matter here: a wrong claim is still their own thinking. An answer to a question the tutor asked is the student's own, however short (*the second one*, a number); *idk*, *yes please* or *just tell me* is not. A follow-up that builds on or probes the reply is thinking along; a bare hand-over or an unrelated request is not. A quoted question followed by an answer is rated on the answer. The model answers with one digit; the backend (`POST /api/ai/score`) returns how likely each digit was as that answer, and the score is the sum of each digit's probability times its weight (0, 25, 50, 75, 100 %), as in G-Eval. That is the message's **thought along** percent. It sets the label (yours from 67 %, delegated up to 20 %, together in between: `OWN_FROM` and `AI_UP_TO` in `src/lib/modes.ts`), the independence of every concept the message touched, and the *who's thinking* bar, trail and status line. A second scale, *is it right?* (right 100 %, partly right 50 %, wrong or no answer 0 %), runs once the reply is complete: for an own claim that the analysis found gradable (judged against the tutor's answer), and for a guess at predict → reveal. A revealed guess is also rated on the first scale (with the question as context): a real guess raises the percent, it never lowers it, and "no idea" stays at 0. A call takes about 0.4 s (median of 80 eval calls), but the fast model is sometimes slow: 7 of those 80 took 3 to 42 s, and the why then shows *…* until the score lands.
3. **Turn analysis, slow** (Claude, `analyze`): which concepts the message is about, where they go in the graph, reasons and quoted evidence. With scores it no longer decides the numbers; whichever of the two lands first, the result is the same.

What you see: the *why* of a message says *thought along 75%* and, when graded, *right 0%*; under a revealed answer the guess shows *right 100% · thought along 91%*, and *with your guess* when the guess changed the label. On its way: *…*; failed: *not checked*, and the analysis's numbers stay. A relabel by you always wins over a score. The scores are saved with the message (`scores` on the user message), so they are back after a reload.

Why a scale and not a yes/no question: a good model answers *did the student think along, yes or no?* with 0 or 1, so there is no percent left; a weak model gives numbers in between, but they are its uncertainty, not a degree (it put short wrong claims like "My guess is that antibiotics kill viruses" at 18 %, the one case this tool must never punish). On the scale the same claims land at 72 to 79 %. Why a second model at all: Claude's API returns no token probabilities, so Claude cannot give these scores from them (with an own Anthropic key it states them instead, see *Your own model*). A provider without `score` (the scripted demo; *own model* with scores off) keeps the analysis's own numbers, and a guess counts as *thinking together* as before.

**Eval:** `npm run eval:score` sends 40 labelled cases (`eval/score.eval.ts`: 21 messages, 6 guesses, 13 statements to grade) to a running backend (`VITE_API_URL`, default `http://localhost:8787`) and prints one row per case with its score and label. It is not part of `npm test`. On 17 Nov with `zai.glm-4.7`: 37 of 40 in their band. Wrong own claims 72 to 79 % (yours), own reasoning 77 to 100 %, hint and quiz requests about 50 %, plain why and how questions 24 % (together), "explain X" 8 %, delegation 0 %; right statements 92 to 100 %, half right (tides) 46 %, wrong ones and "idk" 0 %. The misses: two worked attempts at 77 and 83 % (expected 85 % and up; still yours) and the vague guess "something with the blood?" at 25 % (together; expected 35 to 80 %). What the wording needs: the tutor's answer *before* the student's statement (tutor answers often end with a question, and the model rated that one instead).

**Tree judge eval:** `npm run eval:tree` (`eval/tree.eval.ts`) sends 9 small chat trees, each with a new prompt and the M3 action we expect (branch under a given prompt, or a new tree), twice each to a running backend; the real judge scores the new prompt, M3's `place()` decides (earlier prompts keep oracle scores). About 30k tokens. 17 Dec 2026: 18/18 after rootFit became relative to the existing prompts (before: 14/16, the misses were a self-contained follow-up that opened a second tree). Labels are a draft. Result: `eval/results/tree-2026-12-17.md`.

**Judge eval:** `npm run eval:linter` compares the judge against 164 labelled prompts (`eval/linter-set.ts`, 28 of them after a tutor message: answers, follow-ups, non-sequiturs, quoted questions; the labels are a draft until two team members have rated them). Without `VITE_API_URL` it only describes the set; with it, one score call per prompt (about 75k tokens in all, an estimate) and accuracy, Cohen's κ, recall and precision per class, first message against in context, accuracy per tag and every miss. **The judge of 3 Dec 2026 has not been run against a real model yet**, so the `eval:score` numbers above are for the earlier prompt. Older results (word rules, naive Bayes, word filter): `eval/results/`. Ideas to make the score more reliable: [`../research/judge-suggestions.md`](../research/judge-suggestions.md).

## The squirrel

The squirrel (ASCII design) helps in two ways. Both use the structured tasks `suggest` and `quiz` of the provider, which the live provider sends to the backend as task `quiz` (a small, cheap model; `MODEL_SQUIRREL` in the backend). Code: `lib/squirrel.ts` (calls and state), `lib/idle.ts` (when), `lib/recall.ts` (what to quiz), `lib/squirrelText.ts` (the prompt text), `ai/prompts/squirrel.ts`, `ai/schemas/squirrel.ts`; UI `designs/ascii/Ideas.tsx`, `Quiz.tsx`, `SquirrelWatch.tsx`.

**Ideas.** After 20 s without pointer, key, wheel or touch input (`NUDGE_IDLE_MS`), a bubble under the squirrel offers 2 or 3 things: a **question** (`?`) you can answer in your own words, or a direction to **explore** (`→`). It lies over the top of the tree, so nothing moves, and `×` dismisses it. A click puts the text into the prompt with the caret at the end and **never sends it**. A draft stays: the idea goes under it (only an empty prompt, or the last idea left untouched, is replaced). A question arrives as `Squirrel asked: “…”` / `My answer: `, which the judge rates by the answer alone (`ai/prompts/score.ts`). Ideas belong to the chat as it stands and disappear when it changes.

**Quiz.** A small card that blocks nothing: one short question, `space` (or `↵`) shows the answer, `1`–`4` say how easy it was (*again*, *hard*, *good*, *easy*, as in Anki), then *another* or *close*; `esc` closes. It opens only by hand (never by itself, Leon 3 Dec 2026): radial ↓, *quiz me* under the squirrel, `/quiz [topic]`, `q` on a leaf in the tree, *quiz* in a forest tree's list, the squirrel's tip.

**What it asks about** (`rankForRecall`): all leaves of all chats' trees, first those still on the tree that will fall soonest by the forgetting model, then fallen ones, the most recently fallen first; ties go to what was less your own thinking. A leaf reviewed in the last 10 minutes waits (`REVIEW_REST_MS`). `/quiz topic` takes the leaf of that name, else asks about the words (then there is nothing to schedule).

**What a grade does** (`lib/retention.ts`, illustrative like the rest of that model): the leaf's age counts from the review, and its time constant is multiplied by 0.5 (again), 1.2 (hard), 2 (good) or 3 (easy), between 1 and 365 days. The scrubber, the faded letters, fallen leaves and the forest follow. A message about the leaf afterwards never leaves it below what the model gives it anyway. A quiz adds **no chat message and no concept attempt**, so leaf glyphs and *who's thinking* do not change. **Reviews stay in this browser** (localStorage `arbor.reviews.v1`, per participant and condition in a study; filed under the leaf's concept id): they are not synced, so another device does not know them. The demo keeps them in memory only.

**When it keeps quiet.** With nudges `off`, arbor paused or the squirrel hidden (`/squirrel`) nothing happens by itself; a quiz by hand still works unless arbor is paused. Never on a hidden page, while a reply is on its way, over another screen, sheet, pop-up, the intro, the tour or the radial menu, while an answer is veiled or the tutor waits for a quiz answer. Ideas are only made while the pane is open. It behaves the same in both [prototypes](#the-studys-two-prototypes-a-and-b); it never reads the draft (a quiz only asks whether the prompt is empty).

**Cost.** One `suggest` call per chat state (a failed one is not repeated for that state) and one `quiz` call per question. No polling. Requests carry the last 4 messages at most (a quiz: the exchange that grew the leaf, if loaded), each cut to 600 characters, start and end kept. After a used-up budget, a refused key or 3 failures in a row the squirrel stops calling by itself for the visit, without a word; a quiz you ask for still tries and says why it cannot. The answers are not streamed and are shown as plain text.

**The demo** (`?demo=1`) has no model: ideas and questions come from `data/demoSquirrel.ts` and say so (*demo ideas from a fixed list*, *demo question … not a model*); a leaf without a written question gets a generic one.

**For the study.** A sent message that is a squirrel idea, as it was or only trivially changed (up to two words, punctuation, case), is not the student's own thinking: `turn_sent.squirrel` is `unchanged` (a question sent without an answer too), `edited` (answered or changed) or `null`, and the [self-thinking view](#logs-page) leaves `unchanged` ones out of the curves and counts them. The score and label shown in the app are not changed.

## Knowledge trees: our M3 (ADR-18)

Since 3 Dec 2026 the tree of a chat is the placement of its prompts that our HCI Milestone 3 optimises (spec, data and fixtures: `../research/m3-tree/`, code: `src/lib/m3/`). **One node = one prompt**, shown by a short name.

- **Shape:** a template of R root slots (one tree each), b children per node and depth D: 4 / 3 / 3 by default (M3's `implementation` branch); `?tree=fold` uses M3's `fold` variant (2 / 4 / 3, three items per list visible, the rest behind a *▸ more* row you can open). A chat keeps the template of its first prompt. The pane shows a tree as *root prompt* (where the title is) → *branches* (its children, each a prompt with its glyph) → *leaves* (theirs), in slot order. Click any node to jump to its prompt.
- **On every prompt:** the tree judge (`tree` task, `src/ai/prompts/tree.ts`) names the prompt and scores 1..5 how well it fits as a root, as a child of each earlier prompt and as a parent of each; then `place()` (`src/lib/m3/place.ts`) places **all** prompts again, maximising M3's objective (fit, minus navigation time weighted by how often you re-read a prompt, minus moving what you have seen). A follow-up that came before its broad question is moved under it once that question arrives (a toast says *moved "x" under "y"*). Scores are written once and stored with the message (`tree` on the user message), so a reload shows the same tree.
- **Order:** prompts are placed in the order you sent them, even when the judge answers out of order. A failed judge call is tried again; if it still fails, the prompt is listed under the tree (*not placed: the tree judge failed · retry*) and nothing after it is placed until it is (it is tried again with the next prompt, or when the chat is opened). A prompt with no slot left is listed as *not placed: tree full*; small talk ("thanks") is not a node.
- **Names:** 1–5 words about the subject, at most 34 characters, never *Side questions*, *Other*, *Follow-up* and the like (`src/lib/m3/names.ts`); a bad name from the judge is replaced by one from the prompt's own words.
- **Revisits:** opening a prompt from a tree, the outline or the forest counts as re-reading it (once per 30 s, not the newest prompt); from the next prompt on it sits nearer the top and is costlier to move.
- **Solver:** no integer program in the browser: a local search with compound moves, then a branch and bound that proves the result optimal within 150 ms (M3's cases: every step equal to the exact solution; 25 prompts: at most ~20 ms per step, 50 prompts ~110 ms). Numbers and all departures from M3: ADR-18.
- **Demo:** the seed chat starts as one tree (*neural networks* with *activation functions* and *gradient descent*); the tab prompts grow it and open a second tree (*overfitting*). Typing M3's own session prompts (`../research/m3-tree/data/*.yaml`) into `?demo=1&empty=1` replays M3's trees exactly (the scripted judge knows them).
- **Not yet checked:** the judge prompt against a real model.

## Accounts and the welcome screen

A first visit in live mode starts at the welcome screen (`src/Welcome.tsx`): **log in**, **sign up**, or **continue as guest**. Nothing loads before the choice. A guest is the anonymous session from before (a token in localStorage, `arbor.session.v1`); visitors who already had one skip the screen. An account is a username and password on top of that (ADR-8 amended, `backend/docs/api.md`):

- **Sign up as a guest keeps your chats:** the guest becomes the account (same user, same token). In the ASCII style: settings → *account* → *sign up*, or `/signup`.
- **Log in** switches this browser to the account; the chats you made as a guest stay with the guest. `/login`, or settings → *account*.
- **Log out** forgets the token on this device and returns to the welcome screen (`/logout`, settings → *account*). It waits until your last changes are saved.
- No email: nobody can reset a forgotten password. The rules (3 to 64 characters `A-Z a-z 0-9 . _ - @ +`, password at least 8) are checked in the form first (`src/lib/account.ts`).
- A first visit (demo or live, ASCII style) starts on the **guided tour** (M11 U1, `src/designs/ascii/Tour.tsx`): a welcome card (*who's doing the thinking?*), then the twelve interaction concepts one at a time, from the same list as the `?` sheet (`useConcepts()` in `Concepts.tsx`). A concept about something visible (the composer, the modeline, the tree pane, the scrubber, the forest button, a message, a message's glyph, the prompt, the squirrel, the chat's trees) dims the rest of the page and frames it, with the card beside it, never over it (`placeCard` in `src/lib/tour.ts`); a step opens the pane it needs, closes it on a narrow window where it covers the chat, and is centred when its element is missing or covered. Keys: `→`/`↵` next, `←` back, `esc` skip; other keys and the radial menu are off during the tour. Skipping or finishing sets `arbor.onboarded.v1`; leaving mid-tour (a reload, a *try →*) resumes at that step next time (`arbor.tour.v1`). `?intro=0` skips it.
- The **one-page intro** (the old intro card) is for people who know arbor already: settings → *intro*, `/intro`, the empty chat's *how arbor works*, or `?intro=1`. It links to the tour and to all twelve concepts.

Until migration `0003_accounts.sql` is applied to the backend database, sign up and log in answer with "accounts are not on the backend yet"; *continue as guest* works either way.

## Demo and live: what is saved where

| | Demo (provider `scripted`) | Live (provider `arbor`, or `own`) |
|---|---|---|
| Data | the scripted fixture: the "neural networks" chat and the demo forest | your own chats, concepts, trees and labels |
| Saved | nothing; a reload starts the demo again | on the backend (D1), through `PUT /api/sync` |
| Requests to the backend | none at all | session, load, save, and with `arbor` the model calls (`own` sends those to your endpoint) |
| Usage log | nothing recorded, nothing sent | what you do, with the texts (messages, replies, drafts, guesses, titles, labels), never the token, a password, a key or the username (`POST /api/events`, see [Usage log](#usage-log)) |
| Turn on | `?provider=scripted`, *answers: scripted* in settings, or `?demo=1` (forces it for the visit, whatever is saved) | the build default (`arbor`), `?provider=arbor` or *answers: live* in settings; `?provider=own` or *answers: own model* |

Switching between `arbor` and `own` keeps your chats on screen: the next message goes to the other models.

**What live mode saves** (`src/lib/sync.ts`): after every change it compares the state with the one before and queues what changed: concepts, edges, trees (a tree the planner removed is sent once more with `deletedAt`), chats, messages and attempts (a relabel adds a new attempt that supersedes the old one). A chat is saved from its first message on; an empty chat stays on this device and is dropped when you leave it. A reply is saved once it is complete (never while it streams); a failed reply is not saved, its retry replaces it.

**When:** about 0.8 s after a change, and at once when a reply ends. Requests carry at most 500 rows. Network errors, 5xx and 401 are tried again after 1 s, 2 s, 4 s … (at most 30 s), and at once when the browser is back online; when the tab is hidden or closed, what is left goes out with `keepalive`. A 4xx is a bug in what we send: those rows stay queued, a toast and the browser console say why, the modeline shows `! n not saved`, and they are sent once more after the next reload. The ASCII modeline says `saved`, `saving…` or `offline · n unsaved`.

**A reload never loses a turn:** the queue is mirrored in localStorage (`arbor.sync.v1`) and goes out together with the next start. The start loads `GET /api/state` (everything but messages), puts the queued rows on top (they are newer) and opens the chat you changed last; a first visit gets one new, empty chat. Messages load per chat when you open it (`GET /api/conversations/:id/messages`) and stay for the visit. While loading, the page says *loading your chats…*; if the backend cannot be reached it says so with *retry* (and tries again by itself when the browser is back online). It never shows the demo instead. The device keeps only the queue, not a full copy of your data, so live mode does not work offline from a cold start.

localStorage keys: `arbor.reviews.v1` (quiz reviews, [the squirrel](#the-squirrel)), `arbor.session.v1` (the session token), `arbor.sync.v1` (changes not saved yet), `arbor.events.v1` (usage events not sent yet), `arbor.provider.v1`, `arbor.settings.v1` (with the own-model setup, without keys), `arbor.onboarded.v1`, `arbor.tour.v1` (the tour step to resume at); `arbor.keys.v1` (own-model keys) only with *remember on this device*, otherwise in sessionStorage.

**Chat history in the ASCII style** (keyboard first; also in the `?` sheet, concept 11, and in the modeline):

| Key / command | What it does |
|---|---|
| `c` or `/chats` | the chat list: today, this week, earlier; each row shows the crowns (one glyph per leaf) of the trees the chat grew. `↑↓` move, `↵` open, `n` new chat, `esc` close |
| `/new` | start a new chat |
| `/title <name>` | rename the open chat (new chats are named after their first message) |
| *grew* line under the chat title | the trees this chat grew; click one to open it in the forest |
| forest → a tree → *grown in* | the chats this tree grew from; click one to open it |
| click or `↵` on a leaf | one message: open its chat at the message; several: list them (chat · snippet · date) to pick one, in any chat |

In the demo, the past chats of the forest have no transcript: opening one says so.

## Navigation

Every screen is a view (`src/lib/nav.ts`, IMPLEMENTATION_PLAN.md ADR-13) with its own URL hash, so the browser's back and forward buttons work and a link can open a screen:

| View | Hash | Reached by |
|---|---|---|
| a chat | `#/chat/<id>[/<message>]` | radial ↑, `/new`, the chat list, a leaf's messages |
| the chat list | `#/chats` | radial ↗, `c`, `/chats` |
| the forest | `#/forest[/<tree>]` | radial ↘, `f`, `/forest`, pinch out, a tree's name under a chat's title |
| the interaction concepts sheet | `#/concepts` | radial ↙, `?`, `/concepts` |
| the guided tour | `#/tour/<step>` (from 1) | a first visit; `/tour`, settings → *tour*, *take the tour* on the one-page intro |
| settings | `#/settings` (the pop-up), `#/settings/model` (the model sheet) | radial ←, ⚙, `/settings`, `/model` |

Rules: the store holds the view (`ui.view`) and only `app.navigate()` changes it; `src/lib/history.ts` mirrors it in the hash (one history entry per change) and follows back/forward. `esc` and × on an overlay go back where you came from (or to the chat when there is no earlier entry in the app). The settings pop-up has a URL but never an entry of its own, so a click outside it is never undone by a late `history.back()`. The study parameters (`?pid&cond&…`) stay in the query string. The old `?view=forest&tree=` still works; a hash wins over it.

The radial menu: the gesture is a pure state machine (`src/lib/altGesture.ts`, every typing rule has a test), bound to the window in `src/designs/ascii/useAltGesture.ts` and drawn by `src/designs/ascii/Radial.tsx` (wedges in `WEDGE_LIST`).

## Usage log

In live mode (providers `arbor` and `own`) Arbor logs what people do with it, for everyone who uses the live site, not only study participants (IMPLEMENTATION_PLAN.md M6). The demo (`scripted`, `?demo=1`) records nothing and sends nothing.

What the log can answer, how to derive the study measures and what is still missing: [`research/usage-log.md`](../research/usage-log.md).

**What is logged** (since 21 Nov 2026, Salomon: "Log anything potentially relevant"): what people do and what they write. Ids, counts, lengths, labels (own, together, ai), numbers, and the texts: the message, the reply, the draft as the fast model rated it, pasted, copied and abandoned text, guesses, chat titles, concept and tree labels, the analysis's reasons, command arguments, toasts and errors. Each text is cut to `MAX_TEXT` (8,000 characters); its `chars` field keeps the real length, so a cut shows. **Never:** the session token, a password, the own-model keys, a full endpoint URL (only its host: a URL can carry credentials), the username (the backend files every event under the user id; the accounts table has the name), and the argument of `/provider` (a confused user might paste a key after it). Tests check both sides (`events.test.ts`, `app.events.test.ts`: the token, a key, a password typed to sign up and the username are searched for in every event).

**The catalogue** is `src/lib/events.ts` (`UsageEvent`): every event name and its payload shape, so `track` only compiles for those. A new event starts there. Events come from four places:

| From | Events |
|---|---|
| the store, in every design (`eventsOf` turns each state change into events) | `session_start` (counts, window size, theme, signed in; `userAgent`, `language`, `timeZone`, `screenWidth`, `screenHeight`, `pixelRatio`, `touch`, `search` (the URL parameters the app started with; none carries a secret), `referrer`), `turn_sent` (text, length, words, label, the composer's thinking percent, `squirrel`: [a squirrel idea](#the-squirrel) sent `unchanged` or `edited`, else null), `reply_first` (ms from send to the first text), `reply_done` (text, length, ms since sent, model, stopped), `turn_error`, `turn_stopped`, `retry`, `analysis_shown` (the labels it was judged on, its reasons, new concepts and their labels, new trees), `analysis_failed`, `score` (percent, model), `relabel`, `veil_shown`, `reveal` (the guess, its length, ms veiled), `veil_skip`, `nudge_shown` (the removed classic design; in older logs only), `setting_changed` (`own`: per role the preset, the endpoint's host and the model), `panel`, `forest_open`, `forest_close`, `chats_open`, `chats_close`, `pane_tree` (title), `onboarding`, `chat_new`, `chat_open` (title), `chat_rename` (new and old title), `tree_created` (title, leaf count), `tree_placed` (M3 trees: action, title, slot, parent, what moved, proven optimal, J), `tree_judge_failed`, `tree_revisit` (title, count), `draft_fill` (text put into the prompt: explain it back, `/`), `message_jump` (a jump to a message: a leaf, the trail, `/why`), `toast` (its text), `load_failed` (the start or a chat did not load), `sheet_open` (from the view: concepts or model), `tour_step` (step, of, concept, how: `next`, `back`, `key`, or `try`, which pauses the tour), `tour_skip` (at which step, ms since the tour began), `tour_done` (steps, ms), `nav` (every `navigate()`: from, to, via `radial`, `radial_flick`, `key`, `command`, `click`, `link` or `back`, and for the radial menu `ms`, the time to choose) |
| the ASCII design (`useStore().track`) | `view_start`, `view_change` (via `key`, `command` or `click`), `pane_action` (`rest_on_leaf` after 400 ms, `open_refs`, `jump_to_message`, `scrub` once it settles; with the concept's label, the view and the scrubber's days), `message_rest` (the pointer rested 400 ms on a message), `why_open`, `radial_open` (alt or touch, the view it opened over), `radial_cancel` (released in the centre, `esc`, another key, focus lost, a tap outside; ms), `nav` for the radial's *new chat* and *study*, `command` (name and argument), `squirrel_poke`, `squirrel_tip` (a tip's button), `concept_try`, `draft_rated` (each rating the fast model gives a draft, with the draft and the `tip` shown), `draft_paste` (the pasted text and the draft's length before it), `compose` (once per sent message: ms from the draft's first key or paste to send, key presses, Backspace/Delete, pastes), `draft_abandoned` (a draft of 5 characters or more emptied by hand, not sent), `hint_hover` (the score line's pop-up, after 400 ms: the label, percent and tip), `transcript_copy` (copied chat text and the message it lies in), `shortcut` (a key outside the prompt: `chat`, `reply` (e/q), `forest`; next to the events of what it did), `forest_zoom`, `forest_filter` (search, filter and grove once they settle), `model_test` (own model: `ok`, `skipped` or the failure's code per role), `suggest_shown` (the ideas and the model), `suggest_click` (the idea put into the prompt, the draft's length before), `quiz_shown` (`source`: `idle`, `button`, `radial`, `command`, `tip`, `leaf` or `forest`; round, leaf, question, model, the leaf's days), `quiz_answered` (rating, ms, ms until the answer was shown, days after), `quiz_dismissed` (closed without a grade: at which step, how), `hover` (the pointer left a place that reacts to hover, after at least 300 ms, every radial option however briefly: `name` (`message`, `leaf`, `line`, `tree`, `diag`, `squirrel`, `radial`), the id of the message, leaf, tree or option (never the word), `ms`, where the pointer was when it began, the window size and the view; `restOn` in `ui.tsx` feeds `src/lib/hoverLog.ts`) |
| the page (`src/lib/pageEvents.ts`) | `page_hidden`, `page_visible`, `online`, `offline`, `resize` (once the size settled, 500 ms), `idle_start` / `idle_end` (no pointer, key or wheel input for 60 s on a visible page; `idle_end` has the whole quiet time; hiding the page ends it), `client_error` (uncaught errors and rejected promises, at most 10 per visit, the message cut to 500 characters), `click` (every primary press or tap, any design: x and y in the window and its size, the part of the page (`region`, from `src/lib/locate.ts`) and the place inside it (`rx`, `ry`), what was pressed as tag and first class (`target`, never text, `aria-label` or `title`), the view, whether the pane was open, mouse or touch, `sincePrev`: ms since the previous click, null for the first and past 10 s (`CLICK_CHAIN_MS`), and `typed`: a key between the two) |
| the log itself (`telemetry.ts`) | `events_dropped` |

Left out on purpose: every keystroke and word (the counts are in `compose`), hovering the brushing highlight (`highlight`), the arrow keys in pickers, typing on the welcome screen and its overlay (`session_start.signedIn` and `command` `signup`/`login` show the outcome).

Each event has an `id`, its `type`, `clientTs`, and `conversationId` (the chat it is about, else the open one); its payload carries `visit` (random per page load), `seq` (its order in the visit), `design` and `prototype` (`live` or `nolive`, [the study's prototypes](#the-studys-two-prototypes-a-and-b); events logged before 3 Dec 2026 have none). Every sent message ends up with its thinking score in the log, in both prototypes: `turn_sent.thinking` (percent) when it was rated before send, else a `score` event with `key` `thinking`, `userMessageId` and `conversationId` (`failed: true` if the model could not be reached, also after a second try; a page closed within a few seconds of sending can lose it). The backend adds the user, the user's condition and the server time. Seconds per view are worked out in the analysis from `view_start`, `view_change`, `page_hidden`, `page_visible` and the idle stretches (`idle_start`, `idle_end`).

**Sending** (`src/lib/telemetry.ts`): events wait in a queue mirrored in localStorage (`arbor.events.v1`, so a reload loses nothing) and go out in batches of at most 200, about 4 s after the first one waiting. When the tab is hidden or closed, what is left goes at once with `keepalive` (at most 5 KB: the sync queue may use 60 KB of the browser's 64 KB). Network errors, 401, 429 and 5xx are tried again after 1 s, 2 s, 4 s … (at most 30 s) and at once when the browser is back online, without a word to the user. A 4xx is a bug in what we send: those events are dropped, the console says why, and one toast per visit says *usage log not saved: …*. The mirror keeps at most 2,000 events and 1 MB of JSON (`MIRROR_BYTES`: localStorage has about 5 MB per site and the sync queue that saves the chats needs its room); past either cap the oldest go and an `events_dropped` event says how many. With `keepalive` an event bigger than the 5 KB budget goes alone; if that send fails it stays in the mirror for the next try or visit.

**Users on one browser:** the backend files an event under the token that sends it. A page's events go out with that page's session. The mirror carries a fingerprint of the token (a hash, never the token), and a page signed in as someone else (after a log out or a log in) discards it instead of sending it under the wrong user.

**Look at it:** `curl -s 'https://hci-backend.leon-grass.workers.dev/api/admin/export?table=events' -H "x-admin-token: $ADMIN_TOKEN" -o events.csv` (columns `id, user_id, condition, type, payload_json, client_ts, server_ts`; `conversationId` is inside `payload_json`; see `backend/docs/api.md`). Locally: `uv run pywrangler d1 execute hci-grp19 --local --command "SELECT type, payload_json FROM events ORDER BY server_ts, id"` in `backend/`. Or the logs page below.

## Logs page

**https://hci-2026-group-19.pages.dev/logs** (no slash at the end): the usage log for the study team, so you can see what one person did in one visit and get the data out. Not linked from the app; share the address in the team. `noindex`, so search engines skip it. Code: `logs.html` (a second Vite entry next to `index.html`, see `vite.config.ts`) and `src/logs/`.

- **Token:** the backend's admin token (`ADMIN_TOKEN`, ask whoever runs the Worker). Kept in this tab's sessionStorage (`arbor.logs.token`, gone when the tab closes), never in localStorage, the url or the console; *forget token* drops it. A wrong token shows the backend's message.
- **Visits** (`GET /api/admin/visits`, newest first, *load older* for the next 100): start in your local time, how long it lasted, who (username, else participant id, else the start of the user id; *guest* without an account), condition, design, events and turns, and for a study condition a badge (*A · live feedback* / *B · no live feedback*; a visit's own page takes it from the logged `prototype`, which is what was on screen). The filter looks at the loaded visits only.
- **One visit** (all its events, `GET /api/admin/events`, 1,000 per request, with a running count): mm:ss since the start, the type, one readable line from the payload, and the texts in full (message, reply, draft, guess, paste, copied text). Click a row for its raw JSON. Filters: the groups (writing, replies, tree pane, navigation, page, debrief), one type (then groups and noise do not apply), a search over the payload values, and *hide noise* (on at first: `message_rest`, `hint_hover`, `resize`, `idle_start`, `idle_end`). The header: browser, window (and its last size), screen, language, answers, theme, account, url parameters, turns, and the pane's time as tree vs. outline (`paneTime` in `src/logs/visit.ts`: only while the ASCII pane is open, the forest closed, the tab visible and the visitor not idle; sheets over the pane are not taken out; left out when the visit has no `view_start` or no `session_start`).
- **What is logged:** every event type with its group and one sentence (`src/logs/legend.ts`, a `Record` over `UsageEvent['type']`: a new event does not compile without its line, and `src/logs/summary.ts` needs its readable line too), what is never logged, and that the demo logs nothing.
- **Heatmap:** *heatmap* next to *events* for one visit, and *heatmap (all visits)* in the top bar (loads every `click`, `hover` and `nav` event). Clicks orange, hovers blue (bigger the longer), thin lines from a click to the next one when it came within the threshold (slider 0.5 to 10 s; *no typing between* leaves out pairs with keys pressed in between). Filters: view, mouse or touch, condition. Drawn in the window size most points have (rounded to 50 px); points from windows more than 15 % off are left out of the drawing and counted, the tables keep them. Behind it, on request, the app as the demo shows it in the chosen view (an iframe of `/?demo=1`, faint, not clickable; the demo writes no storage). Tables: *from part to part* (region to region within the threshold, median gap), *hovers* (times, median, total, share with a click while there), *radial menu* (each option: times pointed at, median dwell, times chosen). Code: `src/logs/Heatmap.tsx`, the pure parts in `src/logs/heat.ts`.
- **Self-thinking (DTW):** *self-thinking (DTW)* in the top bar, over the whole width. Loads every `turn_sent` and `score` event (and the visits, for participant ids), builds one thinking-percent series per chat and compares the two prototypes: mean curve per prototype (DTW barycenter) over the single chats (squirrel ideas sent unchanged are left out and counted), a chat list with sparklines and distances, two chats with their warping path, the pairwise distance matrix, a minimum-messages filter (3) and two CSV files. Descriptive only; method and limits in [`research/usage-log.md`](../research/usage-log.md#self-thinking-curves-dtw). Code: `src/logs/dtw.ts` and `selfThinking.ts` (pure), `Dtw.tsx`, `DtwCharts.tsx`.
- **Data out:** *this visit (json)* (the visit row and all its events) and every table as CSV through `GET /api/admin/export` (events, users, conversations, messages, attempts, concepts, trees, usage).
- **For the report (zip):** under the tables in the side column. Loads the whole `events`, `users` and `usage` tables (three `GET /api/admin/export` calls) and builds, in the browser, one zip: `participants.csv` (one row per participant: group A/B and A before/after the tip, active time, thinking share, labels, revision, pasted share, drafts, squirrel, quiz, radial, reply latency, errors, tokens, debrief grades and items), `turns.csv` (one row per sent message with its score, label, compose stats, rated drafts, reply), `groups.csv` (descriptives), `comparisons.csv` (A vs B, and A before/after the tip vs B: difference with 95 % bootstrap CI, Mann-Whitney U with exact p, rank-biserial r, permutation p; mean thinking is the primary measure, the rest exploratory), `debrief.csv`, `debrief_items.csv`, the two DTW files over the same people, `dropped.csv` and a `README.txt` that defines every column and lists the caveats. Options: the window (from 9 Dec by default, days in the browser's time zone), the tip time (13 Dec 12:00 UTC), only users with a participant id (on), ids to leave out (pilots, team), and *include texts and raw tables*, off by default: without it the zip holds no message, reply, draft or comment and can be shared in the team; with it the name ends in `-PRIVATE` and it goes in `research/exports/` only. Code: `src/logs/report.ts` (pure, tested with `stats.ts`, `csvParse.ts`, `zip.ts` in `report.test.ts`), `ReportExport.tsx`. The tests match scipy's exact Mann-Whitney and permutation test; still re-run the primary test in a stats package for the report.
- Failures show the error with *retry*, never an empty list.
- Locally: backend on `:8787` (`ADMIN_TOKEN` from `backend/.dev.vars`), `npm run dev`, then http://localhost:5173/logs.html. Cloudflare Pages serves `logs.html` at `/logs` (an HTML file that matches the path wins over the single-page fallback; `/logs.html` redirects there).
- Cost: each events request reads the whole events table in D1 (no index; `backend/docs/api.md`).

## Demo script, ASCII style (≈ 3 minutes)

1. **Intro**: one screen explains the glyphs. `?` opens the concept list at any time.
2. **Score**: press `tab` for *"Write me a summary of backpropagation…"* and wait a moment: the score line turns sharp (a demo rating from a fixed list), the modeline says `○ DELEGATING`, and the squirrel holds a hollow acorn. Type on and the line blurs again.
3. **Predict → reveal**: press ↵. The answer arrives veiled and the squirrel lifts its acorn. Type a hunch (*"it goes backwards with the chain rule"*) and press ↵: the answer decodes, the words you had light up, and the prompt grows as the branch *Backpropagation summary* of the *neural networks* tree.
4. **Retrieve**: send *"Quiz me on the loss function"* (`tab`), then answer in your own words. The leaf fills. For the [squirrel's](#the-squirrel) quick quiz: `/quiz` (or radial ↓), `space`, then `1`–`4`.
5. **Relabel**: click any glyph next to *you*. See the reason, with the words it points at underlined, and relabel it.
6. **Brush**: hover a message, and a line is drawn to its node in the tree. Hover a node, and the line runs back. A broad question sent after its follow-ups takes them under it (*moved … under …*).
7. **Time**: press `]` a few times. Delegated leaves fade, then fall; your own stay.
8. **Zoom out**: pinch out on the tree or press `f`. Hover *linear regression*: a root labelled *gradient descent* runs to this chat. Click to zoom in, `esc` to step back out.

## The study's two prototypes (A and B)

One build, one configuration (`src/study/conditions.ts`, ADR-9):

| Prototype | Open with | While writing |
|---|---|---|
| **A**, condition `live` (default) | `https://hci-2026-group-19.pages.dev/?pid=P07-k3x9&cond=a` | the live score line, blurred until rated; modeline badge, prompt colour and squirrel follow it |
| **B**, condition `nolive` | `https://hci-2026-group-19.pages.dev/?pid=P08-m2qd&cond=b` | nothing: no score line, no draft scoring calls, nothing reacts to the draft |

Everything else is the same: the labels on sent messages, the tree, scoring at send, predict → reveal, settings, commands and the guided tour. The app never says which one it is, and no setting or command changes it.

- `cond` takes `a`, `b`, `live` or `nolive`; `pid` is the participant id (up to 64 characters; random-looking, not a name). Both are saved in the browser (`arbor.study.v1`), so a reload without them keeps them. A new `pid` without `cond` gets A. `?cond=off` forgets them.
- With either given, everything the app keeps in localStorage (session token, unsaved changes, settings, the seen tour) is kept per participant and condition, so a shared computer starts each participant fresh; without them nothing changes for existing users. A participant (`pid`) is a guest without the welcome screen.
- `POST /api/session` gets `participantId` and `condition`. For a `participantId` it already knows, the backend returns that user with the condition it stored first; the log's `prototype` is what the participant actually saw.
- Demo for the team: `/?demo=1&cond=b`.
- Give participants live answers (`provider=arbor`, the production default). An own model without token probabilities gives no scores, in either prototype (Claude with an own key states them, but as a different judge).

## Study debrief (`/debrief`)

**https://hci-2026-group-19.pages.dev/debrief?pid=P07-k3x9** after the study task, with the participant's id (M15). Not linked from the app; `noindex`. Code: `debrief.html` (a third Vite entry) and `src/debrief/`.

1. **A curious five-year-old** (Sonnet, task `chat`, streamed) asks about *where the mass of a tree comes from*, then about *how migratory birds find their way to their winter home*. At most 5 questions per topic: the first is fixed (`topics.ts`, the same for everyone), the next follow from the answers, with Leon's example questions as inspiration and the reference facts only steering where it digs deeper (`prompts.ts`). After the 5th answer it only says thank you; it may stop earlier with `[done]` (logged as `early`). It never teaches, corrects or judges.
2. **Grading, out of sight:** when a topic ends, Sonnet (backend task `debrief`) rates the answers against the reference facts, 1–5 for *detail* and *correctness*, per answer and overall, with notes and a comment. The participant never sees it.
3. **Rating items**, 1–5, low on the left, high on the right, each with an optional comment (`items.ts`): *this is how i felt while studying* (very bad … very good); *arbor made me change my behaviour compared to studying with another chatbot*, *i felt like the assessment of my level of thinking was correct*, *i felt judged or stressed by prototype a* (strongly disagree … strongly agree); *which prototype was more intuitive?* (prototype a … prototype b, 3 = equal). All five need a value to submit.

**Into the participant's log:** the page opens the participant's own session (`?pid` → `POST /api/session`, which returns the existing user; without `pid` the study saved in this browser, else it asks for the id, or `?as=browser` uses this browser's session). Its events carry the usual envelope with design `debrief`, so `/logs` shows the debrief as a visit of that user (group *debrief*): `debrief_start`, `debrief_turn` (question, answer, ms), `debrief_close`, `debrief_grade` (overall), `debrief_answer_grade` (one per answer), `debrief_item` (one per item), `debrief_done`. A failed send is retried; the page warns before closing while something is unsaved. Cost: about 12 Sonnet calls per participant, a few thousand tokens.

## URL parameters for user tests

| Parameter | Effect |
|---|---|
| `?intro=0` / `?intro=1` | skip the first-visit tour / show the one-page intro instead |
| `?provider=arbor\|own\|scripted` | live Claude and your saved chats, your own model and your saved chats, or the scripted demo, for this visit (not saved) |
| `?demo=1` | the scripted demo for this visit, whatever is saved or in `?provider`: no request to the backend at all |
| `?cond=a\|b` / `?pid=<id>` | the study's prototype and participant, remembered; `?cond=off` forgets them ([above](#the-studys-two-prototypes-a-and-b)) |
| `?welcome=1` | show the welcome screen (log in, sign up, continue as guest) again; live mode only |
| `?empty=1` | start the demo from an empty chat (the tree grows from a seed); scripted only |
| `?nudge=off\|gentle\|active` | nudge level |
| `?arbor=off` | extension paused for the visit (baseline condition for A/B tests; there is no pause button or command, a paused page shows *resume*) |
| `?view=forest&tree=sql` | open the forest, optionally focused on a tree (older form of `#/forest/sql`, see [Navigation](#navigation)) |
| `?theme=light\|dark` | force a theme |
| `?panel=0` | start with the panel closed |
| `?mascot=0` / `?mascot=1` | hide / show the squirrel (e.g. to test whether it changes behaviour) |
| `?layout=outline` | ASCII style: start with the outline view of the tree |
| `?tree=fold` | new chats use M3's fold template (2 trees, 4 children, 3 visible + *▸ more*) instead of 4 / 3 / 3 |

Example baseline vs. treatment: `/?intro=0&arbor=off` and `/?intro=0&nudge=active`. In the ASCII style, `nudge=gentle` gives the live score only and `nudge=active` adds predict → reveal.

## Where to change things

| What | File |
|---|---|
| Scripted answers, concepts, demo prompts, seed conversation | `src/data/scenario.ts` |
| Past conversations (the rest of the forest) and groves | `src/data/forest.ts` |
| How the demo data becomes concepts, trees, chats and attempts | `src/ai/scripted/fixture.ts` |
| The judge: its prompt and what it sees; when drafts are rated; the demo's fixture ratings | `src/ai/prompts/score.ts`; `src/lib/draftScore.ts`, `previousReply` in `src/lib/turn.ts`; `src/data/demoRatings.ts` |
| The score line's tips (*try: …*): texts, which step gets which | `src/lib/tips.ts` |
| Scripted assistant behaviour (hint / quiz / feedback / full answer) | `src/ai/scripted/engine.ts` |
| What a turn does (send, stream, stop, retry, analysis, scores) | `src/lib/turn.ts` |
| Live tutor prompt, analysis prompt and its schema | `src/ai/prompts/chat.ts`, `src/ai/prompts/analyze.ts`, `src/ai/schemas/turnAnalysis.ts` |
| Score prompts, how scores set labels and numbers, their words, the thresholds | `src/ai/prompts/score.ts`, `src/lib/scores.ts`, `OWN_FROM` / `AI_UP_TO` in `src/lib/modes.ts` |
| Calls to the backend (base URL, errors, SSE) and the anonymous session | `src/lib/api.ts`, `src/lib/session.ts` |
| Which provider answers, and with it demo or live mode | `src/ai/providers.ts`, `initialState` and `createApp` in `src/lib/app.ts` |
| Your own model: presets, roles, keys, the two wire formats, error messages, test connection | `src/ai/own/` (`setup.ts`, `keys.ts`, `anthropic.ts`, `openai.ts`, `http.ts`, `provider.ts`); the sheet: `src/designs/ascii/Model.tsx` |
| What is saved, when, retries, the localStorage mirror | `src/lib/sync.ts` |
| Usage log: the events and their payloads, what the store logs, sending | `src/lib/events.ts` (`UsageEvent`, `eventsOf`, `MAX_TEXT`), `src/lib/telemetry.ts` (queue, caps); window events `src/lib/pageEvents.ts`; how a draft came about `src/lib/draftLog.ts`; ASCII events in `src/designs/ascii/ui.tsx` (`restOn`, `useSettled`) and the components that call `track` |
| Loading at start, messages per chat, which chat opens | `src/lib/live.ts`, `src/lib/chats.ts` |
| ASCII style: chat list and a leaf's messages | `src/designs/ascii/Chats.tsx` |
| Views, their URLs, back/forward | `src/lib/nav.ts` (`View`, hashes), `src/lib/history.ts`, `navigate` / `back` in `src/lib/app.ts` |
| Radial menu: timings and geometry, the wedges and what they do | `src/lib/altGesture.ts` (`OPEN_MS`, `RING_MS`, radii), `src/designs/ascii/Radial.tsx` (`WEDGE_LIST`) |
| How leaves are scored and trees are drawn from the data | `src/lib/project.ts` (concept trees), `src/lib/m3/project.ts` (M3 trees) |
| M3 trees: template and weights, the solver, names, the judge and its schema, the queue, the scripted judge | `src/lib/m3/template.ts` (`V2`, `IMPLEMENTATION`, `FOLD`), `place.ts`, `names.ts` (`MAX_TITLE`, generic words), `src/ai/prompts/tree.ts`, `src/ai/schemas/tree.ts`, `src/lib/m3/placer.ts`, `scriptedJudge.ts` |
| When a concept tree splits (messages from before the M3 trees) | `src/lib/planner.ts` (`MAX_LEAVES`, `MAX_BRANCH_LEAVES`) |
| Forgetting model (fading, fallen leaves, what a quiz grade does) | `src/lib/retention.ts` |
| Squirrel: idle times, what it quizzes, its calls, the reviews | `src/lib/idle.ts` (`NUDGE_IDLE_MS`), `src/lib/recall.ts`, `src/lib/squirrel.ts`, `src/lib/reviews.ts` |
| Squirrel: prompts, answer checking, demo fixtures, prompt text | `src/ai/prompts/squirrel.ts`, `src/ai/schemas/squirrel.ts`, `src/data/demoSquirrel.ts`, `src/lib/squirrelText.ts` |
| ASCII tree: layout (tree and outline), then drawing and motion | `src/lib/asciiTree.ts`, `src/shared/AsciiTreeView.tsx`, `src/shared/ascii-tree.css` |
| ASCII style: colours, type, dark mode | tokens at the top of `src/designs/ascii/ascii.css` |
| ASCII style: the interaction concepts and their *try it* actions | `src/designs/ascii/Concepts.tsx` |
| ASCII style: slash commands | `useCommands()` in `src/designs/ascii/Composer.tsx` |
| ASCII style: squirrel drawing and what it says | `src/designs/ascii/Squirrel.tsx`, `Companion` in `src/designs/ascii/Pane.tsx`; its bubble, quiz card and idle watcher: `Ideas.tsx`, `Quiz.tsx`, `SquirrelWatch.tsx` |

Every model backend is a `Provider` (`src/ai/provider.ts`) that returns the same shapes: a streamed reply, and a `TurnAnalysis` for each prompt. `ScriptedProvider`, `ArborProvider` (live, through the backend) and `OwnProvider` (your own endpoints, per role) exist. The designs never talk to a provider or to `src/data/` directly.

### How the data flows

```
prompt ─▶ draftScore.ts (live score while typing: Provider.score)
       ─▶ turn.ts ─▶ Provider.chat ──── streamed reply ───────────▶ messages
                  ├▶ Provider.score (fast: thought along? right?) ─▶ scores.ts ─▶ label + attempt numbers
                  ├▶ Provider.json('analyze') ─▶ graph.ts merge ─▶ concepts + attempts
                  │                                                │  planner.ts: which trees exist
                  └▶ m3/placer.ts: Provider.json('tree') ─▶ m3/place.ts ─▶ message.tree (slot, title, scores)
designs ◀── TreeData / Leaf ◀── project.ts, links.ts, m3/project.ts (pure selectors) ◀┘
```

The store (`lib/state.ts`) keeps canonical entities (concepts, attempts, trees, conversations, messages: `lib/domain.ts`), and the trees the designs draw are computed from them, never stored. A leaf's id is its concept id, and every attempt records the chat and message it came from, so chats, trees and leaves link to each other in both directions.

## Design rationale (HCI principles)

| Principle | How Arbor applies it |
|---|---|
| **Visibility of system status** (Nielsen #1) | Live score above the prompt (blurred until it fits the text), balance bar, trail, streaming replies, leaves sprouting as topics come up. The squirrel mirrors the score, even in the periphery |
| **Match with the real world** (#2) | Tree → grove → forest metaphor. Your own thinking makes leaves "grow in", delegated knowledge stays hollow. Shared concepts are roots (the "wood wide web") |
| **User control & freedom** (#3) | The veil is skippable (↵). Three nudge levels. Every label can be corrected |
| **Consistency & standards** (#4) | One glyph language (●◑○) and one vocabulary everywhere: tags, lens, tree, forest, sidebar, legend. Two meaning colours only |
| **Error prevention** (#5) | The score while typing is *feedforward*: it shows before sending how the prompt reads |
| **Recognition over recall** (#6) | The tree shows what you covered. The legend is always visible. Labels are readable at every zoom level (screen-space names) |
| **Flexibility & efficiency** (#7) | Keyboard: ↵ send, `Esc` steps back a level, `+`/`−`/`0` zoom. Pinch to zoom out of the tree |
| **Aesthetic & minimalist design** (#8) | Neutral palette, green = you, violet = AI, thin lines, lots of whitespace. Details only on demand |
| **Recognize, diagnose, recover** (#9) | Every label explains *why* (the analysis's reasons) and can be relabelled. The tree recomputes from the correction |
| **Help & documentation** (#10) | 3-step onboarding, replayable. "Why this label?" popovers. Tooltips |
| **Shneiderman's mantra** | *Overview first* (forest) → *zoom & filter* (groves, search, "mostly you / mostly AI") → *details on demand* (hover cards, drawer, jump to message) |
| **Brushing & linking** | Hovering a message highlights its leaves (their path lights up to the roots), and hovering a leaf highlights its message |
| **Non-paternalistic tone** | Delegation is never blocked or judged ("Totally fine — just good to know"). The goal is awareness, not restriction. When you delegate, the squirrel just holds a hollow acorn and never looks sad |
| **Ambient awareness** (calm technology) | The squirrel sits in the periphery and its acorn changes with who is thinking, so you notice the shift without reading anything. It is drawn in the tree's neutral bark colours and only the acorn (the ●◑○ glyph) is coloured, so it adds no new visual language. It moves only when something changes, never on a loop, and it can be hidden in settings |
| **Accessibility** | Meaning is encoded in shape (filled/half/hollow) as well as colour. WCAG-AA text contrast. Keyboard-reachable trees and controls. `prefers-reduced-motion` respected (the squirrel keeps its poses but doesn't hop, and everything it says is real text). Light & dark themes |

Learning-science background for the interventions: the *generation effect* (a first guess helps the answer stick) and *retrieval practice* (quizzes fill leaves in).

## Project structure

```
src/
  App.tsx                 the welcome screen on a first live visit, then one store and the chosen design (lazy-loaded, so only its CSS is on the page)
  Welcome.tsx, welcome.css  log in, sign up, continue as guest (also as an overlay from settings and /signup, /login)
  study/                  the A/B study: the two prototypes (conditions.ts), ?pid&cond and per-participant storage (study.ts, current.ts)
  lib/                    shared by every design; pure modules have a *.test.ts next to them
    store.tsx             React side of the store: context and memoized projections (chat list, grown in, crowns)
    app.ts                the store without React: initial state from URL + storage, turns, chats, demo vs live mode
    state.ts              state slices (domain / session / ui) and the pure reducer
    sync.ts               live mode: what changed → queue → PUT /api/sync (batches, backoff, localStorage mirror)
    events.ts             live mode: the usage log's catalogue (every event and its payload) and the events a state change makes
    telemetry.ts          live mode: usage events → queue → POST /api/events (batches, backoff, keepalive, mirror per user)
    live.ts               live mode: load at start (queue on top), messages per chat
    chats.ts              new chat, title from the first message, merging loaded messages
    turn.ts               one chat turn: fast score → streamed reply → analysis → merge
    domain.ts             canonical data model (concepts, attempts, trees, chats; ADR-2)
    types.ts              render contract the designs consume (TreeData, Branch, Leaf, ChatMessage, …)
    project.ts            domain → TreeData (projection), leaf scores, roots between trees
    links.ts              chats ↔ trees ↔ leaves, derived from attempts
    graph.ts              merging an analysis into the concept graph (slug dedup, new-node cap)
    planner.ts            which trees exist; splits big trees (the M3 optimization plugs in here)
    evidence.ts           quoted evidence → character offsets
    account.ts            guest or account, sign up, log in, log out (tokens in localStorage)
    draftScore.ts         the composer's live score: when to ask the model, what may be shown
    quiz.ts               is a message an answer to the pending quiz question?
    retention.ts          illustrative forgetting model, with quiz reviews
    squirrel.ts           the squirrel's ideas and quiz (calls, state, events)
    idle.ts               when the squirrel speaks up by itself
    recall.ts             which leaves to quiz first
    reviews.ts            quiz reviews in this browser
    squirrelText.ts       an idea in the prompt, and whether a sent message is still the squirrel's
    time.ts               ISO date helpers
    api.ts, session.ts    calls to the backend Worker (typed errors, SSE) and the anonymous session
    asciiTree.ts          the tree on a character grid: botanical layout and outline
  ai/
    provider.ts           the Provider interface every model backend implements
    providers.ts          which provider answers (URL parameter, setting, build default)
    schemas/              structured outputs (TurnAnalysis, its wire schema for LLMs)
    prompts/              the live tutor prompt and the turn analysis prompt
    arbor/                the live provider: Claude through the backend relay
    scripted/             the offline "Wizard of Oz" provider: engine, demo fixture, parity test
  data/
    scenario.ts           live conversation script (demo fixture)
    forest.ts             past trees (demo fixture)
  test/                   test helpers: a store without React, graph builders, a fake backend (also an in-memory one with persistence), localStorage
  debrief/                the study debrief page (/debrief): flow.ts (states), prompts.ts (child + grader), topics.ts, items.ts, log.ts, Debrief.tsx
  shared/
    AsciiTreeView.tsx     the animated ASCII tree (ASCII style)
  designs/
    ascii/
      App.tsx             layout, global keys, toast
      Transcript.tsx      the log: evidence, why + relabel, predict → reveal, make it yours, failed/stopped replies, the trees a chat grew
      Chats.tsx           chat list (c, /chats) and a leaf's messages: one keyboard-first picker sheet
      Composer.tsx        thought linter (the score line, blurred until rated, with a tip), slash commands, demo prompts
      Pane.tsx            balance, trail, squirrel, tree, forgetting scrubber, settings
      Ideas.tsx, Quiz.tsx, SquirrelWatch.tsx  the squirrel's bubble, quiz card and idle watcher
      Forest.tsx          semantic zoom: forest of glyph crowns, roots, tree detail
      Links.tsx           drawn links between messages and leaves
      Modeline.tsx        status bar: mode + the keys that work now
      Concepts.tsx        interaction concepts (one list) for the sheet and the tour, the one-page intro
      Tour.tsx            guided first-run tour: spotlight + card per concept (step model in lib/tour.ts)
      Squirrel.tsx, Md.tsx, ui.tsx, ascii.css
```
