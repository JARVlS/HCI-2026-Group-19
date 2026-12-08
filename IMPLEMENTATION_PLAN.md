# Arbor hi-fi prototype: implementation plan (Project Milestone 4)

> Starting point for the `hifi` branch. Written for the team and for Claude Opus implementing it,
> one milestone per PR. Sections 2–4 are **decisions**: change them by editing this file in a PR,
> not silently in code.

**Hard dates** (course): M3 hand-in Dec 3 · study design to TA Dec 4/8 · deliverables Dec 17.
**Our dates:** feature freeze **Sat Dec 5** · pilot Dec 6–8 · study Dec 9–14.
Everything below the "stretch" line is post-study.

---

## 1. Where we start

| Part | State today |
|---|---|
| `frontend/` | React 19 + Vite + TS. Arbor prototype (Jonas): two designs (`ascii` default, `classic`) over one store. Fully scripted ("Wizard of Oz"), offline, single conversation. Deployed on Cloudflare Pages (`hci-2026-group-19`). |
| `backend/` | FastAPI on Cloudflare Python Workers (`hci-backend`). Only `/api/health` and `/api/echo`. CORS for localhost + Pages already set. |
| `frontend/src/lib/api.ts` | `api<T>(path, body?)`: JSON fetch against `VITE_API_URL`. No auth, no streaming. |
| branch `graph-prototype` | Leon's Vue + `force-graph` concept graph with `independence: 0–100` per node and hierarchical links. Not merged; its **data idea** is merged into §3. |

---

## 2. Honest assessment: build on it or rewrite?

**Verdict: build on it.** The UI and interaction layer (~75 % of the code) is good and stays.
The **logic core** (orchestration, assistant, concept identity, scoring, time) was written to fake
a single scripted chat. It has to be **re-implemented behind the existing types**, not patched.
The README says *"replace `respond()` and `classify()` with LLM calls that return the same shapes;
the UI does not need to change"*. That is true for the shapes but false in five places.

### Keep as is (UI and interaction layer)
- `designs/ascii/*`: transcript, composer, pane, forest, links, modeline, concepts sheet, squirrel.
- `shared/AsciiTreeView.tsx`, `lib/asciiTree.ts`: they consume `TreeData` only. Good seam.
- `lib/modes.ts` (glyph vocabulary), `lib/text.ts`, `lib/hooks.ts`.
- `lib/classify.ts` **as the live linter** (feedforward while typing must be instant and free; an
  LLM per keystroke is not an option). It stops being the authoritative label (see ADR-6).
- `lib/retention.ts` math (`stability`, `retention`, `eroded`, scrubber helpers).

### Refactor (keep shape, change internals)
| File | Problem | Change |
|---|---|---|
| `lib/store.tsx` | One conversation; `send()` is synchronous, with `setTimeout` fake streaming; no errors, abort or persistence; client-only ids; `liveTree` is a single hard-wired tree. | Split into domain / UI / session slices; `send` becomes an async turn orchestrator (`lib/turn.ts`) over a `Provider`; normalized multi-conversation state; sync queue. The action names `user / assistantStart / stream / assistantDone / reclassify / reveal` map 1:1 onto streaming and **survive**. |
| `lib/types.ts` | `Leaf.id` is a per-tree string (`sql-b0-l1`), so forest "roots" match by **label**; `TreeData.updated` is a display string (`"Oct 28"`). | `TreeData` stays the **render contract**, but it is computed by projection from canonical entities (ADR-2); leaf id = concept id; ISO timestamps. |
| `lib/retention.ts` | Hard-coded `TODAY = Nov 7` and `daysSince("Oct 28")`. | Takes ISO dates and `now`. |

### Replace
| File | Why |
|---|---|
| `lib/engine.ts` | Scripted replies and keyword `matchConcepts`. Becomes `ScriptedProvider` (kept for offline demo, tests and a deterministic fallback); the live path uses the LLM. |
| `data/scenario.ts`, `data/forest.ts` | Hard-coded concepts and past trees. They become **seed fixtures** loaded through the scripted provider / demo mode, not imports in the UI. |
| `conceptScore()` in `store.tsx` | `max(message-level mode)` over messages. **Concepts are never judged individually**, which is our core feature. Replaced by per-concept attempts plus help-aware BKT (ADR-7). |

### The five places where "same shapes, UI unchanged" breaks (fix list for M1; 1, 2 and 5 done in M1, 3 is M2, 4 has its data model and gets real judgements in M4)
1. **Async and streaming**: the network can fail, be slow or be aborted. The UI needs error and retry states and a stop key.
2. **UI imports scripted data directly.** These must go through the store:
   - `Pane.tsx:2,172,310`: quiz availability = `CONCEPT_BY_ID[l.id]`
   - `Transcript.tsx:2,49,224`: chat title from `LIVE_TREE`; "make it yours" reads `CONCEPT_BY_ID`
   - `Forest.tsx:2-3,54,96,104,349,510,622`: `LIVE_TREE.id`, `PAST_TREES`, `CONCEPT_BY_ID`
   - `Composer.tsx:2-3,71,170`: the veil decision uses `matchConcepts`; tab cycling uses `DEMO_PROMPTS`
   - `classic/components/{Forest,Host}.tsx`: `PAST_TREES`, `HOST_HISTORY`
3. **Single conversation; chat tracking is faked.** Only the live chat has messages. Its leaves
   link back to messages via `Leaf.messageId` + `jumpTo()`, and that part works and stays. Past
   trees have **no** chats behind them (`Forest.tsx:636` toasts "past chats are read-only";
   classic's `HOST_HISTORY` sidebar lists chats it can't open, `Host.tsx:73`). The forest is
   `[liveTree, ...PAST_TREES]`, and one tree is assumed per chat.
4. **Per-concept attribution doesn't exist.** A message has one `Classification`, and every concept it touched inherits it.
5. **Time is fake.** That breaks retention, the "revisit" list and anything spanning days.

**Classic design:** frozen. It must keep compiling against the new store, but it gets no new features.
The A/B study runs entirely in `ascii`.

---

## 3. Fixed architecture decisions (ADRs)

### ADR-1 Platform: web app (PWA-capable), no browser extension for M4
One codebase that works on desktop and iOS Safari, with full control over the input box and
rendering (linter, veil, modeline need that). Arbor stays visually "an overlay on a chat". The
mock-browser chrome in `ascii/App.tsx` stays for the study. An extension or MCP server is stretch work.

*Amended 3 Dec 2026:* the mock-browser bar of the ascii design is removed (it took a row and read
as noise rather than as an extension; this replaces "stays for the study"). The pane is a sidebar
with a hide / show icon button as in current chat apps: in the pane's header while open, floating
at the top right of the chat while closed. What the old "arbor" button showed stays visible
elsewhere (paused, and the "you N%" balance, in the modeline). The classic design keeps its mock
browser.

### ADR-2 Canonical data model (frontend owns it; backend shares or generates it, see ADR-12)
Defined once in `frontend/src/lib/domain.ts` and mirrored by Pydantic models in
`backend/src/models.py`. **JSON field names are camelCase on the wire** (Pydantic `alias_generator`).

```ts
export type Id = string;            // crypto.randomUUID(), generated on the CLIENT (optimistic UI, offline/scripted mode)
export type ISO = string;           // ISO-8601 UTC
export type Mode = 'own' | 'together' | 'ai';          // unchanged
export type ConceptKind = 'subject' | 'topic' | 'concept';

/** One node of the user's knowledge graph. The hierarchy (parentId) is a strict forest of trees. */
export interface Concept {
  id: Id;
  label: string;                    // display
  slug: string;                     // normalized label for dedup: lowercase, ascii-folded, singular-ish
  aliases: string[];
  kind: ConceptKind;
  parentId: Id | null;              // subject → topic → concept (→ concept…); subjects have null
  description?: string;
  createdBy: 'seed' | 'llm' | 'user';
  createdAt: ISO; updatedAt: ISO; deletedAt?: ISO;
}

/** Cross-links that are not hierarchy (prerequisite / related). Drawn as roots between trees. */
export interface ConceptEdge { id: Id; fromId: Id; toId: Id; kind: 'prerequisite' | 'related'; createdAt: ISO }

export interface Conversation {
  id: Id; title: string;
  subjectId: Id | null;             // grove in the forest; assigned by the first analysis or picked by the user
  studyMode: boolean;
  continuedFrom?: Id;               // 'split-chats' policy (ADR-9)
  carrySummary?: string;
  createdAt: ISO; updatedAt: ISO;
}

/** Existing ChatMessage, extended. Classification = message-level summary (the glyph next to the message). */
export interface Message extends ChatMessage {
  conversationId: Id;
  createdAt: ISO;
  provider?: ProviderKind; model?: string;
  analysis?: 'pending' | 'done' | 'failed';
}

/** THE core record: how independently the student handled ONE concept in ONE message. */
export interface ConceptAttempt {
  id: Id;
  conversationId: Id; messageId: Id; conceptId: Id;
  mode: Mode;
  independence: number;             // 0..1  (own≈1, together≈0.5, ai≈0; continuous allowed)
  correctness: number | null;       // 0..1 when the turn was gradable (quiz answer, prediction, own claim), else null
  confidence: number;               // 0..1, classifier confidence
  reasons: string[];
  evidence: Evidence[];             // char offsets into the USER message (resolved client-side, see ADR-6)
  source: 'prompt' | 'reveal' | 'quiz' | 'override';
  supersededBy?: Id;                // relabels never delete; they supersede (keeps study data)
  createdAt: ISO;
}

/** A tree in the forest = the subtree of the graph below one root concept (until the next tree root).
 *  Trees are NOT 1:1 with chats: one chat can grow several trees, one tree collects many chats.
 *  When to split a tree, and how, is decided by the TreePlanner (the subject of our M3 optimization). */
export interface KnowledgeTree {
  id: Id;
  rootConceptId: Id;                // a subject or topic
  title: string;                    // defaults to the root's label
  groveId: Id | null;               // subject id → grove in the forest
  splitFrom?: Id;                   // provenance when the planner split it off another tree
  createdAt: ISO; updatedAt: ISO;
}
```

**Scale:** independence and mastery are **0..1 floats everywhere** (DB, API, store). The
graph-prototype's 0–100 is a view concern (`×100`). `MODE_SCORE` and `scoreToMode` stay as they are.

**Chats ↔ trees are derived, never stored as a link.** Every attempt carries
`conversationId + messageId`, so (pure selectors in `lib/links.ts`):
```ts
conversationsOfTree(treeId)  → { conversationId, lastAt, conceptIds }[]  // "chats this tree grew from"
treesOfConversation(convId)  → treeId[]                                     // "trees this chat grew"
refsOfConcept(conceptId)     → { conversationId, messageId, at }[]          // every place a leaf was touched
```
Revisiting a chat from a tree is therefore always possible: leaf → `refsOfConcept` → open the
conversation and `jumpTo(messageId)`, which works across conversations now.

**Projection (render contract unchanged):** `TreeData` / `Branch` / `Leaf` remain what the
designs consume, produced by pure selectors in `lib/project.ts`:

```ts
projectTree(tree, concepts, attempts, opts?: { conversationId?: Id }): TreeData
//  tree.id = KnowledgeTree.id, grove = tree.groveId ?? 'other'
//  branch = direct child of the root (fallback branch id 'other' = "side questions"); branch.id = that concept's id
//  leaf   = every attempted descendant, flattened onto its branch; leaf.id = concept.id (stable across splits!)
//  leaf.score = mean independence across all chats (glyph); leaf.mastery = BKT P(L) (fading), ADR-7
//    (M1 keeps the prototype's max for parity: `leafScore()` in project.ts; switch to mean in M4)
//  leaf.refs  = refsOfConcept(id); leaf.messageId = latest ref (kept for existing code)
//  opts.conversationId → leaves touched in that chat are marked `here: true` (the pane highlights them)
projectForest(trees, concepts, attempts): TreeData[]
crossRoots(forest, edges, trees, attempts?, conversations?): Map<treeId, Map<otherTreeId, Root[]>>
//  Root = { label, kind: 'edge' | 'split' | 'chat', fromLeafId?, toLeafId? }; takes the projected forest so only leaves (attempted) connect
//  roots between trees: prerequisite/related edges crossing trees, split provenance, chats that touched both
```
`TreeData` changes: `updated: string` becomes `updatedAt: ISO`; `live?: boolean` means "touched
by the active chat"; `Leaf` gains `refs`, `here?` and `mastery`. The two-level branch→leaf shape stays,
because `asciiTree.ts` assumes it. Deeper hierarchy is visible in the knowledge-graph view (M5).

**Tree planner (the M3 seam):**
```ts
export interface TreePlanner {
  plan(input: { concepts: Concept[]; attempts: ConceptAttempt[]; trees: KnowledgeTree[] }): TreePlan;
}
export interface TreePlan { create: { rootConceptId: Id; title: string; splitFrom?: Id }[]; remove: Id[] }
```
Runs after every analysis merge (pure, client-side, deterministic). `HeuristicPlanner`
(default until M3 lands): one tree per subject; split a branch off into its own tree when the tree
exceeds `MAX_LEAVES = 18` or a branch exceeds `MAX_BRANCH_LEAVES = 7`. M3 delivers either
parameters for this planner or a policy implemented as `OptimalPlanner`. The Gurobi IP itself
stays in the notebook (no runtime dependency). Splits must keep leaf ids, so the ASCII tree can
animate leaves gliding into the new tree (object constancy, as with the outline toggle).

*Amended 3 Dec 2026 (ADR-18):* the tree **structure** of prompts sent from now on comes from our
M3 itself, not from this planner: one node per student prompt, placed by M3's objective. Concepts,
attempts, the planner and the concept trees stay for messages sent before, and still feed
retention, mastery, groves and roots between trees.

### ADR-3 The frontend orchestrates a turn; the backend is a thin, guarded relay plus persistence
Prompts, JSON schemas and turn logic live in **TypeScript** (`frontend/src/ai/`). That's the only
way every provider (backend Claude, BYOK, local Ollama, ChatGPT) behaves identically without
duplicating prompts in Python. The backend:
- holds the department **Anthropic key** (Worker secret) and relays `chat` (streaming) and
  `analyze` / `tree` / `quiz` (structured) calls;
- **fixes the model per task server-side**, caps `max_tokens`, allowlists `task`, and enforces a
  per-user daily token budget (table `usage`);
- persists entities through an idempotent batch sync;
- collects study events and exports CSV.

*Trade-off (accepted for a course prototype):* the client supplies the system prompt, so a
logged-in session could use the relay as a general chatbot **within its budget**. Mitigated by
auth, budget and fixed models. Revisit if this ever goes public.

*Built 16 Nov:* structured calls use JSON outputs (`output_config.format`), not forced tool use,
which returns a 400 on `claude-sonnet-5-5` (keep in mind for the BYOK `anthropic` provider too).

### ADR-4 Provider abstraction
```ts
export type ProviderKind = 'scripted' | 'arbor' | 'anthropic' | 'openai-compatible' | 'chatgpt';
export interface Provider {
  kind: ProviderKind;
  label: string;
  chat(req: ChatRequest, onDelta: (text: string) => void, signal: AbortSignal): Promise<ChatResult>;
  json<K extends JsonTask>(task: K, input: JsonTasks[K]['input'], signal: AbortSignal): Promise<JsonTasks[K]['output']>;
  // structured output; requests are structured (no prompt strings), LLM providers render them with ai/prompts/*
  models?(): Promise<string[]>;
}
```
| Kind | Where it runs | Structured output via | When |
|---|---|---|---|
| `scripted` | browser, wraps `engine.ts` + `classify.ts` + `matchConcepts` | builds `TurnAnalysis` directly | M1 (build default until 17 Nov; now `?demo=1` or a choice in settings) |
| `arbor` | backend relay → Claude Messages API, department credits | tool use with `input_schema` | M3 (**study runs on this**) |
| `anthropic` (BYOK) | **browser → api.anthropic.com** with the user's key (`anthropic-dangerous-direct-browser-access: true`) | tool use | M7 |
| `openai-compatible` (BYOK / own server / local) | **browser → user's base URL**: OpenAI, OpenRouter, Groq, Mistral, a self-hosted vLLM/LiteLLM, Ollama or LM Studio on localhost | `response_format: json_schema` (Ollama: `format`); fallback "JSON only" prompt + `JSON.parse` + one repair retry | M7 |
| `chatgpt` | Sign in with ChatGPT; desktop shell only (ADR-10/11) | Responses API | S2 |

**Default (amended 17 Nov 2026, M8):** the production build defaults to `arbor`
(`VITE_DEFAULT_PROVIDER` in `frontend/vite.config.ts`), so a new visitor gets live Claude and an
empty chat, not the scripted demo. Cost control stays on the backend (`DAILY_TOKEN_BUDGET` per
user, `TOTAL_TOKEN_BUDGET` for everyone); when it runs out, answers fail with the budget message
and `?demo=1` still works offline.

**Transport:** a provider is pure TS against `fetch`. In the desktop shell (ADR-11) the same
providers run in the Electron main process and are reached over IPC (`window.arbor.provider.*`),
so they're not affected by CORS or local-network rules. The store never knows which transport it
is using.

