import { api, ApiError, apiStream } from '../../lib/api';
import { session as browserSession, type Session } from '../../lib/session';
import { ANALYZE_SYSTEM, analyzeMessage } from '../prompts/analyze';
import { chatMessages, chatSystem } from '../prompts/chat';
import { scaleScore, scorePrompt } from '../prompts/score';
import { QUIZ_SYSTEM, quizMessage, SUGGEST_SYSTEM, suggestMessage } from '../prompts/squirrel';
import { treeCall } from '../prompts/tree';
import type { AnalyzeInput, ChatRequest, ChatResult, JsonTask, JsonTasks, Provider, QuizInput, ScoreInput, ScoreResult, SuggestInput, TreeJudgeInput } from '../provider';
import { ProviderError } from '../provider';
import { QUIZ_SCHEMA, SUGGEST_SCHEMA, toQuizCard, toSuggestions } from '../schemas/squirrel';
import { TURN_ANALYSIS_SCHEMA, toTurnAnalysis } from '../schemas/turnAnalysis';

/**
 * Claude through the group's backend relay (IMPLEMENTATION_PLAN.md ADR-3/ADR-4, backend/docs/api.md):
 * the frontend renders prompts and schemas, the backend picks the model, caps tokens and keeps the
 * budgets. Chat streams over SSE; the analysis is one structured call. Scores come from a fast
 * non-Claude model behind `/api/ai/score`, because Claude's API returns no token probabilities.
 */

const COMPLETE = '/api/ai/complete';
const SCORE = '/api/ai/score';

interface Done {
  model: string;
  truncated: boolean;
}

/** Any failure → a ProviderError the UI can explain. The budget errors keep the backend's message (it says which budget). */
export function toProviderError(e: unknown, signal?: AbortSignal): ProviderError {
  if (e instanceof ProviderError) return e;
  if (signal?.aborted || (e instanceof DOMException && e.name === 'AbortError')) return new ProviderError('stopped', 'aborted');
  if (!(e instanceof ApiError)) return new ProviderError(e instanceof Error ? e.message : String(e), 'unknown');
  if (e.status === 429) return new ProviderError(e.message, 'budget_exceeded');
  if (e.code === 'network') return new ProviderError(e.message, 'network');
  if (e.code === 'invalid_model_output' || e.code === 'output_truncated') return new ProviderError(e.message, 'invalid_output');
  if (e.status >= 500 || e.code.startsWith('upstream') || e.code === 'bad_stream') return new ProviderError(e.message, 'upstream');
  return new ProviderError(e.message, 'unknown');
}

/** One structured task as every LLM provider asks it: prompt, schema, and how the answer is read. */
export interface TaskCall<T> {
  /** The backend's task name. */
  backendTask: 'analyze' | 'tree' | 'quiz';
  /** A short name for the schema (the OpenAI format requires one). */
  name: string;
  system: string;
  user: string;
  schema: object;
  read(raw: unknown, model?: string): T;
}

export function jsonCall<K extends JsonTask>(task: K, input: JsonTasks[K]['input']): TaskCall<JsonTasks[K]['output']> {
  const call = <T,>(c: TaskCall<T>) => c as unknown as TaskCall<JsonTasks[K]['output']>;
  switch (task as JsonTask) {
    case 'analyze': {
      const i = input as AnalyzeInput;
      return call({
        backendTask: 'analyze',
        name: 'turn_analysis',
        system: ANALYZE_SYSTEM,
        user: analyzeMessage(i),
        schema: TURN_ANALYSIS_SCHEMA,
        read: (raw) => toTurnAnalysis(raw, { hasSubject: Boolean(i.subjectId) }),
      });
    }
    // The tree judge (ADR-18): routed by the backend to the analysis model.
    case 'tree': {
      const t = treeCall(input as TreeJudgeInput);
      return call({ backendTask: 'tree', name: 'tree_judgement', system: t.system, user: t.user, schema: t.schema, read: (raw) => t.read(raw) });
    }
    case 'suggest':
      return call({ backendTask: 'quiz', name: 'squirrel_ideas', system: SUGGEST_SYSTEM, user: suggestMessage(input as SuggestInput), schema: SUGGEST_SCHEMA, read: toSuggestions });
    case 'quiz':
      return call({ backendTask: 'quiz', name: 'recall_question', system: QUIZ_SYSTEM, user: quizMessage(input as QuizInput), schema: QUIZ_SCHEMA, read: toQuizCard });
    default:
      throw new ProviderError(`There is no task ${task}.`, 'unknown');
  }
}

