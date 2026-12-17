'use client';
// Scorecards: drivers, transporters, trucks and trackers, each on one line with a score out of 100.
// Lowest score first, because those are the ones to act on.
import { useEffect, useState } from 'react';
import { api, useMe } from '@/components/api';
import { Modal, Field, ErrorText, useAction } from '@/components/ui';
import { toast } from '@/components/Toaster';
import { Gift } from 'lucide-react';

// Points earned by clean trips, and paying some of them out (money, fuel, a gift). Every payout is logged.
function Payout({ who, onClose }) {
  const [d, setD] = useState(null);
  const [f, setF] = useState({ points: '', amount: '', note: '' });
  const [run, busy, error] = useAction();
  const load = () => api(`/api/rewards/${who.phone}`).then(setD).catch(() => {});
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Modal title={`Reward points: ${who.name}`} onClose={onClose}>
      {!d ? <p className="empty">Loading…</p> : (
        <div className="col">
          <div className="grid g3"><div className="card tight"><small className="muted">Earned</small><b className="num" style={{ display: 'block', fontSize: '1.4rem' }}>{d.earned}</b><small className="muted">{d.clean} clean trips × {d.per}</small></div><div className="card tight"><small className="muted">Paid out</small><b className="num" style={{ display: 'block', fontSize: '1.4rem' }}>{d.used}</b></div><div className="card tight ok"><small className="muted">Left</small><b className="num" style={{ display: 'block', fontSize: '1.4rem' }}>{d.left}</b></div></div>
          <div className="grid g2"><Field label="Points to pay out"><input type="number" className="num" value={f.points} onChange={(e) => setF({ ...f, points: e.target.value })} data-testid="redeem-points" /></Field><Field label="Paid as (₹, optional)"><input type="number" className="num" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field></div>
          <Field label="Note" hint="Cash, fuel slip, gift, bank transfer number…"><input type="text" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
          <ErrorText>{error}</ErrorText>
          <button className="btn amber" disabled={busy || !(Number(f.points) > 0)} onClick={() => run(async () => { await api(`/api/rewards/${who.phone}/redeem`, { method: 'POST', body: { ...f, name: who.name } }); toast(`${f.points} points paid out to ${who.name}`); setF({ points: '', amount: '', note: '' }); await load(); })} data-testid="redeem">Pay out</button>
          {d.items.length ? <div className="col gap-s">{d.items.map((r) => <div key={r._id} className="listrow small"><b className="num">{r.points} pts</b><span className="grow">{r.amount ? `₹${r.amount} · ` : ''}{r.note}</span><span className="muted">{r.byName} · {new Date(r.at).toLocaleDateString('en-IN')}</span></div>)}</div> : null}
        </div>
      )}
    </Modal>
  );
}
import { Plate, Chip, Seg, PageHead } from '@/components/ui';
import { ago } from '@/lib/format';

const kind = (s) => (s >= 80 ? 'green' : s >= 60 ? 'amber' : 'red');
const Score = ({ v }) => <div className="row gap-s" style={{ flexWrap: 'nowrap' }}><div className={`meter ${kind(v) === 'red' ? 'red' : kind(v) === 'green' ? 'green' : ''}`} style={{ width: 70 }}><i style={{ width: `${Math.max(4, v)}%` }} /></div><Chip kind={kind(v)}>{v}</Chip></div>;

function People({ rows, first, plate, points, onPay }) {
  return (
    <div className="card scroll-x" style={{ padding: 0 }}>
      <table className="t">
        <thead><tr><th>{first}</th><th className="right">Trips</th><th className="right">Clean</th><th className="right">Flagged</th><th className="right">Unexplained stops</th><th className="right">Short kg</th><th className="right">Over limit</th><th className="right">Calls answered</th>{points ? <th className="right">Reward points</th> : null}<th className="right">Driving</th><th>Score</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key}>
              <td>{plate ? <Plate value={r.name} /> : <><b>{r.name}</b>{r.phone ? <span className="num small muted"> · {r.phone}</span> : null}</>} {r.blocked ? <Chip kind="red">Blacklisted</Chip> : r.watch ? <Chip kind="amber">Watch-list</Chip> : null}{r.consent === false ? <Chip>no consent on file</Chip> : null}</td>
              <td className="right num">{r.trips}</td><td className="right num">{r.clean}</td>
              <td className="right num" style={{ color: r.flagged ? 'var(--red)' : undefined }}>{r.flagged}</td>
              <td className="right num">{r.stops}</td><td className="right num">{r.shortKg.toLocaleString('en-IN')}<span className="muted small"> ({r.shortPct}%)</span></td><td className="right num">{r.over}</td>
              <td className="right num">{r.calls ? `${r.answered} of ${r.calls}` : '—'}</td>{points ? <td className="right num nowrap"><b>{r.points}</b>{onPay && r.phone ? <button type="button" className="iconbtn sm" style={{ marginLeft: 6, width: 30, height: 30, display: 'inline-grid' }} title="Pay out points" onClick={() => onPay(r)}><Gift size={14} /></button> : null}</td> : null}
              <td className="right">{r.driving ? <Chip kind={kind(r.driving.score)}>{r.driving.score}</Chip> : <span className="muted small">—</span>}</td>
              <td><Score v={r.score} /></td>
            </tr>
          ))}
        </tbody>
      </table>
      {!rows.length ? <p className="empty">No trips in this period.</p> : null}
    </div>
  );
}

