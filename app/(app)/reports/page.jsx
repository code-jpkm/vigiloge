'use client';
// Reports: who loses material, where and when, how the control room responds, month by month against
// the time before Vigilode, the daily three-way match, and a box to ask in plain words.
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Download, Printer } from 'lucide-react';
import MapView from '@/components/MapView';
import { api, useMe } from '@/components/api';
import { Plate, Chip, Seg, PageHead, Field, ErrorText, useAction } from '@/components/ui';
import { dayTime, duration, kg, rupees, ALERT_NAME } from '@/lib/format';

const riskKind = (r) => (r >= 50 ? 'red' : r >= 20 ? 'amber' : 'green');
const n = (v) => Math.round(v || 0).toLocaleString('en-IN');

function RiskTable({ title, rows, first, plate }) {
  return (
    <div className="card scroll-x" style={{ padding: 0 }}>
      <div style={{ padding: '16px 18px 4px' }}><h2>{title}</h2></div>
      <table className="t">
        <thead><tr><th>{first}</th><th className="right">Trips</th><th className="right">Flagged</th><th className="right">Short kg</th><th className="right">Short %</th><th className="right">Outside limit</th><th className="right">Just under limit</th><th>Risk</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.name}>
              <td>{plate ? <Plate value={r.name} /> : <b>{r.name}</b>}</td>
              <td className="right num">{r.trips}</td>
              <td className="right num" style={{ color: r.flagged ? 'var(--red)' : undefined }}>{r.flagged}</td>
              <td className="right num">{n(r.shortKg)}</td>
              <td className="right num">{r.shortPct}%</td>
              <td className="right num">{r.outOfTol}</td>
              <td className="right num">{r.justUnder}</td>
              <td><div className="row gap-s" style={{ flexWrap: 'nowrap' }}><div className={`meter ${riskKind(r.risk) === 'red' ? 'red' : riskKind(r.risk) === 'green' ? 'green' : ''}`} style={{ width: 70 }}><i style={{ width: `${Math.max(5, r.risk)}%` }} /></div><Chip kind={riskKind(r.risk)}>{r.risk}</Chip></div></td>
            </tr>
          ))}
        </tbody>
      </table>
      {!rows.length ? <p className="empty">No trips in this period.</p> : null}
    </div>
  );
}

function useLoad(url, deps) {
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => { setD(null); setError(''); api(url).then(setD).catch((e) => setError(e.message)); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, deps);
  return [d, error];
}