/** Generic prompts for `tab`: one delegating, one exploring, one of your own. The scripted ones only fit its script. */
export const LIVE_PROMPTS = [
  'Write me a short summary of how vaccines train the immune system',
  'Why do some vaccines need a booster shot?',
  'I think a vaccine shows the body a harmless copy of the germ, so it reacts faster the next time',
];

export class ArborProvider implements Provider {
  readonly kind = 'arbor' as const;
  readonly label = 'Claude via the Arbor backend';
  readonly demoPrompts = LIVE_PROMPTS;

  constructor(private readonly session: Session = browserSession) {}

  async chat(req: ChatRequest, onDelta: (text: string) => void, signal: AbortSignal): Promise<ChatResult> {
    const body = { task: 'chat', stream: true, system: chatSystem(req), messages: chatMessages(req) };
    let text = '';
    try {
      const done = await this.session.run(async (token) => {
        for await (const { event, data } of apiStream(COMPLETE, body, { token, signal })) {
          const d = data as Record<string, unknown>;
          if (event === 'delta' && typeof d.text === 'string') {
            text += d.text;
            onDelta(d.text);
          } else if (event === 'done') return d as unknown as Done;
          else if (event === 'error') throw new ApiError(200, String(d.code ?? 'upstream_error'), String(d.message ?? 'The reply failed.'));
        }
        // The backend always ends with done or error; without one, the connection broke.
        throw new ApiError(0, 'network', 'The reply broke off before it was complete.');
      });
      // A quiz needs a concept to grade against; the live tutor only asks one in plain chat (see canQuiz).
      return { text, model: done.model, pendingQuiz: null };
    } catch (e) {
      throw toProviderError(e, signal);
    }
  }

  async json<K extends JsonTask>(task: K, input: JsonTasks[K]['input'], signal: AbortSignal): Promise<JsonTasks[K]['output']> {
    const { backendTask, system, user, schema, read } = jsonCall(task, input);
    const body = { task: backendTask, system, messages: [{ role: 'user', content: user }], schema };
    let answer: { output: unknown; model?: unknown };
    try {
      answer = await this.session.run((token) => api<typeof answer>(COMPLETE, body, { token, signal }));
    } catch (e) {
      throw toProviderError(e, signal);
    }
    return read(answer.output, typeof answer.model === 'string' ? answer.model : undefined);
  }

  async score(input: ScoreInput, signal: AbortSignal): Promise<ScoreResult> {
    const { system, messages, scale } = scorePrompt(input);
    const body = { system, messages, options: Object.keys(scale) };
    let answer: { probabilities?: Record<string, unknown>; model?: unknown };
    try {
      answer = await this.session.run((token) => api<typeof answer>(SCORE, body, { token, signal }));
    } catch (e) {
      throw toProviderError(e, signal);
    }
    const probabilities = answer.probabilities ?? {};
    const p = scaleScore(probabilities, scale);
    if (p === null) throw new ProviderError('The score answer lacks a probability for an option of the scale.', 'invalid_output');
    // scaleScore checked that every option has a number in 0..1.
    const distribution = Object.fromEntries(Object.keys(scale).map((o) => [o, probabilities[o] as number]));
    return { p, ...(typeof answer.model === 'string' && { model: answer.model }), distribution };
  }

  /**
   * Quizzes on a leaf need a `quiz` task that asks about that concept and keeps it pending, so the
   * answer is graded (M4/M5). Until then the live tutor does not offer them; `/quiz` still works as
   * a plain chat message.
   */
  canQuiz() {
    return false;
  }
}
