import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { DEMO_MODEL } from '../../data/demoRatings';
import { DraftLog } from '../../lib/draftLog';
import { ratable, useDraftScore, type DraftView } from '../../lib/draftScore';
import { cut } from '../../lib/events';
import { MODE_META, pct, thinkingMode } from '../../lib/modes';
import { mergeDraft } from '../../lib/squirrelText';
import { useStore } from '../../lib/store';
import { tipFor, type Tip } from '../../lib/tips';
import { previousReply } from '../../lib/turn';
import { useAccount } from '../../Welcome';
import type { Mode, NudgeLevel, ProviderChoice, Theme } from '../../lib/types';
import { TIME_TICKS } from '../../lib/retention';
import { G, K, lower, useUi } from './ui';

/*
 * The prompt: a live score while you type, and a command line when you start with "/".
 * The score never changes the layout while you type (ADR-14): it sits on one line of fixed height
 * above the prompt. Only the model judges (`lib/draftScore.ts`): until it has rated exactly what
 * is in the prompt, the line is blurred and says how to get a rating. The study's prototype B has
 * no such line at all (`study/conditions.ts`).
 */

/** What sending will do, in the words of the tree (feedforward). */
const AFTER: Record<Mode, string> = {
  own: 'its leaf grows in filled',
  together: 'its leaf grows half yours',
  ai: 'totally fine, just good to know',
};

/** Usage log: commands whose argument is not logged, although they take one (a confused user might paste a key after `/provider own`). */
const UNLOGGED_ARGS = new Set(['provider']);

