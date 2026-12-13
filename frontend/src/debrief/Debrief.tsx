import { useEffect, useMemo, useReducer, useRef, useState, type KeyboardEvent } from 'react';
import { study } from '../study/current';
import { childReply, gradeTopic, message, postEvents, whoAmI } from './calls';
import { answered, initial, pending, reduce, type State } from './flow';
import { ITEMS, answersComplete, emptyAnswers, type ItemAnswer } from './items';
import { DebriefLog, type SaveStatus } from './log';
import { MAX_QUESTIONS, TOPICS } from './topics';

/**
 * The study's debrief (IMPLEMENTATION_PLAN.md M15), at /debrief?pid=<participant>: a curious
 * five-year-old asks about both topics (at most MAX_QUESTIONS questions each), Sonnet grades the
 * answers out of sight, then the rating items. Everything goes into the participant's usage log.
 */

type Who = { state: 'checking' } | { state: 'ok'; participantId: string | null } | { state: 'failed'; error: string };

/** `?as=browser`: no participant id; the debrief goes to this browser's own arbor session. */
const asBrowser = () => new URLSearchParams(window.location.search).get('as') === 'browser';

export function Debrief() {
  if (!study.assigned && !asBrowser()) return <AskParticipant />;
  return <Run />;
}

/** No participant in the URL or saved in this browser: ask for one, then load the page with it. */
function AskParticipant() {
  const [pid, setPid] = useState('');
  const go = (search: string) => (window.location.search = search);
  return (
    <Page>
      <h1 className="d-title">arbor · debrief</h1>
      <p>which participant is this? (the id used in the study, e.g. p07)</p>
      <form
        className="d-row"
        onSubmit={(e) => {
          e.preventDefault();
          if (pid.trim()) go(`?pid=${encodeURIComponent(pid.trim())}`);
        }}
      >
        <input className="d-input" value={pid} onChange={(e) => setPid(e.target.value)} aria-label="participant id" autoFocus spellCheck={false} />
        <button className="d-btn" disabled={!pid.trim()}>
          continue
        </button>
      </form>
      <p className="d-dim">
        or <button className="d-link" onClick={() => go('?as=browser')}>use this browser’s arbor session</button> (no participant id).
      </p>
    </Page>
  );
}