**BYOK rules:** keys stay on the device. They're stored in sessionStorage by default, in
localStorage only if the user ticks "remember on this device", and they're never sent to our
backend. Settings → *model* offers presets (Anthropic, OpenAI, OpenRouter, Ollama, LM Studio,
custom) with a **test connection** button that runs one tiny `json` call. That catches CORS,
wrong model names and missing JSON support before the first chat. Chat and analysis may use
different providers (e.g. a local model for chat, the department relay for analysis) because
analysis quality is what the tree depends on.

### ADR-5 Database: Cloudflare D1 behind the Worker
D1 is not an alternative to "a database the frontend talks to via the backend". It **is** that:
the browser never talks to D1, the Worker does, through a binding (supported in Python Workers).

- **Why D1:** it lives on the same platform as Pages and the Worker, with zero extra vendors,
  SQLite semantics, free tier, local dev via `wrangler`, and migrations as `.sql` files.
- **Does it scale for multiple users?** Each D1 database is single-threaded (one query at a
  time; ~1 000 q/s at 1 ms per query) and capped at 10 GB (500 MB on Free). Our write pattern is
  a handful of rows per chat turn, batched in one `db.batch()` call, so one database comfortably
  serves the study (≈12 users), Demo Day and well into hundreds of concurrent users. Cloudflare's
  intended scale-out is one database per tenant or user (up to 1M databases on Paid), and our
  schema is already user-scoped, so sharding later is mechanical. If we ever need cross-user
  analytics or heavy concurrency: Postgres (Neon/Supabase) through Hyperdrive.
- **Rule:** every query is scoped by `user_id`; every write goes through `db.batch()`.

### ADR-6 Classification has two tiers
1. **Linter (client, instant, free):** `classify.ts` while typing → modeline, underlines, veil
   decision, squirrel. Unchanged UX.
2. **Turn analysis (LLM, after send, authoritative):** one structured call per user turn returns
   a message-level label **and a per-concept judgement** (mode, independence, correctness,
   confidence, reason, evidence) plus concept placement in the user's graph (existing id or a
   new node). This drives attempts, the tree and mastery. The UI shows the linter label
   until the analysis lands (`analysis: 'pending'`), then swaps with a subtle transition. If the
   two disagree, the analysis wins and the linter's evidence is kept as "what you saw".

**Evidence is returned as quotes, never char offsets** (LLMs miscount). `lib/evidence.ts`
resolves each quote to `{start,end}` with exact match, then case- and whitespace-insensitive
match, otherwise it drops the span.

```ts
interface TurnAnalysis {               // JSON schema in frontend/src/ai/schemas/turnAnalysis.ts
  message: { mode: Mode; confidence: number; reasons: string[]; evidence: { quote: string; mode: Mode; reason: string }[] };
  subject?: { existingId?: Id; newLabel?: string };               // only on the first turn of a conversation
  concepts: {
    ref: { existingId: Id } | { newNode: { label: string; kind: 'topic' | 'concept'; parent: { existingId?: Id; newLabel?: string }; description: string } };
    mode: Mode; independence: number; correctness: number | null; confidence: number;
    reason: string; evidenceQuote?: string;
  }[];
}
```
Context sent with the analysis: the last *N* turns (default 6), plus the **relevant subtree** of
the user's graph (subject of this conversation, ids + labels only; prompt-cache it), plus the
current quiz if one is pending. Merge rules (`lib/graph.ts`): prefer `existingId`; for
`newNode`, dedupe by `slug`/`aliases` before inserting; cap new nodes per turn (default 3)
to keep trees readable.

*17 Nov:* a third element sits between the two tiers, **scores from a fast model**
(`Provider.score`, `POST /api/ai/score`, G-Eval): right after send it rates "how much of the
thinking is the student's own?" on a 1–5 scale (weights 0, .25, .5, .75, 1; a wrong claim still
counts as own), and the probability-weighted sum over the digits sets the message label (own ≥ 0.67,
ai ≤ 0.2) and every attempt's `independence`. "Is it right?" (right / partly / wrong: 1, .5, 0,
against the tutor's reply) sets `correctness` for own claims the analysis marks gradable and for
guesses at predict → reveal (a guess can only raise independence). A scale, because a yes/no
question gives 0 or 1 on a good model and a weak model's uncertainty otherwise. The analysis keeps
choosing concepts, reasons and quotes. Scores are stored on the user message; a relabel wins.
Claude returns no token probabilities, so providers without `score` keep the analysis's numbers.

*3 Dec 2026, supersedes tier 1 above:* **the model is the only judge.** All deterministic judging
is removed: `classify.ts` (word rules, underlines, word tooltips), the naive-Bayes word filter
(`thinkingFilter.ts`, `liveFilter.ts`, its weights, `/filter`, `filter_rated`) and every rule-based
fallback. What is left:
- The fast score (`ai/prompts/score.ts`, same 1–5 digit scale and logprobs, no backend change)
  judges a draft and a sent message. Its context is **only the tutor's previous reply**, cut in the
  middle so a question at its end survives: an answer to a question asked there is the student's own
  thinking however short (not "idk", "yes please", "just tell me"); a follow-up that builds on or
  probes it is thinking along; a bare hand-over or an unrelated request is not; a quoted question
  followed by an answer is rated on the answer. The analysis prompt has the same guidance in short.
- While typing, the draft is rated after a 1.2 s pause or at the end of a sentence; until the rating
  of exactly the current text lands, the score line is blurred.
- At send, the chat request waits up to 2.5 s for the score, so the tutor and predict → reveal use
  it; without one the request goes unlabelled and unveiled. A message not judged yet shows an
  "unrated" glyph, never an invented label (`classification` is absent).
- The scripted demo has fixture ratings of its own prompts (demo data), nothing for other text.
- `looksLikeQuizAnswer` (quiz flow, not a judge) lives in `lib/quiz.ts`.
- The usual turn analysis still gives concepts, reasons and quotes, underlined on a sent message.

### ADR-7 Knowledge state = help-aware Bayesian Knowledge Tracing (client-side, from attempts)
Two quantities per concept, kept apart on purpose:
- **Independence:** who did the thinking (mean of attempt `independence`). This drives the leaf
  **glyph** `●◑○`, unchanged Arbor semantics: awareness.
- **Mastery `P(L)`:** BKT's probability that the concept is known. This drives **fading**
  (scrubber, letter erosion, fallen leaves), "revisit, most faded first", the squirrel's
  "least yours" tip and study-mode task selection. It replaces the illustrative Ebbinghaus model
  in `retention.ts` with a principled one; the visuals stay.

Pure module `lib/bkt.ts`. The backend stores only raw attempts; `P(L)` is recomputed by
replaying a concept's attempts in time order (cheap, and relabels/overrides just work).

```ts
interface BktParams {
  pL0: number;                         // prior P(known) for a new concept
  learn: Record<Mode, number>;         // P(T): transition per opportunity, by who did the thinking (generation effect: own > together > ai)
  guess: Record<Mode, number>;         // P(G): correct although not known; high for 'ai' (the AI did it)
  slip:  Record<Mode, number>;         // P(S): wrong although known
  forgetPerDay: number;                // continuous-time forgetting (extension; standard BKT forgets per opportunity)
}
// Starting values (replace with fitted ones from research/, R2):
// pL0 .2 · learn {own .15, together .10, ai .03} · guess {own .2, together .3, ai .9} · slip {own .1, together .1, ai .05} · forgetPerDay .02

function step(L: number, a: ConceptAttempt, p: BktParams): number {
  let post = L;
  if (a.correctness !== null) {                         // gradable → emission update
    const o = a.correctness >= 0.5, G = p.guess[a.mode], S = p.slip[a.mode];
    post = o ? (L * (1 - S)) / (L * (1 - S) + (1 - L) * G)
             : (L * S) / (L * S + (1 - L) * (1 - G));
  }                                                     // not gradable (e.g. a delegated question) → exposure only
  return post + (1 - post) * p.learn[a.mode];           // learning transition
}
mastery(conceptId, attempts, now, p) → { pL: number; n: number; lastAt: ISO | null }
//  replay: L = pL0; for each live attempt (time order): L *= (1-F)^Δdays; L = step(L, a, p); finally decay to `now`
```
**Why "help-aware":** in a chat, a correct answer means little if the AI produced it. Giving each
mode its own guess/slip (an emission model conditioned on help) and its own learn rate is the
established way to model tutor help in BKT, and it's directly fittable with pyBKT
(`multigs` / `multilearn` with `mode` as the class column). The old weighted-mean score stays
available as `baselineScore()` so the report can compare the two.

### ADR-8 Auth: anonymous sessions, optional accounts (amended 17 Nov 2026)
`POST /api/session` creates a user (optionally with `participantId` and `condition` from the URL)
and returns `{ userId, token }`. Token = HMAC-SHA256(userId, `SESSION_SECRET`), stored in
localStorage and sent as `Authorization: Bearer`.

**Amendment (M8):** an account is an optional **username + password** on top of such a user
(table `accounts`, migration 0003; `POST /api/auth/signup`, `POST /api/auth/login`, `GET /api/me`).
- A first visit in live mode starts at a **welcome screen**: log in, sign up, or **continue as
  guest**. Nothing loads before the choice, so logging in never leaves an empty guest behind.
  Visitors from before (a token, no choice) count as guests and skip the screen.
- **Signing up as a guest keeps the guest:** same `userId`, same token, the chats stay. Logging
  in switches the browser to the account's token; the guest's chats stay with the guest (not
  merged). Logging out forgets the token on the device (tokens are stateless; no server logout).
- **No email:** nothing to verify and no personal data needed for the study, but also no password
  reset. Usernames may be email addresses; the export never includes the `accounts` table.
- Passwords: PBKDF2-HMAC-SHA256, 100 000 iterations (the WebCrypto maximum in Workers), random
  salt, hashed in WebCrypto through the Pyodide FFI. No rate limit yet: fine for the course, needed
  before anything public. Study participants keep using `participantId`; accounts are for
  everyone else (demo day, testers, the team).
- "Sign in with ChatGPT" (S2) could still become a second way to log in.

### ADR-9 The study is configuration, not a fork, and organization is a policy
`lib/study.ts` reads `?pid=P07&cond=A|B` (plus the existing URL params) into an immutable
`StudyConfig`. Both conditions are the **same build**. Every user-visible difference is a field
of `StudyConfig`, so the report can list the independent variable exactly.