export function Composer() {
  const { state, dispatch, send, stop, busy, demoPrompts, messages, liveFeedback, scoreDraft, track } = useStore();
  const { focusPrompt } = useUi();
  const { enabled: arborOn, nudge } = state.settings;
  /** The score while typing: not in the study's prototype B (nothing of it, no calls), nor when arbor is paused or nudges are off. */
  const lint = liveFeedback && arborOn && nudge !== 'off';
  /** Predict → reveal: a prompt the judge reads as delegating gets its answer veiled. */
  const veilDelegated = arborOn && nudge === 'active' && !state.session.pendingQuiz;
  const [text, setText] = useState('');
  const [sel, setSel] = useState(0);
  const commands = useCommands();
  // The fast model rates the draft once typing pauses or a sentence ends.
  const { view: draft, take } = useDraftScore(lint ? scoreDraft : null, text, messages, track);
  // Usage log: how this draft came about (keys, pastes, time to send; abandoned drafts).
  const draftLog = useMemo(() => new DraftLog(track), [track]);
  useEffect(() => draftLog.change(text), [draftLog, text]);

  const isCmd = text.startsWith('/') && !text.includes('\n');
  const [word, ...rest] = isCmd ? text.slice(1).split(' ') : [''];
  const arg = rest.join(' ').trim();
  const menu = isCmd ? commands.filter((c) => (rest.length ? c.name === word.toLowerCase() : c.name.startsWith(word.toLowerCase()))) : [];

  // Text pushed in from elsewhere (explain it back, concept sheet, …). With `keep` (a squirrel idea)
  // it joins what is there; the caret ends up behind it either way. Nothing is ever sent.
  const inserted = useRef<string | null>(null);
  useEffect(() => {
    if (!state.ui.draft.nonce) return;
    const { text: add, keep } = state.ui.draft;
    if (keep) {
      const last = inserted.current;
      setText((draft) => mergeDraft(draft, add, last));
      inserted.current = add;
    } else setText(add);
    focusPrompt();
  }, [state.ui.draft, focusPrompt]);

  useEffect(() => setSel(0), [word]);

  // What the score line says: readable only for a rating of exactly this draft.
  const lined = lint && ratable(text);
  const verdict = lined && draft.rated ? verdictOf(draft.rated) : null;
  // The suggestion next to it (lib/tips.ts): how to put more of your own thinking in.
  const previous = useMemo(() => previousReply(messages), [messages]);
  const tip = verdict ? tipFor(verdict.you, previous) : null;
  // Tell the rest of the UI (modeline, squirrel) what the score line says.
  const live = verdict?.mode ?? null;
  useEffect(() => {
    dispatch({ type: 'composer', lens: live, nudge: false });
  }, [live, dispatch]);

  const run = (cmd: Cmd, a: string) => {
    setText('');
    draftLog.command();
    track({ type: 'command', payload: { name: cmd.name, arg: cmd.args && !UNLOGGED_ARGS.has(cmd.name) ? cut(a) : null } });
    cmd.run(a);
  };

  const submit = () => {
    if (isCmd) {
      const cmd = menu[Math.min(sel, menu.length - 1)];
      if (!cmd) return;
      if (!rest.length && cmd.args && !cmd.args.startsWith('[')) return setText(`/${cmd.name} `);
      return run(cmd, arg);
    }
    if (busy || !text.trim()) return;
    // A rating of exactly this text goes with the message; a call still on its way is handed over.
    // Else the turn asks, and waits a moment so the veil can go by it.
    const rated = draft.rated ?? undefined;
    const id = send(text, { veilDelegated, thinking: rated, rating: rated ? undefined : take(text) });
    draftLog.sent(text, id ?? null);
    setText('');
  };

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    draftLog.key(e.key);
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    } else if (menu.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault();
      setSel((s) => (s + (e.key === 'ArrowDown' ? 1 : menu.length - 1)) % menu.length);
    } else if (e.key === 'Tab' && !e.altKey && !e.metaKey && !e.ctrlKey) {
      // Tab completes a command, or cycles through demo prompts while the prompt is empty or holds one.
      if (menu.length) {
        e.preventDefault();
        setText(`/${menu[Math.min(sel, menu.length - 1)].name} `);
        return;
      }
      const i = demoPrompts.indexOf(text);
      if (demoPrompts.length && (!text || i >= 0)) {
        e.preventDefault();
        const n = demoPrompts.length;
        const j = i < 0 ? (e.shiftKey ? n - 1 : 0) : (i + (e.shiftKey ? n - 1 : 1)) % n;
        setText(demoPrompts[j]);
      }
    } else if (e.key === 'Escape') {
      if (busy) stop();
      else if (text) setText('');
      else e.currentTarget.blur();
    }
  };

  const next = demoPrompts.length ? demoPrompts[(demoPrompts.indexOf(text) + 1) % demoPrompts.length] : null;

  return (
    <div className="a-composer">
      {isCmd && (
        <ul className="a-menu" role="listbox" aria-label="Commands">
          {menu.length ? (
            menu.map((cmd, i) => (
              <li
                key={cmd.name}
                role="option"
                aria-selected={i === sel}
                className={i === sel ? 'on' : ''}
                onMouseEnter={() => setSel(i)}
                onMouseDown={(e) => {
                  e.preventDefault();
                  if (cmd.args && !cmd.args.startsWith('[')) setText(`/${cmd.name} `);
                  else run(cmd, '');
                  focusPrompt();
                }}
              >
                <span className="a-menu-name">/{cmd.name}</span>
                <span className="a-menu-args">{cmd.args ?? ''}</span>
                <span className="a-menu-desc">{cmd.desc}</span>
              </li>
            ))
          ) : (
            <li className="a-dim">no command “/{word}”. try /concepts</li>
          )}
        </ul>
      )}

      <div className="a-gauge-row">
        {lined ? (
          <ScoreLine
            draft={draft}
            verdict={verdict}
            tip={tip}
            after={verdict && (veilDelegated && verdict.mode === 'ai' ? 'the answer arrives veiled, so you can guess first' : AFTER[verdict.mode])}
          />
        ) : !text && !busy && next ? (
          // A quiet hint, only visible while the prompt has focus (tab only works there), so it is
          // never mistaken for the prompt itself. Clicking keeps the focus in the prompt.
          <p className="a-try">
            <K>tab</K>
            <span className="a-try-label">demo prompt:</span>
            <button
              className="a-try-fill"
              tabIndex={-1}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                setText(next);
                focusPrompt();
              }}
            >
              {lower(next)}
            </button>
          </p>
        ) : null}
      </div>

      {/* The whole box is the prompt: a click on its padding or the › lands in the text. */}
      <div
        className={`a-prompt${verdict ? ` m-${verdict.mode}` : ''}`}
        onMouseDown={(e) => {
          if (e.target instanceof HTMLTextAreaElement) return;
          e.preventDefault();
          focusPrompt();
        }}
      >
        <span className="a-ps1" aria-hidden="true">
          ›
        </span>
        <div className="a-field">
          {/* The text once more, invisible: it gives the textarea over it its height. */}
          <div className="a-backdrop" aria-hidden="true">
            {text}
            {'​'}
          </div>
          <textarea
            id="a-prompt"
            value={text}
            rows={1}
            spellCheck={false}
            autoComplete="off"
            placeholder={state.session.pendingQuiz ? 'type your answer here…' : 'type your message here…'}
            aria-label="Message"
            aria-describedby="a-lint"
            onChange={(e) => setText(e.target.value)}
            onKeyDown={onKey}
            onPaste={(e) => draftLog.paste(e.clipboardData.getData('text'))}
          />
        </div>
      </div>

      {/* For screen readers: the verdict on exactly this draft, never an older one. */}
      <p id="a-lint" className="a-sr" aria-live="polite">
        {verdict ? `${MODE_META[verdict.mode].lens}. you ${pct(verdict.you)}, ai ${100 - pct(verdict.you)}. ${tip ? `try: ${tip.short}. ` : ''}${SOURCE[verdict.from]}` : ''}
      </p>
    </div>
  );
}

