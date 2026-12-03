import { useEffect, useRef } from 'react';
import { CHAT } from '../../lib/nav';
import { useStore } from '../../lib/store';
import { G, K, useUi } from './ui';

/* The design's interaction concepts, each with the principle behind it and a way to try it. */

export interface Concept {
  name: string;
  principle: string;
  body: string;
  try: string;
  run: () => void;
  /**
   * The guided tour (Tour.tsx) highlights this element: a selector, the last match counts (the
   * newest message). None, or not on screen: the step is centred.
   */
  target?: string;
  /** The target lives in the pane: the tour opens it first. */
  pane?: true;
}

/** The interaction concepts: the `?` sheet lists them all, the guided tour shows them one at a time. */
export function useConcepts(): Concept[] {
  const { dispatch, messages, navigate, squirrel } = useStore();
  const ui = useUi();
  const delegate = 'Write me a summary of backpropagation for my exam';
  const lastUser = [...messages].reverse().find((m) => m.role === 'user');
  return [
    {
      name: 'thought linter',
      target: '.a-composer',
      principle: 'explainable feedback',
      body: 'each prompt is rated: how much of the thinking was yours? answering the tutor’s question counts, however short.',
      try: 'write a delegating prompt',
      run: () => ui.fill(delegate),
    },
    {
      name: 'modeline',
      target: '.a-modeline',
      principle: 'ambient awareness · calm technology',
      body: 'the bottom bar shows your share of the thinking and which keys work right now.',
      try: 'look at the bottom',
      run: () => ui.fill('I think '),
    },
    {
      name: 'predict → reveal',
      principle: 'desirable difficulty · generation effect',
      body: 'a delegated answer arrives veiled. type a guess to reveal it, or just reveal it.',
      try: 'send a delegating prompt',
      run: () => {
        dispatch({ type: 'settings', patch: { nudge: 'active' } });
        ui.fill(delegate);
      },
    },
    {
      name: 'your tree',
      target: '.a-tree-head',
      pane: true,
      principle: 'multiple views · object constancy',
      body: 'each prompt grows a named branch where it fits best. press t to switch between plant and outline.',
      try: 'switch plant and outline',
      run: () => ui.setView(ui.view === 'tree' ? 'outline' : 'tree', 'click'),
    },
    {
      name: 'forgetting scrubber',
      target: '.a-scrub',
      pane: true,
      principle: 'feedforward of consequences',
      body: 'drag time forward to see what would fade without review.',
      try: 'jump two weeks ahead',
      run: () => ui.setDays(14),
    },
    {
      name: 'semantic zoom',
      target: '.a-legend .a-btn',
      pane: true,
      principle: 'overview first, zoom and filter, details on demand',
      body: 'zoom out to see all your trees as a forest. hover one to see what it shares with others.',
      try: 'open the forest',
      run: () => navigate({ kind: 'forest' }, { via: 'click' }),
    },
    {
      name: 'drawn links',
      target: '.a-msg.is-ai',
      principle: 'brushing & linking',
      body: 'hover a message to find its branch, or a branch to find its message.',
      try: 'hover any message',
      run: () => ui.focusPrompt(),
    },
    {
      name: 'relabel in place',
      target: '.a-who-btn',
      principle: 'user control · error recovery',
      body: 'click the glyph next to a message to see why it got that label. disagree? change it.',
      try: 'open the last label',
      run: () => {
        if (!lastUser) return;
        ui.setWhy(lastUser.id);
        dispatch({ type: 'flash', id: lastUser.id });
      },
    },
    {
      name: 'command line',
      target: '.a-prompt',
      principle: 'flexibility & efficiency · recognition over recall',
      body: 'type / to see everything you can do.',
      try: 'type /',
      run: () => ui.fill('/'),
    },
    {
      name: 'squirrel',
      target: '.a-companion',
      pane: true,
      principle: 'ambient presence, non-judgmental tone',
      body: 'pause, and it suggests what to try next; click one to put it in your prompt. quiz me asks a quick recall question.',
      try: 'quiz me',
      run: () => {
        navigate(CHAT, { via: 'click' });
        void squirrel.openQuiz('button');
      },
    },
    {
      name: 'chats ↔ trees ↔ leaves',
      target: '.a-grew',
      principle: 'two-way links · information scent',
      body: 'press c to see all your chats. pick a branch to land on the message that grew it.',
      try: 'open your chats',
      run: () => navigate({ kind: 'chats' }, { via: 'click' }),
    },
    {
      name: 'radial navigation',
      principle: 'marking menu · direction, not distance (fitts)',
      body: 'hold alt, point and let go to jump anywhere, a quiz included. on touch, press and hold.',
      try: 'hold alt, point, let go',
      run: () => ui.focusPrompt(),
    },
  ];
}

