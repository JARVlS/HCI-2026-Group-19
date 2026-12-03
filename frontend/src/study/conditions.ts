/**
 * The A/B study's two prototypes (IMPLEMENTATION_PLAN.md ADR-9, M6): real-time feedback on your own
 * thinking, or none. One build with a configuration, not a fork: a condition is data, and the code
 * asks it what to show. Everything not named here is the same in both, the post-send labels, the
 * tree, the scoring at send, predict → reveal and the guided tour included.
 */

/** As logged (`prototype` in every event) and sent to the backend (`condition` of the session). */
export type ConditionId = 'live' | 'nolive';

export interface Condition {
  id: ConditionId;
  /** The study's name for it. Never shown to a participant. */
  prototype: 'A' | 'B';
  /** For the team (logs page). */
  label: string;
  /**
   * While writing: the live score line, draft scoring calls, and what reacts to a draft's rating
   * (modeline badge, prompt colour, squirrel). False: none of it exists.
   */
  liveFeedback: boolean;
}

export const CONDITIONS: Record<ConditionId, Condition> = {
  live: { id: 'live', prototype: 'A', label: 'live feedback', liveFeedback: true },
  nolive: { id: 'nolive', prototype: 'B', label: 'no live feedback', liveFeedback: false },
};

/** Without a condition in the URL or saved: the app as it is. */
export const DEFAULT_CONDITION: ConditionId = 'live';

/** `a`, `b`, `live`, `nolive` (any case) → the condition; anything else is none. */
export function parseCondition(raw: string | null | undefined): ConditionId | null {
  const v = raw?.trim().toLowerCase();
  if (v === 'a' || v === 'live') return 'live';
  if (v === 'b' || v === 'nolive') return 'nolive';
  return null;
}

/** "A · live feedback", for the team; null for a value that is no condition. */
export function conditionBadge(raw: unknown): string | null {
  const id = typeof raw === 'string' ? parseCondition(raw) : null;
  return id && `${CONDITIONS[id].prototype} · ${CONDITIONS[id].label}`;
}
