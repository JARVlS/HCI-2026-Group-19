import { expect, it, vi } from 'vitest';
import { ArborProvider } from '../src/ai/arbor/provider';
import { api } from '../src/lib/api';
import { thinkingMode } from '../src/lib/modes';
import { createSession } from '../src/lib/session';
import type { Mode } from '../src/lib/types';
import { LINTER_SET, type LinterCase } from './linter-set';
import { confusion, ORDER, perClass, summary } from './metrics';

/**
 * How well does the model judge who is thinking? (ADR-6, ADR-15, milestone M9)
 *   npm run eval:linter                                                     # only describes the set
 *   VITE_API_URL=https://hci-backend.leon-grass.workers.dev npm run eval:linter   # the judge, against the labels
 * The judge is the fast model's 1–5 "own thinking" scale (src/ai/prompts/score.ts), label by
 * thinkingMode, each prompt after its `previous` tutor message if it has one. One score call per
 * case (~170 calls of ~450 tokens, from the group's budget). The labels in linter-set.ts are draft
 * labels until the team has rated them. Prints markdown; copy it into eval/results/ when it matters.
 */

const pct = (x: number) => `${Math.round(x * 100)}`;
const k2 = (x: number) => x.toFixed(2);

function table(name: string, gold: Mode[], pred: Mode[]) {
  const s = summary(confusion(gold, pred));
  return `| ${name} | ${s.n} | ${pct(s.accuracy)} % | ${k2(s.kappa)} | ${k2(s.weightedKappa)} | ${k2(s.macroF1)} |`;
}

function matrix(name: string, gold: Mode[], pred: Mode[]) {
  const m = confusion(gold, pred);
  const pc = perClass(m);
  return [
    `**${name}** (rows: label, columns: predicted)`,
    '',
    `| | ${ORDER.join(' | ')} | recall | precision |`,
    '|---|---|---|---|---|---|',
    ...ORDER.map((g, i) => `| ${g} | ${m[i].join(' | ')} | ${pct(pc[i].recall)} % | ${pct(pc[i].precision)} % |`),
    '',
  ].join('\n');
}

const mix = (cases: LinterCase[]) => ORDER.map((m) => `${cases.filter((c) => c.label === m).length} ${m}`).join(', ');

/** Every case rated by the fast model through `backend`; null for a failed call. */
async function judge(backend: string, cases: LinterCase[]) {
  vi.stubEnv('VITE_API_URL', backend);
  const real = globalThis.fetch;
  const tokens = { input: 0, output: 0 };
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const res = await real(url, init);
    if (url.endsWith('/api/ai/score') && res.ok) {
      const { usage } = (await res.clone().json()) as { usage: { inputTokens: number; outputTokens: number } };
      tokens.input += usage.inputTokens;
      tokens.output += usage.outputTokens;
    }
    return res;
  });
  const provider = new ArborProvider(createSession(async () => (await api<{ token: string }>('/api/session', {})).token, null));
  const p: (number | null)[] = [];
  const ms: number[] = [];
  let model = '';
  let firstError = '';
  for (const c of cases) {
    const t0 = performance.now();
    try {
      const r = await provider.score({ question: 'thinking', text: c.text, previous: c.previous ?? null }, new AbortController().signal);
      model = r.model ?? model;
      p.push(r.p);
    } catch (e) {
      firstError ||= e instanceof Error ? e.message : String(e);
      p.push(null);
    }
    ms.push(performance.now() - t0);
  }
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  const median = Math.round([...ms].sort((a, b) => a - b)[ms.length >> 1]);
  return { p, model, firstError, median, tokens };
}

it('linter eval', async () => {
  const cases: LinterCase[] = LINTER_SET;
  const inContext = cases.filter((c) => c.previous);
  const out = [`## Linter eval, ${new Date().toISOString().slice(0, 10)}`, ''];
  out.push(`${cases.length} prompts (${mix(cases)}), ${inContext.length} of them after a tutor message (${mix(inContext)}). Labels: Claude's draft (not yet rated by the team).`);

  // The model, only when a backend is named (it spends the budget).
  const backend = import.meta.env.VITE_API_URL as string | undefined;
  if (!backend) out.push('', 'The judge was not run: set VITE_API_URL to a backend with the fast model.');
  else {
    const r = await judge(backend, cases);
    const done = cases.map((c, i) => ({ c, p: r.p[i] })).filter((x): x is { c: LinterCase; p: number } => x.p !== null);
    out.push(
      `Fast model: \`${r.model}\` via ${backend}; ${cases.length - done.length} failed calls (left out); median ${r.median} ms per call; tokens ${r.tokens.input} in, ${r.tokens.output} out.`,
    );
    if (!done.length) out.push('', `Every call failed. First error: ${r.firstError}`);
    else {
      const gold = (xs: typeof done) => xs.map((x) => x.c.label);
      const pred = (xs: typeof done) => xs.map((x) => thinkingMode(x.p));
      const slice = (name: string, xs: typeof done) => (xs.length ? [table(name, gold(xs), pred(xs))] : []);
      out.push('', '| cases | n | accuracy | kappa | weighted kappa | macro F1 |', '|---|---|---|---|---|---|');
      out.push(...slice('all', done), ...slice('first message', done.filter((x) => !x.c.previous)), ...slice('after a tutor message', done.filter((x) => x.c.previous)), '');
      out.push('**By tag** (accuracy)', '', '| tag | n | accuracy |', '|---|---|---|');
      for (const t of [...new Set(done.flatMap((x) => x.c.tags ?? []))].sort()) {
        const xs = done.filter((x) => x.c.tags?.includes(t));
        out.push(`| ${t} | ${xs.length} | ${pct(xs.filter((x) => thinkingMode(x.p) === x.c.label).length / xs.length)} % |`);
      }
      out.push('', matrix('fast model', gold(done), pred(done)));
      // Every miss, so the team can check the labels too.
      out.push('**Misses**', '', '| label | model (percent) | tags | text |', '|---|---|---|---|');
      for (const { c, p } of done) {
        if (thinkingMode(p) === c.label) continue;
        out.push(`| ${c.label} | ${thinkingMode(p)} (${pct(p)}) | ${(c.tags ?? []).join(' ')} | ${c.text.replace(/\|/g, '\\|').replace(/\n/g, ' ⏎ ').slice(0, 90)} |`);
      }
    }
  }
  console.log(out.join('\n'));
  expect(inContext.length).toBeGreaterThan(20);
});