export function Concepts() {
  const { state, dispatch, finishOnboarding, startTour, track } = useStore();
  const { sheet, setSheet } = useUi();
  const concepts = useConcepts();
  const first = useRef<HTMLButtonElement>(null);
  const open = sheet === 'concepts' || state.ui.onboarding;
  const close = () => {
    if (state.ui.onboarding) finishOnboarding();
    setSheet(null);
  };
  const closeRef = useRef(close);
  closeRef.current = close;

  useEffect(() => {
    if (!open) return;
    requestAnimationFrame(() => first.current?.focus());
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || (state.ui.onboarding && e.key === 'Enter' && document.activeElement === first.current)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        closeRef.current();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, state.ui.onboarding]);

  if (!open) return null;

  if (state.ui.onboarding)
    return (
      <div className="a-sheet-back" onMouseDown={(e) => e.target === e.currentTarget && close()}>
        <div className="a-intro" role="dialog" aria-modal="true" aria-labelledby="a-intro-title">
          <Welcome titleId="a-intro-title" />
          <p className="a-intro-acts">
            <button ref={first} className="a-btn" onClick={close}>
              start
            </button>
            <K>↵</K>
            <button className="a-btn" onClick={() => startTour('click')}>
              take the tour
            </button>
            <button
              className="a-btn"
              onClick={() => {
                finishOnboarding();
                setSheet('concepts');
              }}
            >
              all {concepts.length} concepts
            </button>
            <K>?</K>
          </p>
        </div>
      </div>
    );

  return (
    <div className="a-sheet-back" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="a-sheet" role="dialog" aria-modal="true" aria-labelledby="a-sheet-title">
        <header className="a-sheet-head">
          <h2 id="a-sheet-title">interaction concepts</h2>
          <span className="a-dim">arbor · ascii design</span>
          <button ref={first} className="a-icon" onClick={close} aria-label="Close" title="close  esc">
            ×
          </button>
        </header>
        <ol className="a-concepts">
          {concepts.map((c, i) => (
            <li key={c.name} style={{ animationDelay: `${i * 35}ms` }}>
              <span className="a-c-n">{String(i + 1).padStart(2, '0')}</span>
              <div>
                <p className="a-c-head">
                  <b>{c.name}</b> <span className="a-dim">{c.principle}</span>
                </p>
                <p className="a-c-body">{c.body}</p>
                <button
                  className="a-c-try"
                  onClick={() => {
                    track({ type: 'concept_try', payload: { name: c.name } });
                    close();
                    dispatch({ type: 'panel', open: true });
                    c.run();
                  }}
                >
                  try → {c.try}
                </button>
              </div>
            </li>
          ))}
        </ol>
        <p className="a-sheet-foot a-dim">
          one store, many designs: the conversation, the judge and the scripted assistant are shared. type <K>/design classic</K>{' '}
          to compare.
        </p>
      </div>
    </div>
  );
}

/** What arbor is about, in one card: the one-page intro and the tour's first step. */
export function Welcome({ titleId }: { titleId: string }) {
  return (
    <>
      <p className="a-dim">arbor</p>
      <h2 id={titleId}>who’s doing the thinking?</h2>
      <ul className="a-intro-modes">
        <li>
          <G mode="own" /> <b>your thinking</b> <span className="a-dim">you reasoned it through</span>
        </li>
        <li>
          <G mode="together" /> <b>together</b> <span className="a-dim">you explored it with the ai</span>
        </li>
        <li>
          <G mode="ai" /> <b>delegated</b> <span className="a-dim">the ai did the thinking. fine, just visible</span>
        </li>
      </ul>
      <p>every prompt gets one of these and grows a named branch on your tree.</p>
    </>
  );
}
