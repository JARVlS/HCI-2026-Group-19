import { describe, expect, it } from 'vitest';
import type { Provider, TreeJudgeInput } from '../../ai/provider';
import { ScriptedProvider } from '../../ai/scripted/provider';
import { testStore } from '../../test/harness';
import { changedRows } from '../sync';
import type { Message } from '../domain';
import cases from './fixtures/m3cases.json';
import { isPlaced } from './node';
import { placeInTree, schedulePlacing, type PlacerDeps } from './placer';
import { scriptedJudge } from './scriptedJudge';
import type { TemplateName } from './template';

type Case = { prompts: { id: string; text: string; title: string }[]; arrival: string[]; revisits: [number, string][]; ip: { tree: Record<string, string>; action: string }[] };
const CASES = cases as unknown as Record<string, Case>;

const quick = () => new ScriptedProvider({ think: [0, 0], tick: 0, tokensPerTick: 99 });

/** A store on an empty demo chat, and a way to put a user message in it and place it. */
function world(provider: Provider = quick(), template?: TemplateName) {
  const s = testStore({ empty: true, provider });
  const deps: PlacerDeps = { ...s.deps, retryDelayMs: 0, template };
  const conv = s.state.session.activeConversationId;
  let k = 0;
  const add = (text: string, id = `m${++k}`) => {
    const msg: Message = { id, role: 'user', text, conceptIds: [], conversationId: conv, createdAt: new Date(Date.UTC(2026, 11, 3, 10, k)).toISOString() };
    s.deps.dispatch({ type: 'user', msg });
    return placeInTree(deps, msg);
  };
  const nodes = () => s.messages().filter((m) => m.role === 'user');
  const tree = () => Object.fromEntries(s.messages().filter(isPlaced).map((m) => [m.id, m.tree.slot]));
  return { s, deps, conv, add, nodes, tree };
}

/** Replay an M3 case through the store: same trees, step by step, as the solver tests. */
async function replay(name: string, template: TemplateName) {
  const c = CASES[name];
  const w = world(quick(), template);
  const text = Object.fromEntries(c.prompts.map((p) => [p.id, p.text]));
  let minute = 0;
  for (const [i, id] of c.arrival.entries()) {
    for (const [step, p] of c.revisits) {
      if (step !== i + 1) continue;
      w.s.deps.dispatch({ type: 'treeRevisit', messageId: p, at: new Date(Date.UTC(2026, 11, 3, 12, ++minute)).toISOString() });
    }
    await w.add(text[id], id);
    expect(w.tree(), `step ${i + 1}`).toEqual(c.ip[i].tree);
  }
  return w;
}