function Run() {
  const [s, dispatch] = useReducer(reduce, initial);
  const [who, setWho] = useState<Who>({ state: 'checking' });
  const [saved, setSaved] = useState<SaveStatus>('saved');
  /** Grades still on their way: the last one may land after the participant is done. */
  const [grading, setGrading] = useState(0);
  const begun = useRef(0);
  const shownAt = useRef(0);
  // `prototype`: the condition the backend stored for this user (what they got in the study); the
  // browser's own study state is only a guess when the page was opened with a bare `?pid`.
  const envelope = useRef({ visit: crypto.randomUUID(), design: 'debrief', prototype: study.assigned ? (study.condition as string | null) : null });
  const log = useMemo(() => new DebriefLog({ post: postEvents, envelope: () => envelope.current, onStatus: setSaved }), []);

  useEffect(() => {
    whoAmI().then(
      (me) => {
        if (me.condition) envelope.current = { ...envelope.current, prototype: me.condition };
        setWho({ state: 'ok', participantId: me.participantId });
      },
      (e) => setWho({ state: 'failed', error: message(e) }),
    );
  }, []);

  // Aborted only when the page goes away; a call outlives the state change it causes itself.
  const unmount = useRef(new AbortController());
  useEffect(() => () => unmount.current.abort(), []);

  // The child's next words, when the state waits for them: one call per waiting state (`running`
  // names it), started again only after a failure and "try again".
  const want = pending(s);
  const running = useRef<string | null>(null);
  useEffect(() => {
    if (!want) return;
    const key = `${s.topic}:${s.turns.length}:${want}`;
    if (running.current === key) return;
    running.current = key;
    const closing = want === 'close';
    const signal = unmount.current.signal;
    dispatch({ type: 'child_start' });
    childReply(TOPICS[s.topic], s.turns, closing, (text) => dispatch({ type: 'child_delta', text }), signal).then(
      (text) => {
        shownAt.current = Date.now();
        dispatch({ type: 'child_done', text, closing });
      },
      (e) => {
        running.current = null;
        if (!signal.aborted) dispatch({ type: 'child_failed', message: message(e) });
      },
    );
  }, [want, s.topic, s.turns]);

  // A topic is over: log its end and grade it, out of sight (once per topic).
  const graded = useRef(new Set<number>());
  useEffect(() => {
    if (s.closing === null || graded.current.has(s.topic)) return;
    graded.current.add(s.topic);
    const topic = TOPICS[s.topic];
    const turns = s.turns.filter((t) => t.answer !== null);
    log.add('debrief_close', { topic: topic.id, text: s.closing, questions: turns.length, early: s.early });
    setGrading((g) => g + 1);
    gradeTopic(topic, turns)
      .then(
        ({ grade, model }) => {
          const { answers, ...overall } = grade;
          log.add('debrief_grade', { topic: topic.id, ...overall, answers: answers.length, model, error: null });
          for (const a of answers) log.add('debrief_answer_grade', { topic: topic.id, ...a });
        },
        (e) => log.add('debrief_grade', { topic: topic.id, detail: null, correctness: null, comment: '', answers: 0, model: null, error: message(e) }),
      )
      .finally(() => setGrading((g) => g - 1));
  }, [s.closing, s.topic, s.turns, s.early, log]);

  const start = () => {
    begun.current = Date.now();
    shownAt.current = Date.now();
    log.add('debrief_start', { topics: TOPICS.map((t) => t.id), participantId: study.participantId });
    dispatch({ type: 'start' });
  };

  const answer = (text: string) => {
    const n = s.turns.length;
    const last = s.turns.at(-1);
    if (!last || !text.trim()) return;
    log.add('debrief_turn', { topic: TOPICS[s.topic].id, n, question: last.question, answer: text.trim(), chars: text.trim().length, ms: Date.now() - shownAt.current });
    dispatch({ type: 'answer', text });
  };

  const submit = (answers: ItemAnswer[]) => {
    ITEMS.forEach((item, i) => {
      const a = answers[i];
      log.add('debrief_item', { item: item.n, text: item.text, value: a.value ?? 0, low: item.low, high: item.high, comment: a.comment.trim() });
    });
    log.add('debrief_done', { ms: Date.now() - begun.current });
    dispatch({ type: 'finish' });
  };

  // Closing the tab before everything is stored would lose answers: ask first.
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (log.unsent > 0 || grading > 0) e.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [log, grading]);

  return (
    <Page>
      <header className="d-head">
        <h1 className="d-title">arbor · debrief</h1>
        <span className="d-dim">
          {who.state === 'ok' ? (who.participantId ? `participant ${who.participantId}` : 'this browser’s session') : who.state === 'checking' ? 'connecting…' : ''}
        </span>
      </header>
      {who.state === 'failed' && (
        <p className="d-error" role="alert">
          could not reach the arbor backend: {who.error}. reload the page to try again.
        </p>
      )}
      {s.phase === 'intro' && <Intro onStart={start} ready={who.state === 'ok'} />}
      {s.phase === 'topic' && <Topic s={s} onAnswer={answer} onRetry={() => dispatch({ type: 'retry' })} onNext={() => ((shownAt.current = Date.now()), dispatch({ type: 'next' }))} />}
      {s.phase === 'items' && <Items onSubmit={submit} />}
      {s.phase === 'done' && <Done saved={grading > 0 && saved !== 'failed' ? 'saving' : saved} onRetry={() => void log.flush()} />}
      {s.phase !== 'done' && saved === 'failed' && (
        <p className="d-error" role="status">
          your last answer is not saved yet; it is tried again in a few seconds. <button className="d-link" onClick={() => void log.flush()}>try now</button>
        </p>
      )}
    </Page>
  );
}

function Page({ children }: { children: React.ReactNode }) {
  return (
    <div className="debrief">
      <main className="d-main">{children}</main>
    </div>
  );
}

function Intro({ onStart, ready }: { onStart: () => void; ready: boolean }) {
  return (
    <section className="d-intro">
      <p>thank you for studying with arbor! one last part, about ten minutes.</p>
      <p>
        a curious five-year-old has questions about the two topics you studied: first <b>{TOPICS[0].title}</b>, then <b>{TOPICS[1].title}</b>. answer in your own words, the way you would explain it to a child. there are no wrong answers here, and “i don’t know” is fine.
      </p>
      <p>after that, five short questions about how studying with arbor felt.</p>
      <button className="d-btn d-primary" onClick={onStart} disabled={!ready}>
        start
      </button>
    </section>
  );
}

