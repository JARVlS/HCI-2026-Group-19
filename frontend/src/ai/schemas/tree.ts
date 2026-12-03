import type { Id } from '../../lib/domain';
import { ProviderError } from '../provider';

/**
 * The tree judge's answer (ADR-18; M3's LLM judge, M3 docs/PLAN.md l.394-406): for one new student
 * prompt, a title and 1..5 fit scores against every prompt already in the chat's tree. "The judge
 * only scores; the placement decides" (`lib/m3/place.ts`). Scores are written once, never revised.
 */
export interface TreeJudgement {
  /** false: pure small talk with no study content ("thanks", "ok"): not a node of the tree. */
  node: boolean;
  /** Proposed title; `lib/m3/names.ts` validates it. */
  title: string;
  /** 1..5: fit of the new prompt as the root of a tree of its own. */
  rootFit: number;
  /** Existing prompt id → 1..5: fit of the new prompt as a child of that prompt. */
  asChildOf: Record<Id, number>;
  /** Existing prompt id → 1..5: fit of that prompt as a child of the new prompt. */
  asParentOf: Record<Id, number>;
}

/* ───────────── Wire format for LLM providers ───────────── */

/**
 * Structured outputs take flat, closed objects with every property required and no number
 * ranges, so the 1..5 scale is checked here (`toTreeJudgement`). Existing prompts are named by
 * short aliases (n1, n2, …) in the prompt; `ai/prompts/tree.ts` maps them back to message ids.
 */
const int = { type: 'integer' };
const closed = (properties: Record<string, object>) => ({ type: 'object', additionalProperties: false, required: Object.keys(properties), properties });
const fits = { type: 'array', items: closed({ id: { type: 'string' }, fit: int }) };

export const TREE_SCHEMA = closed({
  node: { type: 'boolean' },
  title: { type: 'string' },
  rootFit: int,
  asChildOf: fits,
  asParentOf: fits,
});

const fail = (what: string): never => {
  throw new ProviderError(`The tree judgement did not fit its schema: ${what}.`, 'invalid_output');
};
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** A score on the 1..5 scale: a number, rounded and clamped (a model may answer 4.0 or 6). */
const score = (v: unknown, at: string) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(5, Math.max(1, Math.round(v))) : fail(`${at} is not a number`));

/**
 * The wire answer → `TreeJudgement`, with aliases mapped to ids. Unknown aliases are dropped; an
 * existing prompt the answer leaves out keeps no score, which the placement reads as 1 (unrelated).
 */
export function toTreeJudgement(raw: unknown, alias: Map<string, Id>): TreeJudgement {
  if (!isObject(raw)) return fail('the answer is not an object');
  if (typeof raw.node !== 'boolean') fail('node is not true or false');
  if (typeof raw.title !== 'string') fail('title is not text');
  const list = (v: unknown, at: string) => {
    if (!Array.isArray(v)) return fail(`${at} is not a list`);
    const out: Record<Id, number> = {};
    v.forEach((e, i) => {
      if (!isObject(e) || typeof e.id !== 'string') return fail(`${at}[${i}] has no id`);
      const id = alias.get(e.id.trim());
      if (id) out[id] = score(e.fit, `${at}[${i}].fit`);
    });
    return out;
  };
  return {
    node: raw.node as boolean,
    title: (raw.title as string).trim(),
    rootFit: score(raw.rootFit, 'rootFit'),
    asChildOf: list(raw.asChildOf, 'asChildOf'),
    asParentOf: list(raw.asParentOf, 'asParentOf'),
  };
}
