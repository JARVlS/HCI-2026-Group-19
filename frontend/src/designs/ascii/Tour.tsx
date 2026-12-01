import { useEffect, useRef, useState } from 'react';
import { useStore } from '../../lib/store';
import { clampStep, onScreen, placeCard, type Box } from '../../lib/tour';
import { useConcepts, Welcome, type Concept } from './Concepts';
import { K } from './ui';

/**
 * The guided tour (IMPLEMENTATION_PLAN.md M11 U1): on a first visit, one card per idea instead of
 * the whole `?` sheet. Step 1 is the welcome (who's doing the thinking), then the concepts from the
 * same list as the sheet. A concept with a target on screen is highlighted (the rest dimmed, a frame
 * around it) and the card sits beside it, never over it; without one the card is centred.
 * A view (`#/tour/<n>`, ADR-13): back and forward step through it. Keys: → ↵ next, ← back, esc skip.
 */

type Step = { kind: 'welcome'; name: string } | ({ kind: 'concept' } & Concept);

/** Space between the highlighted element and its frame. */
const PAD = 4;
/** Where the pane lies over the chat (ascii.css). */
const NARROW = '(max-width: 900px)';

/** The element, unless something other than the tour covers its middle (then the step is centred). */
function visible(el: Element | null): Element | null {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  const x = Math.min(Math.max(r.left + r.width / 2, 0), window.innerWidth - 1);
  const y = Math.min(Math.max(r.top + r.height / 2, 0), window.innerHeight - 1);
  const top = document.elementsFromPoint?.(x, y).find((e) => !e.closest('.a-tour'));
  return !top || el.contains(top) || top.contains(el) ? el : null;
}

export function Tour() {
  const { state } = useStore();
  if (state.ui.view.kind !== 'tour') return null;
  return <TourCard asked={state.ui.view.step} />;
}

const same = (a: Box | null, b: Box | null) =>
  a === b || (!!a && !!b && a.left === b.left && a.top === b.top && a.width === b.width && a.height === b.height);