function Topic({ s, onAnswer, onRetry, onNext }: { s: State; onAnswer: (text: string) => void; onRetry: () => void; onNext: () => void }) {
  const topic = TOPICS[s.topic];
  const [draft, setDraft] = useState('');
  const box = useRef<HTMLTextAreaElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const waiting = s.turns.at(-1)?.answer === null && s.streaming === null && s.closing === null;
  const n = s.turns.length;

  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end', behavior: 'smooth' });
    if (waiting) box.current?.focus();
  }, [n, s.streaming, s.closing, waiting]);

  const send = () => {
    if (!draft.trim()) return;
    onAnswer(draft);
    setDraft('');
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      send();
    }
  };

  return (
    <section className="d-topic" aria-label={topic.title}>
      <p className="d-dim">
        topic {s.topic + 1} of {TOPICS.length} · {topic.title}
      </p>
      <ol className="d-log">
        {s.turns.map((t, i) => (
          <li key={i}>
            <p className="d-child">
              <span className="d-who">kid</span> {t.question}
            </p>
            {t.answer !== null && (
              <p className="d-you">
                <span className="d-who">you</span> {t.answer}
              </p>
            )}
          </li>
        ))}
        {s.streaming !== null && (
          <li>
            <p className="d-child" aria-live="polite">
              <span className="d-who">kid</span> {s.streaming || <span className="d-dim">thinking…</span>}
            </p>
          </li>
        )}
        {s.closing !== null && (
          <li>
            <p className="d-child">
              <span className="d-who">kid</span> {s.closing}
            </p>
          </li>
        )}
      </ol>
      {s.error !== null && (
        <p className="d-error" role="alert">
          the kid did not answer ({s.error}). <button className="d-link" onClick={onRetry}>try again</button>
        </p>
      )}
      {waiting && (
        <div className="d-answer">
          <label className="d-dim" htmlFor="d-answer">
            your answer · question {n} of at most {MAX_QUESTIONS} · ↵ send, shift+↵ new line
          </label>
          <textarea id="d-answer" ref={box} className="d-input" rows={4} value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={onKey} />
          <button className="d-btn d-primary" onClick={send} disabled={!draft.trim()}>
            send
          </button>
        </div>
      )}
      {s.closing !== null && (
        <button className="d-btn d-primary" onClick={onNext} autoFocus>
          {s.topic + 1 < TOPICS.length ? 'next topic' : 'on to the last questions'}
        </button>
      )}
      <div ref={end} />
      <p className="d-dim d-count">{answered(s.turns)} answered</p>
    </section>
  );
}

function Items({ onSubmit }: { onSubmit: (answers: ItemAnswer[]) => void }) {
  const [answers, setAnswers] = useState<ItemAnswer[]>(emptyAnswers);
  const set = (i: number, patch: Partial<ItemAnswer>) => setAnswers((all) => all.map((a, j) => (j === i ? { ...a, ...patch } : a)));
  const done = answersComplete(answers);
  return (
    <form
      className="d-items"
      onSubmit={(e) => {
        e.preventDefault();
        if (done) onSubmit(answers);
      }}
    >
      <p>how did studying with arbor feel? pick a number for each, and add a comment if you like.</p>
      {ITEMS.map((item, i) => (
        <fieldset key={item.n} className="d-item">
          <legend>
            {item.n}. {item.text}
          </legend>
          <div className="d-scale" role="radiogroup" aria-label={item.text}>
            <span className="d-end d-low">{item.low}</span>
            {[1, 2, 3, 4, 5].map((v) => (
              <label key={v} className={`d-point${answers[i].value === v ? ' on' : ''}`}>
                <input type="radio" name={`item-${item.n}`} value={v} checked={answers[i].value === v} onChange={() => set(i, { value: v })} />
                <span>{v}</span>
                {v === 3 && item.mid && <small className="d-mid">{item.mid}</small>}
              </label>
            ))}
            <span className="d-end d-high">{item.high}</span>
          </div>
          <input className="d-input" placeholder="comment (optional)" value={answers[i].comment} onChange={(e) => set(i, { comment: e.target.value })} aria-label={`comment on: ${item.text}`} />
        </fieldset>
      ))}
      <button className="d-btn d-primary" disabled={!done}>
        submit
      </button>
      {!done && <p className="d-dim">pick a number for every question to submit.</p>}
    </form>
  );
}

function Done({ saved, onRetry }: { saved: SaveStatus; onRetry: () => void }) {
  return (
    <section className="d-done">
      <p>thank you, you’re done! you can close this tab.</p>
      <p className={saved === 'failed' ? 'd-error' : 'd-dim'} role="status">
        {saved === 'saved' ? 'everything is saved.' : saved === 'saving' ? 'saving…' : 'not everything is saved yet: keep this tab open.'}{' '}
        {saved === 'failed' && (
          <button className="d-link" onClick={onRetry}>
            try again
          </button>
        )}
      </p>
    </section>
  );
}
