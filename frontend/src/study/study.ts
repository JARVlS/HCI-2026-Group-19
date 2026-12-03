import type { KeyValue } from '../lib/sync';
import { DEFAULT_CONDITION, parseCondition, type ConditionId } from './conditions';

/**
 * Which participant this browser is, and which prototype they get: `?cond=a|b` (also `live`,
 * `nolive`) and `?pid=<participant id>`, saved so a reload keeps them. `?cond=off` forgets both.
 * A browser that never had either is as it was before the study: the live prototype, its storage
 * keys unchanged, nothing sent with the session. Pure; `current.ts` reads the page.
 */

export const STUDY_KEY = 'arbor.study.v1';

/** The backend's limit of `participantId` (backend/docs/api.md, `POST /api/session`). */
const MAX_PID = 64;

export interface Study {
  condition: ConditionId;
  participantId: string | null;
  /** A condition or participant was given, now or on an earlier load. */
  assigned: boolean;
}

export const NO_STUDY: Study = { condition: DEFAULT_CONDITION, participantId: null, assigned: false };

type Store = KeyValue;

const attempt = <T>(f: () => T): T | null => {
  try {
    return f();
  } catch {
    return null;
  }
};

const pid = (raw: unknown) => (typeof raw === 'string' && raw.trim() ? raw.trim().slice(0, MAX_PID) : null);

function saved(storage: Store | null): Study | null {
  const raw = attempt(() => JSON.parse(storage?.getItem(STUDY_KEY) ?? 'null') as { condition?: unknown; participantId?: unknown } | null);
  const condition = typeof raw?.condition === 'string' ? parseCondition(raw.condition) : null;
  return condition ? { condition, participantId: pid(raw!.participantId), assigned: true } : null;
}

/** The URL wins over what is saved, and is saved. A new participant without a condition gets the default. */
export function resolveStudy(params: URLSearchParams, storage: Store | null): Study {
  if (params.get('cond')?.toLowerCase() === 'off') {
    attempt(() => storage?.removeItem(STUDY_KEY));
    return NO_STUDY;
  }
  const before = saved(storage);
  const condition = parseCondition(params.get('cond'));
  const participant = pid(params.get('pid'));
  if (!condition && !participant) return before ?? NO_STUDY;
  const participantId = participant ?? before?.participantId ?? null;
  const study: Study = {
    condition: condition ?? (before && before.participantId === participantId ? before.condition : DEFAULT_CONDITION),
    participantId,
    assigned: true,
  };
  attempt(() => storage?.setItem(STUDY_KEY, JSON.stringify({ condition: study.condition, participantId })));
  return study;
}

/**
 * The app's storage as this participant sees it. With a study assigned every key gets a suffix per
 * participant and condition, so a session token (`arbor.session.v1`), unsaved changes, settings
 * and the seen-the-tour mark of one are never used for another. Without one: the keys as they are.
 */
export function scopedStorage<S extends Store>(storage: S, study: Study): Store {
  if (!study.assigned) return storage;
  const key = (k: string) => `${k}@${study.participantId ?? ''}:${study.condition}`;
  return {
    getItem: (k) => storage.getItem(key(k)),
    setItem: (k, v) => storage.setItem(key(k), v),
    removeItem: (k) => storage.removeItem(key(k)),
  };
}

/** The body of `POST /api/session`: who this is, for the study's data. Empty outside a study. */
export function sessionRequest(study: Study): { participantId?: string; condition?: ConditionId } {
  if (!study.assigned) return {};
  return { ...(study.participantId && { participantId: study.participantId }), condition: study.condition };
}
