import { useState } from 'react';
import { save, tableCsv } from './client';
import type { Fail } from './Logs';
import { buildReport, eventsFromCsv, STUDY_DEFAULTS, usageFromCsv, usersFromCsv, type Report, type ReportOptions } from './report';
import { zip } from './zip';

/**
 * "for the report": one zip with the tidy tables of the study (report.ts), made in the browser
 * from three whole-table exports. Defaults are the study's: from 9 Dec, participants only, the tip
 * at 13 Dec 12:00 UTC, no texts.
 */
export function ReportExport({ token, fail }: { token: string; fail: Fail }) {
  const [o, setO] = useState<ReportOptions>(STUDY_DEFAULTS);
  const [exclude, setExclude] = useState('');
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<Report | null>(null);
  const set = <K extends keyof ReportOptions>(k: K, v: ReportOptions[K]) => setO((x) => ({ ...x, [k]: v }));

  const run = async () => {
    setError(null);
    setDone(null);
    try {
      setStatus('loading events, users and usage…');
      const [events, users, usage] = await Promise.all((['events', 'users', 'usage'] as const).map(async (t) => (await tableCsv(token, t)).text()));
      setStatus('building the tables…');
      // Let the status paint before the (synchronous) work.
      await new Promise((r) => setTimeout(r, 0));
      const now = new Date();
      const options = { ...o, exclude: exclude.split(/[\s,;]+/).filter(Boolean) };
      const report = buildReport(eventsFromCsv(events), usersFromCsv(users), usageFromCsv(usage), options, now, { events, users, usage });
      const stamp = now.toISOString().slice(0, 16).replace(':', '');
      save(new Blob([zip(report.files, now)], { type: 'application/zip' }), `arbor-report-${stamp}${o.includeTexts ? '-PRIVATE' : ''}.zip`);
      setDone(report);
    } catch (e) {
      fail(e, setError);
    } finally {
      setStatus(null);
    }
  };

  const n = (g: string) => done?.participants.filter((p) => p.group === g).length ?? 0;
  const pp = (v: number | null) => (v === null ? '—' : v.toFixed(1));
  return (
    <div className="l-downloads l-report">
      <h2>for the report (zip)</h2>
      <p className="l-dim">one row per participant and per sent message, the debrief, A vs B with tests, and a readme that explains every column.</p>
      <label className="l-check">
        from
        <input className="l-input" type="date" value={o.from ?? ''} onChange={(e) => set('from', e.target.value || null)} />
      </label>
      <label className="l-check">
        to (incl.)
        <input className="l-input" type="date" value={o.to ?? ''} onChange={(e) => set('to', e.target.value || null)} />
      </label>
      <label className="l-check">
        tip live at (utc)
        <input className="l-input" value={o.tipAt} onChange={(e) => set('tipAt', e.target.value)} spellCheck={false} />
      </label>
      <label className="l-check">
        <input type="checkbox" checked={o.onlyParticipants} onChange={(e) => set('onlyParticipants', e.target.checked)} />
        only users with a participant id
      </label>
      <label className="l-check l-report-wide">
        leave out ids (pilots, team)
        <input className="l-input" value={exclude} onChange={(e) => setExclude(e.target.value)} placeholder="p01, pilot2" spellCheck={false} />
      </label>
      <label className="l-check">
        <input type="checkbox" checked={o.includeTexts} onChange={(e) => set('includeTexts', e.target.checked)} />
        include texts and raw tables (private)
      </label>
      {o.includeTexts && <p className="l-error">the zip will hold participants’ own words: keep it in research/exports/, never share or commit it.</p>}
      <p>
        <button className="l-btn" onClick={() => void run()} disabled={status !== null || Number.isNaN(Date.parse(o.tipAt))}>
          {status ? 'working…' : 'export for the report'}
        </button>
      </p>
      {status && (
        <p className="l-dim" role="status">
          {status}
        </p>
      )}
      {error && (
        <p className="l-error" role="alert">
          {error}
        </p>
      )}
      {done && (
        <p className="l-dim" role="status">
          saved: {done.participants.length} participants (A {n('A')}, B {n('B')}), {done.dropped.length} users left out. mean thinking A {pp(done.primary.meanA)} vs B {pp(done.primary.meanB)}
          {done.primary.pU !== null && `, mann-whitney p ${done.primary.pU.toFixed(3)}`}. details in README.txt.
        </p>
      )}
    </div>
  );
}
