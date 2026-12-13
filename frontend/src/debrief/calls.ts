import { api, ApiError, apiStream } from '../lib/api';
import { session } from '../lib/session';
import { childMessages, childSystem, GRADE_SCHEMA, GRADE_SYSTEM, gradeMessage, readGrade, type Grade, type Turn } from './prompts';
import type { Topic } from './topics';

/** The debrief's backend calls, all as this participant (`lib/session.ts`). */

const COMPLETE = '/api/ai/complete';

/** The child's next words (task `chat`, Sonnet), streamed: `onDelta` gets each piece. Resolves with the whole text. */
export function childReply(topic: Topic, turns: readonly Turn[], closing: boolean, onDelta: (text: string) => void, signal?: AbortSignal): Promise<string> {
  const body = { task: 'chat', system: childSystem(topic, closing), messages: childMessages(topic, turns), stream: true };
  return session.run(async (token) => {
    let text = '';
    for await (const ev of apiStream(COMPLETE, body, { token, signal })) {
      const data = (ev.data ?? {}) as { text?: string; code?: string; message?: string };
      if (ev.event === 'delta' && data.text) {
        text += data.text;
        onDelta(data.text);
      } else if (ev.event === 'done') return text;
      else if (ev.event === 'error') throw new ApiError(502, data.code ?? 'upstream_error', data.message ?? 'the model failed');
    }
    throw new ApiError(0, 'bad_stream', 'the answer stopped before it was complete');
  });
}

/** Sonnet's rating of one topic's answers (task `debrief`). */
export async function gradeTopic(topic: Topic, turns: readonly Turn[]): Promise<{ grade: Grade; model: string | null }> {
  const body = { task: 'debrief', system: GRADE_SYSTEM, messages: [{ role: 'user', content: gradeMessage(topic, turns) }], schema: GRADE_SCHEMA };
  const res = await session.run((token) => api<{ output: unknown; model?: string }>(COMPLETE, body, { token }));
  const grade = readGrade(res.output);
  if (!grade) throw new ApiError(502, 'invalid_model_output', 'the grade had no overall scores');
  return { grade, model: res.model ?? null };
}

/** Who this browser is to the backend: the participant id the study named, if any. */
export const whoAmI = () => session.run((token) => api<{ userId: string; participantId: string | null; condition: string | null; username: string | null }>('/api/me', undefined, { token }));

export const postEvents = (events: unknown[]) => session.run((token) => api('/api/events', { events }, { token }));

export const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
