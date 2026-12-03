import { useCallback, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { dtw } from './dtw';
import { COMPARED, PROTOTYPE_NAME, type Analysis, type Chat, type Prototype } from './selfThinking';

/**
 * The charts of the self-thinking panel, as inline SVG drawn at the width they get (so text keeps
 * its size on a phone). A prototype is told by colour AND by line style and marker: A solid with
 * circles, B dashed with squares, unknown dotted. Colours are the `--proto-*` tokens of logs.css.
 */

const CLASS: Record<Prototype, string> = { live: 'l-pa', nolive: 'l-pb', unknown: 'l-pu' };
const LETTER: Record<Prototype, string> = { live: 'A', nolive: 'B', unknown: '?' };

/** The width of the box the ref is on. */
function useWidth(fallback: number) {
  const [width, setWidth] = useState(fallback);
  const watcher = useRef<ResizeObserver | null>(null);
  const ref = useCallback((box: HTMLDivElement | null) => {
    watcher.current?.disconnect();
    if (!box || typeof ResizeObserver === 'undefined') return;
    watcher.current = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    watcher.current.observe(box);
  }, []);
  return [ref, width] as const;
}

/** A short piece of the prototype's line, with its marker: the legend's key. */
export function LineKey({ prototype, hollow = false }: { prototype: Prototype; hollow?: boolean }) {
  return (
    <svg className={`l-key ${CLASS[prototype]}`} width="30" height="10" aria-hidden="true">
      <line className="l-line" x1="1" y1="5" x2="29" y2="5" />
      <Marker prototype={prototype} x={15} y={5} hollow={hollow} />
    </svg>
  );
}

export function Badge({ prototype, mixed = false }: { prototype: Prototype; mixed?: boolean }) {
  return (
    <span className={`l-badge ${CLASS[prototype]}`} title={mixed ? 'this chat has events of both prototypes' : PROTOTYPE_NAME[prototype]}>
      {mixed ? 'mixed' : prototype === 'unknown' ? 'unknown' : `${LETTER[prototype]} · ${prototype === 'live' ? 'live' : 'no live'}`}
    </span>
  );
}

function Marker({ prototype, x, y, hollow = false }: { prototype: Prototype; x: number; y: number; hollow?: boolean }) {
  const cls = `l-marker${hollow ? ' hollow' : ''}`;
  return prototype === 'nolive' ? <rect className={cls} x={x - 3.5} y={y - 3.5} width="7" height="7" /> : <circle className={cls} cx={x} cy={y} r="4" />;
}

const M = { top: 10, right: 34, bottom: 34, left: 38 };

/** The frame of both line charts: x = message position 1..count, y = self-thinking 0..100 %. */
function scales(width: number, height: number, count: number) {
  const inner = Math.max(40, width - M.left - M.right);
  const x = (i: number) => M.left + (count > 1 ? (i / (count - 1)) * inner : inner / 2);
  const y = (v: number) => M.top + (1 - v / 100) * (height - M.top - M.bottom);
  return { x, y, inner };
}

const line = (values: readonly number[], x: (i: number) => number, y: (v: number) => number) => values.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join('');

function Axes({ width, height, count }: { width: number; height: number; count: number }) {
  const { x, y, inner } = scales(width, height, count);
  const step = Math.max(1, Math.ceil(count / Math.max(2, Math.floor(inner / 36))));
  return (
    <g className="l-axes">
      {[0, 25, 50, 75, 100].map((v) => (
        <g key={v}>
          <line className={v ? 'l-gridline' : 'l-baseline'} x1={M.left} x2={M.left + inner} y1={y(v)} y2={y(v)} />
          <text x={M.left - 6} y={y(v) + 4} textAnchor="end">
            {v}%
          </text>
        </g>
      ))}
      {Array.from({ length: count }, (_, i) => i)
        .filter((i) => i % step === 0)
        .map((i) => (
          <text key={i} x={x(i)} y={height - M.bottom + 15} textAnchor="middle">
            {i + 1}
          </text>
        ))}
      <text x={M.left + inner / 2} y={height - 3} textAnchor="middle">
        message position
      </text>
    </g>
  );
}

/** Where two line-end labels would sit on top of each other, push them apart. */
function apart(ends: number[]): number[] {
  if (ends.length < 2 || Math.abs(ends[0] - ends[1]) >= 12) return ends;
  const middle = (ends[0] + ends[1]) / 2;
  const up = ends[0] <= ends[1] ? -6 : 6;
  return [middle + up, middle - up];
}

/** Arrow keys and the pointer pick a message position. */
function usePosition(width: number, count: number) {
  const [at, setAt] = useState<number | null>(null);
  const { inner } = scales(width, 0, count);
  const point = (e: PointerEvent<SVGSVGElement>) => {
    const px = e.clientX - e.currentTarget.getBoundingClientRect().left;
    setAt(Math.max(0, Math.min(count - 1, Math.round(((px - M.left) / inner) * (count - 1)))));
  };
  const key = (e: KeyboardEvent) => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    setAt((i) => Math.max(0, Math.min(count - 1, (i ?? -step) + step)));
  };
  return { at: at !== null && at < count ? at : null, point, key, leave: () => setAt(null) };
}

