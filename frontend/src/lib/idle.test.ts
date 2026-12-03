import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IdleTrigger, mayInterrupt, NUDGE_IDLE_MS, proactive, type Surroundings } from './idle';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const wait = (ms: number) => vi.advanceTimersByTime(ms);

function trigger() {
  const hooks = { nudge: vi.fn() };
  const t = new IdleTrigger(hooks, () => Date.now());
  t.setVisible(true);
  return { t, ...hooks };
}

describe('the idle trigger', () => {
  it('ideas after 20 quiet seconds, once, and never again without input (no quiz of its own)', () => {
    const { nudge } = trigger();
    wait(NUDGE_IDLE_MS - 1);
    expect(nudge).not.toHaveBeenCalled();
    wait(1);
    expect(nudge).toHaveBeenCalledTimes(1);
    wait(60 * 60_000);
    expect(nudge).toHaveBeenCalledTimes(1);
    // Nothing left to wait for: no timer is running (no polling).
    expect(vi.getTimerCount()).toBe(0);
  });

  it('every input starts the quiet time again', () => {
    const { t, nudge } = trigger();
    for (let i = 0; i < 20; i++) {
      wait(NUDGE_IDLE_MS - 1000);
      t.input();
    }
    expect(nudge).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(1);
    wait(NUDGE_IDLE_MS);
    expect(nudge).toHaveBeenCalledTimes(1);
    t.input();
    wait(NUDGE_IDLE_MS);
    expect(nudge).toHaveBeenCalledTimes(2);
  });

  it('restart (a reply finished, an overlay closed) waits again', () => {
    const { t, nudge } = trigger();
    wait(NUDGE_IDLE_MS);
    t.restart();
    wait(NUDGE_IDLE_MS);
    expect(nudge).toHaveBeenCalledTimes(2);
  });

  it('a hidden page: no timer and no calls; coming back starts afresh', () => {
    const { t, nudge } = trigger();
    wait(NUDGE_IDLE_MS - 1000);
    t.setVisible(false);
    expect(vi.getTimerCount()).toBe(0);
    t.input();
    t.restart();
    wait(10 * NUDGE_IDLE_MS);
    expect(nudge).not.toHaveBeenCalled();
    t.setVisible(true);
    wait(NUDGE_IDLE_MS - 1);
    expect(nudge).not.toHaveBeenCalled();
    wait(1);
    expect(nudge).toHaveBeenCalledTimes(1);
  });

  it('stop leaves nothing running', () => {
    const { t, nudge } = trigger();
    t.stop();
    wait(NUDGE_IDLE_MS);
    expect(nudge).not.toHaveBeenCalled();
  });
});

describe('may the squirrel speak up', () => {
  const calm: Surroundings = {
    visible: true,
    settings: { enabled: true, nudge: 'active', mascot: true },
    busy: false,
    view: 'chat',
    overlay: false,
    veiled: false,
    pendingQuiz: false,
    quizOpen: false,
  };

  it('only with nudges on, arbor on and the squirrel shown', () => {
    expect(proactive(calm.settings)).toBe(true);
    expect(proactive({ ...calm.settings, nudge: 'gentle' })).toBe(true);
    for (const off of [{ nudge: 'off' as const }, { enabled: false }, { mascot: false }]) expect(proactive({ ...calm.settings, ...off })).toBe(false);
  });

  it('never over anything else', () => {
    expect(mayInterrupt(calm)).toBe(true);
    const noisy: Partial<Surroundings>[] = [
      { visible: false },
      { busy: true },
      { view: 'forest' },
      { view: 'tour' },
      { view: 'settings' },
      { overlay: true },
      { veiled: true },
      { pendingQuiz: true },
      { quizOpen: true },
      { settings: { ...calm.settings, nudge: 'off' } },
    ];
    for (const n of noisy) expect(mayInterrupt({ ...calm, ...n }), JSON.stringify(n)).toBe(false);
  });
});
