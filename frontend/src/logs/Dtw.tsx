import { useEffect, useMemo, useState } from 'react';
import { allVisits, eventsOfTypes, save } from './client';
import { Badge, LineKey, Matrix, MeanChart, PairChart, Sparkline } from './DtwCharts';
import type { Fail } from './Logs';
import { analyse, chatsFrom, COMPARED, DTW_TYPES, matrixCsv, metricsCsv, peopleFrom, personName, PROTOTYPE_NAME, type Analysis, type Extracted, type Pairs, type People } from './selfThinking';

export const DEFAULT_MIN_MESSAGES = 3;

/** The self-thinking panel: loads every `turn_sent` and `score` (and the visits, for who is who), then shows the analysis. */
export function Dtw({ token, fail }: { token: string; fail: Fail }) {
  const [data, setData] = useState<(Extracted & { people: People }) | null>(null);
  const [progress, setProgress] = useState({ what: 'messages and scores', n: 0 });
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const abort = new AbortController();
    setData(null);
    setError(null);
    setProgress({ what: 'messages and scores', n: 0 });
    const load = async () => {
      const events = await eventsOfTypes(token, DTW_TYPES, (n) => setProgress({ what: 'messages and scores', n }), abort.signal);
      const visits = await allVisits(token, (n) => setProgress({ what: 'visits (for participant ids)', n }), abort.signal);
      // Only the series are kept: the events' texts are not needed here.
      setData({ ...chatsFrom(events), people: peopleFrom(visits) });
    };
    load().catch((e) => {
      if (!abort.signal.aborted) fail(e, setError);
    });
    return () => abort.abort();
  }, [token, fail, attempt]);

  return (
    <div className="l-pad l-dtw">
      <header className="l-detail-head">
        <h2>self-thinking (DTW)</h2>
        <p className="l-dim">how much of the thinking was the student's, message by message, in every chat; the two prototypes side by side.</p>
        {data && (
          <button className="l-btn" onClick={() => setAttempt((n) => n + 1)}>
            reload
          </button>
        )}
      </header>
      {error ? (
        <p className="l-error" role="alert">
          could not load the events: {error}{' '}
          <button className="l-btn" onClick={() => setAttempt((n) => n + 1)}>
            retry
          </button>
        </p>
      ) : data ? (
        <Results {...data} />
      ) : (
        <p className="l-dim" role="status">
          loading {progress.what}… {progress.n}
        </p>
      )}
    </div>
  );
}

const points = (v: number | null) => (v === null ? '—' : v.toFixed(1));
const percentOf = (v: number | null) => (v === null ? '—' : `${Math.round(v)}%`);
/** A change in percentage points, with its sign. */
const change = (v: number | null) => (v === null ? '—' : `${Math.round(v) > 0 ? '+' : Math.round(v) < 0 ? '−' : '±'}${Math.abs(Math.round(v))}`);