const pct = (v: number) => `${Math.round(v)}%`;

/** (1) The barycenter of each prototype, with its chats faint behind. */
export function MeanChart({ analysis }: { analysis: Analysis }) {
  const [ref, width] = useWidth(720);
  const height = width < 500 ? 220 : 280;
  const members = analysis.rows.filter((r) => r.chat.prototype !== 'unknown');
  const means = COMPARED.flatMap((p) => (analysis.groups[p].barycenter ? [{ prototype: p, values: analysis.groups[p].barycenter! }] : []));
  const count = Math.max(1, ...members.map((r) => r.chat.values.length));
  const { x, y } = scales(width, height, count);
  const { at, point, key, leave } = usePosition(width, count);
  const ends = apart(means.map((m) => y(m.values[m.values.length - 1])));
  if (!means.length) return <p className="l-dim">no chat of a known prototype to average.</p>;
  return (
    <div ref={ref} className="l-chart">
      <p className="l-legendline">
        {means.map((m) => (
          <span key={m.prototype}>
            <LineKey prototype={m.prototype} /> {PROTOTYPE_NAME[m.prototype]}, n = {analysis.groups[m.prototype].chats}
          </span>
        ))}
        <span className="l-dim">thick: mean curve (DBA) · faint: single chats</span>
      </p>
      <svg
        width={width}
        height={height}
        role="img"
        aria-label={`mean self-thinking curve per prototype over message position. ${means.map((m) => `${PROTOTYPE_NAME[m.prototype]}: ${m.values.map(pct).join(', ')}`).join('. ')}`}
        tabIndex={0}
        onPointerMove={point}
        onPointerDown={point}
        onPointerLeave={leave}
        onKeyDown={key}
      >
        <Axes width={width} height={height} count={count} />
        {members.map(({ chat }) => (
          <g key={chat.key} className={`l-faint ${CLASS[chat.prototype]}`}>
            {chat.values.length > 1 ? <path className="l-line" d={line(chat.values, x, y)} /> : <circle cx={x(0)} cy={y(chat.values[0])} r="2" />}
          </g>
        ))}
        {at !== null && <line className="l-cross" x1={x(at)} x2={x(at)} y1={M.top} y2={height - M.bottom} />}
        {means.map((m, k) => (
          <g key={m.prototype} className={`l-meanline ${CLASS[m.prototype]}`}>
            <path className="l-line" d={line(m.values, x, y)} />
            {m.values.map((v, i) => (
              <Marker key={i} prototype={m.prototype} x={x(i)} y={y(v)} />
            ))}
            <text className="l-endlabel" x={x(m.values.length - 1) + 9} y={ends[k] + 4}>
              {LETTER[m.prototype]}
            </text>
          </g>
        ))}
      </svg>
      <p className="l-readout" aria-live="polite">
        {at === null ? (
          <span className="l-dim">point at the chart (or focus it and use ← →) to read a position.</span>
        ) : (
          <>
            position {at + 1}:{' '}
            {means.map((m, k) => (
              <span key={m.prototype}>
                {k > 0 && ' · '}
                <b>{m.values[at] === undefined ? 'no point' : pct(m.values[at])}</b> {LETTER[m.prototype]} mean ({members.filter((r) => r.chat.prototype === m.prototype && r.chat.values.length > at).length} chats this long)
              </span>
            ))}
          </>
        )}
      </p>
      <details>
        <summary>mean curves as a table</summary>
        <div className="l-scroll">
          <table className="l-numbers">
            <thead>
              <tr>
                <th scope="col">position</th>
                {means.map((m) => (
                  <th scope="col" key={m.prototype}>
                    {LETTER[m.prototype]} mean
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {Array.from({ length: Math.max(...means.map((m) => m.values.length)) }, (_, i) => (
                <tr key={i}>
                  <th scope="row">{i + 1}</th>
                  {means.map((m) => (
                    <td key={m.prototype}>{m.values[i] === undefined ? '—' : m.values[i].toFixed(1)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

/** One chat's curve in a table row; 0..100 % over its own length. */
export function Sparkline({ chat }: { chat: Chat }) {
  const x = (i: number) => (chat.values.length > 1 ? 3 + (i / (chat.values.length - 1)) * 84 : 45);
  const y = (v: number) => 3 + (1 - v / 100) * 18;
  const last = chat.values.length - 1;
  return (
    <svg className={`l-spark ${CLASS[chat.prototype]}`} width="90" height="24" role="img" aria-label={`self-thinking per message: ${chat.values.map(pct).join(', ')}`}>
      <line className="l-gridline" x1="0" x2="90" y1={y(50)} y2={y(50)} />
      <path className="l-line" d={line(chat.values, x, y)} />
      <circle className="l-marker" cx={x(last)} cy={y(chat.values[last])} r="2.5" />
    </svg>
  );
}

/** (4) Two chats and which message of one DTW matched with which of the other. */
export function PairChart({ a, b }: { a: Chat; b: Chat }) {
  const [ref, width] = useWidth(520);
  const height = width < 500 ? 220 : 260;
  const count = Math.max(a.values.length, b.values.length);
  const { x, y } = scales(width, height, count);
  const { at, point, key, leave } = usePosition(width, count);
  const align = dtw(a.values, b.values)!;
  const two = [a, b];
  const ends = apart(two.map((c) => y(c.values[c.values.length - 1])));
  const matched = at === null ? [] : align.path.filter(([i]) => i === at);
  return (
    <div ref={ref} className="l-chart">
      <p>
        <b>{align.normalized.toFixed(1)}</b> points normalised DTW distance <span className="l-dim">({align.distance.toFixed(0)} summed over {align.path.length} matches)</span>
      </p>
      <p className="l-legendline">
        {two.map((c, k) => (
          <span key={c.key}>
            <LineKey prototype={c.prototype} hollow={k === 1} /> {c.label} ({k ? 'hollow' : 'filled'} markers)
          </span>
        ))}
        <span className="l-dim">thin grey: matched messages</span>
      </p>
      <svg
        width={width}
        height={height}
        role="img"
        aria-label={`chats ${a.label} and ${b.label} with their warping path. ${two.map((c) => `${c.label}: ${c.values.map(pct).join(', ')}`).join('. ')}`}
        tabIndex={0}
        onPointerMove={point}
        onPointerDown={point}
        onPointerLeave={leave}
        onKeyDown={key}
      >
        <Axes width={width} height={height} count={count} />
        {align.path.map(([i, j]) => (
          <line key={`${i}-${j}`} className={`l-warp${at === i ? ' on' : ''}`} x1={x(i)} y1={y(a.values[i])} x2={x(j)} y2={y(b.values[j])} />
        ))}
        {two.map((c, k) => (
          <g key={c.key} className={`l-meanline ${CLASS[c.prototype]}`}>
            <path className="l-line" d={line(c.values, x, y)} />
            {c.values.map((v, i) => (
              <Marker key={i} prototype={c.prototype} x={x(i)} y={y(v)} hollow={k === 1} />
            ))}
            <text className="l-endlabel" x={x(c.values.length - 1) + 7} y={ends[k] + 4}>
              {c.label}
            </text>
          </g>
        ))}
      </svg>
      <p className="l-readout" aria-live="polite">
        {at === null || !matched.length ? (
          <span className="l-dim">{at === null ? 'point at a position to see its matches.' : `${a.label} has no message ${at + 1}.`}</span>
        ) : (
          <>
            {a.label} message {at + 1} (<b>{pct(a.values[at])}</b>) ↔ {b.label} {matched.map(([, j]) => `message ${j + 1} (${pct(b.values[j])})`).join(', ')}
          </>
        )}
      </p>
    </div>
  );
}

const GAP = 8;
const LABEL = 30;

/** (3) Normalised DTW between every two chats, grouped by prototype. Stronger ink = further apart. */
export function Matrix({ analysis, selected, onPick }: { analysis: Analysis; selected: string[]; onPick: (a: string, b: string) => void }) {
  const [ref, width] = useWidth(520);
  const [over, setOver] = useState<[number, number] | null>(null);
  const { rows, matrix } = analysis;
  const groups = rows.reduce<{ prototype: Prototype; from: number; size: number }[]>((all, r, i) => {
    const last = all[all.length - 1];
    if (last?.prototype === r.chat.prototype) last.size++;
    else all.push({ prototype: r.chat.prototype, from: i, size: 1 });
    return all;
  }, []);
  const cell = Math.max(9, Math.min(34, Math.floor((width - LABEL - GAP * (groups.length - 1)) / Math.max(1, rows.length))));
  const place = (i: number) => LABEL + i * cell + GAP * groups.findIndex((g) => i >= g.from && i < g.from + g.size);
  const size = rows.length ? place(rows.length - 1) + cell : 0;
  const max = Math.max(0, ...matrix.flat());
  const ink = (d: number) => 0.05 + (max ? d / max : 0) * 0.85;
  const labelled = cell >= 18;
  const read = over && over[0] < rows.length && over[1] < rows.length ? over : null;
  return (
    <div ref={ref} className="l-chart">
      <p className="l-scale">
        <span>0</span>
        {[0, 0.25, 0.5, 0.75, 1].map((t) => (
          <i key={t} style={{ opacity: ink(t * max) }} />
        ))}
        <span>{max.toFixed(1)} points</span>
        <span className="l-dim">stronger = less alike</span>
      </p>
      <p className="l-legendline l-dim">
        blocks, top to bottom and left to right:{' '}
        {groups.map((g) => (
          <span key={g.prototype}>
            <LineKey prototype={g.prototype} /> {PROTOTYPE_NAME[g.prototype]}
          </span>
        ))}
      </p>
      <div className="l-scroll">
        <svg width={size} height={size} role="img" aria-label="matrix of normalised DTW distances between the chats; the same numbers are in the distance matrix csv" onPointerLeave={() => setOver(null)}>
          {rows.map((r, i) =>
            labelled ? (
              <g key={r.chat.key} className="l-axes">
                <text x={LABEL - 5} y={place(i) + cell / 2 + 4} textAnchor="end">
                  {r.chat.label}
                </text>
                <text x={place(i) + cell / 2} y={LABEL - 6} textAnchor="middle">
                  {r.chat.label}
                </text>
              </g>
            ) : null,
          )}
          {rows.map((r, i) =>
            rows.map((s, j) => (
              <rect
                key={`${r.chat.key}|${s.chat.key}`}
                className={`l-cell${selected.includes(r.chat.key) && selected.includes(s.chat.key) && i !== j ? ' on' : ''}${read && read[0] === i && read[1] === j ? ' over' : ''}`}
                x={place(j) + 1}
                y={place(i) + 1}
                width={cell - 2}
                height={cell - 2}
                fillOpacity={ink(matrix[i][j])}
                onPointerEnter={() => setOver([i, j])}
                onClick={() => {
                  setOver([i, j]);
                  if (i !== j) onPick(r.chat.key, s.chat.key);
                }}
              />
            )),
          )}
        </svg>
      </div>
      <p className="l-readout" aria-live="polite">
        {read ? (
          <>
            {rows[read[0]].chat.label} ↔ {rows[read[1]].chat.label}: <b>{matrix[read[0]][read[1]].toFixed(1)}</b> points
          </>
        ) : (
          <span className="l-dim">point at a cell to read it; click it to compare the two chats.</span>
        )}
      </p>
    </div>
  );
}
