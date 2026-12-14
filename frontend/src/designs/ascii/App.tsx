import { useEffect, useState } from 'react';
import { useStore } from '../../lib/store';
import { ChatList, LeafRefs } from './Chats';
import { Composer } from './Composer';
import { Concepts } from './Concepts';
import { Forest } from './Forest';
import { Links } from './Links';
import { ModelSheet } from './Model';
import { Modeline } from './Modeline';
import { Pane } from './Pane';
import { Quiz } from './Quiz';
import { Radial } from './Radial';
import { SquirrelWatch } from './SquirrelWatch';
import { Tour } from './Tour';
import { Transcript } from './Transcript';
import { GLOBAL_KEYS, SidebarButton, UiProvider, typing, useGlobalAction, useUi, type GlobalKey } from './ui';
import './ascii.css';

/**
 * The ASCII design: everything on one character grid, in one monospace voice.
 * Interaction concepts are listed in Concepts.tsx (press ? in the app).
 */
export default function AsciiApp() {
  return (
    <UiProvider>
      <Shell />
    </UiProvider>
  );
}

function Shell() {
  const { state, dispatch, busy, stop, track } = useStore();
  const ui = useUi();
  const act = useGlobalAction();
  const forest = state.ui.view.kind === 'forest';
  const { theme } = state.settings;

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'system') delete root.dataset.theme;
    else root.dataset.theme = theme;
  }, [theme]);

  // Global keys (when no text field has focus). Overlays handle their own keys first. Each one used is logged.
  // The modeline's hints run the same actions on click (useGlobalAction).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (typing(e) || e.metaKey || e.ctrlKey || e.altKey) return;
      const key = e.key;
      if (GLOBAL_KEYS.includes(key)) {
        if (!act(key as GlobalKey, 'key')) return;
      } else if (key === 'Escape') {
        if (busy) stop();
        ui.setWhy(null);
        dispatch({ type: 'highlight', ids: [] });
      } else return;
      track({ type: 'shortcut', payload: { key, where: 'chat' } });
      if (key !== 'Escape') e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [ui, act, dispatch, busy, stop, track]);

  return (
    <div className="ascii">
      <div className="a-main">
        <main className={`a-chat${state.ui.panelOpen ? '' : ' is-wide'}`} aria-label="Conversation">
          {/* Closed sidebar: its button floats at the top right of the chat, in a strip the text keeps free. */}
          {!state.ui.panelOpen && <SidebarButton />}
          <Transcript />
          <Composer />
        </main>
        {state.ui.panelOpen && <Pane />}
        {forest && <Forest />}
      </div>
      <Modeline />
      <Links />
      <Concepts />
      <Tour />
      <ModelSheet />
      <ChatList />
      <LeafRefs />
      <Quiz />
      <SquirrelWatch />
      <Radial />
      <Toast />
    </div>
  );
}

function Toast() {
  const { state } = useStore();
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!state.ui.toast) return;
    setVisible(true);
    const t = setTimeout(() => setVisible(false), 3200);
    return () => clearTimeout(t);
  }, [state.ui.toast]);
  return (
    <div className={`a-toast${visible ? ' show' : ''}`} role="status" aria-live="polite">
      <span className="a-dim">arbor › </span>
      {state.ui.toast?.text}
    </div>
  );
}
