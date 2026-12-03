import { useEffect, useRef, type FocusEvent, type MouseEvent } from 'react';
import { DEMO_MODEL } from '../../data/demoRatings';
import { RATINGS, type Rating } from '../../lib/retention';
import type { QuizClose, QuizView } from '../../lib/squirrel';
import { useStore } from '../../lib/store';
import { Squirrel, type Pose } from './Squirrel';
import { K, lower } from './ui';

/**
 * The squirrel's quiz: a small card that blocks nothing. One short question, `space` shows the
 * answer, `1`–`4` say how easy it was (again, hard, good, easy, as in Anki), `esc` closes. The
 * grade moves the leaf's forgetting curve (`lib/retention.ts`); the chat is not touched.
 * A quiz the squirrel brought up by itself never takes the focus.
 */

const POSE: Record<QuizView['stage'], Pose> = { loading: 'idle', question: 'nudge', answer: 'together', graded: 'cheer', empty: 'idle', failed: 'idle' };

const isText = (el: Element | null): el is HTMLInputElement | HTMLTextAreaElement => el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement;

function gradedLine(q: QuizView) {
  if (q.days === null || q.days === undefined) return 'noted. this one is not on your tree, so there is nothing to schedule.';
  const days = `about ${q.days} day${q.days === 1 ? '' : 's'}`;
  return q.rating === 'again' ? `no worries. it fades sooner now: ${days} on the tree.` : `noted. it stays on your tree for ${days}.`;
}

export function Quiz() {
  const { state, busy, squirrel, squirrelState } = useStore();
  const quiz = squirrelState.quiz;
  const card = useRef<HTMLDivElement>(null);
  /** Where the focus was before the card took it. */
  const origin = useRef<HTMLElement | null>(null);

  // It belongs to the chat: another screen, the intro or pausing arbor closes it.
  const away = state.ui.view.kind !== 'chat' || state.ui.onboarding || !state.settings.enabled;
  useEffect(() => {
    if (quiz && away) squirrel.closeQuiz('view');
  }, [quiz, away, squirrel]);

  const focusCard = () => card.current?.focus({ preventScroll: true });
  // A quiz the user asked for takes the keyboard; after the composer's own focusing, hence the frame.
  const asked = quiz && !(quiz.source === 'idle' && quiz.round === 1) ? quiz.id : null;
  useEffect(() => {
    if (asked === null) return;
    const raf = requestAnimationFrame(focusCard);
    return () => cancelAnimationFrame(raf);
  }, [asked]);

  const close = (how: QuizClose) => {
    const had = card.current?.contains(document.activeElement);
    squirrel.closeQuiz(how);
    if (had && origin.current?.isConnected) origin.current.focus({ preventScroll: true });
  };
  const reveal = () => {
    squirrel.reveal();
    focusCard();
  };
  const grade = (rating: Rating) => {
    squirrel.grade(rating);
    focusCard();
  };
  const another = () => {
    squirrel.another();
    focusCard();
  };

  const act = useRef({ close, reveal, grade, quiz, busy });
  act.current = { close, reveal, grade, quiz, busy };
  const open = quiz !== null;
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      const { quiz, busy, close, reveal, grade } = act.current;
      if (!quiz || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
      // A sheet or picker on top of it has the keyboard.
      if (document.querySelector('[aria-modal="true"]')) return;
      const t = e.target instanceof Element ? e.target : null;
      const inCard = Boolean(t && card.current?.contains(t));
      // In a text field the keys are its own; `esc` there only closes the card when the field has nothing to lose.
      const field = isText(t) ? t : null;
      if (e.key === 'Escape') {
        if (field && (field.value || busy)) return;
        close('esc');
      } else if (field) return;
      else if (quiz.stage === 'question' && (e.key === ' ' || e.key === 'Enter')) {
        // Elsewhere on the page the keys belong to what has the focus; on a button of the card they press it.
        if ((!inCard && t !== document.body) || t?.closest('button')) return;
        reveal();
      } else if (quiz.stage === 'answer' && RATINGS[Number(e.key) - 1]) grade(RATINGS[Number(e.key) - 1]);
      else return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open]);

  if (!quiz || away) return null;
  const { stage, card: q } = quiz;
  /** A click anywhere in the card gives it the keyboard. */
  const take = (e: MouseEvent) => {
    if (!(e.target as Element).closest('button')) focusCard();
  };
  /** Remember where the focus came from, however the card got it, to give it back on closing. */
  const came = (e: FocusEvent) => {
    if (e.relatedTarget instanceof HTMLElement && !card.current?.contains(e.relatedTarget)) origin.current = e.relatedTarget;
  };

  return (
    <div className="a-quiz" role="dialog" aria-label="Quick quiz" tabIndex={-1} ref={card} onClick={take} onFocus={came}>
      <p className="a-quiz-head">
        <span>
          quick one <span className="a-dim">· {quiz.topic ? lower(quiz.topic) : 'your topic'}</span>
        </span>
        <button className="a-quiz-x" onClick={() => close('close')} aria-label="Close the quiz" title="close  esc">
          ×
        </button>
      </p>
      <div className="a-quiz-top">
        {state.settings.mascot && <Squirrel pose={stage === 'graded' && quiz.rating === 'again' ? 'idle' : POSE[stage]} />}
        <div className="a-quiz-main" aria-live="polite">
          <p className="a-dim">{lower(quiz.label)}</p>
          {stage === 'loading' && <p className="a-dim">thinking of a question…</p>}
          {q && stage !== 'empty' && <p className="a-quiz-q">{q.question}</p>}
          {stage === 'empty' && <p>that was everything that is due. nice work.</p>}
          {stage === 'failed' && <p>{quiz.error}</p>}
        </div>
      </div>

      {stage === 'question' && (
        <p className="a-quiz-acts">
          <button className="a-btn" onClick={reveal}>
            show answer
          </button>
          <span className="a-dim">
            answer in your head, then <K>space</K>
          </span>
        </p>
      )}
      {(stage === 'answer' || stage === 'graded') && q && <p className="a-quiz-a">{q.answer}</p>}
      {stage === 'answer' && (
        <>
          <p className="a-dim a-quiz-ask">how easy was it?</p>
          <p className="a-quiz-acts" role="group" aria-label="How easy was it?">
            {RATINGS.map((r, i) => (
              <button key={r} className="a-quiz-grade" onClick={() => grade(r)}>
                <K>{i + 1}</K> {r}
              </button>
            ))}
          </p>
        </>
      )}
      {stage === 'graded' && <p className="a-quiz-ask">{gradedLine(quiz)}</p>}
      {(stage === 'graded' || stage === 'failed' || stage === 'empty') && (
        <p className="a-quiz-acts">
          {stage !== 'empty' && (
            <button className="a-btn" onClick={another}>
              another
            </button>
          )}
          <button className="a-btn" onClick={() => close('close')}>
            close
          </button>
        </p>
      )}
      {q && stage !== 'empty' && (
        <p className="a-dim a-quiz-note">{q.model === DEMO_MODEL ? 'demo question from a fixed list, not a model.' : 'written by a small model. it can be wrong.'}</p>
      )}
    </div>
  );
}