function TourCard({ asked }: { asked: number }) {
  const { state, dispatch, navigate, tourTo, endTour } = useStore();
  const concepts = useConcepts();
  const steps: Step[] = [{ kind: 'welcome', name: 'welcome' }, ...concepts.map((c) => ({ kind: 'concept' as const, ...c }))];
  const of = steps.length;
  const step = clampStep(asked, of);
  const s = steps[step];
  const last = step === of - 1;
  const selector = s.kind === 'concept' ? s.target : undefined;
  const needsPane = s.kind === 'concept' && Boolean(s.pane);

  const card = useRef<HTMLDivElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  const [target, setTarget] = useState<Box | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [view, setView] = useState({ width: window.innerWidth, height: window.innerHeight });

  // A step past the end (a typed hash) shows the last one.
  useEffect(() => {
    if (asked !== step) navigate({ kind: 'tour', step }, { via: 'link', replace: true });
  }, [asked, step, navigate]);

  // Open what the step is about: the pane for the tree, the scrubber, the forest button, the squirrel.
  // On a narrow window the pane lies over the chat, so a step about the chat closes it.
  useEffect(() => {
    if (needsPane && !state.ui.panelOpen) dispatch({ type: 'panel', open: true });
    else if (selector && !needsPane && state.ui.panelOpen && window.matchMedia?.(NARROW).matches) dispatch({ type: 'panel', open: false });
  }, [step, needsPane, selector]);

  // Follow the target and the card every frame: panes slide in, the transcript scrolls, the window resizes.
  useEffect(() => {
    const find = () => {
      if (!selector) return null;
      const all = document.querySelectorAll(selector);
      return all.length ? all[all.length - 1] : null;
    };
    find()?.scrollIntoView({ block: 'nearest' });
    let raf = 0;
    const tick = () => {
      const r = visible(find())?.getBoundingClientRect();
      const box = r ? { left: r.left - PAD, top: r.top - PAD, width: r.width + 2 * PAD, height: r.height + 2 * PAD } : null;
      setTarget((t) => (same(t, box) ? t : box));
      const c = card.current;
      if (c) setSize((z) => (z.width === c.offsetWidth && z.height === c.offsetHeight ? z : { width: c.offsetWidth, height: c.offsetHeight }));
      setView((v) => (v.width === window.innerWidth && v.height === window.innerHeight ? v : { width: window.innerWidth, height: window.innerHeight }));
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [selector, step]);

  useEffect(() => {
    next.current?.focus({ preventScroll: true });
  }, [step]);

  const go = (to: number, how: 'next' | 'back' | 'key') => tourTo(to, of, steps[to].name, how);
  const forward = (how: 'next' | 'key') => (last ? endTour('done', step, of, s.name) : go(step + 1, how));
  const backward = (how: 'back' | 'key') => step > 0 && go(step - 1, how);
  const skip = () => endTour('skip', step, of, s.name);
  const act = useRef({ forward, backward, skip });
  act.current = { forward, backward, skip };

  // The tour's keys; every other key is held back, so nothing opens on top of the tour.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.key === 'Tab' || e.key === 'Shift') return;
      const focused = document.activeElement;
      // Enter or space on another button of the card (back, skip, try) presses that button.
      const other = focused instanceof HTMLButtonElement && focused !== next.current && card.current?.contains(focused);
      if ((e.key === 'Enter' || e.key === ' ') && (other || (e.key === ' ' && focused === next.current))) return;
      if (e.key === 'Escape') act.current.skip();
      else if (e.key === 'ArrowRight' || e.key === 'Enter') act.current.forward('key');
      else if (e.key === 'ArrowLeft') act.current.backward('key');
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  const shown = onScreen(target, view) ? target : null;
  const pos = placeCard(shown, size, view);
  // The frame stays inside the window, even around a pane taller than it.
  const hole = shown && {
    left: Math.max(shown.left, 1),
    top: Math.max(shown.top, 1),
    width: Math.min(shown.left + shown.width, view.width - 1) - Math.max(shown.left, 1),
    height: Math.min(shown.top + shown.height, view.height - 1) - Math.max(shown.top, 1),
  };

  return (
    <div className="a-tour">
      {hole ? <div className="a-tour-hole" style={hole} /> : <div className="a-tour-dim" />}
      <div
        ref={card}
        className={`a-tour-card side-${pos.side}${s.kind === 'welcome' ? ' is-welcome' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="a-tour-title"
        style={{ left: pos.left, top: pos.top, visibility: size.width ? 'visible' : 'hidden' }}
      >
        <p className="a-tour-head">
          <span className="a-dim">tour</span>
          <span className="a-tour-dots" aria-hidden="true">
            {steps.map((_, i) => (
              <span key={i} className={i <= step ? 'on' : ''}>
                {i <= step ? '●' : '·'}
              </span>
            ))}
          </span>
          <span className="a-tour-n">
            {step + 1} / {of}
          </span>
          <button className="a-btn a-tour-skip" onClick={skip} title="skip the tour  esc">
            skip tour
          </button>
        </p>
        {s.kind === 'welcome' ? (
          <Welcome titleId="a-tour-title" />
        ) : (
          <>
            <h2 id="a-tour-title">{s.name}</h2>
            <p className="a-dim a-tour-principle">{s.principle}</p>
            <p className="a-tour-body">{s.body}</p>
            <button
              className="a-c-try"
              onClick={() => {
                endTour('try', step, of, s.name);
                dispatch({ type: 'panel', open: true });
                s.run();
              }}
            >
              try → {s.try}
            </button>
          </>
        )}
        <p className="a-tour-acts">
          <button className="a-btn" onClick={() => backward('back')} disabled={step === 0}>
            ← back
          </button>
          <button ref={next} className="a-btn a-tour-next" onClick={() => forward('next')}>
            {last ? 'done' : step === 0 ? 'show me around →' : 'next →'}
          </button>
          <K>↵</K>
          <span className="a-dim a-tour-keys">
            <K>←</K> <K>→</K> <K>esc</K>
          </span>
        </p>
      </div>
    </div>
  );
}
