import { useEffect, useState } from 'react';
import { TIME_MAX, TIME_TICKS } from '../../lib/retention';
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
import { SidebarButton, UiProvider, typing, useUi } from './ui';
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
  const { state, dispatch, busy, stop, track, navigate, back } = useStore();
  const ui = useUi();
  const forest = state.ui.view.kind === 'forest';
  const { theme } = state.settings;

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'system') delete root.dataset.theme;
    else root.dataset.theme = theme;
  }, [theme]);

  // Global keys (when no text field has focus). Overlays handle their own keys first. Each one used is logged.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (typing(e) || e.metaKey || e.ctrlKey || e.altKey) return;
      const stops = TIME_TICKS.map((t) => t.days);
      const key = e.key;
      if (key === '/') ui.fill('/');
      else if (key === 'i') ui.focusPrompt();
      else if (key === '?') ui.setSheet(ui.sheet ? null : 'concepts', 'key');
      else if (key === 't' && !forest) ui.setView(ui.view === 'tree' ? 'outline' : 'tree', 'key');
      else if (key === 'f') {
        if (forest) back();
        else navigate({ kind: 'forest' }, { via: 'key' });
      } else if (key === 'c' && !forest) navigate({ kind: 'chats' }, { via: 'key' });
      else if (key === ']') ui.setDays(stops.find((d) => d > ui.days) ?? TIME_MAX);
      else if (key === '[') ui.setDays([...stops].reverse().find((d) => d < ui.days) ?? 0);
      else if (key === 'Escape') {
        if (busy) stop();
        ui.setWhy(null);
        dispatch({ type: 'highlight', ids: [] });
      } else return;
      track({ type: 'shortcut', payload: { key, where: 'chat' } });
      if (key !== 'Escape') e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [ui, forest, dispatch, busy, stop, track, navigate, back]);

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
