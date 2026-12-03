import { useEffect, useRef } from 'react';
import { IdleTrigger, mayInterrupt, proactive } from '../../lib/idle';
import { chatState } from '../../lib/squirrel';
import { useStore } from '../../lib/store';
import { useUi } from './ui';

/*
 * When the squirrel speaks up on its own (`lib/idle.ts` has the timing): this watches the user's
 * input and what is open, and asks the squirrel for ideas or a quiz. Draws nothing. The same in
 * both of the study's prototypes: it never reads the draft, only whether the prompt is empty
 * before a quiz may pop up.
 */

const INPUT = ['pointermove', 'pointerdown', 'keydown', 'wheel', 'touchstart', 'touchmove'] as const;
/** Anything lying over the chat that the store does not know of (sheets, the radial menu, pop-ups, the account screen). */
const OVER_THE_CHAT = '[aria-modal="true"], .a-radial, .a-pop';

/** Something typed and not sent, in the prompt or the field that has the focus. */
function typed() {
  const prompt = document.getElementById('a-prompt') as HTMLTextAreaElement | null;
  const focused = document.activeElement;
  const other = focused instanceof HTMLInputElement || focused instanceof HTMLTextAreaElement ? focused.value : '';
  return Boolean(prompt?.value.trim() || other.trim());
}

export function SquirrelWatch() {
  const { state, busy, messages, squirrel, squirrelState } = useStore();
  const { why, refs, sheet } = useUi();
  const quiz = squirrelState.quiz;

  const surroundings = () =>
    mayInterrupt({
      visible: document.visibilityState === 'visible',
      settings: state.settings,
      busy,
      view: state.ui.view.kind,
      overlay: state.ui.onboarding || Boolean(why || refs || sheet) || document.querySelector(OVER_THE_CHAT) !== null,
      veiled: messages.some((m) => m.veiled),
      pendingQuiz: Boolean(state.session.pendingQuiz),
      quizOpen: squirrel.snapshot().quiz !== null,
    });
  // The timers read what is current when they fire.
  const latest = useRef({ surroundings, panelOpen: state.ui.panelOpen });
  latest.current = { surroundings, panelOpen: state.ui.panelOpen };

  const trigger = useRef<IdleTrigger | null>(null);
  useEffect(() => {
    let inputs = 0;
    const idle = new IdleTrigger({
      // Ideas show by the squirrel in the pane: with the pane closed nothing is spent on them.
      nudge: () => {
        if (latest.current.panelOpen && latest.current.surroundings()) void squirrel.suggest();
      },
      quiz: () => {
        if (!latest.current.surroundings() || typed()) return false;
        const at = inputs;
        // Shown only if the user has not come back meanwhile; it never takes the focus.
        return squirrel.offerQuiz(() => inputs === at && latest.current.surroundings() && !typed());
      },
    });
    trigger.current = idle;
    const input = () => {
      inputs++;
      idle.input();
    };
    const visibility = () => idle.setVisible(document.visibilityState === 'visible');
    for (const type of INPUT) window.addEventListener(type, input, { capture: true, passive: true });
    document.addEventListener('visibilitychange', visibility);
    visibility();
    return () => {
      idle.stop();
      trigger.current = null;
      for (const type of INPUT) window.removeEventListener(type, input, { capture: true });
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [squirrel]);

  // Something that kept the squirrel quiet ended, or the chat changed: the quiet time starts again.
  const around = [
    busy,
    state.ui.view.kind,
    state.ui.onboarding,
    state.ui.panelOpen,
    Boolean(why || refs || sheet),
    messages.some((m) => m.veiled),
    chatState(state)?.key,
    quiz !== null,
    proactive(state.settings),
  ].join('|');
  useEffect(() => trigger.current?.restart(), [around]);

  // A quiz the user opened starts the cooldown of the squirrel's own.
  const byHand = quiz && quiz.source !== 'idle' ? quiz.id : null;
  useEffect(() => {
    if (byHand !== null) trigger.current?.quizOpened();
  }, [byHand]);

  return null;
}