/** A rating as the score line shows it. `from`: the model, or the scripted demo's fixture. */
interface Verdict {
  mode: Mode;
  you: number;
  from: 'model' | 'demo';
}

const verdictOf = ({ p, model }: { p: number; model?: string }): Verdict => ({ mode: thinkingMode(p), you: p, from: model === DEMO_MODEL ? 'demo' : 'model' });

const SOURCE: Record<Verdict['from'], string> = {
  model: 'rated by the fast model, in the light of the tutor’s last reply',
  demo: 'demo rating from a fixed list, not a model',
};

/** Why there is no readable score, in a few words. */
const waiting = (d: DraftView) => (d.miss === 'unrated' ? 'not rated in demo' : d.miss === 'failed' ? 'no rating this time · keep writing' : 'pause or end with a full stop');

/**
 * The live score: the label, a bar from you to ai, the split, and then a tip on how to make the
 * message more your own (`lib/tips.ts`), or, with no tip, what sending will do (which then moves to
 * the pop-up). Until the rating of exactly this draft has landed, label, bar and numbers are blurred
 * past reading (an earlier rating, or a placeholder) and a hint says how to get one; screen readers
 * skip them.
 */
function ScoreLine({ draft, verdict, tip, after }: { draft: DraftView; verdict: Verdict | null; tip: Tip | null; after: string | null }) {
  const { track } = useStore();
  const { restOn } = useUi();
  if (!verdict && (!draft.canRate || draft.unavailable)) {
    return <p className="a-gauge-none a-dim">{!draft.canRate || draft.unavailable === 'no_scores' ? 'no live score: your model gives none' : 'the live score is not available right now'}</p>;
  }
  // Blurred: an earlier rating, else a placeholder. Never readable (CSS).
  const behind = verdict ?? (draft.earlier ? verdictOf(draft.earlier) : null);
  const you = behind ? pct(behind.you) : 50;
  return (
    <div
      className={`a-gauge ${behind ? `m-${behind.mode}` : ''}${verdict ? '' : ' is-pending'}${verdict && tip ? ' has-tip' : ''}`}
      tabIndex={verdict ? 0 : -1}
      aria-describedby="a-lint"
      onMouseEnter={() => verdict && restOn('line', 'line', () => track({ type: 'hint_hover', payload: { which: 'line', mode: verdict.mode, percent: you, from: verdict.from, tip: tip?.id ?? null } }))}
      onMouseLeave={() => restOn('line', null)}
    >
      <span className="a-gauge-score" aria-hidden={verdict ? undefined : true}>
        <G score={behind ? behind.you : 0.5} /> <strong>{behind ? lower(MODE_META[behind.mode].lens) : 'who is thinking'}</strong>
        <span className="a-gauge-bar" aria-hidden="true">
          <span style={{ width: `${you}%` }} />
        </span>
        <span className="a-dim">
          you {you} · ai {100 - you}
        </span>
      </span>
      {verdict ? (
        <>
          {tip ? (
            <span className="a-gauge-tip">
              <span className="a-dim">· try:</span> {tip.short}
            </span>
          ) : (
            <span className="a-gauge-after a-dim">
              <K>↵</K> {after}
            </span>
          )}
          <div className="a-gauge-pop" role="tooltip">
            <p className="a-verdict-head">
              <G score={verdict.you} /> <strong>{lower(MODE_META[verdict.mode].lens)}</strong>
            </p>
            {tip && (
              <p>
                <span className="a-dim">try:</span> {tip.why}
              </p>
            )}
            {tip && (
              <p className="a-dim">
                <K>↵</K> {after}
              </p>
            )}
            <p className="a-dim">{SOURCE[verdict.from]}</p>
          </div>
        </>
      ) : (
        <span className="a-gauge-hint">{waiting(draft)}</span>
      )}
    </div>
  );
}

