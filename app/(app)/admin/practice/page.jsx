'use client';
// Practice mode: play each kind of event with a pretend truck, so staff learn what it looks like
// before a real one happens. Nothing here touches real trips, and no outside call or message is sent.
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { api } from '@/components/api';
import { Plate, Chip, StatusChip, Field, Seg, ErrorText, useAction } from '@/components/ui';

const EXPECT = {
  normal: 'Nothing should be raised. The truck arrives clean.',
  stop: 'ALERT at 10 minutes with a “call the driver” task, CRITICAL at 20. The truck is flagged.',
  short: 'ALERT after the fourth short halt: “4 short stops in 60 min”.',
  jam: 'WATCH only: “traffic jam for about 1.2 km”. The truck is not flagged.',
  rest: 'Nothing is raised: the stop is inside an authorised rest place and under its limit.',
  red: 'CRITICAL as soon as the truck has stood 90 seconds inside the red zone.',
  deviation: 'ALERT “Off the approved route”, then an unexplained stop. Needs an approved route between the two sites.',
  removed: 'CRITICAL “Tracker reports it was pulled off the truck”.',
  silent: 'WATCH after 15 silent minutes, ALERT (flag) after 45.',
  leave: 'ALERT “Left the destination without being received”.',
};

export default function Practice() {
  const [data, setData] = useState(null);
  const [scenario, setScenario] = useState('stop');
  const [factor, setFactor] = useState(60);
  const [last, setLast] = useState(null);
  const [run, busy, error, setError] = useAction();

  const load = () => api('/api/admin/sim').then(setData).catch((e) => setError(e.message));
  useEffect(() => {
    load();
    const t = setInterval(load, 3000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const play = () => run(async () => { setLast(await api('/api/admin/sim/demo', { method: 'POST', body: { scenario, factor } })); await load(); });
  const end = (id) => run(async () => { await api(`/api/trips/${id}/cancel`, { method: 'POST', body: { reason: 'practice run ended' } }); await load(); });

  return (
    <main className="page" style={{ maxWidth: 900 }}>
      <div className="page-head">
        <div>
          <h1>Practice <em>runs</em></h1>
          <p className="muted small">A pretend truck drives from your first loading site to your first unloading site. Open the control room in another tab, tick “Practice trips”, and watch.</p>
        </div>
        <Link className="btn ghost" href="/control">Open the control room</Link>
      </div>
      <ErrorText>{error}</ErrorText>
      <div className="card col">
        <Field label="What should happen on the way?">
          <div className="col gap-s">
            {data ? Object.entries(data.scenarios).map(([k, label]) => (
              <label key={k} className="check" style={{ borderColor: scenario === k ? 'var(--amber)' : undefined, background: scenario === k ? 'var(--amber-soft)' : undefined }}>
                <input type="radio" name="sc" checked={scenario === k} onChange={() => setScenario(k)} style={{ accentColor: 'var(--ink)' }} />
                <span>{label}</span>
              </label>
            )) : <p className="muted">Loading…</p>}
          </div>
        </Field>
        <div className="banner blue">You should see: {EXPECT[scenario]}</div>
        <Field label="Speed">
          <Seg value={factor} onChange={setFactor} options={[[20, 'Slow (1 min = 3 s)'], [60, 'Normal (1 min = 1 s)'], [300, 'Fast (5 min = 1 s)']]} />
        </Field>
        <button className="btn amber big" disabled={busy} onClick={play} data-testid="play">{busy ? 'Starting…' : 'Start the practice trip'}</button>
        {last ? <p className="small">Started <b className="num">{last.tripNo}</b>{last.via ? ` through “${last.via}”` : ''}. <Link href={`/trips/${last.tripId}`}>Open its trip sheet</Link></p> : null}
      </div>

      <h3 style={{ margin: '18px 0 8px' }}>Practice trips in progress</h3>
      {data && !data.trips.length ? <p className="muted small">None.</p> : null}
      <div className="col gap-s">
        {(data?.trips || []).map((t) => {
          const sim = data.running.find((r) => r.tripId === t._id);
          return (
            <div key={t._id} className={`card tight row ${t.flagged ? 'flag' : ''}`}>
              <Plate value={t.plate} />
              <span className="num small">{t.tripNo}</span>
              <StatusChip status={t.status} />
              {t.flagged ? <Chip kind="red">Flagged</Chip> : null}
              <span className="grow small muted">{sim ? `${sim.state} · ${sim.progress}% of the way` : 'finished playing'}</span>
              <Link className="btn ghost sm" href={`/trips/${t._id}`}>Trip sheet</Link>
              <button className="btn ghost sm" disabled={busy} onClick={() => end(t._id)}>End</button>
            </div>
          );
        })}
      </div>
    </main>
  );
}