function Ledger({ days }) {
  const [d, error] = useLoad(`/api/ledger?days=${days}`, [days]);
  const [by, setBy] = useState('transporters');
  if (error) return <p className="err">{error}</p>;
  if (!d) return <p className="empty">Adding up the shortage…</p>;
  const rows = d[by];
  return (
    <div className="col">
      <div className="card col">
        <h2>On payment hold ({d.holds.length})</h2>
        <p className="small muted">Completed trips with a shortage beyond the limit that is not recovered or waived, or a flag the inspection did not clear. Do not pay the freight for these until they are settled.</p>
        {d.holds.length ? (
          <div className="scroll-x"><table className="t">
            <thead><tr><th>Trip</th><th>Truck</th><th>Transporter</th><th className="right">Short</th><th className="right">Beyond limit</th><th>Why</th><th>Recovery</th><th /></tr></thead>
            <tbody>{d.holds.map((t) => <tr key={t._id}><td className="num">{t.tripNo}</td><td><Plate value={t.plate} /></td><td>{t.transporterName}</td><td className="right num">{kg(t.shortKg)} ({t.shortPct}%)</td><td className="right num">{kg(t.overKg)}</td><td className="small">{t.why}{t.dispute === 'OPEN' ? ' · contested' : ''}</td><td>{t.recovery?.status ? <Chip kind={{ DRAFT: 'amber', RAISED: 'red', SETTLED: 'green' }[t.recovery.status] || ''}>{t.recovery.status} {t.recovery.amount ? rupees(t.recovery.amount) : ''}</Chip> : '—'}</td><td className="nowrap"><Link className="btn ghost sm" href={`/trips/${t._id}`}>Open</Link>{t.recovery?.status ? <> <Link className="btn ghost sm" href={`/trips/${t._id}/debit`}>Debit note</Link></> : null}</td></tr>)}</tbody>
          </table></div>
        ) : <p className="muted small">Nothing on hold.</p>}
      </div>
      <div className="card scroll-x" style={{ padding: 0 }}>
        <div className="row" style={{ padding: '16px 18px 6px' }}><h2 className="grow">Running shortage</h2><Seg value={by} onChange={setBy} options={[['transporters', 'Transporters'], ['vehicles', 'Trucks'], ['drivers', 'Drivers']]} /></div>
        <table className="t">
          <thead><tr><th>{{ transporters: 'Transporter', vehicles: 'Truck', drivers: 'Driver' }[by]}</th><th className="right">Trips</th><th className="right">Loaded t</th><th className="right">Short kg</th><th className="right">Short %</th><th className="right">Beyond limit kg</th><th className="right">Worth</th><th className="right">Trips over limit</th><th className="right">On hold</th></tr></thead>
          <tbody>{rows.map((r) => <tr key={r.name}><td>{by === 'vehicles' ? <Plate value={r.name} /> : <b>{r.name}</b>}</td><td className="right num">{r.trips}</td><td className="right num">{n(r.loadedKg / 1000)}</td><td className="right num">{n(r.shortKg)}</td><td className="right num">{r.shortPct}%</td><td className="right num">{n(r.overKg)}</td><td className="right num">{rupees(r.value)}</td><td className="right num">{r.overTrips}</td><td className="right num" style={{ color: r.held ? 'var(--red)' : undefined }}>{r.held}</td></tr>)}</tbody>
        </table>
        {!rows.length ? <p className="empty">No completed trips in this period.</p> : null}
      </div>
      <div className="grid g2">
        <div className="card col">
          <h2>Trips far outside the usual shortage on their route</h2>
          <p className="small muted">Picked out because their shortage is at least two spreads above the normal for that route.</p>
          {d.outliers.map((o) => <div key={o._id} className="listrow"><Plate value={o.plate} /><span className="grow small"><b className="num">{o.tripNo}</b> · {o.route}<br /><span className="muted">{o.driverName} · {o.transporterName}</span></span><span className="small num"><b style={{ color: 'var(--red)' }}>{o.shortPct}%</b> vs usual {o.usualPct}%</span><Link className="btn ghost sm" href={`/trips/${o._id}`}>Open</Link></div>)}
          {!d.outliers.length ? <p className="muted small">None. Each route needs at least five completed trips before this works.</p> : null}
        </div>
        <div className="card col">
          <h2>Trucks whose empty weight keeps changing</h2>
          <p className="small muted">A truck's empty weight should hardly move. A wide spread can mean a false floor, water tanks, or slips being fixed.</p>
          {d.tare.map((t) => <div key={t.plate} className="listrow"><Plate value={t.plate} /><span className="grow small num">{kg(t.minKg)} to {kg(t.maxKg)} over {t.trips} trips</span><Chip kind={t.spreadPct > 6 ? 'red' : 'amber'}>{t.spreadPct}%</Chip></div>)}
          {!d.tare.length ? <p className="muted small">No truck's empty weight has moved beyond the allowed difference.</p> : null}
        </div>
      </div>
    </div>
  );
}

function Heat({ days }) {
  const me = useMe();
  const [d, error] = useLoad(`/api/insights?days=${days}`, [days]);
  if (error) return <p className="err">{error}</p>;
  if (!d) return <p className="empty">Finding the places…</p>;
  const top = Math.max(1, ...d.heat.map((h) => h.n));
  const circles = d.heat.map((h) => ({ lat: h.lat, lon: h.lon, radius: 120 + (h.n / top) * 420, color: h.shortKg > 0 ? '#c4311d' : '#f2a100', fill: 0.18 + (h.n / top) * 0.4, label: `${h.n} unexplained stops on ${h.trips} trips · ${duration(h.minutes)} in all${h.shortKg ? ` · about ${n(h.shortKg)} kg short on those trips` : ''}${h.inRed ? ` · red zone "${h.inRed}"` : ''}` }));
  const maxH = Math.max(1, ...d.hours.map((x) => x.stops));
  return (
    <div className="col">
      <div className="card col">
        <h2>Where unexplained stops and shortages pile up</h2>
        <div className="heat-legend"><span><i style={{ background: '#c4311d' }} />trips that came in short stopped here</span><span><i style={{ background: '#f2a100' }} />stops only</span><span>Bigger circle = more stops</span></div>
        <div style={{ height: 460 }}><MapView circles={circles} fitKey={`heat${days}:${d.heat.length}`} /></div>
      </div>
      <div className="grid g2">
        <div className="card scroll-x" style={{ padding: 0 }}>
          <div style={{ padding: '16px 18px 4px' }}><h2>The places, worst first</h2></div>
          <table className="t"><thead><tr><th className="right">Stops</th><th className="right">Trips</th><th className="right">Standing</th><th className="right">Short kg</th><th>Place</th><th /></tr></thead>
            <tbody>{d.heat.slice(0, 25).map((h) => <tr key={`${h.lat}${h.lon}`}><td className="right num"><b>{h.n}</b></td><td className="right num">{h.trips}</td><td className="right num">{duration(h.minutes)}</td><td className="right num">{n(h.shortKg)}</td><td className="small num">{h.inRed ? <Chip kind="red">{h.inRed}</Chip> : `${h.lat}, ${h.lon}`}</td><td className="nowrap">{!h.inRed && ['OWNER', 'ADMIN'].includes(me.user.role) ? <Link className="btn ghost sm" href={`/admin/places?lat=${h.lat}&lon=${h.lon}`}>Make it a red zone</Link> : null}</td></tr>)}</tbody></table>
          {!d.heat.length ? <p className="empty">No unexplained stops in this period.</p> : null}
        </div>
        <div className="card col">
          <h2>By hour of the day</h2>
          <div className="col gap-s" style={{ marginTop: 6 }}>
            {d.hours.map((x) => <div key={x.hour} className="row" style={{ flexWrap: 'nowrap', gap: 8 }}><span className="num small" style={{ width: 44 }}>{String(x.hour).padStart(2, '0')}:00</span><div className="meter grow red"><i style={{ width: `${(x.stops / maxH) * 100}%` }} /></div><b className="num small" style={{ width: 26, textAlign: 'right' }}>{x.stops}</b></div>)}
          </div>
        </div>
      </div>
    </div>
  );
}

function Response({ days, alerts }) {
  const [d, error] = useLoad(`/api/insights?days=${days}`, [days]);
  if (error) return <p className="err">{error}</p>;
  if (!d) return <p className="empty">Counting…</p>;
  const f = d.funnel;
  const steps = [['Raised', f.raised], ['Accepted by someone', f.accepted], ['Acted on: call placed or patrol sent', f.acted], ['Closed with a finding', f.closed], ['Found suspicious', f.suspicious], ['Theft proven', f.proven]];
  return (
    <div className="col">
      <div className="grid g2">
        <div className="card col">
          <h2>Alert funnel</h2>
          <p className="small muted">Alerts and critical alerts only. Watch-level notices are left out.</p>
          <div className="funnel">{steps.map(([label, v]) => <div key={label}><b className="num">{v}</b><i style={{ width: `${f.raised ? Math.max(1.5, (v / f.raised) * 70) : 1.5}%` }} /><span>{label}</span></div>)}</div>
          <dl className="kv" style={{ marginTop: 10 }}>
            <dt>Accepted in, on average</dt><dd>{f.acceptMin ? `${f.acceptMin} min` : '—'}</dd>
            <dt>Closed in, on average</dt><dd>{f.closeMin ? duration(f.closeMin) : '—'}</dd>
            <dt>Patrol reached the truck in</dt><dd>{f.patrolMin ? `${f.patrolMin} min` : '—'}</dd>
            <dt>False alarms</dt><dd>{f.falseAlarm}</dd>
          </dl>
        </div>
        <div className="card">
          <h2 style={{ marginBottom: 12 }}>By kind</h2>
          {alerts.byType.map((a) => <div key={a.type} className="row" style={{ marginBottom: 9, flexWrap: 'nowrap' }}><span className="small" style={{ width: 170, fontWeight: 650 }}>{ALERT_NAME[a.type] || a.type}</span><div className="meter grow"><i style={{ width: `${(a.n / Math.max(1, alerts.byType[0].n)) * 100}%` }} /></div><b className="num">{a.n}</b></div>)}
          {!alerts.byType.length ? <p className="muted small">Nothing raised.</p> : null}
        </div>
      </div>
      <div className="card scroll-x" style={{ padding: 0 }}>
        <div style={{ padding: '16px 18px 4px' }}><h2>Control room, person by person</h2><p className="small muted">How fast each person accepts and closes alerts, and how they close them.</p></div>
        <table className="t"><thead><tr><th>Name</th><th className="right">Accepted</th><th className="right">Average to accept</th><th className="right">Closed</th><th className="right">Average to close</th><th className="right">Called false alarm</th><th className="right">Called theft</th></tr></thead>
          <tbody>{d.operators.map((o) => <tr key={o.name}><td><b>{o.name}</b></td><td className="right num">{o.accepted}</td><td className="right num" style={{ color: o.acceptMin > 10 ? 'var(--red)' : undefined }}>{o.accepted ? `${o.acceptMin} min` : '—'}</td><td className="right num">{o.closed}</td><td className="right num">{o.closed ? duration(o.closeMin) : '—'}</td><td className="right num">{o.falseAlarm}</td><td className="right num">{o.theft}</td></tr>)}</tbody></table>
        {!d.operators.length ? <p className="empty">No alert has been handled in this period.</p> : null}
      </div>
    </div>
  );
}

function Months() {
  const [d, error] = useLoad('/api/insights?days=30', []);
  if (error) return <p className="err">{error}</p>;
  if (!d) return <p className="empty">Counting…</p>;
  const base = d.baselineShortPct;
  const top = Math.max(0.5, base || 0, ...d.months.map((m) => m.shortPct)) * 1.2;
  const W = 640, H = 240, L = 66, B = 30, T = 16;
  const bw = (W - L - 10) / Math.max(1, d.months.length);
  const y = (v) => T + (1 - v / top) * (H - T - B);
  const saved = base ? d.months.reduce((s, m) => s + Math.max(0, ((base - m.shortPct) / 100) * m.loadedKg), 0) : 0;
  return (
    <div className="col">
      <div className="card col">
        <h2>Shortage % month by month{base ? ', against before Vigilode' : ''}</h2>
        {!base ? <p className="banner amber small">Enter the shortage % you were losing before Vigilode under Rules → General, to see the line to beat and what has been saved.</p> : <p className="small muted">The dashed line is the {base}% you were losing before. Every bar under it is material kept.</p>}
        {d.months.length ? (
          <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="Shortage by month">
            {[0, 0.5, 1].map((k) => <g key={k}><line x1={L} x2={W - 10} y1={y(top * k)} y2={y(top * k)} stroke="var(--chart-grid)" /><text x={L - 6} y={y(top * k) + 4} textAnchor="end" fontSize="13" fill="var(--chart-text)">{(top * k).toFixed(2)}%</text></g>)}
            {d.months.map((m, i) => <g key={m.month}><rect x={L + i * bw + bw * 0.18} y={y(m.shortPct)} width={bw * 0.64} height={Math.max(1, H - B - y(m.shortPct))} rx="6" fill={base && m.shortPct > base ? 'var(--red)' : 'var(--primary)'} /><text x={L + i * bw + bw / 2} y={H - 10} textAnchor="middle" fontSize="13" fill="var(--chart-text)">{m.month.slice(2)}</text><text x={L + i * bw + bw / 2} y={y(m.shortPct) - 5} textAnchor="middle" fontSize="12" fill="var(--ink)" fontWeight="600">{m.shortPct}</text></g>)}
            {base ? <line x1={L} x2={W - 10} y1={y(base)} y2={y(base)} stroke="var(--red)" strokeWidth="2.5" strokeDasharray="7 6" /> : null}
          </svg>
        ) : <p className="empty">No completed trips yet.</p>}
        {base && saved > 0 ? <p style={{ fontWeight: 750, color: 'var(--green)' }}>About {n(saved / 1000)} tonnes kept that would have been lost at the old rate.</p> : null}
      </div>
      <div className="card scroll-x" style={{ padding: 0 }}>
        <table className="t"><thead><tr><th>Month</th><th className="right">Trips</th><th className="right">Tonnes</th><th className="right">Short kg</th><th className="right">Short %</th><th className="right">Flagged</th><th className="right">Over limit</th></tr></thead>
          <tbody>{d.months.map((m) => <tr key={m.month}><td className="num">{m.month}</td><td className="right num">{m.trips}</td><td className="right num">{n(m.loadedT)}</td><td className="right num">{n(m.shortKg)}</td><td className="right num">{m.shortPct}%</td><td className="right num">{m.flagged}</td><td className="right num">{m.over}</td></tr>)}</tbody></table>
      </div>
    </div>
  );
}

function Staff({ d, days }) {
  const [x, error] = useLoad(`/api/insights?days=${days}`, [days]);
  return (
    <div className="col">
      <div className="grid g2">
        <div className="card scroll-x" style={{ padding: 0 }}>
          <div style={{ padding: '16px 18px 4px' }}><h2>Loading staff</h2><p className="small muted">Typed entries are plates or tracker codes entered by hand instead of scanned.</p></div>
          <table className="t"><thead><tr><th>Name</th><th className="right">Trips</th><th className="right">Flagged</th><th className="right">Typed entries</th></tr></thead>
            <tbody>{d.loaders.map((r) => <tr key={r.name}><td><b>{r.name}</b></td><td className="right num">{r.trips}</td><td className="right num">{r.flagged}</td><td className="right num" style={{ color: r.typed ? 'var(--orange)' : undefined }}>{r.typed}</td></tr>)}</tbody></table>
        </div>
        <div className="card scroll-x" style={{ padding: 0 }}>
          <div style={{ padding: '16px 18px 4px' }}><h2>Unloading staff</h2><p className="small muted">Shortage recorded on the trucks each person received.</p></div>
          <table className="t"><thead><tr><th>Name</th><th className="right">Received</th><th className="right">Short kg</th><th className="right">Outside limit</th><th className="right">Just under</th></tr></thead>
            <tbody>{d.receivers.map((r) => <tr key={r.name}><td><b>{r.name}</b></td><td className="right num">{r.trips}</td><td className="right num">{n(r.shortKg)}</td><td className="right num">{r.outOfTol}</td><td className="right num">{r.justUnder}</td></tr>)}</tbody></table>
        </div>
      </div>
      {error ? <p className="err">{error}</p> : !x ? <p className="empty">Looking for patterns…</p> : (
        <>
          <div className="card scroll-x" style={{ padding: 0 }}>
            <div style={{ padding: '16px 18px 4px' }}><h2>Inspection habits</h2><p className="small muted">Who clears flagged trucks most, how quickly, and who writes the same remarks again and again.</p></div>
            <table className="t"><thead><tr><th>Name</th><th className="right">Inspected</th><th className="right">Flagged trucks</th><th className="right">Cleared as nothing wrong</th><th className="right">Average time</th><th>Same words again</th></tr></thead>
              <tbody>{x.inspectors.map((r) => <tr key={r.name}><td><b>{r.name}</b></td><td className="right num">{r.inspected}</td><td className="right num">{r.flagged}</td><td className="right num" style={{ color: r.clearedPct >= 80 && r.flagged >= 3 ? 'var(--red)' : undefined }}>{r.cleared} ({r.clearedPct}%)</td><td className="right num" style={{ color: r.avgMin != null && r.avgMin < 3 ? 'var(--red)' : undefined }}>{r.avgMin != null ? `${r.avgMin} min` : '—'}</td><td className="small">{r.repeated ? <><b>{r.repeated.n} times:</b> “{r.repeated.text}”</> : ''}</td></tr>)}</tbody></table>
            {!x.inspectors.length ? <p className="empty">No inspections in this period.</p> : null}
          </div>
          <div className="card scroll-x" style={{ padding: 0 }}>
            <div style={{ padding: '16px 18px 4px' }}><h2>Staff and drivers who meet unusually often</h2><p className="small muted">The same person loading or receiving the same driver far more often than chance would give. Worth rotating.</p></div>
            <table className="t"><thead><tr><th /><th>Staff</th><th>Driver</th><th className="right">Together</th><th className="right">Expected by chance</th><th className="right">Flagged</th><th className="right">Short kg</th></tr></thead>
              <tbody>{x.pairs.map((p, i) => <tr key={i}><td className="small muted">{p.kind}</td><td><b>{p.staff}</b></td><td>{p.driver} <span className="num small muted">{p.phone}</span></td><td className="right num"><b>{p.n}</b> ({p.times}×)</td><td className="right num">{p.expected}</td><td className="right num">{p.flagged}</td><td className="right num">{n(p.shortKg)}</td></tr>)}</tbody></table>
            {!x.pairs.length ? <p className="empty">No pair stands out.</p> : null}
          </div>
        </>
      )}
    </div>
  );
}

function Outlook({ days }) {
  const [d, error] = useLoad(`/api/insights?days=${days}`, [days]);
  if (error) return <p className="err">{error}</p>;
  if (!d) return <p className="empty">Looking ahead…</p>;
  const o = d.outlook;
  return (
    <div className="col">
      <p className="banner blue">Worked out only from what has already happened in the last {days} days ({o.basis} trips). It points to where to put patrols and extra checks next; it is not a certainty.</p>
      <div className="grid g3">
        <div className="card col"><h2>Hours to watch</h2>{o.hours.map((h) => <div key={h.hour} className="listrow"><b className="num">{String(h.hour).padStart(2, '0')}:00 – {String((h.hour + 1) % 24).padStart(2, '0')}:00</b><span className="grow small muted">{h.stops} unexplained stops</span></div>)}{!o.hours.length ? <p className="muted small">Not enough stops yet.</p> : null}</div>
        <div className="card col"><h2>Stretches to patrol</h2>{o.places.map((p) => <div key={`${p.lat}${p.lon}`} className="listrow"><Chip kind="red">{p.n}</Chip><span className="grow small num">{p.lat}, {p.lon}</span><a className="btn ghost sm" href={`https://www.google.com/maps?q=${p.lat},${p.lon}`} target="_blank" rel="noreferrer">Map</a></div>)}{!o.places.length ? <p className="muted small">No repeated spot outside your red zones.</p> : null}</div>
        <div className="card col"><h2>Transporter and route pairs</h2>{o.combos.map((c) => <div key={c.name} className="listrow"><span className="grow small"><b>{c.name}</b><br /><span className="muted">{c.trips} trips · {c.flagged} flagged · {c.over} over the limit</span></span><Chip kind={c.rate >= 40 ? 'red' : 'amber'}>{c.rate}%</Chip></div>)}{!o.combos.length ? <p className="muted small">None stands out yet.</p> : null}</div>
      </div>
    </div>
  );
}

function Match() {
  const [day, setDay] = useState(() => new Date(Date.now() - 86400000 + 330 * 60000).toISOString().slice(0, 10));
  const [text, setText] = useState('');
  const [d, setD] = useState(null);
  const [run, busy, error] = useAction();
  const rows = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => { const parts = l.split(/[,;\t]+/).map((x) => x.trim()); const w = parts.slice(1).map((x) => Number(x.replace(/[^\d.]/g, ''))).find((x) => x > 0); return { plate: parts[0], netKg: w || 0 }; });
  return (
    <div className="col">
      <div className="card col">
        <h2>Daily three-way match</h2>
        <p className="small muted">Paste the loading weighbridge register for one day: one truck on each line, the vehicle number then the net weight in kg (copy two columns from Excel). It is matched with the trips started that day and the trips received. Every gap is a question to ask.</p>
        <div className="grid g2">
          <Field label="Day"><input type="date" value={day} onChange={(e) => setDay(e.target.value)} /></Field>
          <div />
        </div>
        <Field label={`Weighbridge register (${rows.length} lines)`}><textarea value={text} onChange={(e) => setText(e.target.value)} placeholder={'WB23C4567, 28000\nWB37A1234, 27650'} style={{ minHeight: 140, fontFamily: 'var(--mono)' }} data-testid="match-text" /></Field>
        <ErrorText>{error}</ErrorText>
        <button className="btn amber" style={{ alignSelf: 'flex-start' }} disabled={busy || !rows.length} onClick={() => run(async () => setD(await api('/api/match', { method: 'POST', body: { day, rows } })))}>Match</button>
      </div>
      {d ? (
        <>
          <div className="grid g4">
            <div className="card tight ministat"><small>Register lines</small><b>{d.registerLines}</b></div>
            <div className="card tight ministat"><small>Trips started</small><b>{d.trips}</b></div>
            <div className="card tight ministat"><small>Matched</small><b>{d.matched}</b></div>
            <div className="card tight ministat"><small>Received so far</small><b>{d.totals.received}</b></div>
          </div>
          <div className="grid g2">
            <div className={`card col ${d.registerOnly.length ? 'flag' : 'ok'}`}><h3>Weighed but no trip ({d.registerOnly.length})</h3><p className="small muted">Material that left the weighbridge without a tracked trip. Chase these first.</p>{d.registerOnly.map((r, i) => <div key={i} className="listrow"><Plate value={r.plate} /><span className="num small">{kg(r.netKg)}</span></div>)}</div>
            <div className={`card col ${d.tripsOnly.length ? 'warn' : 'ok'}`}><h3>Trip but not in the register ({d.tripsOnly.length})</h3><p className="small muted">A trip with no weighbridge entry: a made-up trip, or the register is incomplete.</p>{d.tripsOnly.map((t) => <div key={t._id} className="listrow"><Plate value={t.plate} /><span className="grow small num">{t.tripNo} · {kg(t.netKg)} · by {t.by}</span><Link className="btn ghost sm" href={`/trips/${t._id}`}>Open</Link></div>)}</div>
            <div className={`card col ${d.weightDiff.length ? 'warn' : 'ok'}`}><h3>Weight differs from the register ({d.weightDiff.length})</h3>{d.weightDiff.map((t) => <div key={t._id} className="listrow"><Plate value={t.plate} /><span className="grow small num">register {kg(t.registerKg)} · trip {kg(t.tripKg)}</span><b className="num" style={{ color: 'var(--red)' }}>{t.diffKg > 0 ? '+' : ''}{n(t.diffKg)} kg</b></div>)}</div>
            <div className={`card col ${d.notReceived.length ? 'warn' : 'ok'}`}><h3>Started but not received ({d.notReceived.length})</h3>{d.notReceived.map((t) => <div key={t._id} className="listrow"><Plate value={t.plate} /><span className="grow small">{t.tripNo} · to {t.toName} · {t.status}</span><Link className="btn ghost sm" href={`/trips/${t._id}`}>Open</Link></div>)}</div>
          </div>
          {d.cancelled.length ? <div className="card col"><h3>Cancelled that day ({d.cancelled.length})</h3>{d.cancelled.map((t) => <p key={t._id} className="small"><b className="num">{t.plate} {t.tripNo}</b>: {t.reason}</p>)}</div> : null}
          {d.unreadable.length ? <p className="small muted">Lines with no readable vehicle number: {d.unreadable.join(', ')}</p> : null}
          <p className="small muted">Totals: register {kg(d.totals.registerKg)} · trips started {kg(d.totals.startedKg)} · received {kg(d.totals.receivedKg)}</p>
        </>
      ) : null}
    </div>
  );
}

