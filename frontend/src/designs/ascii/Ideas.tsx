import { useEffect } from 'react';
import { DEMO_MODEL } from '../../data/demoRatings';
import { useStore } from '../../lib/store';

/**
 * The squirrel's speech bubble: two or three things to ask or explore, after a quiet while. It lies
 * over the top of the tree, under the squirrel, so nothing moves (ADR-14). A click puts the text
 * into the prompt; it is never sent.
 */
export function Ideas() {
  const { state, dispatch, squirrel, squirrelState } = useStore();
  const ideas = state.ui.view.kind === 'chat' && !state.ui.onboarding && !squirrelState.quiz ? squirrel.ideas() : null;
  const key = ideas?.key;
  useEffect(() => {
    if (key) squirrel.ideasShown();
  }, [key, squirrel]);

  const take = (index: number) => {
    const draft = document.getElementById('a-prompt') as HTMLTextAreaElement | null;
    const text = squirrel.pick(index, draft?.value.length ?? 0);
    if (!text) return;
    // On a narrow window the pane lies over the prompt.
    if (window.matchMedia?.('(max-width: 900px)').matches) dispatch({ type: 'panel', open: false });
    dispatch({ type: 'draft', text, keep: true });
  };

  return (
    <div aria-live="polite">
      {ideas && (
        <section className="a-ideas" aria-label="The squirrel’s ideas">
          <p className="a-ideas-head">
            <span className="a-dim">stuck? try one of these</span>
            <button className="a-ideas-x" onClick={() => squirrel.dismissIdeas()} aria-label="Dismiss the ideas" title="dismiss">
              ×
            </button>
          </p>
          <ul>
            {ideas.items.map((idea, i) => (
              <li key={i}>
                <button className="a-idea" onClick={() => take(i)} title={idea.prompt}>
                  <span className="a-idea-kind" aria-hidden="true">
                    {idea.kind === 'question' ? '?' : '→'}
                  </span>
                  <span>
                    <span className="a-sr">{idea.kind === 'question' ? 'answer: ' : 'explore: '}</span>
                    {idea.label}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <p className="a-dim a-ideas-note">
            {ideas.model === DEMO_MODEL ? 'demo ideas from a fixed list. ' : ''}goes into your prompt, not sent.
          </p>
        </section>
      )}
    </div>
  );
}
