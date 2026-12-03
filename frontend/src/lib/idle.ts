import type { ViewKind } from './nav';
import type { Settings } from './types';

/*
 * When the squirrel may speak up on its own. It spends a shared token budget, so there is no
 * polling and nothing happens on a hidden page: after NUDGE_IDLE_MS without input it may offer
 * ideas, once per stretch of quiet. The quiz never opens by itself (Leon, 3 Dec 2026): only by hand.
 * Pure and without React, so tests drive it with fake timers.
 */

/** Quiet this long (no pointer, key, wheel or touch): ideas for what to ask or explore. */
export const NUDGE_IDLE_MS = 20_000;

export interface IdleHooks {
  /** The quiet time for ideas is over (called once until input or `restart`). */
  nudge(): void;
}

export class IdleTrigger {
  private since = 0;
  private nudged = false;
  private visible = false;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly hooks: IdleHooks,
    private readonly now: () => number = () => Date.now(),
  ) {}

  /** The user did something: a new idle period. Cheap enough for every pointer move. */
  input() {
    const waitingLonger = !this.timer || this.nudged;
    this.since = this.now();
    this.nudged = false;
    if (waitingLonger) this.schedule();
  }

  /** Something ended that kept the squirrel quiet (a reply, an overlay): the quiet time starts again. */
  restart() {
    this.since = this.now();
    this.nudged = false;
    this.schedule();
  }

  setVisible(visible: boolean) {
    if (visible === this.visible) return;
    this.visible = visible;
    // Coming back to the page is doing something.
    if (visible) this.input();
    else this.stop();
  }

  stop() {
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  private schedule() {
    this.stop();
    if (!this.visible || this.nudged) return;
    this.timer = setTimeout(() => this.fire(), Math.max(0, this.since + NUDGE_IDLE_MS - this.now()));
  }

  private fire() {
    this.timer = undefined;
    if (this.now() < this.since + NUDGE_IDLE_MS) return this.schedule();
    this.nudged = true;
    this.hooks.nudge();
  }
}

/** Nothing proactive with nudges off, arbor paused or the squirrel hidden. */
export const proactive = (s: Pick<Settings, 'enabled' | 'nudge' | 'mascot'>) => s.enabled && s.nudge !== 'off' && s.mascot;

/** What is going on around the squirrel. */
export interface Surroundings {
  visible: boolean;
  settings: Pick<Settings, 'enabled' | 'nudge' | 'mascot'>;
  /** A reply is on its way. */
  busy: boolean;
  view: ViewKind;
  /** The intro, a sheet, a pop-up, the radial menu, the welcome screen: anything lying over the chat. */
  overlay: boolean;
  /** An answer waits for the student's guess. */
  veiled: boolean;
  /** The tutor asked a quiz question that waits for its answer. */
  pendingQuiz: boolean;
  /** The squirrel's quiz is open. */
  quizOpen: boolean;
}

/** May the squirrel speak up now? */
export const mayInterrupt = (s: Surroundings) =>
  s.visible && proactive(s.settings) && !s.busy && s.view === 'chat' && !s.overlay && !s.veiled && !s.pendingQuiz && !s.quizOpen;