**A/B candidate (team's choice): what happens when the knowledge grows a new branch-worthy topic.**
```ts
type OrganizationPolicy =
  | 'split-trees'   // chats stay free-form; the planner splits trees; one chat may grow several trees
  | 'split-chats';  // invariant: one tree per chat; a new tree ALSO opens a new chat
```
- **24 Nov 2026, TA:** the A/B test does **not** have to compare the M3-optimised design with a
  non-optimised one. The two conditions may differ in any key feature; the M3 result only has to be
  in the prototype. So this candidate is one option among the others below, not a requirement, and
  the "shared trigger" point matters only if we pick it.
- **Shared trigger (important for a clean IV):** both conditions use the **same split decision**,
  the M3-optimal `TreePlanner`, so both contain the M3 design and differ **only** in the
  consequence (tree-only vs. tree + chat). If M3's decision is size-based rather than
  topic-based, `split-chats` would need a separate topic-shift trigger. Then trigger and
  consequence change together and the IV is confounded, so settle this with the TA.
- **`split-chats` mechanics:** the turn that triggered the split moves into a new conversation
  (`continuedFrom = old id`). The old chat ends with a marker `↳ continued in "<topic>"`, and the
  new chat starts with `↰ from "<old title>"`. The LLM context of the new chat starts from a short
  carry-over summary (`tree`-task side output), not the whole old transcript. Going back to the
  old topic later shows a non-blocking offer in the modeline (`this belongs to "<chat>" · tab to
  switch`); it never moves messages automatically after the fact.
- **`split-trees` mechanics:** as in ADR-2. The pane switcher shows every tree the chat grew.
- **Data model:** `Conversation` gains `continuedFrom?: Id` and `carrySummary?: string`. Nothing
  else changes, because chats ↔ trees are derived from attempts anyway.

**Second A/B candidate (Salomon, 17 Nov 2026, PROPOSED): does seeing your score make you think more?**
```ts
type ScoreFeedback =
  | 'shown'    // A: the person sees the score Arbor gives their thinking
  | 'hidden';  // B: the same score is computed and logged, but never shown
```
- **Question:** do people do more of the thinking themselves, measured by our own "thought along"
  score (ADR-6, 17 Nov note), when they can see that score than when they cannot?
- **The app first checks which group the person is in, then decides what to render.** The group is
  a field of the user on the server (`users.condition`, returned by `POST /session` and `GET /me`),
  so it survives a reload and another device (accounts, ADR-8). Nothing score-related renders
  before the group is known. Outside a study (no participant id) the score is shown.
- **Same judge in both groups:** the fast model rates every sent message (and every rated draft)
  in A and in B, with the same prompt and model, and the result is saved with the message. B only
  hides it. So the dependent variable is measured the same way in both.
- **What B hides, exactly:** the live score line under the composer (label, bar, split), the
  label glyph and the "why" with its percentages on messages, the "who's thinking" bar and trail,
  the squirrel's reactions to the label, and the leaf fill that encodes whose thinking a leaf was
  (leaves are drawn neutral). **Identical in both:** the chat, the tutor and its prompt, which
  concepts the tree shows, saving, the task.
- **Not part of this IV:** the veil (predict → reveal) and the nudges are consequences of the
  score that a person can read their rating from. For a clean comparison they are the same in
  both groups; recommended: off in both during this test (open question 9).
- **If A beats B, follow-up tests of how the score is shown:** the fourth candidate below (the
  squirrel's reaction, colour, wording, timing). Each is one more `StudyConfig` field, not a fork.
- **Threats to name in the report:** (1) the score is our own judge, so "thinks more" means
  "is rated higher": it needs the validity check of M9/R4, a learning measure that does not come
  from the judge (a short quiz after the task), and a sample of turns rated by two team members
  who do not know the group. (2) People in A can learn to phrase prompts so the judge likes them
  ("I think …" in front of a request): compare the score with correctness and the quiz. (3) With
  about 12 participants only a large effect is detectable; report effect size and interval, and
  consider each person doing both groups on two topics in balanced order (twice the data, but
  whoever saw the score once may behave differently afterwards). (4) Praise for a score can
  crowd out the wish to learn: ask about pressure and motivation in the questionnaire.

**Third A/B candidate (Salomon, 17 Nov 2026, PROPOSED): tree or outline, which one gets used?**
```ts
type PaneView = 'tree' | 'outline';  // the drawing the knowledge pane opens with
```
- **Question:** the pane draws the same knowledge as a plant (`tree`) or as an indented list
  (`outline`, key `t`). Which one do people actually use, and does the one they start with change
  how much they use the pane at all?
- **A: the pane opens as the tree. B: it opens as the outline.** Everything else is the same, and
  `t`, `/outline` and the switcher in the pane change the view in both groups. Today the start
  view is the tree, or the outline with `?layout=outline`.
- **Measure use, not opinion:** (1) pane actions per minute of task time (rest on a leaf, open a
  concept, jump from a leaf to its chat, scrubber, forest); (2) the share of task time spent in
  each view, how many people leave their start view, and when; (3) time and errors in the finding
  task ("where did you learn X, and in which chat?"), which the organization test already uses;
  (4) one questionnaire item per view.
- **Logged for everyone, test or not:** `view_change` and the seconds per view. So "how often is
  the outline used compared with the tree" is a number we get from the pilot and from the live
  site even if this test never runs.
- **Threats:** (1) people stay with what they are given, so the time share alone mostly shows the
  default; the pane-use rate and the finding task carry the comparison. (2) The plant is new and
  the outline is familiar: novelty favours the tree in a 20-minute session. (3) Ten leaves read
  fine either way; the outline's advantage grows with size, so seed a subject that is large
  enough (M4) and report the tree size.

**Fourth candidate, a family (Salomon, 17 Nov 2026, PROPOSED): how Arbor says who did the thinking.**
These change only how the label is presented, for people who see it (group A of the second
candidate). The judge, the score and the measure stay the same: mean "thought along" percent per
participant, plus the share of delegated turns. One factor at a time; each is one `StudyConfig`
field whose first value is today's behaviour.

| Field | Values (first = today) | What changes |
|---|---|---|
| `squirrel` | `mirror` \| `mad` \| `proud` \| `both` | `mirror`: it holds the matching acorn and hops once after an own turn, without a word of judgement. `mad`: after a delegated turn it turns its back, stamps once and says one line ("you gave that one away"). `proud`: after an own turn it also says "I'm proud of you". `both`: both. |
| `aiColour` | `purple` \| `red` | The colour of everything that marks "the AI did the thinking" (`--ai`: label, bar, leaf, prompt border). Purple is a neutral hue, red reads as a warning. The glyph ●◑○ stays, so colour is never the only signal. |
| `scoreForm` | `both` \| `label` \| `percent` \| `loss` | Label and number, only "delegating to ai", only "you 23", or the loss framing "ai 77". |
| `scoreTiming` | `live` \| `after` | The score while typing (the draft can still be reworked) or only on the sent message. |
| `leafFill` | `mode` \| `neutral` | The leaf shows whose thinking it was, or every leaf looks the same. |

- **First:** `squirrel` (`mirror` vs. `mad`) and `aiColour`. They are the cheapest to build and
  ask the same thing from two sides: does disapproval change behaviour more than neutral
  information does?
- **Design:** twelve people do not carry five factors between groups. Two ways that work:
  (1) within a person: the task is cut into blocks of about six turns, the variant changes per
  block in a balanced order (Latin square), the unit of analysis is the turn (mixed model,
  participant as random effect); (2) on the live site with everyone who uses it (accounts and
  guests, the group in `users.condition`, a consent line on the welcome screen), where the
  numbers grow over time.
- **Threats:** (1) carry-over: a person scolded in block 1 stays careful in block 2; balance the
  order and test for an order effect. (2) Scolding and red can make people feel judged, so they
  quit or learn to please the label: log drop-outs, ask about pressure, and stop a variant that
  makes people leave. (3) Red means "error" in most interfaces: people may read it as "my answer
  is wrong", so ask what they thought the colour meant. (4) Many small tests on one sample: name
  one primary comparison beforehand and call the rest exploratory.
- **Condition format with several factors:** `users.condition` holds a list such as
  `org:trees,score:shown,view:outline,squirrel:mad`, parsed in `study/conditions.ts`; a field
  that is missing has its default.


### ADR-10 "Continue with ChatGPT": assessment and decision
What the docs actually say (Nov 2026):
- **Plan usage** (running requests on the user's ChatGPT plan) is offered to **open-source
  projects and local personal apps**. The OAuth flow requires an **HTTP loopback callback on
  `127.0.0.1`**, a local listening process, and credentials stored on disk. The DevKit's
  `@siwc/local` is a Node package for a local process. Paid or **remotely hosted** apps join a
  waitlist.
- **Sign-in on a website** is **identity-only** and limited to selected commercial partners
  (waitlist).
- Inference goes through the public **Responses API** with tight constraints: `store:false`,
  `stream:true`, full history in `input`, no `temperature`/`max_output_tokens`, system prompt via
  `instructions`.
- The DevKit is under a **noncommercial** license. That's fine for the course, but it matters if
  Arbor ever becomes a product.

**Consequence:** open source alone does not make our hosted Cloudflare app eligible. A browser
tab can't listen on `127.0.0.1`. **Decision:** the web app ships **BYOK instead** (M7). ChatGPT
plan usage arrives with the desktop shell (ADR-11), which is exactly the setup OpenAI's own
reference app uses (Electron, SDK in the main process). In parallel, someone can submit the SIWC
interest form for the hosted case.

### ADR-11 Desktop shell (Electron), post-study, but design for it now
An Electron app that loads the **same React build** solves both "local" problems:
- **ChatGPT plan:** `@siwc/local` runs in the main process; the loopback callback works; an
  open-source local app is the eligible category.
- **Local and own models:** requests leave from Node, so there's no CORS, no `OLLAMA_ORIGINS`,
  no Chrome local-network prompt and no mixed-content issues. The shell can also detect a
  running Ollama or LM Studio and list its models.

It does **not** replace the web app. It doesn't help iOS/mobile, participants would have to
install it for the study, macOS builds need signing and notarization to avoid Gatekeeper
warnings, and the SIWC DevKit is noncommercial-licensed. So: web app = primary (study, mobile,
zero install); desktop = optional power-user shell (S2).

**Constraints that keep it cheap later (binding from M1 on):** no Node APIs in `frontend/src`;
all model access goes through `Provider`; asset paths stay relative (`vite base: './'` is
already set); the backend URL is configurable at runtime, not just via `VITE_API_URL`; secrets go
through a `SecretStore` interface (browser storage now, OS keychain via `safeStorage` in Electron).

### ADR-12 Backend language: TypeScript Worker for the app, Python for research. **PROPOSED, team confirms in M0**
With ADR-3 the request path is thin: auth, relay, sync, events, export. No request needs
Python's ecosystem, while Python Workers (Pyodide) bring costs we can't use yet: a Pydantic
mirror of every TS type, which drifts; slower cold starts; native packages only if
cross-compiled; and SSE passthrough that is unverified (the M0 spike). A **TypeScript Worker
(Hono)** shares `domain.ts` and the zod/JSON schemas with the frontend directly, streams with a
plain `ReadableStream`, and is the most-trodden path on Cloudflare. Today the backend has only
`/health` and `/echo`, so switching costs about an hour now and grows with every endpoint.

**Where the TS API lives:** either as **Pages Functions** (`frontend/functions/api/*.ts`, same
Pages project, same origin, so no CORS and one deploy) or as a Worker serving the static assets
and `/api/*` together. Either way it's the same runtime, D1 binding and streaming. Same-origin is
the simpler choice for the study. A side benefit: the turn and graph modules (`turn.ts`,
`graph.ts`, `bkt.ts`) could also run server-side unchanged if we ever need it (e.g. to stop
clients tampering with attempts).

**Python is where it pays: `research/`** (uv project, notebooks + small CLIs, never deployed):
- **BKT** (pyBKT): fit help-aware parameters, cross-validate, simulate, plots for the report (R1–R3).
- **M3:** the Gurobi notebook (native solver, so it can't run in a Worker anyway). It exports the
  optimal planner policy/parameters as `frontend/src/study/planner-params.json`.
- **Classifier eval** analysis (agreement, confusion matrices) on the M4 harness output.
- **Study analysis:** export CSV → pandas → tests (scipy/pingouin) → figures for the report.

If the team prefers to keep the Python Worker: the API contract (§4) is language-neutral, so
that works. Then generate the Pydantic models from the JSON Schemas (`datamodel-code-generator`)
instead of hand-mirroring them, and keep the M0 SSE spike mandatory.

**Decided 16 Nov: keep the Python Worker for now.** Spike result: the D1 binding and SSE
passthrough work locally under `pywrangler dev` (see M0); the deployed Worker is not checked yet.
Open risk: the CPU limit on the Cloudflare Free plan (10 ms per request), not measured for this Worker.

### ADR-13 One navigation model; the radial menu is a client of it
Today views are scattered state flags (`forest.open`, `panelOpen`, `onboarding`…), and there's
no URL per view. Introduce **one** model in `lib/nav.ts`, used by the radial menu, `/commands`,
squirrel actions, links in the forest, and the browser back button:
```ts
type View =
  | { kind: 'chat'; conversationId: Id; messageId?: Id }   // #/chat/<id>[/<msg>]
  | { kind: 'chats' }                                       // #/chats
  | { kind: 'forest'; treeId?: Id }                         // #/forest[/<tree>]
  | { kind: 'tree'; treeId: Id; layout?: 'plant' | 'outline' } // #/tree/<id>
  | { kind: 'graph' }                                       // #/graph (M5, optional)
  | { kind: 'study'; conceptId?: Id }                       // #/study[/<concept>]
  | { kind: 'concepts' }                                    // the "?" sheet
  | { kind: 'settings'; section?: 'model' | 'nudges' | 'appearance' };
navigate(view: View, opts?: { replace?: boolean }): void    // hash routing; no router library needed
```
URL params for the study (`?pid&cond&…`) stay in the query string; the hash only holds the view.

**Radial navigation (interaction concept #11, "marking menu").**
- **Trigger:** hold **Alt/Option** ≥ 180 ms with no other key → the menu opens centred on the
  pointer (keyboard-only, or pointer outside the window: centred on the caret, else the viewport).
  Move toward a wedge and **release Alt to go there**; release in the centre dead zone or press
  `Esc` to cancel. **Experts don't wait:** Alt + a quick flick + release selects without drawing
  the menu (Kurtenbach & Buxton's marking menus). Selection is by direction, not distance, so
  every target is effectively large (Fitts's law). This gives a novice → expert path in the
  report's rationale.
- **Must not break typing.** These rules are the acceptance tests:
  - **Ignore AltGr** (`e.getModifierState('AltGraph')`, or Ctrl+Alt on Windows). Swiss and German
    layouts type `@ # [ ] { } \ |` with it, so this is critical for our users.
  - Any other key pressed while Alt is down (Option+⌫, Option+←, Alt+Tab, shortcuts) cancels
    the gesture, and the key keeps its normal meaning.
  - Cancel on `blur` / `visibilitychange` (Alt+Tab away).
  - `preventDefault` on the lone Alt keyup only when the menu was used, so Firefox
    (Windows/Linux) doesn't focus its menu bar.
- **Items:** max **8 wedges** (directional reliability drops beyond 8), stable positions so
  muscle memory forms. Proposed: ↑ chat · ↗ chats · → tree · ↘ forest · ↓ study · ↙ graph/concepts ·
  ← settings · ↖ new chat. One level of nesting at most: hovering *chats* for 300 ms fans out the
  5 most recent chats as a second ring. Context-dependent items are **not** allowed; positions
  never move.
- **Look:** ASCII design tokens; a ring of glyphs with lowercase labels, the active wedge in
  the "you" colour, the current view marked. `prefers-reduced-motion`: no scale-in animation.
- **Accessibility and touch:** while it's open, arrow keys or `1`–`8` pick a wedge and Enter
  confirms. Every target stays reachable via `/` commands and the modeline lists `alt nav`.
  Touch: long-press on empty canvas opens the same menu (no Alt key on iOS).

*24 Nov 2026 (M2b, built):* `View` has only the screens that exist: `chat`, `chats`, `forest`,
`concepts`, `settings` (`section: 'model'` is the model sheet). `tree`, `graph` and `study` become
kinds when M5 builds them; tree vs. outline stays a setting of the pane (it is the start value of
the third A/B candidate). The store keeps the view without the chat id (the active chat), the URL
has it. The *study* wedge keeps its place, dim, and says it comes with M5.
*3 Dec 2026:* the ↓ wedge is **quiz** now (M11 U2); no other wedge moved. A study hub (M12) would
need that decision again. The settings pop-up has a
URL but never its own history entry (a click outside it must not be undone by an async
`history.back()`). The nested *chats* ring is pointer only; keyboard users have `c` and `/chats`.

### ADR-14 The thought linter never moves the layout (17 Nov 2026)
The linter used to print its verdict and a word-by-word diagnostics list **under** the prompt.
Its height changed with every debounce (empty → verdict → list → empty), so the prompt jumped up
and down while the student typed. A tool that is meant to make thinking visible must not get in
the way of it. Rules, for every design:
- **The words explain themselves:** the classifier's evidence stays underlined in the text
  (solid = you, dashed = together, wavy = ai). Hovering a word shows its reason in a small pop-up
  above it; nothing is laid out for it.
- **One live score line of fixed height above the prompt**: glyph, label, a you ↔ ai bar with
  the split (`draftShare` in `lib/modes.ts`), and what sending will do. It is always there (empty
  when there is nothing to say), so the prompt never moves when the linter changes its mind. As the
  prompt grows the line moves up with it. Hovering it lists every reason (the old diagnostics).
- **Nothing under the prompt.** The command menu floats above it.
- The prompt spans the chat column and grows with its text up to half the screen height, then
  scrolls.
- Screen readers get the verdict through a visually hidden live region instead of the visible list.

*3 Dec 2026:* the first rule is superseded (ADR-6, same date): nothing is underlined while typing.
The line stays, of fixed height; it is blurred, and silent for screen readers, until the model has
rated exactly the current text.

### ADR-15 Judging while typing: measure first, then a cascade (17 Nov 2026, **PROPOSED**)
ADR-6 keeps the linter (tier 1) on word rules: instant and free. After send, the fast model's
scale sets the label (ADR-6, 17 Nov note) and Claude picks concepts and reasons. While typing, the
rules alone decide, and they often disagree with what lands after send. That undermines the one
intervention students see on every prompt.

**Measured baseline** (`npm run eval:linter`, `frontend/eval/`, 136 prompts, labels still Claude's
draft): the rules agree 68 % of the time (Cohen's κ 0.52, weighted 0.58). They miss own thinking
most: only 46 % of own messages are labelled own, half of them become "together" (claims without
"I think", worked steps, corrections, German). Hedged delegation ("I think you should just write
it") is right 31 % of the time, German 42 %. A naive Bayes model trained leave-one-out on the same
136 prompts reaches 57 % (κ 0.35): too little data for a learned model yet. The fast model could
not be measured yet (see M9).

**Options weighed** (cost per message on top of today's chat + analysis + one score):
| Option | Cost | Quality | Explains words? |
|---|---|---|---|
| Rules (today) | 0 | κ 0.52 on the draft set | yes |
| Fast model on a typing pause (PR #14, 600 ms) | ~1–3 extra score calls of ~250 tokens | to be measured; on the 21 thinking cases of `eval:score` 19 in band | no: a score only |
| Naive Bayes / logistic regression on words, in the browser | 0, ~100 KB of weights | κ 0.35 at 136 examples; needs several hundred labelled prompts | yes (word log-odds) |
| Sentence embeddings in the browser (MiniLM-class, ~25 MB) | 0 per call, a big first download | unknown; better with context | only with attribution |
| Decision trees on hand-made features | 0 | bounded by the features, like the rules | yes |

**Direction (to be confirmed by M9's numbers):** a cascade. Tier 0 on every keystroke stays local
(the rules, later a learned model when there is data), with smoothing so the label does not
flicker. Tier 1, the fast model, rates the draft after a typing pause (PR #14), and if its share of
the budget matters, only when tier 0 is unsure. The rating sent with the message is reused on send,
so a draft rated once costs nothing extra. Tier 2, the after-send analysis, stays authoritative.
The underlines keep coming from tier 0 (the fast model returns a number, not words); where tier 1
and the underlines disagree, the score line follows tier 1 and says so on hover.

**Decision rule:** adopt tier 1 as the default for the score line if the fast model beats the
rules by at least 10 points of agreement on the team-rated set and its median latency stays under
1 s; otherwise keep the rules and gate tier 1 to unsure drafts. Train a local model only once a
labelled set of 500 or more prompts exists (study data needs consent first).

*3 Dec 2026, superseded:* the cascade is dropped before its decision rule was applied. Tier 0
(rules, word filter) is removed and the fast model is the only judge (ADR-6, same date). The reason
is not a measured comparison: the team wants one judge that sees the context (an answer to the
tutor's question is not a delegation), and word rules cannot. The offline numbers above stay in
`frontend/eval/results/`. Open: the new judge prompt has **not** been run against a real model
(`npm run eval:linter` with `VITE_API_URL`; the set now has 28 cases in context), and the labels
are still a draft. Ideas for reliability: `research/judge-suggestions.md`.

### ADR-16 A revealed guess is judged by meaning, not by shared words (17 Nov 2026, **PROPOSED**)
At predict → reveal the student types a guess, then sees the answer. Today two things judge it,
and neither says *which* idea of the guess was right:
- **What the student sees** is word-stem overlap (`guessStems` / `markHits` in
  `designs/ascii/Transcript.tsx`): the first 5 letters of every longer word of the guess are
  matched against the answer. A right guess in other words gets "no direct overlap. what did you
  miss?"; a wrong guess that reuses the answer's words ("the vaccine kills the germ" against an
  answer about germs) lights up as if it had been right.
- **The number** comes from the fast model (`scoreGuess`: the 1–5 thinking scale and the 1–3
  "is it right" scale against the reply). That does judge meaning, but it is a single number,
  and on the live site it failed on every call until `FAST_API_KEY` was set on 20 Nov (M9).

**Decision:** after the reveal, once the reply is complete, one structured LLM call grades the
guess against the answer (new task `grade` on `POST /api/ai/complete`, `MODEL_ANALYZE`, JSON
output like `analyze`):
```ts
interface GuessGrade {                     // schema in frontend/src/ai/schemas/guessGrade.ts
  verdict: 'right' | 'partly' | 'wrong' | 'no_guess';
  matches: { guessQuote: string; answerQuote: string; relation: 'same' | 'partly' | 'contradicts' }[];
  missed?: string;        // the key idea of the answer the guess did not have, in one short sentence
  misconception?: string; // only when the guess states something the answer contradicts
}
```
- Quotes, never offsets (ADR-6): `lib/evidence.ts` resolves `answerQuote` and `guessQuote` to
  spans. The answer highlights the matched ideas by relation (same: the "you" colour; contradicts:
  marked as such), and "what you missed" replaces "no direct overlap".
- **Numbers stay with the fast model** (G-Eval scales, calibrated, cheap): `correct` and the
  thinking raise as today. When the fast score is missing or failed, the grade's verdict sets
  `correctness` (right 1, partly .5, wrong / no_guess 0) and a non-empty guess still counts as
  thinking together. If the two disagree, the fast score wins for the number and the grade's
  quotes stay as the explanation.
- **While the grade is on its way** the lexical overlap shows, labelled honestly as "words in
  common", then the semantic result replaces it (like the linter label before the analysis).
  Demo mode and providers without `json` keep the lexical version.
- **Cost:** one call per revealed guess, only with nudges on *active* and a delegating prompt, so a
  few per session; input = question + guess + answer (capped like the analysis), output about 200
  tokens.
- **Rejected:** embeddings alone. A paraphrase of a misconception is as close to the answer as a
  right guess ("vaccines kill germs" vs. an answer about vaccines), so similarity cannot say right
  or wrong. They could still pre-select which answer sentence to compare, if the call gets too big.
- The grade feeds the attempt of every concept of that turn (`source: 'reveal'`, `correctness`),
  which is the open M4 item "predict → reveal and quiz answers feed the analysis"; the same call
  shape can later grade quiz answers.

### ADR-17 Course materials set the scope; the student's own rating sets the start (24 Nov 2026, **PROPOSED**, settled in the M12 brainstorm)
Today the tutor and the analysis only see the conversation. They have to guess what the lecture
covered, which terms and notation it used and how far along the student is. The tree grows from
whatever the chat happens to touch, and every new concept starts at the same prior (`pL0` .2,
ADR-7), whether the student has never heard of it or has reviewed it in Anki for weeks.

**Draft decision** (each point is a question on the M12 agenda; ★ marks the proposed default):
- **Three ways in:** a **PDF** (slides, script, exercise sheet), an **Anki deck** (`.apkg`, with
  its scheduling data) and **pasted text** (a course outline from Moodle, own notes). One upload
  becomes one `Material`; a subject can have several.
- **Read on the device ★.** pdf.js for PDFs; a zip reader, a zstd decoder and sql.js for `.apkg`.
  All three are loaded lazily (dynamic `import()`), so the first page load stays as small as today.
  The file never leaves the browser, only what is extracted from it. Why: a 60-slide PDF sent as a
  document is roughly 100 k tokens, half of one user's `DAILY_TOKEN_BUDGET` (200 k); slides are the
  lecturers' copyright; it works the same for every provider (ADR-3, ADR-4); D1 stays small.
  *Alternative:* send the PDF to Claude as a document block (better on diagrams and formulas,
  Claude-only, expensive).
- **One extraction call per upload.** The client builds a compact digest (per page: the title,
  headings, bold terms and the first lines, capped at about 12 k characters; per Anki deck: the deck
  path, tags and card fronts) and one structured call turns it into topics → concepts, each with
  page or card references. The result merges into the graph like an analysis (`lib/graph.ts`:
  existing ids first, slug dedup), `createdBy: 'seed'`, as hollow leaves. This is M4's *seed a
  subject*, but from the real material instead of the model's idea of the subject.
- **Priors, not attempts ★.** A self-rating or an Anki interval says what the student *knows*, not
  who did the thinking, so it never touches independence, the glyph or the attempt counts the study
  measures. It is its own record:
  ```ts
  interface Material {
    id: Id; kind: 'pdf' | 'anki' | 'text'; name: string; subjectId: Id;
    size: { pages?: number; cards?: number; chars: number };
    outline: { conceptId: Id; refs: string[] }[];   // "p. 12–14", "deck::Lecture 3", card ids; never page text
    level?: Level;                                  // what the student said about the course, see M12
    createdAt: ISO; deletedAt?: ISO;
  }
  interface ConceptPrior {
    id: Id; conceptId: Id; materialId: Id;
    source: 'self' | 'anki';
    pL: number;                                     // 0..1, the start value for BKT
    detail?: { rating?: 1 | 2 | 3 | 4; cards?: number; meanR?: number };
    createdAt: ISO;
  }
  ```
  BKT (`lib/bkt.ts`) starts a concept's replay from its latest prior (decayed from the prior's
  date) instead of `pL0`, and replays only the attempts after it. A leaf without attempts stays
  hollow; its fading shows the prior, and its hover says where it came from ("you said: could
  explain it", "anki: 14 cards, ≈ 80 % recall").
  *Alternative:* priors as attempts with `source: 'self' | 'anki'`. Rejected for now because an
  attempt needs a mode and an independence, and the study counts attempts.
- **The instant overview** (check-in): after an upload, every topic once, one key each, about
  5 s per topic; the estimate is shown before it starts ("12 topics · about 1 min"). Scale ★:
  `1` new to me (.05) · `2` heard of it (.25) · `3` could explain it (.6) · `4` could use it in a
  task (.85) · `space` skip (no prior). A topic's rating is the prior of each of its concepts;
  opening a topic lets the student rate its concepts one by one.
- **Anki → prior:** per reviewed card, the recall probability today: from the FSRS memory state when
  the deck has one (stability in `cards.data`, FSRS's forgetting curve with the deck's decay),
  otherwise from the SM-2 interval as stability and the lapses. New cards give nothing. A concept's
  prior is the mean over its cards, pulled toward `pL0` when it has few (weight `n / (n + 3)`).
  Anki exports scheduling only when "include scheduling information" is ticked; without it every
  card is new, and the upload says so instead of rating everything "new to me".
- **What the models get:** the tutor (`ai/prompts/chat.ts`) gets a short *course scope* block,
  prompt-cached and capped: subject, level, the covered topics with their page refs and the
  student's rating. Rules: use the lecture's terms; say when a question goes beyond the material
  instead of pretending it was covered; start from the basics on topics rated 1–2, skip re-explaining
  topics rated 4 unless the student gets them wrong. The analysis already sees the seeded graph and
  prefers its ids, so chats grow into the course's tree instead of next to it.
- **Retrieval (optional, M12b):** the extracted page text stays in IndexedDB on the device; per
  turn, a keyword match picks at most two passages (≤ 1 500 characters) from the pages of the
  turn's topic, so the tutor can quote the lecture's own definition. About +500 tokens per turn.

---

### ADR-18 The knowledge tree is M3's placement of the chat's prompts (3 Dec 2026)
Our HCI Milestone 3 (team repo `jonas6101/HCI-M3`) optimised a sidebar tree of a study session's
prompts as an integer program. Until now Arbor grew concept trees from the turn analysis and left
the M3 result out (ADR-2's `TreePlanner` seam was never filled). From 3 Dec 2026 the tree of a
chat **is** the M3 placement of that chat's prompts. Spec, data and fixtures:
`research/m3-tree/` (`SPEC_M3_TREE.md` first); code: `frontend/src/lib/m3/`.

**What is taken from M3 unchanged** (formulation v2, `config.yaml`):
- **One node = one student prompt**, shown by a short title. Trees are the root slots of a fixed
  template {R, b, D, visible?}: default R 4, b 3, D 3 (branch `implementation`, 52 slots); the
  `fold` variant (2 / 4 / 3, 3 visible per list, the rest behind "▸ more") runs on the same code
  (`?tree=fold`, per chat: the template of its first prompt).
- On every new prompt **all** prompts of the chat are placed again, maximising
  `J = α·Σ fit − β·Σ f·T(slot) − μ·Σ w·d(slot, old slot) − F·[any move]`, with M3's constraints
  (one slot each, lists fill from the top, no prompt under an empty slot, child fit ≥ τ = 0.25, no
  minimum for roots), navigation time T (Model Human Processor + Fitts), move distance d, revisits
  f = w = 1 + re-reads, and α 1, β 0.25, μ 0.3, F 0.2. Actions: `new_tree`, `branch`,
  `restructure` (older prompts moved), `full` (no feasible slot; the prompt is never placed).
- Judge scores are write-once; the judge only scores, the optimiser decides.

**How it runs in the app** (`lib/m3/placer.ts`): after send, the prompt is judged with the new
`tree` task and placed; per chat a queue places prompts strictly in send order (a second message
sent before the first one's judge answered waits for it). Each user message stores its node in
the extra field `tree` (status, slot, title, root fit, `fit` per earlier prompt, revisits); the
backend keeps unknown message fields in `meta_json`, so there is **no schema change**, and a
restructure re-saves exactly the moved older messages (backend test
`test_a_later_sync_of_an_older_message_replaces_its_meta`). A node with 52 earlier prompts' scores
is about 2 KB of the 20 000 characters allowed. The pane, the outline, the forest and the drawn
links show the structure: each root is a tree titled by its root prompt, its children are named
branches (each a clickable prompt with its own glyph), grandchildren hang under them, slot order,
ids = message ids (a restructure glides; a toast says "moved X under Y"). Usage events
`tree_placed`, `tree_judge_failed`, `tree_revisit`.

**"From now on":** messages without `tree` (sent before) keep their concept trees; prompts with
`tree` are left out of the concept projection (a concept tree left empty is not shown). An old
chat continued today places its new prompts with M3. The turn analysis keeps running: it still
feeds attempts, retention, mastery, groves and roots between trees (a prompt node connects to
another tree through the concepts it touched). Demo: the seed chat starts as an M3 tree.

**Departures from M3, all of them:**
1. **No integer program at runtime.** `place()` is pure TypeScript: every way to add the new
   prompt (any list position, or taking a prompt's place and adopting it), a steepest-ascent local
   search with compound moves (subtree moves, subtree swaps, place swaps that keep the children's
   slots, adopt), then a branch and bound over the slots seeded with that result, which proves
   optimality within a node budget (60 000) and a time limit (150 ms per step; `exact` says
   whether it finished). Measured (3 Dec, this machine): all steps of M3's 10-, 15- and 25-prompt
   cases equal the exact MILP solution (tree, action, moves, J); 300 random steps of up to 5
   prompts all optimal against brute force; the local search alone misses 2 of 90 random
   6-prompt steps (worst gap 0.26 in J); at 50 prompts (synthetic, noisy oracle) a 4 s search with
   50× the budget found nothing better in 150 steps. Runtime per step: 25 prompts max 20 ms
   (median 6), 50 prompts max ~110 ms (median ~25).
2. **Ties** (M3 leaves them to the solver): fewer moved prompts, then the older prompt in the
   earlier slot. M3's own greedy run has one tie (25 prompts, step 24); our IP steps have none.
3. **The judge is an LLM** (M3 only specified it, docs/PLAN.md l.394-406, and ran an oracle):
   `ai/prompts/tree.ts`, schema `ai/schemas/tree.ts`, routed by the backend to the analysis model
   like `analyze`. Made precise: every step of the 1..5 scale, including 2 ("loosely related; the
   lowest score at which it may still hang under p"), because M3's scale defined 1 as "unrelated
   or broader", exactly what τ forbids, and left 2 undefined. Existing prompts are named n1, n2,
   … in a fixed shuffle (M3: "shuffled with a fixed seed"); texts are cut (new prompt 600, others
   160 characters); **the new prompt also gets the end of the tutor's reply before it** (400
   characters), so "why?" or an answer to the tutor's question can be judged; earlier prompts get
   none. A prompt the answer leaves out counts as 1. Not done: M3's cache by hash, temperature 0
   (the API rejects it, ADR-3 notes). **The prompt has not been run against a real model yet.**
4. **Names** (M3 has no rule): a noun phrase of 1–5 words, sentence case, at most 34 characters,
   never generic ("Side question(s)", "Other", "Follow-up", "Question", "Answer", …), unique in the
   chat (a word of the prompt, else "(2)"); a generic or empty title is replaced by the prompt's
   content words, a bare follow-up by the tutor's last words or "Why: <parent>" (`lib/m3/names.ts`).
   The legacy concept trees' fallback branch is named after its leaves ("Dropout & loss
   function") instead of "Side questions"; stored data is unchanged.
5. **Small talk** ("thanks", "ok") may be marked `node: false` by the judge and is not a node.
6. **`full` is visible**: under the tree, "not placed: tree full · <title>" (M3: not shown).
7. **Judge failure**: never a placement without a judgement. Two tries; then the prompt is
   marked `failed`, nothing after it is placed, and it is tried first when the next prompt is
   sent, when the chat is opened again (also for a prompt a reload left `placing`), or with
   *retry* under the tree.
8. **Revisits** (M3: from a click log, never built): opening a prompt from the tree, outline,
   forest or a leaf's list counts once per 30 s, not for the chat's newest prompt; it takes effect
   at the next prompt, as in M3. w = f never decays (as in M3).
9. **Per chat, not per session**; a chat's template is fixed by its first prompt.

**Consequences.** One more model call per prompt (the analysis model). Its size, from the
browser check: about 600 tokens of instructions plus about 25 per earlier prompt in (2 529
characters at 24 earlier prompts), about 20 per earlier prompt out (two scores each), plus the
model's thinking. The tree no longer groups by concept: two chats about the
same thing grow separate trees, joined by roots through shared concepts. M3's own caveats carry
over (SPEC §5): scores are write-once and myopic, siblings are not scored against each other, μ
0.3 sits near the first repair threshold, and its 1.00 accuracy came from an oracle. ADR-9's
organisation policies are unchanged (not built).

### ADR-20 Screenshots in the chat: small, short-lived, chat task only (8 Dec 2026, **PROPOSED**, todo #23)
*Why (Leon, 8 Dec 2026):* students want to show the tutor what they see (an exercise sheet, a
slide, an error message, a plot) instead of retyping it. Pasting a screenshot from the clipboard
into the prompt should just work.

**What an image costs.** Claude bills an image by its pixel area: `ceil(w/28) × ceil(h/28)`
input tokens. Sonnet 5 (our `MODEL_CHAT` on Bedrock) is on the high-resolution tier: an image is
only shrunk when its long edge is over 2576 px or it would cost more than 4784 tokens. Examples:

| Screenshot | Sent as | Tokens |
|---|---|---|
| Laptop, Retina (2880×1800) | shrunk by Claude to 2413×1508 | 4 698 |
| 1440p monitor (2560×1440) | as is | 4 784 |
| Full HD (1920×1080) | as is | 2 691 |
| Phone (1170×2532) | as is | 3 822 |
| Any of these, shrunk by us to a long edge of 1280 px (16:9) | 1280×720 | **1 196** |
| A cropped region (800×600) | as is | 638 |

These count against our budgets like text, because `usage.input_tokens` already contains them:
nothing in the budget code changes. In money it is small (Bedrock Sonnet 5 input is roughly 2.2 USD
per million tokens, an estimate from the 11 USD output price in `wrangler.toml` at the first-party
1 : 5 ratio; so 1 196 tokens are about a quarter of a US cent). **The scarce thing is the
token budget, not the money:** `TOTAL_TOKEN_BUDGET` is 900 000 for everyone together.

**The real multiplier is history.** The relay sends the whole transcript on every turn and has no
prompt caching (and the budget counts cache reads in full anyway, `llm.usage_from`). An image that
stays in the transcript is paid again on every later turn. A 10-turn chat costs about 28 000 tokens
of chat calls today (≈ 900 system + the growing history in, ≈ 300 out per turn; analysis and tree
calls come on top). A screenshot pasted in turn 1 adds:

| Policy | Extra tokens over 10 turns | vs. the text chat |
|---|---|---|
| Full-size Retina screenshot, kept in history | ≈ 47 000 | +170 % |
| Full HD, kept | ≈ 27 000 | +96 % |
| Shrunk to 1280 px, kept | ≈ 12 000 | +43 % |
| **Shrunk to 1280 px, kept for its turn and the next two** ★ | **≈ 3 600** | **+13 %** |
| Shrunk to 1280 px, sent once | ≈ 1 200 | +4 % |

With the ★ policy one screenshot is ≈ 0.4 % of the total budget: 100 screenshots across all users
would use ≈ 40 % of it. **Verdict: affordable if we shrink and expire images; not affordable as
"send the raw clipboard image and keep it forever"** (a Retina screenshot kept for 10 turns is
5 % of the total budget). The per-user daily budget (200 000) is not at risk either way.

**Decisions (proposed):**
1. **Only the `chat` task sees images.** `analyze`, `tree`, `quiz` and `/ai/score` stay text only;
   their prompts get a marker `[the student attached a screenshot]` so the judge knows the text
   refers to something. The fast linter model (GLM, text only) cannot see images at all.
2. **The browser shrinks every image before it is attached:** long edge ≤ 1280 px and ≤ 1 300
   estimated tokens, encoded as WebP (JPEG fallback, quality 0.85; PNG only if it comes out
   smaller, as with flat UI screenshots). Text in a 1280 px screenshot stays readable for Claude;
   a student who needs detail crops before pasting. The chip shows the token estimate.
3. **At most 2 images per message, and an image rides along for its own turn plus the next two
   user turns.** After that the request carries `[screenshot from earlier, no longer attached]` in
   its place; the tutor's own answer about it stays in the transcript. (No thinking blocks are
   replayed, so dropping an image from history breaks nothing.)
4. **Images never go into D1.** A message keeps metadata only (`attachments: [{ kind: 'image',
   width, height, bytes, tokens }]`, in `meta_json` like every other extra field); the pixels live
   in memory and IndexedDB on that device. Another device shows `[screenshot, on another device]`.
   Reasons: `meta_json` is capped at 20 000 characters (`MAX_FIELD_CHARS`), D1 rows at 2 MB, and a
   screenshot can hold personal data we do not want in the study database. R2 would be a new
   stateful service (needs its own ADR); not now.
5. **Wire format:** a chat message gets optional `images: [{ mediaType, data }]` (base64, no data:
   prefix; `image/webp|jpeg|png|gif`), user messages and task `chat` only. The backend turns it into
   Anthropic content blocks (images first, then the text). Limits, checked before the budget:
   ≤ 2 images per message, ≤ 6 per request, ≤ 1.5 MB decoded per image; image bytes do not count
   toward `MAX_INPUT_CHARS` (the text limit stays the text limit). New 413 `image_too_large` and
   422 for a bad type.
6. **Thought linter and ADR-14:** the attachment chip sits in the fixed score line (left of the
   glyph), never in a block under the prompt, so pasting does not move the layout. A screenshot
   with a one-line "solve this" is still delegation: the word rules and the model judge the text;
   the marker from (1) tells the model judge there was an image.
7. **Study (ADR-9):** the feature arrives after the freeze, so it is a `StudyConfig` field
   (`images: boolean`), **off in the study build** and on for the live site and Demo Day, unless
   the team decides otherwise (§7 Q12).
8. **Own models (M7):** the `own` Anthropic provider sends the same image blocks; the OpenAI-style
   provider sends `image_url` data URLs and shows the provider's error if the model has no vision.
   The scripted demo ignores images and says so once.

## 4. API contract (backend ↔ frontend)

All routes under `/api`, JSON, `Authorization: Bearer <token>` except `session` and `health`.
Errors: `{ error: { code, message } }` with an HTTP status.

| Method & path | Body → Response | Notes |
|---|---|---|
| `GET /health` | → `{ ok, environment }` | exists |
| `POST /session` | `{ participantId?, condition? }` → `{ userId, token }` | ADR-8 |
| `POST /auth/signup` | `{ username, password }` (+ optional guest token) → `{ userId, token, username, … }` | ADR-8 amended (M8): the guest becomes the account |
| `POST /auth/login` | `{ username, password }` → `{ userId, token, username, … }` | 401 `invalid_credentials` |
| `GET /me` | → `{ userId, username \| null, participantId, condition }` | null: a guest |
| `GET /state` | → `{ concepts, edges, trees, conversations, attempts }` | bootstrap; messages excluded |
| `GET /conversations/:id/messages` | → `{ messages }` | lazy per conversation |
| `PUT /sync` | `{ concepts?, edges?, trees?, conversations?, messages?, attempts? }` → `{ ok, serverTime }` | idempotent upsert by client id, one `db.batch()`; last-write-wins on `updatedAt` |
| `POST /ai/complete` | `{ task: 'chat'\|'analyze'\|'tree'\|'quiz', system, messages, schema?, stream? }` (task `grade` proposed, ADR-16); user messages of `chat` may carry `images` (proposed, ADR-20) | `chat` + `stream:true` → **SSE**: `event: delta {text}` … `event: done {usage}` / `event: error {code,message}`. Others → `{ output, usage }` (JSON outputs, see note below). 429 `budget_exceeded` when over budget. |
| `POST /events` | `{ events: StudyEvent[] }` → `{ ok }` | batched, fire-and-forget |
| `GET /admin/export?table=events\|attempts\|messages` | → CSV | header `X-Admin-Token` |
| `GET /admin/visits?limit&before` | → `{ visits: [{ visit, userId, participantId, condition, username, design, first, last, lastServerTs, events, turns }], next }` | header `X-Admin-Token`; the logs page (M6, *21 Nov*); newest first, opaque cursor |
| `GET /admin/events?visit&userId&type&after&limit` | → `{ events: [{ id, userId, condition, type, payload, clientTs, serverTs }], next }` | header `X-Admin-Token`; the logs page (*21 Nov*); by `(serverTs, id)`, filters AND |

*Built 16 Nov* (`backend/docs/api.md`): `health`, `session`, `ai/complete`, `events`, `admin/export`;
*17 Nov:* `state`, `conversations/:id/messages`, `sync`. All routes of this table exist now.
Where it differs: structured calls use JSON outputs (`output_config.format`), not forced tool use
(400 on Sonnet 5.5); `temperature` cannot be set on API version 2026-10-21; export tables are all
nine tables; the token is `<userId>.<hex HMAC-SHA256(userId, SESSION_SECRET)>`; the schema comes
as `0001_users_usage_events.sql` (users, usage, events) and `0002_graph_and_chats.sql` (the other
six tables, columns unchanged, plus indexes `trees_user` and `conversations_user`); the Pydantic
models live in `backend/src/schemas.py`. Sync details: at most 500 rows per request (413
`too_many_rows`); optional (`?`) fields are left out of responses when empty; messages store every
field beyond the core (`id`, `conversationId`, `role`, `text`, `classification`, `createdAt`) in
`meta_json`, so new frontend fields need no backend change, and `streaming` is dropped; trees take
an optional `deletedAt`; edges are insert or ignore; another user's row with the same id is
skipped, never replaced.

### D1 schema (`backend/migrations/0001_init.sql`)
```sql
CREATE TABLE users        (id TEXT PRIMARY KEY, participant_id TEXT UNIQUE, condition TEXT, created_at TEXT NOT NULL);
CREATE TABLE concepts     (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, parent_id TEXT, kind TEXT NOT NULL, label TEXT NOT NULL,
                           slug TEXT NOT NULL, aliases_json TEXT NOT NULL DEFAULT '[]', description TEXT, created_by TEXT NOT NULL,
                           created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT);
CREATE INDEX concepts_user_slug ON concepts(user_id, slug);
CREATE TABLE concept_edges(id TEXT PRIMARY KEY, user_id TEXT NOT NULL, from_id TEXT NOT NULL, to_id TEXT NOT NULL, kind TEXT NOT NULL,
                           created_at TEXT NOT NULL, UNIQUE(user_id, from_id, to_id, kind));
CREATE TABLE trees        (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, root_concept_id TEXT NOT NULL, title TEXT NOT NULL, grove_id TEXT,
                           split_from TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT);
CREATE TABLE conversations(id TEXT PRIMARY KEY, user_id TEXT NOT NULL, subject_id TEXT, title TEXT NOT NULL, study_mode INTEGER NOT NULL DEFAULT 0,
                           continued_from TEXT, carry_summary TEXT,
                           created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE messages     (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, conversation_id TEXT NOT NULL, role TEXT NOT NULL, text TEXT NOT NULL,
                           classification_json TEXT, meta_json TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL);
CREATE INDEX messages_conv ON messages(conversation_id, created_at);
CREATE TABLE attempts     (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, conversation_id TEXT NOT NULL, message_id TEXT NOT NULL,
                           concept_id TEXT NOT NULL, mode TEXT NOT NULL, independence REAL NOT NULL, correctness REAL, confidence REAL NOT NULL,
                           source TEXT NOT NULL, reasons_json TEXT NOT NULL, evidence_json TEXT NOT NULL, superseded_by TEXT, created_at TEXT NOT NULL);
CREATE INDEX attempts_user_concept ON attempts(user_id, concept_id, created_at);
CREATE TABLE events       (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, condition TEXT, type TEXT NOT NULL, payload_json TEXT NOT NULL,
                           client_ts TEXT NOT NULL, server_ts TEXT NOT NULL);
CREATE TABLE usage        (user_id TEXT NOT NULL, day TEXT NOT NULL, task TEXT NOT NULL, input_tokens INTEGER NOT NULL DEFAULT 0,
                           output_tokens INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, day, task));
```
`meta_json` on messages holds `veiled`, `guess`, `reflectOn`, `provider`, `model`, `analysis`.

**Worker config:** secrets `ANTHROPIC_API_KEY`, `SESSION_SECRET`, `ADMIN_TOKEN`. Vars
`MODEL_CHAT`, `MODEL_ANALYZE` (a small, cheap model), `DAILY_TOKEN_BUDGET`. D1 binding `DB`.

---

## 5. What to build first

**Not UX features first.** The prototype already has more interaction concepts than the study can
test; what it lacks is a real core. And not tree generation in a vacuum, because it needs real
conversations to run against. The order:

1. **Seam first (M1):** domain model, store refactor, `Provider` with the scripted provider, zero
   visible change. Everything else plugs into this, and it's the riskiest refactor, so do it
   while the behaviour is still deterministic and easy to compare.
2. **Thin live-chat slice (M3, in parallel with M2):** one day of work. It de-risks the two real
   unknowns early (SSE through a Python Worker, the Claude call) and gives M4 real text.
3. **Turn analysis + tree generation (M4):** the main effort and our actual contribution
   (per-concept independence). Most of the time goes here.
4. **Mastery (BKT) + study mode (M5), then study instrumentation (M6).**
5. UX polish only where the pilot shows friction.

---

## 6. Milestones

Legend: **FE** = frontend, **BE** = backend, **⇢** = depends on. Each milestone: own branch off
`hifi`, one PR, acceptance criteria all green, `npm run build` (includes `tsc`) and
`npm test` pass.

### M0 Foundations and spikes (Nov 16–18)
**Decide ADR-12 first** (TS Worker vs. keep Python). If TS: port `/health` to Hono, set up D1, done.
The spikes below then shrink to the D1 check. **If Python stays, these spikes are mandatory,
each time-boxed to half a day, results noted in this file:**
- [x] D1 binding from the Python Worker (`wrangler d1 create arbor`, read and write one row locally and deployed).
      *Result 16 Nov:* works locally under `pywrangler dev` (`run`, `first`, `all`, `batch`, upserts) and on
      the deployed Worker (database `hci-grp19`: session, events stored and exported as CSV).
- [x] **SSE passthrough:** stream a Claude response through the Python Worker to the browser
      (try returning the upstream `fetch` body stream directly; avoid buffering in FastAPI).
      *Decision rule:* if it doesn't stream cleanly within the time box, use fallback A:
      non-streaming relay plus the existing client-side chunked reveal (the UX already does this).
      Fallback B, a small TypeScript Worker just for `/ai/*`, is only worth it if A feels too slow
      in the pilot.
      *Result 16 Nov:* streams chunk by chunk locally under `pywrangler dev`, also with CORS
      (`backend/tests/smoke.sh`), and on the deployed Worker: 59 deltas over 2.4 s with the CORS
      header for the Pages origin, no fallback needed.
- [x] Anthropic call via raw `httpx`/`fetch` (don't depend on the SDK working in Pyodide).
      *Result 16 Nov:* built on the Workers `fetch`, not the SDK; live on the deployed Worker: chat
      and structured JSON (flat and nested schemas) on Claude Sonnet 5 through Amazon Bedrock (the
      stopgap until the group's Anthropic key). Results in `backend/docs/testing.md`.

**FE housekeeping:**
- [x] Add `vitest`; tests for `classify.ts` (snapshot of the demo prompts), `retention.ts`.
- [x] `lib/domain.ts` with the ADR-2 types (types only, unused yet).
- [x] Fix stale docs: README says "browser extension concept" and GitHub Pages, but deploy is
      Cloudflare Pages; `frontend/workflows/deploy.yml` is not in `.github/` so it never runs.
      Delete it or move it. *(Deleted; Pages deploys through its Git integration.)*
- [x] Commit or revert the stray `frontend/package-lock.json` change on `main`. *(Already clean.)*

### M1 Store refactor and provider seam (FE, Nov 17–21) ⇢ M0
- [x] Normalize state: `conversations`, `messagesByConv`, `concepts`, `edges`, `attempts`,
      `activeConversationId`; separate `ui` slice (panel, forest, draft, toast, highlight,
      composer, flash, onboarding).
- [x] `lib/project.ts` + `lib/links.ts` (ADR-2 selectors) replace `buildLiveTree`; `liveTree` in
      context becomes `activeTrees` (trees touched by the active chat; the pane shows the most
      recent one, with a switcher if a chat grew several), plus a new `forestTrees`.
      `HeuristicPlanner` with the scripted fixtures: one tree per subject, so the demo looks as it does today.
- [x] `lib/turn.ts` async orchestrator: linter classify → `user` → `provider.chat` (stream deltas,
      `AbortController`) → `assistantDone` → `provider.json(analyze)` → `analysisDone` (attempts +
      concept merge) → enqueue sync. New actions: `hydrate`, `conversationNew/Open`,
      `analysisDone`, `turnError`, `abort`.
- [x] `ScriptedProvider` wraps `engine.ts`/`classify.ts`/`matchConcepts` and returns a
      `TurnAnalysis`; seed data (`scenario.ts`, `forest.ts`) loads as fixture entities through it.
- [x] Remove every UI import of `data/*` and `engine.ts` (fix list in §2). The veil decision
      becomes `linter.mode === 'ai' && nudge === 'active' && !pendingQuiz` (no keyword match).
      `DEMO_PROMPTS` comes from the active fixture.
- [x] `retention.ts` on ISO dates and `now`.
- [x] Error UI in the transcript (`! failed · r retry`), plus `esc` to stop streaming (modeline shows it).

*Acceptance:* both designs look and behave **identically** to today with the scripted provider
(manual run of the README demo scripts), and forest roots are matched by concept id. Unit tests
cover `projectTree`, `crossRoots`, `links.ts`, `HeuristicPlanner`, and `turn.ts` with a fake
provider (success, error, abort).

*Done 16 Nov.* Parity is a test, not only a manual run: `src/ai/scripted/parity.test.ts`
replays the seed chat and the README demo script through the new pipeline and compares with
output captured from the pre-M1 store (`parity.expected.json`); forest roots by concept id are
checked against the old label matching. Still to do by hand: click through both README demo
scripts in a browser (headless Chromium renders both builds the same, but does not draw the
animated tree). Decisions taken on the way (change them here if the team disagrees):
- **Leaf score stays the max** of a concept's attempts (prototype rule) instead of ADR-2's mean,
  because "identical" was the acceptance criterion; `leafScore()` in `project.ts`, switch in M4.
- **Same label in two trees = two concepts + a `related` edge** in the fixture: the hierarchy is a
  strict forest, so a concept can't sit in two trees; the edge draws the root.
- **The analysis runs in parallel with the reply** and is applied once the reply starts (not after
  it ends), so leaves still grow when the answer appears. It is not cancelled by `esc`.
- **Turn order:** relabels never delete (an `override` attempt supersedes the old one and keeps
  its timestamp, so leaf order doesn't move); a relabel or a revealed guess made before a late
  analysis lands wins over it.
- **Pane for a chat with no tree yet:** its subject's most recent tree (the old "live tree" in `?empty=1`).
- **Abort** is the `turnStopped` action (or `assistantDone` with `stopped`); `/stop` and `/retry`
  join `esc` and `r`.
- **Fixture dates** are "days ago", so the forest fades the same whatever day the demo runs.
  The classic sidebar's groups are now computed (this week = last 7 days), so *Usability
  testing* (8 days) moved to *Earlier*.
- **Enqueue sync** is left for M2 (no persistence yet).

### M2 Persistence and multi-conversation (BE + FE, Nov 19–24) ⇢ M1 types, M0 D1 spike
**BE**
- [x] Migration `0001_init.sql`, Pydantic models (camelCase aliases), `POST /session`,
      `GET /state`, `GET /conversations/:id/messages`, `PUT /sync` (batched, idempotent, user-scoped).
      *16 Nov:* migration 0001 (users, usage, events), camelCase models and `POST /session` built;
      `/state`, `/conversations`, `/sync` not yet.
      *17 Nov:* migration `0002_graph_and_chats.sql` and the three routes built: one `db.batch()` per
      sync, last write wins on `updatedAt`, rows of other users never touched, 500 rows per request;
      the export covers the new tables. Tested with pytest and under `pywrangler dev` (local D1);
      the migration still has to be applied to `hci-grp19` after the merge (`backend/README.md`).
- [x] Auth dependency (HMAC token), CORS allows `Authorization`.

**FE**
- [x] `lib/session.ts` (create or restore a token), `lib/sync.ts` (debounced queue, retry with
      backoff, localStorage mirror so a reload never loses a turn), hydrate on boot.
      *17 Nov:* `lib/session.ts` built with M3 (create or restore, a new session once after a 401).
      `sync.ts` diffs every state change by reference into rows (a reply only once complete, a
      failed reply never; a removed tree once more with `deletedAt`; a chat from its first message
      on), 0.8 s debounce or at once when a turn ends, ≤ 500 rows per request, backoff up to 30 s,
      `online` and `pagehide` (keepalive) flush; a 4xx keeps the rows and shows them. `live.ts` loads
      `GET /api/state` with the queue on top; messages per chat when opened. The device mirrors only
      the queue, so live mode needs the backend at start (error + retry, never the demo).
      `lib/app.ts` holds the store without React, so all of this is tested without a DOM.
- [x] `api.ts`: auth header, typed errors, `apiStream()` for SSE. *17 Nov:* built with M3; one base
      URL (`VITE_API_URL`), `ApiError(status, code, message)`, SSE events split across chunks.
- [x] **Chat history and revisit** (ASCII design, keyboard-first):
      - chat list: `/chats` (or `c`), grouped today / this week / earlier, each row showing its
        trees' glyph crowns; `/new` starts a chat; titles are auto-set from the first turn and
        editable with `/title`.
      - tree → chats: the tree detail in the forest lists **"grown in"** chats (from
        `conversationsOfTree`); enter opens the chat.
      - leaf → message: hover/enter on a leaf lists its refs (chat + snippet + date); choosing one
        opens that chat and `jumpTo`s the message, in any chat, not just the live one. This
        replaces the "past chats are read-only" toast.
      - chat → trees: the transcript header shows the trees this chat grew (`treesOfConversation`).
      *17 Nov:* built as one picker sheet (`designs/ascii/Chats.tsx`) for the chat list and a leaf's
      messages; a leaf with one message jumps straight to it. Titles: the first message, cut at a
      word boundary (no model call). An empty chat is not saved and is dropped when you leave it.
      Classic: its sidebar opens real chats and starts new ones (no new UI).
- [x] Demo mode `?demo=1` keeps the scripted fixtures for offline demos.
      *17 Nov:* demo = provider `scripted` (still the build default): fixture, nothing saved, no
      request at all (tested). `?demo=1` forces it over `?provider` and the saved choice. Live =
      `arbor`: no demo forest any more. Switching the provider switches the world at once.

*Acceptance:* create two chats about the same subject, reload, and both come back. Their tree
lists both under "grown in"; a leaf touched in both offers both messages and jumps correctly into
either chat. Offline edits sync after reconnect.
*17 Nov (FE):* all of it checked in a browser against the M2 backend under `pywrangler dev` with
live Claude, also a reload while the backend is unreachable (error, retry, nothing lost). Needs
the M2 backend and migration `0002` deployed before live mode works on the deployed site.

### M2b Navigation model and radial menu (FE, Nov 23–27) ⇢ M1 (needs views from M2 as they land)
- [x] `lib/nav.ts` (ADR-13): `View`, hash routing, `navigate()`, back/forward. Migrate
      `forest.open`, `panelOpen`, the `?` sheet, settings and the chat list onto it. `/forest`,
      `/chats`, etc. call `navigate()`.
- [x] `designs/ascii/Radial.tsx` + `lib/useAltGesture.ts`: trigger, direction picking, flick
      selection, nested *chats* ring, keyboard and touch fallbacks, per ADR-13.
- [x] Tests for the gesture hook (fake timers + synthetic key/pointer events): AltGr ignored,
      Alt+other key cancels, blur cancels, the flick path selects without opening.
- [x] Add to the `?` concepts sheet (#11, *try → hold alt*) and to the modeline.

*Acceptance:* on a Swiss German layout, typing `@`, `{`, `|` in the composer never opens the
menu; Option+⌫ deletes a word on macOS; every view can be reached in one gesture and returned
from with the browser back button.
*24 Nov (FE):* built. `lib/nav.ts` (views, hashes), `lib/history.ts` (hash ↔ store, back/forward,
deep links, also after a reload), `app.navigate()` / `app.back()`; the store's `forest` and `chats`
flags and the ASCII sheet state became `ui.view`, in both designs. `panelOpen` stays a toggle of the side
pane (it sits next to every view, it is not one). The concept is #12 in the `?` sheet (#11 was
taken by chats ↔ trees ↔ leaves). The gesture is a pure state
machine, `lib/altGesture.ts` (22 tests with a fake clock: AltGr in its three forms, Option+⌫/←/G,
Alt+Tab, blur, flick, keyboard, the chats ring, touch), bound in `designs/ascii/useAltGesture.ts`
and drawn by `designs/ascii/Radial.tsx`. Usage log: `nav` (from, to, via, ms to choose),
`radial_open`, `radial_cancel`; `forest_open/close`, `chats_open/close` and `sheet_open` now come
from the view, with the same names. Checked in headless Chromium (desktop and phone width, light
and dark): ring, release, flick without drawing, Esc, keyboard path, chats ring, back/forward,
deep links `#/chats` and `#/forest`, AltGr `@{|[` typed into the prompt with no menu, no console
errors. **Still by hand:** a real Swiss German keyboard (Windows AltGr, macOS Option+G/7/L) and
Option+⌫ on a Mac; a touch phone.
*24 Nov (Leon):* drawn as a pie: eight slices (an annulus, hub = dead zone, now 40 px, slices out
to 170 px), each label inside its slice and wrapped to its width; the chats fan sits outside it.

### M3 Live chat via backend Claude (BE + FE, Nov 20–25) ⇢ M0 SSE spike, M1
**BE**
- [x] `POST /ai/complete`: task allowlist, model per task from env, `max_tokens` cap, budget check
      and accounting in `usage`, SSE for `chat` (or fallback A), tool-use structured output for
      `analyze`/`tree`/`quiz`. *16 Nov:* JSON outputs instead of tool use; live Claude not run yet.

**FE**
- [x] `ArborProvider` (chat + json); provider picker in settings (scripted | arbor); default
      `arbor` outside demo mode.
      *17 Nov:* the default is the build variable `VITE_DEFAULT_PROVIDER`, `scripted` in
      `vite.config.ts` until the group has its own API key and a higher token cap (with `arbor`
      every visitor spends tokens). `?provider=arbor|scripted` for one visit.
- [x] `ai/prompts/chat.ts`: tutor system prompt parameterized by the linter mode, nudge level
      and study mode. This replaces `engine.ts`'s variants: `own` → react to their reasoning
      first, `together` → explain and hand a question back, `ai` → answer fully, `hint` →
      hint only, `/quiz` → separate `quiz` task.
      *17 Nov:* the `quiz` task is left for M4/M5: live mode does not offer quizzes on a leaf
      (`canQuiz` is false), `/quiz` is a plain chat message. A small first `analyze` prompt and
      its JSON schema came with it (`ai/prompts/analyze.ts`), because every turn runs one.
- [x] Veil works with streamed text (the stream fills while veiled; reveal shows what has arrived so far).

*Acceptance:* a real conversation on an arbitrary topic streams, can be stopped, survives a
network error with retry, and the budget limit shows a friendly message.
*17 Nov (FE):* checked in both designs against the deployed Worker (`?provider=arbor`): streams,
`esc`/stop cancels the request, a cut connection fails with retry, the budget errors (simulated
429s) show which budget is used up. A live chat starts empty and is not saved yet (M2).

### M4 Turn analysis and tree generation (FE-heavy + BE task, Nov 24–Dec 1) ⇢ M2, M3. **Core milestone.**
- [ ] `ai/schemas/turnAnalysis.ts` (ADR-6) and `ai/prompts/analyze.ts`: graph subtree in
      context, per-concept judgement, quotes as evidence, explicit rubric for own / together / ai
      with 2–3 examples each (take them from our needfinding).
- [ ] `lib/evidence.ts` (quote → offsets), `lib/graph.ts` (merge, slug dedup, new-node cap, subject assignment).
- [ ] Message glyph shows `pending` (linter label, dimmed), then the analysis label; the
      "why" popover lists **per-concept** judgements.
- [ ] **Relabel per concept:** in the why popover, each concept row gets its own `●◑○`; a
      relabel writes a `source:'override'` attempt that supersedes the old one, and the tree
      regrows. Message-level relabel stays and applies to all of that message's concepts.
- [ ] **Seed a subject** (`/learn <topic>` or "start studying X"): `tree` task generates topic →
      concept skeleton (≈3–6 topics, 3–6 concepts each) as unvisited, hollow-outline leaves. Leaves
      only grow in once attempted. The forest and graph show what's ahead.
- [ ] Predict → reveal and quiz answers feed the analysis (`source:'reveal'|'quiz'`, with
      `correctness`). *17 Nov:* the semantic guess grade that provides it is ADR-16 / M10.
- [ ] `OrganizationPolicy` (ADR-9): `split-chats` moves the triggering turn into a new chat
      with markers + carry-over summary; `split-trees` only creates the tree. Switchable with
      `/policy` in `?debug=1`, so both are demoable before M6.
- [ ] Planner runs after every merge; a split animates (the branch lifts off into a new tree in
      the forest with a `split` root back to its origin) and is logged as an event.
- [ ] **Eval harness** `npm run eval:analyze`: ~30 team-labelled prompts (fixtures in
      `frontend/eval/`), run against the provider, report agreement with our labels per concept.
      This number goes into the study report as classifier validity.

*Acceptance:* on a fresh account, a 10-turn conversation produces a sensible 2-level tree; the
same concept mentioned in two chats is **one** concept (one leaf, two refs); pushing a tree past
the thresholds splits it without losing a leaf or a ref; eval agreement ≥ 70 % on
message mode (tune prompts until it is, or report honestly).

*3 Dec 2026, M3 trees (ADR-18, branch `hci/m3-trees`):* built: the tree structure of new prompts
is our M3 (`lib/m3/`: template, `place()` solver, names, the `tree` judge for arbor / own /
scripted, the per-chat queue, persistence on the message, projection, fold variant, revisits,
events), with M3's fixtures as tests (`research/m3-tree/`). Checked in a browser (demo, and live
mode against faked `/api` routes answering the judge with M3's oracle: the 25-prompt session
reproduces M3's restructures at steps 5, 17, 21 and its final tree, revisits counted from clicks).
Open: the judge prompt against a real model (not run; cost: one analysis-model call per prompt),
a validation of real judge scores against hand labels (M3's Phase 6 plan: Spearman, best-parent
agreement), whether the study uses `implementation` or `fold`, and the split / planner items
above, which now concern only the concept trees of older messages.

### M5 Mastery (BKT) and study mode (FE, Nov 28–Dec 4) ⇢ M4
- [ ] `lib/bkt.ts` (ADR-7) plus tests (hand-computed sequences, replay = incremental, overrides);
      `retention.ts` visuals driven by `mastery`; the scrubber previews `P(L)` decay to
      now + Δ; leaf hover shows `known ≈ 72 %` next to the glyph. Params from
      `study/bkt-params.json` (defaults until R2 lands).
- [ ] Squirrel tips and "revisit, most faded first" use `mastery` instead of `CONCEPT_BY_ID`.
      Study mode picks the lowest-`P(L)` concept.
- [ ] **Study mode** (a conversation flag, `/study [concept]` or from a leaf with `q`): pick the
      weakest or chosen concept → `quiz` task generates a task (question + expected key points)
      → the student answers → the analysis grades `correctness` → the next task adapts
      (ladder: retrieval question → apply/transfer → explain back). Hints are available and
      lower the independence of that attempt, so they're visible, never blocked.
- [ ] Optional, team decision: **knowledge-graph view** porting the `graph-prototype`
      `force-graph` canvas into React (`designs/ascii/Graph.tsx`), with color = mastery `P(L)` and
      edges = hierarchy + prerequisites. Read-only in M4.

### M6 Study instrumentation and conditions (FE + BE, Dec 1–5) ⇢ M5, M3 results
- [ ] `lib/study.ts`: `StudyConfig` from `?pid&cond` (ADR-9); a visible but unobtrusive
      participant badge only in `?debug=1`.
      *3 Dec 2026:* first step built, as `src/study/` (`conditions.ts`, `study.ts`, `current.ts`),
      for a first A/B comparison, **real-time feedback vs. none**: `live` (prototype A: the score
      while typing) and `nolive` (prototype B: no score line, no draft scoring, nothing reacting to
      a draft). One build, one configuration. Everything after send is identical (labels, tree,
      scoring at send, veil), and so is the guided tour. `?cond=a|b|live|nolive` and `?pid`,
      saved (`arbor.study.v1`), default `live`; sent with `POST /api/session`; browser storage per
      participant and condition; a `pid` skips the welcome screen. Every usage event carries
      `prototype`; the logs page shows it on visits. Backend unchanged. Note the differences that
      remain between the groups: in B the score is fetched at send, so its replies can start up to
      2.5 s later than A's. Still open: the participant badge in `?debug=1` (not built), the study
      task, and whether this comparison replaces or joins the conditions below (it is close to
      ADR-9's second candidate, but that one hides every score; here only the live one).
- [ ] **Conditions as data** in `study/conditions.ts`: both use the M3-optimal planner
      (`planner-params.json` from `research/`); **A = `split-chats`**, **B = `split-trees`**
      (ADR-9; confirm with TA). Same prototype, same task. Candidate DVs: time and errors to
      find a concept and the chat it came from; revisit accuracy; perceived overview and
      disruption (questionnaire); #chats / #trees produced; conversational continuity (did the
      user return to the old chat or topic?).
- [ ] Log BKT trajectories (`P(L)` after every attempt) per participant for the descriptive
      section. Don't use mastery as the primary DV; 20 min is too short to show learning
      differences between organization policies.
- [ ] Event log (`lib/telemetry.ts` → `POST /events`): `turn_sent`, `analysis_shown`,
      `relabel`, `veil_shown`, `reveal` (guess length, time-to-reveal), `veil_skip`,
      `nudge_shown`/`nudge_action`, `quiz_answer` (correctness), `forest_open`, `scrubber_move`,
      `nav` (from → to, via `radial`|`radial_flick`|`command`|`click`, time-to-select),
      `task_start`/`task_end`. Each event has `pid`, `cond`, `clientTs`, `conversationId`.
      *16 Nov:* backend `POST /events` built; `cond` comes from the session on the server, `pid` via
      `users.participant_id` (join on `user_id`).
      *20 Nov:* frontend built, for everyone in live mode (not only the study; the demo logs nothing):
      the catalogue `lib/events.ts` (`UsageEvent`; `eventsOf` derives events from store changes), the
      queue `lib/telemetry.ts` (batches of 200, localStorage mirror, keepalive on hide, backoff, a
      mirror never sent under another user's token), and the ASCII design's own events through
      `useStore().track`. Payloads hold ids, counts, lengths and labels, never texts. Events and
      fields: `frontend/README.md` "Usage log". Of this list: `turn_sent`, `analysis_shown`,
      `relabel`, `veil_shown`, `reveal`, `veil_skip`, `forest_open` are built; `nudge_shown` fires
      only in the classic design (the ASCII nudge is the veil); `scrubber_move` is `pane_action`
      `scrub`. Each event has `clientTs`, `conversationId` and in its payload `visit`, `seq`,
      `design`; `pid` and `cond` stay on the server. Still open: `task_start`/`task_end`,
      `quiz_answer`, `nudge_action`, `nav` (waits for `navigate()`, M2b), and the conditions
      (`StudyConfig`).
      *21 Nov:* the log now carries the texts, on Salomon's word ("Log anything potentially
      relevant"; this replaces "never texts" of 20 Nov): message, reply, the draft as rated,
      guess, titles, labels, reasons, command arguments, toasts, each cut to 8,000 characters
      with the real length beside it. Never: the session token, passwords, own-model keys, a full
      endpoint URL (only its host), the username. New events: `reply_first`, `load_failed`,
      `toast`, `draft_fill`, `message_jump`, `draft_paste`, `transcript_copy`, `filter_rated`,
      `compose`, `draft_abandoned`, `hint_hover`, `message_rest`, `shortcut`, `forest_zoom`,
      `forest_filter`, `squirrel_tip`, `concept_try`, `model_test`, `online`, `offline`,
      `resize`, `idle_start`/`idle_end`, `client_error`; `session_start` has the browser and
      screen. The mirror keeps at most 1 MB of JSON, so the sync queue keeps its room.
      *21 Nov:* logs page for the team at `/logs` (`frontend/logs.html`, `src/logs/`; Salomon:
      "add a page to see the logs / access them for our members"): admin token gate, visits
      newest first, one visit's timeline with readable lines, full texts, filters and raw JSON,
      the legend of every event, JSON and CSV downloads. Backend: `GET /admin/visits`,
      `GET /admin/events` (§4). Not linked from the app.
      *24 Nov:* `research/usage-log.md`: what each part of the log can answer, the measures
      that can be computed today, how to read the data, and what is still missing (participant
      id and condition are not sent yet, so `users.condition` is empty; no task boundaries; no
      `score_shown`; no draft id). Exports go in `research/exports/` (git-ignored).
      *24 Nov:* clicks and hover durations, and a heatmap on the logs page, to see how fast people get
      around the page and which parts get the most pointer use. `click` for every
      primary press (position, window size, region and target as fixed names, view, ms since the
      previous click up to 10 s, typed in between); `hover` when the pointer leaves a hover-driven
      place (messages, leaves, prompt hints, forest trees, the why list, the squirrel, radial
      options) with how long it stayed. No text in either. Logs page: a heatmap per visit and for
      all visits (lines between clicks within a slider threshold, the demo app as backdrop) and
      tables for part-to-part moves, hover dwell and radial choices. Frontend only.
- [ ] Study task script: fixed topic plus seed subject; **live Claude via the `arbor` relay**
      (decided), with fixed models per task and temperature 0 for analysis; a session timer.
      (*16 Nov:* temperature cannot be set on API version 2026-10-21; fixed model and effort instead.)
      Log model ids per message so variance can be discussed in the report's limitations.
- [x] `GET /admin/export` CSVs feed straight into the analysis notebook. *16 Nov:* tables `events|usage|users`.
- [ ] Pilot checklist: full run in under 20 min, export opens in pandas, no absurd values.

- [ ] **Score visibility test** (ADR-9, second candidate; PROPOSED 17 Nov, runs only if the team
      and the TA agree, open question 9):
      - Assignment: `POST /session` with a participant id and no condition assigns the group on
        the server, balanced (the smaller group gets the next person, a coin decides a tie), and
        stores it in `users.condition`; `?cond=` on the study link overrides it for the
        experimenter. If the organization test runs too, the condition names both
        (e.g. `trees.shown`).
      - `StudyConfig.scoreFeedback: 'shown' | 'hidden'`, and ONE selector (`showScore`) that every
        place listed in ADR-9 asks. A test renders both designs in `hidden` and asserts that no
        label, percent, bar or filled leaf appears; the judge still runs and the scores are saved.
      - Measures: per participant the mean "thought along" percent over the task's turns
        (primary); share of delegated and of own turns; first vs. sent rating of a draft (did they
        rework it before sending); correctness of own claims; turns and words per prompt; a short
        quiz on the topic after the task; questionnaire (noticed a score? felt pressure? useful?).
      - Events: `draft_rated` (first and last rating per prompt), `turn_sent` with the rating,
        `score_shown` (A only); each with `cond`.
      - Analysis in `research/`: per-participant means, a permutation or Mann-Whitney test,
        effect size with interval, one plot per measure; the turn sample rated blind by two people.
      - Follow-ups only if A beats B: the thinking feedback variants below, one at a time.
- [ ] **Pane view test** (ADR-9, third candidate; PROPOSED 17 Nov, open question 10):
      - `StudyConfig.paneView: 'tree' | 'outline'` sets the start value of `ui.view`
        (`designs/ascii/ui.tsx`, today only `?layout=`). `t`, `/outline` and the pane switcher
        keep working in both groups.
      - Events, for everyone and not only in the test: `view_change` (from, to, via
        `key`|`command`|`click`), `pane_action` (`rest_on_leaf` after 400 ms, `open_refs`,
        `jump_to_message`, `scrub`; with the view), and the seconds per view, worked out in the
        analysis from `view_start`, `view_change`, `page_hidden` and `page_visible`. *20 Nov:* built
        (names as here; see the Event log item).
      - Analysis in `research/`: pane actions per minute by group, share of time per view, how
        many leave the start view and when, finding-task time and errors. The pilot's numbers
        come first, as plain description.
- [ ] **Thinking feedback variants** (ADR-9, fourth candidate; PROPOSED 17 Nov, open question 10):
      - `StudyConfig` fields `squirrel`, `aiColour`, `scoreForm`, `scoreTiming`, `leafFill`; the
        default of each is today's behaviour. One selector per field next to `showScore`, and a
        test per field that the default renders exactly as before.
      - `squirrel: 'mad'`: a new `Pose` in `Squirrel.tsx` (back turned, one stamp, never on a
        loop; with reduced motion only the line) plus one spoken line. `proud` adds its line to
        today's `cheer` hop. Both react to the judge's label of the sent message, never to the draft.
      - `aiColour: 'red'`: an attribute on the root swaps `--ai` and `--ai-soft` in the light and
        the dark theme (contrast at least 4.5:1). Nothing else changes colour.
      - Blocks: `study/conditions.ts` can change one field every N turns in a balanced order per
        participant (`block_start` event with the variant); every `turn_sent` carries the
        variant that was active.
      - Build `squirrel` and `aiColour` first; the other three only if the team wants them.

**Freeze Dec 5.** After that: bug fixes only, until the study ends.

### R Research track (Python, `research/`, parallel to M4–M6, owner: whoever writes the report sections)
- [ ] **R1 BKT notebook:** model, help-aware extension, a worked example on a synthetic student
      (own vs. delegated sequence → diverging `P(L)` curves). This becomes the report figure that
      explains Arbor's fading.
- [ ] **R2 Parameter priors from public data:** fit pyBKT on ASSISTments (skill-builder data has
      hint usage). Map: no hint = `own`, hint(s) = `together`, bottom-out hint/answer shown =
      `ai`. Fit with `multigs='mode', multilearn='mode', forgets=True`, 5-fold CV vs. plain BKT
      (AUC/RMSE). Export the fitted means as `frontend/src/study/bkt-params.json`. This makes
      our defaults justified rather than invented. Check the dataset's license and cite it.
- [ ] **R3 Study data:** after the study, replay our attempts with the R2 params, check
      calibration on the gradable attempts we have (descriptive only; n is far too small to
      fit or validate per-concept parameters, so say so in Limitations).
- [ ] **R4 Classifier validity:** analyze the M4 eval harness output and M9's `eval:linter` (agreement, Cohen's κ vs.
      team labels, confusion matrix). Goes into the report's apparatus/limitations.
- [ ] **R5 Study stats:** export → tests and plots per the lecture's analysis slides.

### M7 Bring your own key (FE, right after the freeze, before Demo Day) ⇢ M4
Cheap once M4 exists, because all prompts and schemas are already client-side. It can be pulled
before the freeze if the study doesn't need the time.
- [x] `AnthropicProvider` (BYOK) and `OpenAICompatibleProvider` (base URL + key + model), per ADR-4.
      *17 Nov:* built as provider choice `own` (`src/ai/own/`): live mode, chats still saved on the
      backend; chat, analysis and scores each go to their own connection (group backend, Anthropic
      key, or OpenAI-compatible), so the fast scores can come from a model of the user's too
      (logprobs; Anthropic cannot). Anthropic uses `output_config.format`, not tool use.
- [x] Settings → *model*: presets, test connection, a separate provider for chat vs. analysis,
      and "remember on this device". *17 Nov:* the ASCII sheet (`/model`); classic shows the
      choice and where to set it up.
- [x] Docs in the README: Ollama needs `OLLAMA_ORIGINS=https://hci-2026-group-19.pages.dev`;
      LM Studio needs its CORS toggle; Chrome asks for local-network permission the first time a
      hosted page calls `localhost`; a remote self-hosted server needs HTTPS and CORS (or a
      tunnel, e.g. `cloudflared`).
- [x] Error mapping: CORS/network → "your endpoint blocked the browser" with the fix; 401 → key;
      404 model → model list; no JSON support → automatic fallback mode.

*17 Nov:* checked in a browser against a Bedrock stand-in in both formats (`zai.glm-4.7`,
`qwen.qwen3-32b`, Claude Haiku 4.5 and Sonnet 5): full turns with no `/api/ai/*` request, the
key only in sessionStorage. Acceptance with real OpenAI, OpenRouter and Ollama is still open.

*Acceptance:* the full flow (chat + analysis + tree) works with an OpenAI key, an OpenRouter key
and a local Ollama model, with no request to our backend except `/sync`.

### M8 First run: live by default, accounts, a calmer composer (BE + FE, 17 Nov) ⇢ M2, M3
What a new visitor sees on the deployed site: until now the scripted demo with its demo forest,
a prompt squeezed to two words, and a linter that made the prompt jump.
- [x] **Live by default** (ADR-4 amended): `VITE_DEFAULT_PROVIDER = arbor`; the demo stays
      behind `?demo=1` and in settings.
- [x] **Accounts** (ADR-8 amended): migration `0003_accounts.sql`, `/api/auth/signup|login`,
      `/api/me`; PBKDF2 in WebCrypto; tests and smoke checks.
- [x] **Welcome screen** (`src/Welcome.tsx`): log in, sign up, continue as guest; later as an
      overlay from settings → account and `/signup`, `/login`, `/logout` (ASCII design).
- [x] **A fresh user starts on an open, empty chat with no trees**: live mode already starts with
      one empty chat; the intro no longer opens by itself in live mode (the empty chat links to it,
      `?intro=1` forces it).
- [x] **Composer** (ADR-14): full width, grows to half the screen; the model sheet's `.a-field`
      class had given the prompt a 9ch column (renamed `.a-form-row`).
- [x] **Linter rework** (ADR-14): underlines with hover reasons, one fixed score line above the
      prompt, nothing below it.
- [ ] Apply migration 0003 to `hci-grp19` and check T-39 on the deployed Worker (needs the
      Cloudflare login). *20 Nov:* the migration is applied (on Salomon's go); one signup on the
      deployed Worker answered 200 and its account was removed again. Still open of T-39: login,
      and the CPU time of both.
- [ ] Rate limit for `/api/auth/login` before the site is shared widely.
- [ ] Classic design: an account entry in its settings (the welcome screen already covers both
      designs; §8 says no new features in classic, so only if the team wants it).

*Acceptance:* a new browser on the deployed site sees the welcome screen; "continue as guest"
opens an empty chat whose first message gets a live Claude answer and grows the first tree; sign
up keeps that chat; log out and log in on another browser shows it again; typing a long prompt
never moves anything but the prompt itself.

### M9 Linter v2: measure, then judge drafts better (FE, 17 Nov →) ⇢ M8, ADR-15
- [x] Labelled prompt set `frontend/eval/linter-set.ts`: 136 prompts (46 own, 42 together,
      48 ai), tags for the hard cases (hedge, negation, German, boundary, …). *17 Nov:* labels are
      Claude's draft from the rubric in the file.
- [x] Eval harness `npm run eval:linter` (`eval/linter.eval.ts`, `eval/metrics.ts`): accuracy,
      Cohen's κ (plain and linearly weighted), per-class recall and precision, accuracy per tag,
      label changes while typing, a rules → fast model cascade at several thresholds, and every
      missed case. Rules and naive Bayes run offline; the fast model with `VITE_API_URL`.
- [x] First numbers (`eval/results/linter-2026-11-17.md`): rules 68 % / κ 0.52, naive Bayes
      57 % / κ 0.35, rules change label in 63 % of prompts while typing (at most twice).
- [x] **Set `FAST_API_KEY` on the deployed Worker** (`uv run pywrangler secret put FAST_API_KEY`).
      *17 Nov:* it is missing, so every fast score fails on the live site (the after-send percent
      and PR #14's score line), and the eval could not measure the fast model.
      *20 Nov:* set (the Bedrock key, as for Claude). On the live site the score line gets the
      fast model's rating after a pause and a sent message gets its percent. The eval with the
      fast model is still to run.
- [ ] Two team members label the 136 prompts independently (without the draft labels); report
      their κ, settle disagreements, record `rater`. Add real-looking prompts from the pilot
      (with consent) toward 300.
- [ ] Run `eval:linter` with the fast model; apply ADR-15's decision rule; tick ADR-15 or amend it.
- [ ] Depending on the result: gate PR #14's pause rating to unsure drafts, smooth the rules'
      label over time, and fix the rules' biggest misses (own claims without "I think", corrections,
      German).

*Acceptance:* a team-rated set with inter-rater κ reported, the three judges compared on it, and
ADR-15 decided with those numbers. The same numbers feed R4.

*3 Dec 2026:* the rules and the word filter are removed (ADR-6, ADR-15 superseded), so the three-way
comparison is moot. Built: the context-aware judge prompt, 28 labelled cases in context, an
`eval:linter` that runs the model alone. Still open: the team's labels, the first run of the judge
against a real model, and its agreement numbers in the report.

### M10 Semantic guess feedback at predict → reveal (BE + FE) ⇢ M3, ADR-16
- [ ] Backend: task `grade` in the task allowlist (`schemas.py` `Task`), mapped to
      `MODEL_ANALYZE` / `EFFORT_ANALYZE` / `MAX_TOKENS_JSON`; tests; `docs/api.md`.
- [ ] `ai/schemas/guessGrade.ts` + `ai/prompts/grade.ts`; `Provider.json('grade')` for `arbor`
      and `own` (scripted: none, keeps the lexical overlap).
- [ ] `turn.ts`: run the grade once the reply is complete and a guess was revealed (next to
      `scoreGuess`; never fails the turn); store it on the reply; `correctness` from the verdict
      when the fast score is missing.
- [ ] Transcript (ASCII): highlights from the resolved `answerQuote`s by relation, "what you
      missed", a misconception line; "words in common" while the grade is pending; same in the
      classic design only if the team wants it (§8).
- [ ] Eval: `npm run eval:grade` with about 30 question / answer / guess triples (right in other
      words, partly right, wrong with shared words, misconception, "idk"), expected verdict and the
      idea that should match; report verdict agreement and how often the expected idea is quoted.
      Run the lexical overlap on the same triples as the baseline.
- [x] Set `FAST_API_KEY` on the Worker (M9), so the guess's numbers work on the live site too.
      *20 Nov:* set.

*Acceptance:* on the eval triples the verdict agrees with the expected one at least 85 % of the
time, every "right in other words" case highlights the matching idea, and no "wrong with shared
words" case is shown as right; in the browser the semantic result replaces the overlap within
about 3 s of the reveal.

### M11 UI refinement: UX ideas (FE, ongoing) ⇢ M2b
A running list of UX improvements. Each idea gets a number (U1, U2, …), a short why, and
`Accept:` / `Test:` lines before it is built; it is ticked here when it lands. Ideas that would
differ between A/B conditions are flagged, because the study build must be the same in both
groups except for the IV (ADR-9). After the freeze (Dec 5) only fixes, until the study ends.

**U1 Guided first-run intro, one concept at a time** (Leon, 24 Nov 2026)
*Why:* the `?` sheet lists all twelve interaction concepts on one page. As a first impression
that overwhelms most people; the intro today is one card that links to that whole list. A
newcomer should meet one idea at a time, at the place in the interface where it lives.
- [x] **One source:** the tour's steps come from the same list as the `?` sheet
      (`useConcepts()` in `designs/ascii/Concepts.tsx`), each step with an optional *target*: the
      element it is about. No second copy of the texts.
- [x] **Tour, not a wall:** a small card shows one concept (name, one or two sentences, its
      *try →* action), with `next` / `back` / `skip tour`, a progress mark (`3 / 12`) and keys
      (`→`/`↵` next, `←` back, `esc` skip).
- [x] **Spotlight:** when a step is about something visible (the score line above the prompt,
      the modeline, the tree pane, the scrubber, the forest button, the squirrel, a message's
      glyph), that element is highlighted (the rest of the page dimmed, a frame around it) and the
      card sits next to it, never over it. A step without a target is centred. If the target is
      not on screen (pane closed, narrow window), the step opens what it needs or falls back to
      centred.
- [x] **When:** first visit only (demo and live; `arbor.onboarded.v1` as today), and again from
      `/intro` or the intro button. Skipping or finishing marks it done; leaving mid-tour resumes at
      that step on the next visit (`arbor.tour.v1`). `?` and `/concepts` still open the whole list.
- [x] **A view:** `#/tour[/<step>]` (ADR-13), so back/forward step through it and nothing else
      opens on top of it; the radial menu stays off during the tour.
- [x] **Usage log:** `tour_step` (step, how: next/back/key/try), `tour_skip` (at which step),
      `tour_done` (ms). Tells us where people drop out.
- [x] Classic design: unchanged (§8).
- [x] Small fix on the way: the intro's button still says "11 concepts" (there are 12); take the
      count from the list.
*Study note:* the tour is the participants' first impression. **Decided (Leon, 1 Dec 2026): both A/B
groups get the same tour; it is not part of the IV.**
*Accept:* a fresh browser sees the tour, not the whole list; each visual concept highlights its
element with the card beside it; `esc` ends it, a reload after step 4 resumes at step 4, `?`
still shows all twelve, `/intro` replays it; nothing in the tour moves the prompt (ADR-14).
*Test:* unit tests for the step model (order from the one list, resume, skip, done, a missing
target falls back to centred) and its events; screenshots of each spotlight step at desktop and
phone width, light and dark.
*Built (1 Dec 2026, todo #5):* `#/tour/<n>` is a view (`lib/nav.ts`); `lib/tour.ts` holds the step
model (resume, clamp) and `placeCard` (below → above → right → left of the target, else centred);
`designs/ascii/Tour.tsx` draws the spotlight and the card, the steps are a welcome card (the old
intro's *who's doing the thinking?*) plus the twelve concepts of `useConcepts()`, each with a
`target` selector and `pane` when it lives in the pane. A step closes the pane on a narrow window
(≤ 900 px, where it covers the chat) and centres itself when its element is covered. **Amended:**
`/intro` and the intro button open the **one-page intro** (for people who know arbor; it links to
the tour), and `/tour`, settings → *tour* or *take the tour* replay the tour (Leon, todo #5: "the
one-page view can still appear when an already familiar user opens the overview"). The tour now
also opens on a first visit in **live** mode (before: the intro opened only in the demo); `hydrate`
keeps it open while the user's chats load. `try →` pauses the tour (resumes at the next step on the
next visit) and logs `tour_step` with `how: 'try'`. Tests: `tour.test.ts`, the tour cases in
`nav.test.ts`, `app.test.ts`, `app.events.test.ts`; screenshots of every step at 1400×900 light and
dark and at 390×844. Open: the study note above (same tour in both A/B groups?), and the tour picks
up concept #13 when M12 adds it.

*3 Dec 2026, shorter tour (Leon):* every concept is now at most two short sentences about its core
use, the welcome card says one sentence, and the tour card no longer shows the principle (the `?`
sheet still does). Texts follow today's changes: the model-only judge, M3's named branches, the
squirrel's ideas and quiz (its step's *try →* opens a quiz) and the radial *quiz* wedge. The tour is
still the same in both prototypes, so no text mentions feedback while typing.

**U2 The squirrel gets useful** (Leon, 3 Dec 2026)
*Why:* the squirrel only mirrored the labels. It should help the student think: offer things to ask
or explore, and keep what they learnt awake with quick self-graded quizzes.
*Same in both A/B prototypes (ADR-9):* it is not part of the IV, and in B it never reacts to the draft.
- [x] Tasks `suggest` and `quiz` on all providers, both backend task `quiz` (a weak model on the
      backend branch `hci/squirrel-backend`); answers checked item by item, plain text.
- [x] Ideas after 20 s of quiet, once per chat state; a click fills the prompt, never sends.
- [x] Quiz card (space, 1–4 = again/hard/good/easy): by hand only (since 3 Dec, see below): radial ↓, *quiz me*, `/quiz [topic]`, `q` on a leaf, the forest, the tip.
- [x] Reviews change the forgetting model (`lib/retention.ts`); kept in the browser only, no chat
      message and no attempt.
- [x] Study honesty: `turn_sent.squirrel` (`unchanged` | `edited` | null), unchanged ones left out
      of the self-thinking curves and counted; events `suggest_shown/click`,
      `quiz_shown/answered/dismissed`.
- [x] Nothing by itself with nudges off, paused or the squirrel hidden; no polling, no calls on a
      hidden page.
*Changed 3 Dec 2026 (Leon):* the quiz no longer opens by itself after 90 s of quiet; it opens only
when the student asks (*quiz me*, radial ↓, `/quiz`, `q` on a leaf, the forest, the tip).
*Accept:* in `?demo=1`, 20 quiet seconds show ideas, a click fills the prompt and sends nothing;
no quiz appears without a click; a grade moves the leaf in the forest; with nudges off
neither happens.
*Test:* `idle.test.ts`, `recall.test.ts`, `squirrel.test.ts`, `squirrelText.test.ts`,
`ai/schemas/squirrel.test.ts` (fake timers, no network); screenshots at 1280×800 and 390×844.
*Built (3 Dec 2026, branch `hci/squirrel`):* as above; details in `frontend/README.md` → *The
squirrel*. **Changed behaviour:** `/quiz`, `q` on a leaf, the forest's *quiz* and the tip open the
card instead of sending *"Quiz me on …"* (that still works typed, and from *make it yours*, which
stays in the chat). Ideas are only made while the pane is open. **Open:** not run against a real
model (neither the weak backend model nor an own endpoint), so the prompts are untested in the
wild; the tour and `?` sheet texts do not mention any of it yet (the radial entry there still says
*study*); the backend branch must be deployed for the weak model (until then task `quiz` goes to
the analysis model).
*Study note:* an idea can raise the thinking score of whoever answers it; report how often ideas
were used per group.

### M12 Course materials and the instant overview (BE + FE, shaped in a brainstorm first) ⇢ M2, M2b, ADR-17; feeds M4 (seed), M5 (priors)
*Why (Leon, 24 Nov 2026):* the tutor has to assume what the lecture covered and how far the
student is. Let the student hand it the course instead: upload slides, an Anki deck or pasted
text; Arbor extracts the topics, grows them as the course's tree, and asks the student once, in
about 5 s per topic, how well each one sits. Anki decks come with their own answer to that.

**Step 1: brainstorm session (Leon + the implementing agent, about 1 h, before any code).**
Walk through ADR-17 and decide each point below; write the outcome into ADR-17 (ticked or amended)
and this checklist in the same PR. ★ = proposed default.
1. **Scope before the freeze (Dec 5).** ★ M12a (pasted text + PDF + check-in + course scope in the
   prompts + radial) only if M4 has landed by Nov 29; M12b (Anki, retrieval) after the study. Or:
   the whole milestone after the study; or M12a instead of an open M5 item.
2. **Read on the device vs. send the file to the model** (ADR-17). ★ on the device. What do we lose
   on formula-heavy slides, and is a "send this page as an image" fallback worth it?
3. **Extraction call:** ★ reuse the `tree` task (allowlisted, M4 needs it for *seed a subject*
   anyway) with a digest input, vs. a new `syllabus` task. Digest cap, topic/concept caps (★ 4–12
   topics, ≤ 6 concepts each), and what happens when a second upload overlaps the first (★ merge by
   slug, refs from both).
4. **Priors as their own record vs. as attempts** (ADR-17 ★ own record). How BKT treats attempts
   from before a newer prior.
5. **Check-in scale and flow:** ★ four levels + skip, topics first, concepts on demand; the time
   estimate (★ topics × 5 s, rounded up to 15 s); can it be redone later (★ yes, the newer prior
   wins); is it offered right after the upload (★) or only from the study hub.
6. **Skill level:** ★ one question after the upload, "where are you with this course?": *first
   contact* · *following the lecture* · *exam prep*, plus the ratings' mean. Is a free-text line
   ("I struggle with proofs") worth the extra prompt tokens?
7. **Radial menu:** all eight wedges are taken (ADR-13), positions never move. ★ The ↓ *study*
   wedge (dim until M5) becomes live now as the study hub `#/study`: your materials, the check-in,
   later M5's practice. Resting on it fans out a ring like *chats*: `add material` · `check in` ·
   the 3 latest materials. Alternatives: give ↙ *concepts* to the materials (the `?` sheet keeps
   `?` and `/concepts`), or no wedge and only commands. Amend ADR-13 with the result.
8. **Where the files go:** ★ the file stays on the device, D1 stores `Material` (outline and refs,
   no page text) and `ConceptPrior`; page text for retrieval in IndexedDB only. Retention, and the
   one-line notice that the digest goes to the model provider.
9. **Study (§7 Q11):** in both groups, identical, or off.

**Step 2: build** (the checklist the brainstorm confirms; split into `materials-backend` and
`materials-frontend` PRs as usual)

*BE*
- [ ] Migration `0004_materials.sql`: `materials` and `concept_priors`, user-scoped like the rest;
      `GET /state` returns them, `PUT /sync` accepts them (sync limits unchanged, the outline fits
      `MAX_FIELD_CHARS`). Applied to `hci-grp19` only on the account owner's go, then recorded.
- [ ] The extraction task (decision 3): allowlist, model `MODEL_ANALYZE`, `MAX_TOKENS_JSON`, budget
      accounting as for `analyze`; tests; `docs/api.md`; a row in `docs/testing.md`.

*FE*
- [ ] `lib/materials/` (pure, tested): `pdf.ts` (pdf.js → pages → digest), `anki.ts` (`.apkg` →
      decks, notes, cards with scheduling → digest and per-card recall), `text.ts` (pasted text →
      digest), `digest.ts` (caps, page refs). Parsers lazy-loaded; extraction runs in a worker so the
      UI never freezes on a 200-page script.
- [ ] `ai/schemas/syllabus.ts` + `ai/prompts/syllabus.ts`; `Provider.json` for `arbor` and `own`;
      scripted: a fixed outline from the fixture.
- [ ] `lib/priors.ts`: check-in rating → `pL`, Anki recall → `pL` (FSRS curve, SM-2 fallback,
      shrinkage); `ConceptPrior` in the domain model, the store and sync. BKT starts from it once
      `lib/bkt.ts` exists (M5); until then the leaf hover shows the prior.
- [ ] Graph merge of the outline (`lib/graph.ts`): seed leaves under the material's subject, slug
      dedup across materials, refs kept per concept.
- [ ] **Upload:** `/upload` (alias `/add`), the study hub, the radial ring, and dropping a file
      anywhere on the chat. Steps shown in place: reading → finding topics → done (`12 topics in
      Lecture 3`), with clear failures (scanned PDF with no text, Anki export without scheduling,
      too big).
- [ ] **Instant overview** `#/checkin/<materialId>` (ADR-13): estimate first ("12 topics · about
      1 min · start ↵"), then one topic per screen line, keys `1`–`4`, `space` skip, `←` back, `esc`
      leaves (rated so far is kept); at the end the course's tree with the ratings as fading, and
      "redo any time from the study hub". Lowercase copy, every action has a command (§8).
- [ ] **Course scope in the prompts:** `chat.ts` and `analyze.ts` get the block from ADR-17
      (pure functions, a test per variant); prompt caching on the scope block.
- [ ] Radial and nav per decision 7; the `?` sheet gets concept #13 (*your course*, try → `/upload`),
      which the U1 tour then picks up from the same list.
- [ ] Usage log: `material_add` (kind, pages/cards, ms, topics), `material_fail` (kind, reason),
      `checkin_start` (topics, estimate), `checkin_rate` (topic, rating, ms), `checkin_done` (ms vs.
      estimate, skipped), `checkin_leave`.
- [ ] M12b: Anki import end to end; retrieval passages from IndexedDB into the chat prompt.

*Accept:* a 40-page lecture PDF becomes a subject with 4–12 topics in under 30 s, with no PDF bytes
in any request (network tab); the check-in shows its estimate first and takes about 5 s per topic
with the keyboard alone; afterwards the tree shows the topics as hollow leaves faded by the
ratings; asking the tutor about a covered topic uses the lecture's terms, and asking about
something not in the material gets "this goes beyond your lecture"; a chat about a covered concept
grows the seeded leaf instead of a new one; ↓ on the radial reaches the study hub in one gesture.
M12b: an `.apkg` with scheduling gives priors that order the leaves like Anki's own recall.
*Test:* unit tests for the digest caps, the Anki recall formula (hand-computed cards, FSRS and
SM-2), rating → prior, outline merge (overlapping uploads, slug dedup), the check-in step model
(resume, back, skip, leave) and the prompt blocks; one fixture PDF and one small fixture `.apkg`
in `frontend/test/fixtures/`; screenshots of upload, check-in and the seeded tree at desktop and
phone width, light and dark; smoke test of `/sync` with materials and priors.
*Study note:* the check-in doubles as a prior-knowledge measure. If the study uses one fixed topic
(§7 Q4), the team uploads that lecture once, ships the outline with the build, and every
participant only does the check-in: a covariate for the A/B analysis at about one minute's cost.

### M14 Screenshots in the chat (BE + FE, after the study) ⇢ M3, M8, ADR-20
*Why (Leon, 8 Dec 2026, todo #23):* paste a screenshot from the clipboard into the prompt so the
tutor sees what the student sees. Costs and rules: ADR-20. Planned only; nothing is built yet.

*BE* (`images-backend`)
- [ ] `schemas.py`: `ImageInput { mediaType, data }`, `ChatMessage.images` (optional, ≤ 2, user
      role and task `chat` only, 422 otherwise); `PromptRequest.input_chars()` keeps counting text
      only; a new `image_bytes()` check (≤ 1.5 MB decoded each, ≤ 6 per request, 413
      `image_too_large`). New settings `MAX_IMAGES_PER_REQUEST`, `MAX_IMAGE_BYTES` in `config.py` +
      `wrangler.toml`.
- [ ] `llm.build_body`: a message with images becomes `content: [image blocks…, {type: text}]`;
      everything else stays a plain string (no change for today's requests).
- [ ] Tests: the body shape, every limit, image + non-chat task rejected, usage with an image is
      recorded like any other (fake upstream). One **live** check against Bedrock with a fixture
      1280×720 image before merging: `usage.input_tokens` minus the same call without the image
      must be ≈ 1 196 (spends ≈ 2 000 tokens; ask first). `docs/api.md`, a row in
      `docs/testing.md`, the §4 table.

*FE* (`images-frontend`)
- [ ] `lib/images.ts` (pure, tested): `estimateTokens(w, h)` (the formula and the high-res limits
      of ADR-20), `fitSize(w, h)` (≤ 1280 px and ≤ 1 300 tokens), `historyImages(messages)` (the
      2-turn expiry and the placeholder text). `lib/imageEncode.ts`: `createImageBitmap` →
      `OffscreenCanvas` (canvas fallback) → WebP/JPEG/PNG, smallest wins.
- [ ] Composer (`designs/ascii/Composer.tsx`): `onPaste` takes `image/*` items from
      `clipboardData.items` (text pastes stay as they are, still logged by `draftLog.paste`); drop
      a file on the prompt; `/attach` (alias `/screenshot`) opens a file picker; `/detach` and
      backspace on an empty prompt remove the last image. Chip in the score line: `▣ 1280×720 ·
      ~1.2k tok · ×`, hover shows a thumbnail. Lowercase copy; `/attach` in the modeline and `?`
      sheet.
- [ ] Message model: `attachments` metadata on `Message` (syncs through `meta_json`); pixels in an
      IndexedDB store keyed by message id; the transcript shows the thumbnail, or
      `[screenshot, on another device]`.
- [ ] Providers: `arbor` sends `images` per ADR-20 (5); `own` Anthropic and OpenAI-style send their
      formats; scripted ignores them. `analyze`/`tree`/`quiz`/score inputs get the text marker only.
- [ ] `StudyConfig.images` (default on; the study build sets it off); with it off, paste of an
      image does nothing and `/attach` says "screenshots are off in this study".
- [ ] Usage log (no pixels, ever): `image_attach` (source paste|drop|file, original w×h, sent w×h,
      bytes, tokens est.), `image_remove`, `image_fail` (reason: type, too big, decode).
- [ ] One-line notice the first time: "screenshots go to the model provider (aws bedrock, eu) and
      stay on this device".

*Accept:* copying a region with the OS screenshot tool and pressing ctrl/cmd+v in the prompt shows
the chip within 300 ms, with the prompt not moving (ADR-14); the tutor's answer refers to what is
in the image; a 2880×1800 paste is sent as ≤ 1280 px and the request is under 400 KB (network tab);
the image is in the requests of its turn and the next two, then replaced by the placeholder; no
image bytes reach `/sync` or `/events`; reloading on the same device keeps the thumbnail.
*Test:* unit tests for `estimateTokens` against the ADR-20 table, `fitSize`, the expiry window,
the paste handler (image vs. text clipboard), the provider bodies; backend tests as above;
screenshots of the chip and of a transcript with an image at desktop and phone width, light and
dark.
*Cost check after a week live:* `usage` per day before/after; if images push a typical chat over
+25 %, lower the long edge to 1024 px (≈ 850 tokens) or send images once.

### Stretch (post-study)
- **S2 Desktop shell (ADR-11):** Electron wrapper around the same build; providers in the main
  process over IPC; ChatGPT plan via `@siwc/local`; local model discovery; keys in the OS keychain.
- **S3 PWA and mobile:** manifest, install prompt, responsive ASCII layout under 600 px (pane
  becomes a bottom sheet).
- **S4 MCP server:** expose `get_concepts` / `log_attempt` so Claude or ChatGPT apps can feed
  the graph (self-reported, lower trust).
- **S5** Remove the classic design if nobody needs it.

**Squirrel model (3 Dec 2026):** task `quiz` of `/api/ai/complete` can go to a weak model on the fast
slot's API (`MODEL_SQUIRREL`, `none` = the analysis model), for the squirrel's questions and quizzes
(backend/docs/api.md). Open: a live check of `zai.glm-4.7` writing JSON before relying on it.

---

## 7. Open questions for the team (decide before the named milestone)

1. **M3 output format (M4 → M6):** what exactly does the optimization decide? Split thresholds,
   which branch becomes a new tree, or tree assignment of concepts? And does it ship as
   parameters for `HeuristicPlanner` or as a policy we implement as `OptimalPlanner`? Is the
   decision topic-based (needed for a clean `split-chats` vs `split-trees` IV, ADR-9)?
2. **A/B conditions (M6):** is "`split-chats` vs `split-trees`, same M3 trigger" OK with the TA?
   *24 Nov:* the TA does not require optimised vs. non-optimised; any key feature can be the IV
   (ADR-9 note). The question left is 10 (a): which one.
3. **ADR-12:** TS Worker for the app API, or keep the Python Worker? Decide in M0.
4. **Study topic and seed subject (M4/M6):** one fixed topic for everyone (recommended), so trees
   are comparable.
5. **Graph view (M5):** port `force-graph` into the ASCII design, or keep everything as trees and
   forest?
6. **Consent and data (M6):** transcripts land in D1. We need a consent line in the protocol,
   and should delete the study data after grading.
7. **Radial items (M2b):** are the 8 proposed wedges right? It's the same menu in both conditions
   (not part of the IV).
8. **Demo Day date:** decides whether M7 (BYOK) lands before or after it.
9. **Score visibility test (M6, ADR-9, proposed by Salomon 17 Nov):** (a) Does it run next to the
   organization test (`split-chats` vs `split-trees`, which carries the course's M3 requirement),
   as a second factor, as a second session, or instead of it? Twelve participants do not carry
   two factors at once. (b) Are veil and nudges off in both groups during this test, so that the
   only difference is the visible score? (c) One group per person, or both groups per person on
   two topics? Ask the TA with the study design (Dec 4/8).
10. **More test candidates (M6, ADR-9 third and fourth, proposed by Salomon 17 Nov):** (a) Which
    ONE comparison is the primary A/B of the course study: organization, score visibility, pane
    view (tree vs. outline) or one feedback variant (squirrel mad, red vs. purple)? The others run
    as blocks within a person, on the live site, or not at all. (b) May the feedback variants run
    on the live site with everyone who uses it (consent line, groups assigned by the server)?
    (c) Is a scolding squirrel acceptable to the team and the TA? It can make people feel judged.

11. **Course materials in the study (M12, ADR-17, proposed by Leon 24 Nov):** (a) Is M12a in the
    study build at all? If yes, it must be identical in both groups (ADR-9). (b) With one fixed
    topic (Q4): do we ship that lecture's outline with the build and use the check-in ratings as a
    prior-knowledge covariate? (c) May participants upload their own material, or is that Demo Day
    only?

12. **Screenshots in the study (M14, ADR-20, todo #23, 8 Dec):** (a) off in the study build (★,
    it lands after the freeze and would differ from what the pilot saw), or on in both groups?
    (b) Is 2 turns the right expiry, or send an image only once (cheapest) and let the tutor's
    answer carry it?

**Decided:** the study runs on live Claude through the backend relay (department credits);
ChatGPT sign-in is not viable for the hosted app, so BYOK covers "use your own model" (M7) and
ChatGPT plan usage moves to the desktop shell (S2).

---

## 8. Conventions for the implementing agent

- Read §2–§4 before touching code; they are binding. If a decision blocks you, stop and propose
  an edit to this file instead of working around it.
- New logic goes in pure, tested modules under `src/lib/` or `src/ai/`; components stay thin.
  The reducer stays pure; side effects live in `turn.ts`, `sync.ts` and `telemetry.ts`.
- Designs read **only** from the store and selectors. They never import `data/`, `engine.ts` or a provider.
- No secrets in the frontend except a user's own BYOK key (M7). The backend reads secrets from
  `request.scope["env"]`.
- Keep the ASCII design's vocabulary: lowercase UI copy, glyph language `●◑○`, keyboard-first,
  every new action reachable via `/command`, and listed in the modeline and the `?` sheet.
- Views change only through `navigate()` (ADR-13). A new view = a new `View` kind + hash route +
  (if top-level) a radial wedge, never another boolean in the store.
- `classic` must compile; don't add features to it.
- Update `frontend/README.md` / `backend/README.md` and this file's checkboxes in the same PR.