export function Results({ chats, unplaced, people }: Extracted & { people: People }) {
  const [min, setMin] = useState(DEFAULT_MIN_MESSAGES);
  const [picked, setPicked] = useState<string[]>([]);
  const analysis = useMemo(() => analyse(chats, min), [chats, min]);
  // In the order picked; a chat the filter hides drops out of the comparison.
  const pair = picked.flatMap((key) => analysis.rows.filter((r) => r.chat.key === key).map((r) => r.chat));
  const pick = (key: string) => setPicked((p) => (p.includes(key) ? p.filter((k) => k !== key) : [...pair.map((c) => c.key), key].slice(-2)));
  const gaps = analysis.rows.reduce((n, r) => n + r.chat.gaps, 0);
  const sent = analysis.rows.reduce((n, r) => n + r.chat.sent, 0);
  const squirrel = analysis.rows.reduce((n, r) => n + r.chat.squirrel, 0);
  const unknown = analysis.rows.filter((r) => r.chat.prototype === 'unknown').length;

  if (!chats.length) return <p className="l-dim">no sent messages in the log yet.{unplaced > 0 && ` (${unplaced} name no chat.)`}</p>;
  return (
    <>
      <div className="l-filters">
        <label className="l-check">
          min. scored messages per chat
          <input className="l-input l-min" type="number" min="1" max="99" value={min} onChange={(e) => setMin(Math.max(1, Math.floor(Number(e.target.value)) || 1))} />
        </label>
        <span>
          <button className="l-btn" disabled={!analysis.rows.length} onClick={() => save(new Blob([metricsCsv(analysis, people)], { type: 'text/csv' }), 'arbor-dtw-chats.csv')}>
            chats (csv)
          </button>
          <button className="l-btn" disabled={!analysis.rows.length} onClick={() => save(new Blob([matrixCsv(analysis)], { type: 'text/csv' }), 'arbor-dtw-distances.csv')}>
            distance matrix (csv)
          </button>
        </span>
      </div>
      <p className="l-dim">
        {analysis.rows.length} of {chats.length} chats shown ({analysis.hidden} with fewer than {min}). in the shown ones {gaps} of {sent} sent messages have no thinking score and are skipped.
        {squirrel > 0 && ` squirrel ideas sent unchanged, left out as not the student’s thinking: ${squirrel}.`}
        {unplaced > 0 && ` sent messages that name no chat (in no series): ${unplaced}.`}
        {unknown > 0 && ` shown chats without a single known prototype (listed, but in no mean): ${unknown}.`}
      </p>
      <details className="l-how" open>
        <summary>how to read this</summary>
        <ul>
          <li>dynamic time warping (DTW) compares the shape and the level of two curves, letting one run ahead or lag. 0 = alike; distances are in percentage points, per matched pair.</li>
          <li>it is descriptive. it is not a significance test, and a smaller distance is not “better”. read it next to mean and trend, and mind n: a few chats can look like anything.</li>
          <li>a position is the n-th scored message, not a time. the percent is a model's judgement of the text (a relabel by the user does not change it).</li>
        </ul>
      </details>
      {!analysis.rows.length ? (
        <p className="l-dim">no chat has {min} scored messages: lower the minimum.</p>
      ) : (
        <>
          <section aria-labelledby="l-dtw-mean">
            <h3 id="l-dtw-mean">mean curve per prototype</h3>
            <GroupStats analysis={analysis} />
            <MeanChart analysis={analysis} />
            <p className="l-dim">
              the mean curve is a DTW barycenter (DBA): chats are warped onto each other before averaging, so its position 3 is not “the average third message”. it runs as far as at least two chats of the prototype go (the second longest chat); it starts from the most typical of the chats that long.
            </p>
          </section>
          <section aria-labelledby="l-dtw-chats">
            <h3 id="l-dtw-chats">chats · {analysis.rows.length}</h3>
            <p className="l-dim">
              tick two to compare them. trend: mean of the second half minus the first, in points. → A, → B: DTW distance to that mean curve (a chat is part of its own group's curve, which pulls that distance down).
            </p>
            <ChatTable analysis={analysis} people={people} picked={pair.map((c) => c.key)} onPick={pick} />
          </section>
          <div className="l-two">
            <section aria-labelledby="l-dtw-pair">
              <h3 id="l-dtw-pair">two chats and their warping path</h3>
              {pair.length === 2 ? (
                <PairChart key={`${pair[0].key}|${pair[1].key}`} a={pair[0]} b={pair[1]} />
              ) : (
                <p className="l-dim">{pair.length ? `${pair[0].label} is picked: tick one more chat.` : 'tick two chats in the list, or click a cell of the matrix.'}</p>
              )}
            </section>
            <section aria-labelledby="l-dtw-matrix">
              <h3 id="l-dtw-matrix">distance between every two chats</h3>
              <PairMeans analysis={analysis} />
              <Matrix analysis={analysis} selected={pair.map((c) => c.key)} onPick={(a, b) => setPicked([a, b])} />
            </section>
          </div>
        </>
      )}
    </>
  );
}

/** n, mean and trend next to the curves, per prototype. */
function GroupStats({ analysis }: { analysis: Analysis }) {
  return (
    <div className="l-tiles">
      {COMPARED.map((p) => {
        const g = analysis.groups[p];
        return (
          <div key={p} className="l-tile">
            <p>
              <LineKey prototype={p} /> {PROTOTYPE_NAME[p]}
            </p>
            <p className="l-dim">
              n = {g.chats} {g.chats === 1 ? 'chat' : 'chats'} from {g.users} {g.users === 1 ? 'user' : 'users'}
            </p>
            <dl>
              <dt>mean self-thinking</dt>
              <dd>{percentOf(g.mean)}</dd>
              <dt>mean trend</dt>
              <dd>{change(g.trend)}</dd>
            </dl>
          </div>
        );
      })}
    </div>
  );
}

function PairMeans({ analysis }: { analysis: Analysis }) {
  const items: [string, Pairs][] = [
    ['within A', analysis.within.live],
    ['within B', analysis.within.nolive],
    ['between A and B', analysis.between],
  ];
  return (
    <dl className="l-pairmeans">
      {items.map(([name, p]) => (
        <div key={name}>
          <dt>mean {name}</dt>
          <dd>
            <b>{points(p.mean)}</b> <span className="l-dim">{p.pairs} {p.pairs === 1 ? 'pair' : 'pairs'}</span>
          </dd>
        </div>
      ))}
    </dl>
  );
}

function ChatTable({ analysis, people, picked, onPick }: { analysis: Analysis; people: People; picked: string[]; onPick: (key: string) => void }) {
  return (
    <div className="l-tablebox">
      <table className="l-chats">
        <thead>
          <tr>
            <th scope="col">chat</th>
            <th scope="col">prototype</th>
            <th scope="col">participant / user</th>
            <th scope="col">curve 0–100%</th>
            <th scope="col">messages</th>
            <th scope="col">mean</th>
            <th scope="col">trend</th>
            <th scope="col">→ A</th>
            <th scope="col">→ B</th>
          </tr>
        </thead>
        <tbody>
          {analysis.rows.map(({ chat, mean, trend, to }) => (
            <tr key={chat.key} className={picked.includes(chat.key) ? 'on' : ''}>
              <th scope="row">
                <label>
                  <input type="checkbox" checked={picked.includes(chat.key)} onChange={() => onPick(chat.key)} aria-label={`compare chat ${chat.label}`} /> {chat.label}
                </label>
              </th>
              <td data-label="prototype">
                <Badge prototype={chat.prototype} mixed={chat.mixed} />
              </td>
              <td data-label="who" className="l-who" title={`user ${chat.userId}, conversation ${chat.conversationId}`}>
                {personName(people, chat.userId)}
              </td>
              <td data-label="curve">
                <Sparkline chat={chat} />
              </td>
              <td data-label="messages">
                {chat.values.length}
                {chat.gaps > 0 && <span className="l-dim"> +{chat.gaps} unscored</span>}
                {chat.squirrel > 0 && <span className="l-dim"> +{chat.squirrel} squirrel</span>}
              </td>
              <td data-label="mean">{percentOf(mean)}</td>
              <td data-label="trend">{change(trend)}</td>
              <td data-label="→ A">{points(to.live)}</td>
              <td data-label="→ B">{points(to.nolive)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