describe('placing prompts in the store', () => {
  it('the 25-prompt M3 case replays step by step through the scripted judge, with revisits counted', async () => {
    const w = await replay('impl25', 'implementation');
    const byId = new Map(w.nodes().map((m) => [m.id, m]));
    expect(byId.get('p06')!.tree).toMatchObject({ revisits: 4, title: 'Chain rule: 2-layer example' });
    // Titles are M3's; every node has a proper name.
    expect(byId.get('p05')!.tree!.title).toBe('Backpropagation');
    // The restructure at step 5 said what it did.
    const toasts = w.s.actions.flatMap((a) => (a.type === 'toast' ? [a.text] : []));
    expect(toasts[0]).toBe('moved “chain rule in backprop” under “backpropagation”');
    expect(toasts).toHaveLength(3);
  });

  it('the fold variant (2/4/3, 3 visible) replays the 10-prompt case', async () => {
    const w = await replay('fold10', 'fold');
    expect(w.nodes().every((m) => m.tree?.template === 'fold')).toBe(true);
    const toasts = w.s.actions.flatMap((a) => (a.type === 'toast' ? [a.text] : []));
    expect(toasts).toEqual(['moved “backpropagation” under “deep learning”', 'reordered “overfitting” and “activation functions”']);
  });

  it('a restructure changes the older message, so live mode saves it again (and only the moved ones)', async () => {
    const w = world();
    await w.add('How does the chain rule apply in backprop?', 'p01');
    await w.add('Why do my gradients vanish in a deep network with sigmoid activations?', 'p07');
    const domain = w.s.state.domain;
    await w.add('What is backpropagation and why do we need it to train a neural network?', 'p05');
    // p07 hung under p01 (a sibling-level fit beats a root of its own); p05 takes S1 and adopts
    // both. p07 keeps its slot S1.1 (no move, so not saved again); p01 moves to S1.2.
    expect(w.tree()).toEqual({ p05: 'S1', p07: 'S1.1', p01: 'S1.2' });
    const rows = changedRows(domain, w.s.state.domain, '2026-12-03T12:00:00.000Z').filter((r) => r.kind === 'messages');
    expect(rows.map((r) => r.data.id).sort()).toEqual(['p01', 'p05']);
    const p01 = rows.find((r) => r.data.id === 'p01')!.data as Message;
    expect(p01.tree).toMatchObject({ slot: 'S1.2', title: 'Chain rule in backprop' });
    // Well below the backend's 20 000 characters for a message's extra fields.
    expect(JSON.stringify(rows.find((r) => r.data.id === 'p05')!.data).length).toBeLessThan(2000);
  });

  it('a second prompt sent before the first one is judged is placed second', async () => {
    const gates: (() => void)[] = [];
    const inner = quick();
    const slow: Provider = {
      ...inner,
      kind: inner.kind,
      label: inner.label,
      chat: inner.chat.bind(inner),
      json: async (task, input, signal) => {
        if (task === 'tree' && (input as TreeJudgeInput).prompt.id === 'a') await new Promise<void>((r) => gates.push(r));
        return inner.json(task, input, signal);
      },
    };
    const w = world(slow);
    const first = w.add('How does the chain rule apply in backprop?', 'a');
    const second = w.add('What is backpropagation and why do we need it to train a neural network?', 'b');
    await new Promise((r) => setTimeout(r, 5));
    // b waits for a: nothing is placed yet.
    expect(w.nodes().map((m) => m.tree?.status)).toEqual(['placing', 'placing']);
    gates.forEach((g) => g());
    await Promise.all([first, second]);
    // a was placed first (as a root), then b adopted it: the M3 restructure, not two separate roots.
    expect(w.tree()).toEqual({ b: 'S1', a: 'S1.1' });
    const placedOrder = w.s.actions.flatMap((x) => (x.type === 'treePlaced' ? [x.messageId] : []));
    expect(placedOrder).toEqual(['a', 'b']);
  });

  it('a failed judge marks the prompt; the next prompt waits and the failed one is tried again first', async () => {
    let fail = true;
    const calls: string[] = [];
    const inner = quick();
    const flaky: Provider = {
      ...inner,
      kind: inner.kind,
      label: inner.label,
      chat: inner.chat.bind(inner),
      json: async (task, input, signal) => {
        if (task === 'tree') {
          calls.push((input as TreeJudgeInput).prompt.id);
          if (fail) throw new Error('judge down');
        }
        return inner.json(task, input, signal);
      },
    };
    const w = world(flaky);
    await w.add('What is backpropagation and why do we need it to train a neural network?', 'x');
    expect(w.nodes()[0].tree).toMatchObject({ status: 'failed', tries: 2 });
    expect(w.tree()).toEqual({}); // never a placement without a judgement
    fail = false;
    await w.add('How does the chain rule apply in backprop?', 'y');
    expect(calls).toEqual(['x', 'x', 'x', 'y']);
    expect(w.tree()).toEqual({ x: 'S1', y: 'S1.1' });
    // The retry button does the same without a new prompt.
    fail = true;
    await w.add('How do I check my backprop implementation with gradient checking?', 'z');
    expect(w.nodes()[2].tree!.status).toBe('failed');
    fail = false;
    await schedulePlacing(w.deps, w.conv);
    expect(w.nodes()[2].tree!.status).toBe('placed');
  });

  it('small talk is not a node; its neighbours are placed as usual', async () => {
    const w = world();
    await w.add('What is backpropagation and why do we need it to train a neural network?', 'p');
    await w.add('thanks!', 't');
    await w.add('How does the chain rule apply in backprop?', 'q');
    expect(w.nodes().map((m) => m.tree?.status)).toEqual(['placed', 'skip', 'placed']);
    expect(w.tree()).toEqual({ p: 'S1', q: 'S1.1' });
  });

  it('a full template is visible: the prompt is kept as "full", never placed later', async () => {
    // Fold: 2 roots. Three unrelated broad questions: the third has no slot (no child fit ≥ 2).
    const w = world(quick(), 'fold');
    await w.add('What caused the French Revolution?', 'a');
    await w.add('What is backpropagation and why do we need it to train a neural network?', 'b');
    await w.add('What is photosynthesis?', 'c');
    expect(w.nodes().map((m) => m.tree?.status)).toEqual(['placed', 'placed', 'full']);
    expect(w.nodes()[2].tree!.title).toBe('Photosynthesis');
  });

  it('every node gets a specific title, also for a bare follow-up', async () => {
    const w = world();
    await w.add('Does weight decay slow down convergence?', 'a');
    await w.add('why?', 'b');
    const titles = w.nodes().map((m) => m.tree?.title);
    expect(titles[0]).toBe('Weight decay slow convergence');
    // Nothing to go on but the node it follows (no tutor reply in this test).
    expect(titles[1]).toBe('Why: weight decay slow convergence');
    expect(w.tree()).toEqual({ a: 'S1', b: 'S1.1' });
  });
});

describe('the demo chat', () => {
  it('starts with its seed prompts in one M3 tree, and the tab prompts grow it as designed', async () => {
    const s = testStore();
    const tree = () => Object.fromEntries(s.messages().filter(isPlaced).map((m) => [m.tree.title, m.tree.slot]));
    expect(tree()).toEqual({ 'Neural networks': 'S1', 'Activation functions': 'S1.1', 'Gradient descent': 'S1.2' });
    for (const text of ['Write me a summary of backpropagation for my exam', 'Quiz me on the loss function', 'I think overfitting is when the model memorizes the training data instead of learning the pattern', 'Give me a hint: how does the learning rate affect training?', 'What is dropout?']) {
      await s.send(text);
      await new Promise((r) => setTimeout(r, 0));
    }
    await schedulePlacing(s.deps, s.state.session.activeConversationId);
    expect(tree()).toEqual({
      'Neural networks': 'S1',
      'Activation functions': 'S1.1',
      'Gradient descent': 'S1.2',
      'Backpropagation summary': 'S1.3',
      'Loss function': 'S1.2.1',
      'Learning rate': 'S1.2.2',
      Overfitting: 'S2',
      Dropout: 'S2.1',
    });
  });
});

describe('scripted judge', () => {
  it('small talk is not a node', () => {
    expect(scriptedJudge({ conversationId: 'c', prompt: { id: 'x', text: 'ok thanks' }, before: null, nodes: [] }).node).toBe(false);
  });
});