// How each driver drives, from the tracker's speed and heading: hard braking, sudden speed-ups, sharp turns at
// speed and time over the speed limit. Roughest first.
function Driving({ rows, trucks }) {
  const [who, setWho] = useState('drivers');
  const list = (who === 'drivers' ? rows : trucks).filter((r) => r.driving).sort((a, b) => a.driving.score - b.driving.score);
  return (
    <div className="col" style={{ gap: 10 }}>
      <div className="row" style={{ gap: 10 }}>
        <Seg value={who} onChange={setWho} options={[['drivers', 'Drivers'], ['trucks', 'Trucks']]} />
        <p className="small muted grow">Driving score out of 100, from the tracker: each hard brake, sudden speed-up and sharp turn counts against it per 100 km, and so does time over the speed limit. Rough driving wears the truck and often goes with unplanned stops.</p>
      </div>
      <div className="card scroll-x" style={{ padding: 0 }}>
        <table className="t">
          <thead><tr><th>{who === 'drivers' ? 'Driver' : 'Truck'}</th><th className="right">Trips</th><th className="right">Km</th><th className="right">Hard brakes</th><th className="right">Speed-ups</th><th className="right">Sharp turns</th><th className="right">Min over limit</th><th className="right">Per 100 km</th><th>Driving score</th></tr></thead>
          <tbody>
            {list.map((r) => (
              <tr key={r.key}>
                <td className="nowrap">{who === 'trucks' ? <Plate value={r.name} /> : <><b>{r.name}</b>{r.phone ? <div className="num small muted">{r.phone}</div> : null}</>}</td>
                <td className="right num">{r.driving.trips}</td><td className="right num">{Math.round(r.driving.km).toLocaleString('en-IN')}</td>
                <td className="right num">{r.driving.brakes}</td><td className="right num">{r.driving.speedUps}</td><td className="right num">{r.driving.turns}</td>
                <td className="right num">{r.driving.overMin}</td><td className="right num">{r.driving.per100 ?? '—'}</td>
                <td className="nowrap"><Score v={r.driving.score} /><div className="small muted">{r.driving.grade}</div></td>
              </tr>
            ))}
          </tbody>
        </table>
        {!list.length ? <p className="empty">No driving scores yet. They come from the tracker's speed and heading on finished trips.</p> : null}
      </div>
    </div>
  );
}

export default function Scorecards() {
  const me = useMe();
  const [paying, setPaying] = useState(null);
  const [days, setDays] = useState(90);
  const [tab, setTab] = useState('drivers');
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => { setD(null); api(`/api/scorecards?days=${days}`).then(setD).catch((e) => setError(e.message)); }, [days]);
  if (error) return <main className="page"><p className="err">{error}</p></main>;
  return (
    <main className="page">
      <PageHead title="Score" accent="cards" note="Score = clean trips 45%, shortage kept inside the limit 25%, no unexplained stops 15%, answering calls 15%.">
        <Seg value={days} onChange={setDays} options={[[30, '30 days'], [90, '90 days'], [365, 'Year']]} />
      </PageHead>
      <div className="tabs">{[['drivers', 'Drivers'], ['driving', 'Driving'], ['transporters', 'Transporters'], ['vehicles', 'Trucks'], ['trackers', 'Trackers']].map(([k, l]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}</div>
      {!d ? <p className="empty">Working out the scores…</p> : null}
      {d && tab === 'drivers' ? <><p className="small muted" style={{ marginBottom: 8 }}>Reward points: {d.rewardClean} for each clean trip, {d.rewardClean} taken off for each flagged one. Change the figure under Rules.</p><People rows={d.drivers} first="Driver" points onPay={['OWNER', 'ADMIN', 'MANAGER'].includes(me.user.role) ? setPaying : null} /></> : null}
      {paying ? <Payout who={paying} onClose={() => setPaying(null)} /> : null}
      {d && tab === 'driving' ? <Driving rows={d.drivers} trucks={d.vehicles} /> : null}
      {d && tab === 'transporters' ? <People rows={d.transporters} first="Transporter" /> : null}
      {d && tab === 'vehicles' ? <People rows={d.vehicles} first="Truck" plate /> : null}
      {d && tab === 'trackers' ? (
        <div className="card scroll-x" style={{ padding: 0 }}>
          <table className="t">
            <thead><tr><th>Tracker</th><th>State</th><th className="right">Trips</th><th className="right">Went silent</th><th className="right">Battery warnings</th><th className="right">Faults and removals</th><th className="right">Battery now</th><th>Last heard</th><th>Health</th></tr></thead>
            <tbody>{d.trackers.map((r) => <tr key={r.code}><td className="num"><b>{r.code}</b></td><td className="small">{r.status}</td><td className="right num">{r.trips}</td><td className="right num">{r.silent}</td><td className="right num">{r.batteryWarnings}</td><td className="right num">{r.faults}</td><td className="right num">{r.battery == null ? '—' : `${r.battery}%`}</td><td className="small">{r.lastSeenAt ? ago(r.lastSeenAt) : 'never'}</td><td><Score v={r.score} /></td></tr>)}</tbody>
          </table>
          {!d.trackers.length ? <p className="empty">No trackers yet.</p> : null}
          <p className="small muted" style={{ padding: '10px 18px' }}>A tracker that keeps going silent or draining should be retired before it fails on a loaded truck.</p>
        </div>
      ) : null}
    </main>
  );
}