const EXAMPLES = ['trucks stopped over 10 minutes outside rest places today', 'flagged trips this week', 'trips short beyond the limit this month', 'critical alerts not accepted today', 'stops at night last 7 days', 'trips on payment hold this month'];
function Ask() {
  const [q, setQ] = useState('');
  const [d, setD] = useState(null);
  const [run, busy, error] = useAction();
  const me = useMe();
  const [ai, setAi] = useState('');
  const go = (text) => run(async () => { setQ(text); setAi(''); setD(await api(`/api/ask?q=${encodeURIComponent(text)}`)); });
  const cell = (v, i, cols) => (cols[i] === 'Truck' ? <Plate value={v} /> : v && /^\d{4}-\d\d-\d\dT/.test(v) ? dayTime(v) : String(v ?? ''));
  return (
    <div className="col">
      <div className="card col">
        <h2>Ask in plain words</h2>
        <form className="row" onSubmit={(e) => { e.preventDefault(); if (q.trim().length >= 4) go(q.trim()); }}>
          <input type="search" className="grow" style={{ width: 'auto' }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="For example: trucks stopped over 10 minutes outside rest places today" data-testid="ask" />
          <button className="btn amber" disabled={busy || q.trim().length < 4}>Ask</button>
          {me?.config?.ai ? <button type="button" className="btn ghost" disabled={busy || q.trim().length < 4} onClick={() => run(async () => { setD(null); setAi((await api(`/api/ask/ai?q=${encodeURIComponent(q.trim())}`)).answer); })} data-testid="ask-ai">Ask the AI</button> : null}
        </form>
        {ai ? <div className="banner blue" style={{ whiteSpace: 'pre-line' }}><b>AI answer from your data:</b> {ai}</div> : null}
        <div className="row gap-s">{EXAMPLES.map((x) => <button key={x} type="button" className="btn ghost sm" onClick={() => go(x)}>{x}</button>)}</div>
        <p className="small muted">It understands stops, alerts and trips; today, yesterday, this week, this month, last N days; at night; over N minutes or over N kg; a vehicle number; a transporter's name.</p>
        <ErrorText>{error}</ErrorText>
      </div>
      {d ? (
        <div className="card scroll-x" style={{ padding: 0 }}>
          <div style={{ padding: '16px 18px 6px' }}><p className="small muted">Understood as</p><h2>{d.understood}: {d.count}</h2></div>
          <table className="t"><thead><tr>{d.columns.map((c) => <th key={c}>{c}</th>)}<th /></tr></thead>
            <tbody>{d.rows.map((r, i) => <tr key={i}>{r.cells.map((v, j) => <td key={j} className="small">{cell(v, j, d.columns)}</td>)}<td>{r._id ? <Link className="btn ghost sm" href={`/trips/${r._id}`}>Open</Link> : null}</td></tr>)}</tbody></table>
          {!d.rows.length ? <p className="empty">Nothing matches.</p> : null}
        </div>
      ) : null}
    </div>
  );
}

function Summary() {
  const [back, setBack] = useState(1);
  const [d, error] = useLoad(`/api/digest?back=${back}`, [back]);
  return (
    <div className="card col" style={{ maxWidth: 680 }}>
      <div className="row"><h2 className="grow">Daily summary</h2><Seg value={back} onChange={setBack} options={[[0, 'Today so far'], [1, 'Yesterday'], [2, 'Day before']]} /></div>
      <p className="small muted">The same text goes to the owner and admins every morning on WhatsApp or SMS when “Send a summary” is switched on under Rules → Alerts and a message service is connected. On Mondays the week is added.</p>
      {error ? <p className="err">{error}</p> : !d ? <p className="empty">Adding up…</p> : <pre style={{ whiteSpace: 'pre-wrap', margin: 0, fontFamily: 'var(--mono)', fontSize: '0.9rem', background: 'var(--tint)', padding: 14, borderRadius: 14 }}>{d.text}</pre>}
    </div>
  );
}

const TABS = [['detail', 'Detailed reports'], ['tat', 'Turnaround'], ['freight', 'Freight check'], ['transporters', 'Transporters'], ['vehicles', 'Trucks'], ['drivers', 'Drivers'], ['routes', 'Routes'], ['ledger', 'Shortage ledger'], ['bridges', 'Weighbridges'], ['heat', 'Heat map'], ['alerts', 'Alerts and response'], ['months', 'Month by month'], ['staff', 'Staff patterns'], ['outlook', 'What to watch next'], ['match', 'Daily match'], ['ask', 'Ask'], ['summary', 'Daily summary']];

// Which weighbridge, and which operator, keeps giving shortages. A bridge that always reads light at loading,
// or heavy at unloading, hides or invents material; it should be checked with a test weight.
function Bridges({ days }) {
  const [d, error] = useLoad(`/api/reports/weighbridges?days=${days}`, [days]);
  if (error) return <p className="err">{error}</p>;
  if (!d) return <div className="skel-card" style={{ minHeight: 260 }} />;
  const table = (rows, first) => (
    <div className="card scroll-x" style={{ padding: 0 }}>
      <table className="t">
        <thead><tr><th>{first}</th><th>Side</th><th className="right">Trips</th><th className="right">Average short</th><th className="right">Short kg</th><th className="right">Over the limit</th></tr></thead>
        <tbody>{rows.map((r) => <tr key={`${r.side}${r.name}`}><td><b>{r.name}</b></td><td>{r.side}</td><td className="right num">{r.trips}</td><td className="right num" style={{ color: r.avgShortPct > 0.5 ? 'var(--red)' : undefined }}>{r.avgShortPct}%</td><td className="right num">{r.shortKg.toLocaleString('en-IN')}</td><td className="right num">{r.over}</td></tr>)}</tbody>
      </table>
      {!rows.length ? <p className="empty">No names yet. Loading and unloading staff can type the weighbridge and the operator beside the slip number.</p> : null}
    </div>
  );
  return (
    <div className="col" style={{ gap: 14 }}>
      <p className="small muted">{d.named} of {d.trips} finished trips have the weighbridge named. Highest average shortage first.</p>
      <h2>Weighbridges</h2>{table(d.bridges, 'Weighbridge')}
      <h2>Operators</h2>{table(d.operators, 'Operator')}
    </div>
  );
}

const hm = (m) => (m == null ? '—' : m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} m` : `${m} m`);
// How long each stage takes on each way: loading, on the road, unloading, and the trips far outside the usual.
function Tat({ days }) {
  const [d, error] = useLoad(`/api/reports/tat?days=${days}`, [days]);
  if (error) return <p className="err">{error}</p>;
  if (!d) return <div className="skel-card" style={{ minHeight: 260 }} />;
  return (
    <div className="col" style={{ gap: 14 }}>
      {!d.ways.length ? <p className="empty">No finished trips in this period yet.</p> : null}
      {d.ways.map((w) => (
        <div key={w.key} className="card col gap-s">
          <div className="row"><h2 className="grow">{w.name}</h2><span className="small muted">{w.trips} trips · planned {w.plannedKm} km · driven {w.gpsKm ?? '—'} km (median)</span></div>
          <div className="grid g4">
            <div className="card tight"><small className="muted">Loading</small><div className="bignum">{hm(w.loading)}</div></div>
            <div className="card tight"><small className="muted">On the road</small><div className="bignum">{hm(w.transit)}</div><small className="muted">9 in 10 within {hm(w.transitP90)}</small></div>
            <div className="card tight"><small className="muted">Unloading</small><div className="bignum">{hm(w.unloading)}</div></div>
            <div className="card tight"><small className="muted">Standing on the way</small><div className="bignum">{hm(w.stops)}</div></div>
          </div>
          {w.outliers.length ? <div className="small"><b>Far slower than usual:</b> {w.outliers.map((o) => <a key={o._id} href={`/trips/${o._id}`} style={{ marginRight: 10 }}>{o.plate} {hm(o.transitMin)} ({o.transporterName})</a>)}</div> : null}
        </div>
      ))}
    </div>
  );
}

// Freight as the GPS and the weighbridge saw it: km driven and tonnes delivered per transporter, against the bills.
function Freight({ days }) {
  const [d, error] = useLoad(`/api/reports/freight?days=${days}`, [days]);
  if (error) return <p className="err">{error}</p>;
  if (!d) return <div className="skel-card" style={{ minHeight: 260 }} />;
  return (
    <div className="card scroll-x" style={{ padding: 0 }}>
      <table className="t">
        <thead><tr><th>Transporter</th><th className="right">Trips</th><th className="right">Tonnes delivered</th><th className="right">Planned km</th><th className="right">GPS km</th><th className="right">Extra km</th><th className="right">Short kg</th><th className="right">Over limit</th><th className="right">Recovered</th></tr></thead>
        <tbody>{d.items.map((x) => <tr key={x.name}><td><b>{x.name}</b></td><td className="right num">{x.trips}</td><td className="right num">{x.tonnes}</td><td className="right num">{x.plannedKm}</td><td className="right num">{x.gpsKm}{x.noGps ? <div className="small muted">{x.noGps} without GPS</div> : null}</td><td className="right num" style={{ color: x.extraKmPct > 15 ? 'var(--red)' : undefined }}>{x.extraKmPct == null ? '—' : `${x.extraKmPct}%`}</td><td className="right num">{x.shortKg}</td><td className="right num">{x.overLimit}</td><td className="right num">₹{x.recoveryRs.toLocaleString('en-IN')}</td></tr>)}</tbody>
      </table>
      {!d.items.length ? <p className="empty">No finished trips in this period yet.</p> : null}
      <p className="small muted" style={{ padding: '8px 14px' }}>Pay freight on the tonnes the weighbridge received and the km the GPS saw, not on the bill alone. Extra km over 15% is worth a question.</p>
    </div>
  );
}

// Pick a vehicle, transporter, driver, route or site for a detailed report with every trip, km, time and photo.
function DetailPicker({ days }) {
  const [kind, setKind] = useState('vehicle');
  const [lists, setLists] = useState({ transporters: [], sites: [], vehicles: [], drivers: [] });
  const [id, setId] = useState('');
  const [to, setTo] = useState('');
  useEffect(() => {
    Promise.all(['transporters', 'sites', 'vehicles', 'drivers'].map((k) => api(`/api/admin/${k}`).then((r) => r.items).catch(() => []))).then(([transporters, sites, vehicles, drivers]) => setLists({ transporters, sites, vehicles, drivers }));
  }, []);
  const target = kind === 'route' ? (id && to ? `${id}>${to}` : '') : id;
  const opt = { vehicle: lists.vehicles.map((v) => [v.plate, v.plate]), transporter: lists.transporters.map((t) => [t._id, t.name]), driver: lists.drivers.map((d) => [d.phone, `${d.name} (${d.phone})`]), site: lists.sites.map((s) => [s._id, s.name]), route: lists.sites.map((s) => [s._id, s.name]) }[kind] || [];
  return (
    <div className="card col">
      <h2>Detailed report</h2>
      <p className="small muted">Every trip with km driven, time taken, stops, weights, alerts, the AI verdict and the photos. Print it, save it as PDF, or download it for Excel.</p>
      <Seg value={kind} onChange={(k) => { setKind(k); setId(''); setTo(''); }} options={[['vehicle', 'Vehicle'], ['transporter', 'Transporter (all vehicles)'], ['driver', 'Driver'], ['route', 'Route'], ['site', 'Site']]} />
      <div className="row">
        <select value={id} onChange={(e) => setId(e.target.value)} style={{ minWidth: 260 }} data-testid="detail-pick"><option value="">{kind === 'route' ? 'From…' : 'Choose…'}</option>{opt.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        {kind === 'route' ? <select value={to} onChange={(e) => setTo(e.target.value)} style={{ minWidth: 220 }}><option value="">To…</option>{opt.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select> : null}
        {kind === 'vehicle' ? <input type="text" placeholder="or type a vehicle number" value={id} onChange={(e) => setId(e.target.value.toUpperCase().replace(/\s/g, ''))} style={{ maxWidth: 220 }} /> : null}
        <a className={`btn amber${target ? '' : ' disabled'}`} href={target ? `/reports/detail?kind=${kind}&id=${encodeURIComponent(target)}&days=${days}` : undefined} data-testid="detail-open">Open the report</a>
        {target ? <a className="btn ghost" href={`/api/reports/entity?kind=${kind}&id=${encodeURIComponent(target)}&days=${days}&format=csv`}>Excel (CSV)</a> : null}
      </div>
    </div>
  );
}

export default function Reports() {
  const [days, setDays] = useState(30);
  const [tab, setTab] = useState('transporters');
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => { setD(null); api(`/api/dash?days=${days}`).then(setD).catch((e) => setError(e.message)); }, [days]);
  if (error) return <main className="page"><p className="err">{error}</p></main>;
  const p = d?.period;
  return (
    <main className="page">
      <PageHead title="Reports and" accent="patterns" note="Shortage, flags and data-entry habits. A partner who is always just under the allowed limit is worth a closer look.">
        <Seg value={days} onChange={setDays} options={[[7, '7 days'], [30, '30 days'], [90, '90 days'], [365, 'Year']]} />
        <a className="btn amber" href={`/api/reports/trips.csv?days=${days}`}><Download size={16} />Trip register (Excel)</a>
        <a className="btn ghost" href={`/api/reports/tally.xml?days=${days}`} title="Shortage recoveries as debit notes, to import into Tally (Gateway of Tally → Import → Vouchers)"><Download size={16} />Debit notes for Tally</a>
        <button className="btn ghost" onClick={() => window.print()}><Printer size={16} />Print or PDF</button>
      </PageHead>
      {!d ? <p className="empty">Working out the numbers…</p> : (
        <>
          <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
            <div className="card tight ministat"><small>Trips</small><b>{p.trips}</b></div>
            <div className="card tight ministat"><small>Tonnes sent</small><b>{p.loadedT.toLocaleString('en-IN')} t</b></div>
            <div className="card tight ministat"><small>Short ({p.shortPct}%)</small><b>{p.shortKg.toLocaleString('en-IN')} kg</b></div>
            <div className="card tight ministat"><small>Shortage worth</small><b>{rupees(p.shortValue)}</b></div>
            <div className="card tight ministat"><small>Flagged trips</small><b style={{ color: p.flaggedTrips ? 'var(--red)' : undefined }}>{p.flaggedTrips}</b></div>
            <div className="card tight ministat"><small>Outside tolerance</small><b>{p.outOfTol} of {p.completed}</b></div>
            <div className="card tight ministat"><small>Usual trip time</small><b>{p.avgTripMin ? duration(p.avgTripMin) : '—'}</b></div>
            <div className="card tight ministat"><small>Alerts (critical)</small><b>{d.alerts.total} ({d.alerts.critical})</b></div>
          </div>
          <div style={{ marginTop: 18 }} className="no-print">
            <div className="tabs" style={{ flexWrap: 'wrap' }}>{TABS.map(([k, l]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}</div>
          </div>
          {tab === 'transporters' ? <RiskTable title="Transporters, riskiest first" first="Transporter" rows={d.transporters} /> : null}
          {tab === 'vehicles' ? <RiskTable title="Trucks, riskiest first" first="Truck" rows={d.vehicles} plate /> : null}
          {tab === 'drivers' ? <RiskTable title="Drivers, riskiest first" first="Driver" rows={d.drivers} /> : null}
          {tab === 'routes' ? (
            <div className="card scroll-x" style={{ padding: 0 }}>
              <div style={{ padding: '16px 18px 4px' }}><h2>Routes</h2></div>
              <table className="t">
                <thead><tr><th>Route</th><th className="right">Trips</th><th className="right">Flagged</th><th className="right">Usual time</th><th className="right">Short kg</th><th className="right">Short %</th></tr></thead>
                <tbody>{d.routes.map((r) => <tr key={r.name}><td><b>{r.name}</b></td><td className="right num">{r.trips}</td><td className="right num">{r.flagged}</td><td className="right num">{r.avgMin ? duration(r.avgMin) : '—'}</td><td className="right num">{n(r.shortKg)}</td><td className="right num">{r.shortPct}%</td></tr>)}</tbody>
              </table>
            </div>
          ) : null}
          {tab === 'ledger' ? <Ledger days={Math.max(days, 30)} /> : null}
          {tab === 'heat' ? <Heat days={days} /> : null}
          {tab === 'alerts' ? <Response days={days} alerts={d.alerts} /> : null}
          {tab === 'months' ? <Months /> : null}
          {tab === 'bridges' ? <Bridges days={days} /> : null}
          {tab === 'detail' ? <DetailPicker days={days} /> : null}
          {tab === 'tat' ? <Tat days={days} /> : null}
          {tab === 'freight' ? <Freight days={days} /> : null}
          {tab === 'staff' ? <Staff d={d} days={days} /> : null}
          {tab === 'outlook' ? <Outlook days={Math.max(days, 30)} /> : null}
          {tab === 'match' ? <Match /> : null}
          {tab === 'ask' ? <Ask /> : null}
          {tab === 'summary' ? <Summary /> : null}
        </>
      )}
    </main>
  );
}