/* ───────────── Commands ───────────── */

interface Cmd {
  name: string;
  /** "[x]" optional, "<x>" or "a|b" required. */
  args?: string;
  desc: string;
  run: (arg: string) => void;
}

const TIMES = Object.fromEntries(TIME_TICKS.map((t) => [t.label, t.days]));

const PROVIDER_TOAST: Record<ProviderChoice, string> = {
  scripted: 'scripted demo · nothing saved',
  arbor: 'live claude · your saved chats',
  own: 'your own model · your saved chats · /model to set it up',
};

function useCommands(): Cmd[] {
  const { state, dispatch, send, stop, retry, busy, toast, messages, mode, newChat, renameChat, sync, navigate, startTour, squirrel } = useStore();
  const ui = useUi();
  const account = useAccount();
  return useMemo(() => {
    const s = state.settings;
    const set = (patch: Partial<typeof s>) => dispatch({ type: 'settings', patch });
    const pick = <T extends string>(a: string, allowed: readonly T[], apply: (v: T) => void, what: string) => {
      const v = a.toLowerCase() as T;
      if (allowed.includes(v)) apply(v);
      else toast(`/${what} takes ${allowed.join(' | ')}`);
    };
    const lastUser = [...messages].reverse().find((m) => m.role === 'user');
    return [
      { name: 'quiz', args: '[topic]', desc: 'one quick question: what fades next, or a topic', run: (a) => void squirrel.openQuiz('command', a ? { topic: a } : {}) },
      {
        name: 'hint',
        args: '<question>',
        desc: 'a hint, not the answer',
        run: (a) => send(`Give me a hint, not the full answer: ${a}`),
      },
      { name: 'stop', desc: busy ? 'stop the reply (or esc)' : 'stop a reply while it streams', run: () => (busy ? stop() : toast('nothing to stop')) },
      {
        name: 'retry',
        desc: 'run the failed reply again',
        run: () => (state.session.turn.status === 'error' ? retry() : toast('nothing failed')),
      },
      { name: 'chats', desc: 'all your chats, by day (or c)', run: () => navigate({ kind: 'chats' }, { via: 'command' }) },
      { name: 'new', desc: 'start a new chat', run: newChat },
      { name: 'title', args: '<name>', desc: 'rename this chat', run: renameChat },
      { name: 'forest', desc: 'zoom out to all your chats', run: () => navigate({ kind: 'forest' }, { via: 'command' }) },
      {
        name: 'outline',
        desc: 'show the tree as an outline, or back',
        run: () => ui.setView(ui.view === 'tree' ? 'outline' : 'tree', 'command'),
      },
      {
        name: 'time',
        args: 'now|1d|1w|1m|3m',
        desc: 'what fades if you stop reviewing',
        run: (a) => (a.toLowerCase() in TIMES ? ui.setDays(TIMES[a.toLowerCase()]) : toast('/time takes now | 1d | 1w | 1m | 3m')),
      },
      {
        name: 'why',
        desc: 'why your last prompt got its label',
        run: () => {
          if (!lastUser) return;
          ui.setWhy(lastUser.id);
          dispatch({ type: 'flash', id: lastUser.id });
        },
      },
      {
        name: 'nudge',
        args: 'off|gentle|active',
        desc: 'how much arbor steps in',
        run: (a) => pick<NudgeLevel>(a, ['off', 'gentle', 'active'], (v) => (set({ nudge: v }), toast(`nudges: ${v}`)), 'nudge'),
      },
      { name: 'theme', args: 'system|light|dark', desc: 'colour theme', run: (a) => pick<Theme>(a, ['system', 'light', 'dark'], (v) => set({ theme: v }), 'theme') },
      {
        name: 'provider',
        args: 'scripted|arbor|own',
        desc: 'where answers come from (arbor: live claude, own: your model)',
        run: (a) => pick(a, ['scripted', 'arbor', 'own'] as const, (v) => (set({ provider: v }), toast(`answers: ${PROVIDER_TOAST[v]}`)), 'provider'),
      },
      {
        name: 'settings',
        desc: 'open the settings (or hold alt and point left)',
        run: () => (dispatch({ type: 'panel', open: true }), navigate({ kind: 'settings' }, { via: 'command' })),
      },
      { name: 'model', desc: 'set up your own model: endpoint, key, test', run: () => ui.setSheet('model', 'command') },
      {
        name: 'design',
        args: 'ascii|classic',
        desc: 'switch the design style',
        run: (a) => pick(a, ['ascii', 'classic'] as const, (v) => set({ design: v }), 'design'),
      },
      { name: 'squirrel', desc: s.mascot ? 'hide the squirrel' : 'show the squirrel', run: () => set({ mascot: !s.mascot }) },
      s.enabled
        ? { name: 'pause', desc: 'pause arbor: the plain chat, nothing labelled', run: () => set({ enabled: false }) }
        : { name: 'resume', desc: 'resume arbor', run: () => set({ enabled: true }) },
      // Accounts are a live-mode thing: the demo saves nothing.
      ...(mode === 'demo'
        ? []
        : account.account?.kind === 'account'
          ? [
              {
                name: 'logout',
                desc: `log out of ${account.account.username} on this browser`,
                run: () => (sync.pending ? toast('a moment: your last changes are still being saved') : account.logOut()),
              },
            ]
          : [
              { name: 'signup', desc: 'make an account from this guest: your chats come along', run: () => account.open('signup') },
              { name: 'login', desc: 'log in to an account (this browser switches to it)', run: () => account.open('login') },
            ]),
      // The demo's own resets; live chats are saved, so there /new starts afresh.
      ...(mode === 'demo'
        ? [
            {
              name: 'reset',
              desc: 'restart the demo conversation',
              run: () => (dispatch({ type: 'reset', empty: false }), ui.setDays(0), toast('demo reset')),
            },
            {
              name: 'empty',
              desc: 'start the demo from an empty chat',
              run: () => (dispatch({ type: 'reset', empty: true }), ui.setDays(0), toast('empty chat: watch the tree grow from a seed')),
            },
          ]
        : []),
      { name: 'concepts', desc: 'the interaction ideas in this design', run: () => ui.setSheet('concepts', 'command') },
      { name: 'intro', desc: 'what arbor is about, on one page', run: () => dispatch({ type: 'onboarding', open: true }) },
      { name: 'tour', desc: 'the guided tour, one idea at a time', run: () => startTour('command') },
    ] satisfies Cmd[];
  }, [state.settings, state.session.turn.status, messages, busy, dispatch, send, stop, retry, toast, ui, mode, newChat, renameChat, account, sync.pending, startTour, squirrel]);
}
