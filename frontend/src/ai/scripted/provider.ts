import { DEMO_MODEL, demoRating } from '../../data/demoRatings';
import { demoQuizCard, demoSuggestions } from '../../data/demoSquirrel';
import { CONCEPT_BY_ID, LIVE_TREE } from '../../data/scenario';
import { scriptedJudge } from '../../lib/m3/scriptedJudge';
import { MODE_SCORE, thinkingMode } from '../../lib/modes';
import type { AnalyzeInput, ChatRequest, ChatResult, JsonTask, JsonTasks, Provider, QuizInput, ScoreInput, ScoreResult, SuggestInput, TreeJudgeInput, TurnContext } from '../provider';
import { ProviderError, sleep } from '../provider';
import type { TurnAnalysis } from '../schemas/turnAnalysis';
import { gradeQuizAnswer, looksLikeQuizAnswer, respond } from './engine';

export interface ScriptedTiming {
  /** Pause before the reply starts, in ms: [min, max). */
  think: [number, number];
  /** Pause between streamed chunks, in ms. */
  tick: number;
  /** Tokens per chunk, where words and runs of whitespace each count as one. */
  tokensPerTick: number;
}

const DEMO_TIMING: ScriptedTiming = { think: [650, 1050], tick: 28, tokensPerTick: 4 };

/**
 * The "Wizard of Oz" assistant behind the Provider seam: scripted replies (`engine.ts`), fixture
 * ratings of its own demo prompts (`data/demoRatings.ts`, demo data, not a judge), and fake
 * streaming. Offline, deterministic apart from the think pause, and the default until the backend
 * relay lands (M3). Also the fallback for demos (`?demo=1`, M2) and the fake provider in tests
 * (timing 0).
 */
export class ScriptedProvider implements Provider {
  readonly kind = 'scripted' as const;
  readonly label = 'scripted demo';

  constructor(private readonly timing: ScriptedTiming = DEMO_TIMING) {}

  private reply(text: string, ctx: TurnContext) {
    const pendingQuiz = ctx.pendingQuiz && looksLikeQuizAnswer(text, ctx.pendingQuiz) ? ctx.pendingQuiz : null;
    return { pendingQuiz, result: respond({ text, mode: ctx.mode, pendingQuiz, known: ctx.known.map(({ id, score }) => ({ id, score })) }) };
  }

  async chat(req: ChatRequest, onDelta: (text: string) => void, signal: AbortSignal): Promise<ChatResult> {
    const text = req.messages.at(-1)?.text ?? '';
    const { result } = this.reply(text, req.context);
    const [lo, hi] = this.timing.think;
    await sleep(lo + Math.random() * (hi - lo), signal);
    const tokens = result.reply.split(/(\s+)/);
    for (let i = 0; i < tokens.length; ) {
      const j = Math.min(tokens.length, i + this.timing.tokensPerTick);
      onDelta(tokens.slice(i, j).join(''));
      i = j;
      if (i < tokens.length) await sleep(this.timing.tick, signal);
    }
    return { text: result.reply, pendingQuiz: result.pendingQuiz, reflectOn: result.reflectOn, model: 'script' };
  }

  async json<K extends JsonTask>(task: K, input: JsonTasks[K]['input'], signal: AbortSignal): Promise<JsonTasks[K]['output']> {
    if (signal.aborted) throw new DOMException('aborted', 'AbortError');
    type Out = JsonTasks[K]['output'];
    // The tree judge: oracle scores for the demo's and M3's scripted prompts, word overlap otherwise (ADR-18).
    if (task === 'tree') return scriptedJudge(input as TreeJudgeInput) as Out;
    // The squirrel's ideas and questions are fixtures too (`data/demoSquirrel.ts`), labelled as such.
    if (task === 'suggest') return demoSuggestions((input as SuggestInput).recent) as Out;
    if (task === 'quiz') {
      const q = input as QuizInput;
      return demoQuizCard(q.leafId, q.label, q.topic) as Out;
    }
    if (task !== 'analyze') throw new Error(`scripted provider: no task ${task}`);
    return this.analyze(input as AnalyzeInput) as Out;
  }

  /** The fixture's rating, applied to every concept the scripted reply touched. Not rated: no label and no leaf. */
  private analyze(input: AnalyzeInput): TurnAnalysis {
    const rating = demoRating(input.text);
    if (!rating) return { concepts: [] };
    const mode = thinkingMode(rating.p);
    const { pendingQuiz, result } = this.reply(input.text, { ...input.context, mode });
    const correctness = pendingQuiz ? gradeQuizAnswer(input.text, pendingQuiz) : null;
    const evidence = rating.quote ? [{ quote: rating.quote, mode, reason: rating.reason }] : [];
    return {
      message: { mode, confidence: 1, reasons: [rating.reason], evidence },
      concepts: result.concepts.map((c) => ({
        ref: CONCEPT_BY_ID[c.id]
          ? { existingId: c.id }
          : { newNode: { label: c.label, kind: 'concept' as const, parent: { existingId: LIVE_TREE.id }, description: '' } },
        mode,
        independence: MODE_SCORE[mode],
        correctness,
        confidence: 1,
        reason: rating.reason,
      })),
    };
  }

  /**
   * DEMO DATA, not a judge: the fixture's rating of one of the demo's own prompts, and a revealed
   * guess counts as thinking together. Everything else is "not rated in demo" (`unrated`).
   */
  async score(input: ScoreInput, signal: AbortSignal): Promise<ScoreResult> {
    if (signal.aborted) throw new ProviderError('stopped', 'aborted');
    if (input.question === 'guess' && input.guess.trim()) return { p: MODE_SCORE.together, model: DEMO_MODEL };
    const rating = input.question === 'thinking' ? demoRating(input.text) : null;
    if (rating) return { p: rating.p, model: DEMO_MODEL };
    throw new ProviderError('not rated in demo', 'unrated');
  }

  canQuiz(conceptId: string) {
    return Boolean(CONCEPT_BY_ID[conceptId]);
  }

  isQuizAnswer(text: string, quizConceptId: string) {
    return looksLikeQuizAnswer(text, quizConceptId);
  }
}
