import type { ViewKind } from './nav';
import type { Settings } from './types';

/*
 * When the squirrel may speak up on its own. It spends a shared token budget, so there is no
 * polling and nothing happens on a hidden page: after NUDGE_IDLE_MS without input it may offer
 * ideas, after QUIZ_IDLE_MS a quiz, the latter at most once per idle period and per cooldown.
 * Pure and without React, so tests drive it with fake timers.
 */

/** Quiet this long (no pointer, key, wheel or touch): ideas for what to ask or explore. */
export const NUDGE_IDLE_MS = 20_000;
/** Quiet this long: the quiz pops up. */
export const QUIZ_IDLE_MS = 90_000;
/** At least this long between two quizzes the squirrel brings up itself (any quiz restarts it). */
export const QUIZ_COOLDOWN_MS = 10 * 60_000;

export interface IdleHooks {
  /** The quiet time for ideas is over (called once until input or `restart`). */
  nudge(): void;
  /** The quiet time for a quiz is over. True: one is on its way, which counts for the period and the cooldown. */
  quiz(): boolean;
}

export class IdleTrigger {
  private since = 0;
  private nudged = false;
  /** `quiz` was asked in this stretch of quiet. */
  private asked = false;
  /** A quiz came in this idle period (until the next input). */
  private quizzed = false;
  private lastQuiz = -Infinity;
  private visible = false;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly hooks: IdleHooks,
    private readonly now: () => number = () => Date.now(),
  ) {}

  /** The user did something: a new idle period. Cheap enough for every pointer move. */
  input() {
    const waitingLonger = !this.timer || this.nudged || this.asked;
    this.since = this.now();
    this.nudged = this.asked = this.quizzed = false;
    if (waitingLonger) this.schedule();
  }

  /** Something ended that kept the squirrel quiet (a reply, an overlay): the quiet time starts again; not a new idle period. */
  restart() {
    this.since = this.now();
    this.nudged = this.asked = false;
    this.schedule();
  }

  setVisible(visible: boolean) {
    if (visible === this.visible) return;
    this.visible = visible;
    // Coming back to the page is doing something.
    if (visible) this.input();
    else this.stop();
  }

  /** A quiz was opened by hand: the squirrel waits a cooldown before its own. */
  quizOpened() {
    this.lastQuiz = this.now();
  }

  stop() {
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  private quizDue() {
    return Math.max(this.since + QUIZ_IDLE_MS, this.lastQuiz + QUIZ_COOLDOWN_MS);
  }

  private schedule() {
    this.stop();
    if (!this.visible) return;
    const due = Math.min(this.nudged ? Infinity : this.since + NUDGE_IDLE_MS, this.asked || this.quizzed ? Infinity : this.quizDue());
    if (due < Infinity) this.timer = setTimeout(() => this.fire(), Math.max(0, due - this.now()));
  }

  private fire() {
    this.timer = undefined;
    const t = this.now();
    if (!this.nudged && t >= this.since + NUDGE_IDLE_MS) {
      this.nudged = true;
      this.hooks.nudge();
    }
    if (!this.asked && !this.quizzed && t >= this.quizDue()) {
      this.asked = true;
      if (this.hooks.quiz()) {
        this.quizzed = true;
        this.lastQuiz = t;
      }
    }
    this.schedule();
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
