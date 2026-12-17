'use client';
// The full report of one vehicle, one transporter (all its trucks), one driver, one route or one site:
// the numbers against the whole fleet, what stands out, the trend, where it stood, alerts, the trucks and
// drivers inside it, every trip, every weighment, every stop, every alert, cases, recoveries and photos.
// Print it or save it as a PDF, or download the Excel workbook (one sheet per part).
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Download, Printer, FileSpreadsheet, MapPinned, ArrowLeft, TriangleAlert, CircleCheck, Info } from 'lucide-react';
import MapView from '@/components/MapView';
import { api } from '@/components/api';
import { Chip, Plate, Seg } from '@/components/ui';
import { LineChart } from '@/components/charts';
import { dayTime, ZONE } from '@/lib/format';

const n0 = (v) => (v == null ? '—' : Math.round(v).toLocaleString('en-IN'));
const kgT = (kg) => (kg == null ? '—' : `${(kg / 1000).toFixed(2)} t`);
const mins = (m) => (m == null ? '—' : m >= 60 ? `${Math.floor(m / 60)} h ${Math.round(m % 60)} m` : `${Math.round(m)} m`);
const day = (v) => (v ? new Date(v).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
const VK = { SUSPICIOUS: 'red', REVIEW: 'amber', CLEAN: 'green' };
const VN = { SUSPICIOUS: 'Suspicious', REVIEW: 'Look at', CLEAN: 'Clean' };
const KIND_WORD = { vehicle: 'Vehicle report', transporter: 'Transporter report', driver: 'Driver report', route: 'Route report', site: 'Site report' };
const STOP_COLOR = { UNEXPLAINED: '#e0412c', RED: '#ff2442', OVERSTAY: '#f2a100' };

// One figure, with the whole fleet next to it and an arrow when it is clearly better or worse.
function Kpi({ label, value, unit, fleet, lowerIsBetter = true, note }) {
  const x = Number(String(value).replace(/,/g, ''));
  let vs = null;
  if (fleet != null && Number.isFinite(x) && fleet > 0) {
    const r = x / fleet;
    const bad = lowerIsBetter ? r >= 1.25 : r <= 0.8;
    const good = lowerIsBetter ? r <= 0.8 : r >= 1.25;
    vs = <span className={`kpi-vs ${bad ? 'bad' : good ? 'good' : ''}`}>{r >= 1 ? `${r.toFixed(1)}×` : `${Math.round(r * 100)}%`} of fleet ({fleet}{unit === '%' ? '%' : ''})</span>;
  }
  return (
    <div className="kpi-tile">
      <small>{label}</small>
      <b>{value ?? '—'}{unit && value != null && value !== '—' ? <em>{unit}</em> : null}</b>
      {vs || (note ? <span className="kpi-vs">{note}</span> : null)}
    </div>
  );
}

function HBars({ items, color = 'var(--primary)', unit = '' }) {
  const max = Math.max(1, ...items.map((x) => x.n));
  return (
    <div className="hbars">
      {items.map((x) => (
        <div key={x.label} className="hbar">
          <span className="hbar-l">{x.label}</span>
          <span className="hbar-t"><i style={{ width: `${(x.n / max) * 100}%`, background: x.color || color }} /></span>
          <b className="num">{x.n}{unit}</b>{x.sub ? <small className="muted">{x.sub}</small> : null}
        </div>
      ))}
    </div>
  );
}

function Section({ n, title, note, children, br }) {
  return (
    <section className={`rep-sec${br ? ' page-break' : ''}`}>
      <h2><span className="rep-n">{n}</span>{title}</h2>
      {note ? <p className="muted small rep-note">{note}</p> : null}
      {children}
    </section>
  );
}

export default function Detail() {
  const [q, setQ] = useState(null);
  const [days, setDays] = useState(30);
  const [photos, setPhotos] = useState(true);
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    setQ({ kind: p.get('kind') || 'vehicle', id: p.get('id') || '' });
    if (p.get('days')) setDays(Number(p.get('days')));
  }, []);
  useEffect(() => {
    if (!q?.id) return;
    setD(null);
    setError('');
    api(`/api/reports/full?kind=${q.kind}&id=${encodeURIComponent(q.id)}&days=${days}`).then(setD).catch((e) => setError(e.message));
  }, [q, days]);

  const mapData = useMemo(() => {
    if (!d) return null;
    return {
      lines: d.map.routes.map((r) => ({ points: r.points, color: '#1d5fa6', weight: 4, opacity: 0.6 })),
      circles: [
        ...d.map.sites.map((s) => ({ lat: s.lat, lon: s.lon, radius: s.radiusM, color: '#1d5fa6', label: s.name, showLabel: true })),
        ...d.map.redZones.map((z) => ({ lat: z.lat, lon: z.lon, radius: z.radiusM, color: ZONE.RED[1], label: `${z.name} · red area`, fill: 0.22, fit: false })),
      ],
      markers: [
        ...d.map.stops.map((s, i) => ({ id: `s${i}`, lat: s.lat, lon: s.lon, color: STOP_COLOR[s.verdict] || '#8d897c', size: 16, label: `${s.plate} · ${s.tripNo} · ${s.verdictName} ${s.minutes} min · ${dayTime(s.at)}` })),
        ...d.spots.map((s, i) => ({ id: `h${i}`, lat: s.lat, lon: s.lon, color: s.zone ? (s.red ? '#6b3fa0' : '#1c7a4c') : '#ff2442', text: String(s.stops), size: 28, pulse: !s.zone, label: `${s.stops} stops here${s.zone ? ` · ${s.zone.name}` : ' · not marked as a red area'}`, showLabel: !s.zone && i < 2 })),
      ],
    };
  }, [d]);

  if (error) return <main className="page"><p className="err">{error}</p></main>;
  if (!q?.id) return <main className="page"><p className="empty">Pick what to report on from Reports → Detailed reports.</p></main>;
  const qs = `kind=${q.kind}&id=${encodeURIComponent(q.id)}&days=${days}`;
  const K = d?.kpi;
  const F = d?.fleet || {};
  let sec = 0;
  const S = () => { sec += 1; return sec; };
  return (
    <main className="page doc report full-report">
      <div className="row no-print rep-tools">
        <Link href="/reports" className="btn ghost sm"><ArrowLeft size={15} />Reports</Link>
        <Seg value={days} onChange={setDays} options={[[7, '7 days'], [30, '30 days'], [90, '90 days'], [180, '6 months'], [365, 'A year']]} />
        <label className="check small"><input type="checkbox" checked={photos} onChange={(e) => setPhotos(e.target.checked)} /> Photos</label>
        <span className="grow" />
        <button className="btn amber" onClick={() => window.print()} disabled={!d}><Printer size={16} />Print or save as PDF</button>
        <a className="btn ghost" href={`/api/reports/full.xlsx?${qs}`} data-testid="rep-xlsx"><FileSpreadsheet size={16} />Excel workbook</a>
        <a className="btn ghost" href={`/api/reports/entity?${qs}&format=csv`}><Download size={16} />CSV</a>
      </div>
      {!d ? <div className="card"><p className="muted">Putting the report together…</p></div> : (
        <div className="paper rep-paper">
          <header className="rep-cover">
            <div>
              <p className="muted small">{d.companyName || 'Vigilode'} · {KIND_WORD[d.kind]}</p>
              <h1>{d.title}</h1>
              <p className="muted">{day(d.from)} to {day(d.to)} · {d.kpi.trips} trips · made {dayTime(d.generatedAt)} by {d.by}</p>
            </div>
            {d.kind === 'vehicle' ? <Plate value={q.id} large /> : null}
          </header>
          {d.flags.length ? <div className="banner red">{d.flags.join(' · ')}</div> : null}

          <Section n={S()} title="At a glance" note="Figures for this period. The arrow compares with all your trucks in the same period.">
            <div className="kpi-grid">
              <Kpi label="Trips" value={n0(K.trips)} note={`${K.completed} finished · ${K.onRoad} not finished`} />
              <Kpi label="Tonnes loaded" value={K.tonnesLoaded?.toLocaleString('en-IN')} unit=" t" note={`${K.tonnesReceived?.toLocaleString('en-IN') ?? '—'} t received`} />
              <Kpi label="Material short" value={n0(K.shortKg)} unit=" kg" note={K.lossRs ? `worth ₹${K.lossRs.toLocaleString('en-IN')}` : null} />
              <Kpi label="Short, share of the load" value={K.shortPct} unit="%" fleet={F.shortPct} />
              <Kpi label="Trips short beyond the limit" value={K.overLimitPct} unit="%" fleet={F.overLimitPct} />
              <Kpi label="Flagged trips" value={K.flaggedPct} unit="%" fleet={F.flaggedPct} />
              <Kpi label="Unexplained stops a trip" value={K.stopsPerTrip} fleet={F.stopsPerTrip} />
              <Kpi label="Unexplained stop time" value={mins(K.unexplainedMin)} note={`${K.unexplainedStops} stops`} />
              <Kpi label="Alerts" value={n0(K.alerts)} note={`${K.critical} critical`} />
              <Kpi label="Average time on the road" value={K.avgTransitMin} unit=" min" fleet={F.avgTransitMin} />
              <Kpi label="Km driven (tracker)" value={n0(K.gpsKm)} unit=" km" note={K.maxSpeed ? `top speed ${K.maxSpeed} km/h` : null} />
              <Kpi label="Gate procedure followed" value={K.sopPct} unit="%" fleet={F.sopPct} lowerIsBetter={false} />
              <Kpi label="Driving score" value={K.driving?.score} unit="/100" fleet={F.driving} lowerIsBetter={false} note={K.driving ? `${K.driving.grade} · ${K.driving.brakes} hard brakes, ${K.driving.turns} sharp turns` : 'needs tracker points'} />
            </div>
            <div className="rep-verdicts">
              <span className="muted small">The AI's inspection of {K.completed} finished trips</span>
              <div className="vbar">
                {[['CLEAN', K.clean], ['REVIEW', K.review], ['SUSPICIOUS', K.suspicious]].map(([k, v]) => (v ? <i key={k} className={k} style={{ flex: v }} title={`${VN[k]}: ${v}`}>{v}</i> : null))}
              </div>
              <span className="small"><Chip kind="green">Clean {K.clean}</Chip> <Chip kind="amber">Look at {K.review}</Chip> <Chip kind="red">Suspicious {K.suspicious}</Chip>{K.debitRs ? <> · debit notes ₹{K.debitRs.toLocaleString('en-IN')}, recovered ₹{K.recoveredRs.toLocaleString('en-IN')}</> : null}</span>
            </div>
          </Section>

          <Section n={S()} title="What stands out" note="Worked out from the trips below, in plain words.">
            <div className="col" style={{ gap: 8 }}>
              {d.say.map((s, i) => (
                <div key={i} className={`say ${s.tone}`}>
                  {s.tone === 'red' ? <TriangleAlert size={17} /> : s.tone === 'green' ? <CircleCheck size={17} /> : <Info size={17} />}
                  <span className="grow">{s.text}</span>
                  {s.spot ? <Link className="btn ghost sm no-print" href={`/admin/places?lat=${s.spot.lat}&lon=${s.spot.lon}`}><MapPinned size={14} />Mark as red area</Link> : null}
                </div>
              ))}
            </div>
          </Section>

          <Section n={S()} title="About">
            <dl className="kv rep-kv">{d.subject.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
          </Section>

          {d.trend.length > 1 ? (
            <Section n={S()} title={d.daily ? 'Day by day' : 'Week by week'}>
              <div className="grid g2">
                <div className="card tight">
                  <h3>Trips and flagged trips</h3>
                  <LineChart height={220} labels={d.trend.map((x) => x.key.slice(5))} series={[{ name: 'Trips', color: 'var(--primary)', data: d.trend.map((x) => x.trips) }, { name: 'Flagged', color: 'var(--red)', data: d.trend.map((x) => x.flagged) }]} />
                </div>
                <div className="card tight">
                  <h3>Short, % of the load</h3>
                  <LineChart height={220} labels={d.trend.map((x) => x.key.slice(5))} series={[{ name: 'Short %', color: 'var(--amber)', data: d.trend.map((x) => x.shortPct) }]} />
                </div>
              </div>
            </Section>
          ) : null}

          <Section n={S()} title="Where it stood" note="Red dots: unexplained stops. Big numbered dots: places it stood again and again; pulsing ones are not marked as red areas yet." br>
            {mapData ? <div className="rep-map"><MapView {...mapData} fitKey={`rep${d.trips.length}${d.spots.length}`} style={{ height: '100%' }} tools={false} /></div> : null}
            <div className="grid g3" style={{ marginTop: 12 }}>
              <div className="card tight">
                <h3>Stops by kind</h3>
                {d.stopsByVerdict.length ? <HBars items={d.stopsByVerdict.map((x) => ({ label: x.name, n: x.n, sub: mins(x.minutes), color: STOP_COLOR[x.verdict] }))} /> : <p className="muted small">No stops recorded.</p>}
              </div>
              <div className="card tight">
                <h3>Unexplained stops by hour</h3>
                <div className="hours">{d.stopHours.map((v, h) => <i key={h} title={`${h}:00 - ${v}`} style={{ height: `${(v / Math.max(1, ...d.stopHours)) * 100}%` }} className={h >= 22 || h < 5 ? 'night' : ''} />)}</div>
                <div className="hours-l"><span>0</span><span>6</span><span>12</span><span>18</span><span>23</span></div>
              </div>
              <div className="card tight">
                <h3>Places it stood again and again</h3>
                {d.spots.length ? d.spots.map((s, i) => (
                  <div key={i} className="row small" style={{ gap: 6, marginTop: 6 }}>
                    <b>{s.stops}×</b><span className="num grow">{s.zone ? s.zone.name : `${s.lat}, ${s.lon}`}</span>{s.zone ? <Chip kind={s.red ? 'ink' : 'green'}>{s.red ? 'red area' : s.zone.kind === 'REST' ? 'driver stop' : 'marked place'}</Chip> : <Link className="no-print" href={`/admin/places?lat=${s.lat}&lon=${s.lon}&kind=RED`}><Chip kind="red">not marked</Chip></Link>}
                  </div>
                )) : <p className="muted small">No spot used more than once.</p>}
              </div>
            </div>
          </Section>

          {d.alertsByType.length ? (
            <Section n={S()} title="Alerts by kind">
              <HBars items={d.alertsByType.map((x) => ({ label: x.name, n: x.n }))} color="var(--red)" />
            </Section>
          ) : null}

          {d.vehicles.length ? (
            <Section n={S()} title={`Trucks (${d.vehicles.length})`} note="Worst first, by the share of the load that went missing.">
              <div className="scroll-x">
                <table className="t">
                  <thead><tr><th>Vehicle</th><th className="right">Trips</th><th className="right">Tonnes</th><th className="right">Km</th><th className="right">Short</th><th className="right">Short %</th><th className="right">Beyond limit</th><th className="right">Flagged</th><th className="right">Suspicious</th><th className="right">Alerts</th><th className="right">Driving</th><th className="no-print" /></tr></thead>
                  <tbody>{d.vehicles.map((v) => (
                    <tr key={v.key}><td><Plate value={v.key} /></td><td className="right num">{v.trips}</td><td className="right num">{v.tonnes}</td><td className="right num">{n0(v.gpsKm)}</td><td className="right num">{n0(v.shortKg)} kg</td><td className="right num"><b>{v.shortPct ?? '—'}</b></td><td className="right num">{v.overLimit}</td><td className="right num">{v.flagged}</td><td className="right num">{v.suspicious}</td><td className="right num">{v.alerts}</td><td className="right num">{v.driving ?? '—'}</td><td className="no-print"><Link className="btn ghost sm" href={`/reports/detail?kind=vehicle&id=${encodeURIComponent(v.key)}&days=${days}`}>Report</Link></td></tr>
                  ))}</tbody>
                </table>
              </div>
            </Section>
          ) : null}

          {d.drivers.length ? (
            <Section n={S()} title={`Drivers (${d.drivers.length})`}>
              <div className="scroll-x">
                <table className="t">
                  <thead><tr><th>Driver</th><th>Mobile</th><th className="right">Trips</th><th className="right">Tonnes</th><th className="right">Short</th><th className="right">Short %</th><th className="right">Beyond limit</th><th className="right">Flagged</th><th className="right">Suspicious</th><th className="right">Driving</th><th className="no-print" /></tr></thead>
                  <tbody>{d.drivers.map((v) => (
                    <tr key={v.key}><td><b>{v.name}</b></td><td className="num small">{v.key}</td><td className="right num">{v.trips}</td><td className="right num">{v.tonnes}</td><td className="right num">{n0(v.shortKg)} kg</td><td className="right num"><b>{v.shortPct ?? '—'}</b></td><td className="right num">{v.overLimit}</td><td className="right num">{v.flagged}</td><td className="right num">{v.suspicious}</td><td className="right num">{v.driving ?? '—'}</td><td className="no-print"><Link className="btn ghost sm" href={`/reports/detail?kind=driver&id=${v.key}&days=${days}`}>Report</Link></td></tr>
                  ))}</tbody>
                </table>
              </div>
            </Section>
          ) : null}

          <Section n={S()} title={`Every trip (${d.trips.length})`} note="Newest first. Open a trip for its full proof report." br>
            <div className="scroll-x">
              <table className="t report-trips">
                <thead><tr><th>Trip</th><th>Vehicle · driver</th><th>Route</th><th>Started</th><th className="right">Km</th><th className="right">Time</th><th className="right">Loaded → received</th><th className="right">Short</th><th>Stops · alerts</th><th className="right">Driving</th><th>AI</th></tr></thead>
                <tbody>{d.trips.map((t) => (
                  <tr key={t._id}>
                    <td className="nowrap"><Link href={`/trips/${t._id}/proof`} className="num">{t.tripNo}</Link><div className="muted small">{t.status.toLowerCase()}</div></td>
                    <td><Plate value={t.plate} /><div className="small">{t.driverName}</div></td>
                    <td className="small">{t.from} → {t.to}<div className="muted">{t.material}</div></td>
                    <td className="small nowrap">{dayTime(t.startedAt || t.createdAt)}</td>
                    <td className="right num small nowrap">{t.gpsKm ?? '—'}<div className="muted">plan {t.plannedKm ?? '—'}</div></td>
                    <td className="right num small nowrap">{mins(t.transitMin)}</td>
                    <td className="right num small nowrap">{kgT(t.loadedKg)} → {kgT(t.receivedKg)}</td>
                    <td className="right num small nowrap">{t.shortKg != null ? <b style={{ color: t.within === false ? 'var(--red)' : undefined }}>{n0(t.shortKg)} kg</b> : '—'}<div className="muted">{t.shortPct != null ? `${t.shortPct}%` : ''}</div></td>
                    <td className="small">{t.stops} stops{t.unexplainedMin ? `, ${mins(t.unexplainedMin)} unexplained` : ''}<div>{t.critical ? <Chip kind="red">{t.critical} critical</Chip> : null}{t.alerts ? <Chip kind="amber">{t.alerts} alert{t.alerts === 1 ? '' : 's'}</Chip> : null}</div></td>
                    <td className="right num small">{t.driving ?? '—'}</td>
                    <td className="small">{t.verdict ? <Chip kind={VK[t.verdict]}>{VN[t.verdict]}</Chip> : '—'}{t.why ? <div className="muted" style={{ maxWidth: 260 }}>{t.why}</div> : null}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          </Section>

          {d.weighments.length ? (
            <Section n={S()} title={`Weighments (${d.weighments.length})`} note="Both weighbridge slips of every trip, side by side.">
              <div className="scroll-x">
                <table className="t">
                  <thead><tr><th>Trip</th><th>Vehicle</th><th className="right">Gross (load)</th><th className="right">Tare (load)</th><th className="right">Net (load)</th><th>Weighbridge</th><th className="right">Gross (unload)</th><th className="right">Tare (unload)</th><th className="right">Net (unload)</th><th>Weighbridge</th><th className="right">Short</th></tr></thead>
                  <tbody>{d.weighments.map((w) => (
                    <tr key={w.tripNo}><td className="num small nowrap">{w.tripNo}</td><td><Plate value={w.plate} /></td><td className="right num small">{n0(w.loadGross)}</td><td className="right num small">{n0(w.loadTare)}</td><td className="right num small"><b>{n0(w.loadNet)}</b></td><td className="small">{w.loadBridge || '—'}{w.loadSlip ? <div className="muted">slip {w.loadSlip}</div> : null}</td><td className="right num small">{n0(w.unloadGross)}</td><td className="right num small">{n0(w.unloadTare)}</td><td className="right num small"><b>{n0(w.unloadNet)}</b></td><td className="small">{w.unloadBridge || '—'}{w.unloadSlip ? <div className="muted">slip {w.unloadSlip}</div> : null}</td><td className="right num small nowrap" style={{ color: w.within === false ? 'var(--red)' : undefined }}>{w.shortKg != null ? `${n0(w.shortKg)} kg` : '—'}{w.shortPct != null ? <div className="muted">{w.shortPct}%</div> : null}</td></tr>
                  ))}</tbody>
                </table>
              </div>
            </Section>
          ) : null}

          {d.stops.length ? (
            <Section n={S()} title={`Stop log (${d.stops.length})`} note="Every halt longer than a short pause, with what the system decided it was." br>
              <div className="scroll-x">
                <table className="t">
                  <thead><tr><th>When</th><th>Trip · vehicle</th><th className="right">Minutes</th><th>What it was</th><th>Place</th><th>Reason</th><th>Position</th></tr></thead>
                  <tbody>{d.stops.map((s, i) => (
                    <tr key={i}><td className="small nowrap">{dayTime(s.at)}</td><td className="small nowrap"><span className="num">{s.tripNo}</span><div>{s.plate}</div></td><td className="right num">{s.minutes}</td><td><Chip kind={['UNEXPLAINED', 'RED'].includes(s.verdict) ? 'red' : s.verdict === 'OVERSTAY' ? 'amber' : ''}>{s.verdictName}</Chip></td><td className="small">{s.place || '—'}</td><td className="small" style={{ maxWidth: 320 }}>{s.reason}</td><td className="num small nowrap">{s.lat != null ? <a href={`https://www.google.com/maps?q=${s.lat},${s.lon}`} target="_blank" rel="noreferrer">{s.lat.toFixed(4)}, {s.lon.toFixed(4)}</a> : '—'}</td></tr>
                  ))}</tbody>
                </table>
              </div>
            </Section>
          ) : null}

          {d.alerts.length ? (
            <Section n={S()} title={`Alert log (${d.alerts.length})`}>
              <div className="scroll-x">
                <table className="t">
                  <thead><tr><th>When</th><th>Trip · vehicle</th><th>Kind</th><th>What happened</th><th>Turned out</th><th>Handled by</th></tr></thead>
                  <tbody>{d.alerts.map((a, i) => (
                    <tr key={i}><td className="small nowrap">{dayTime(a.at)}</td><td className="small nowrap"><span className="num">{a.tripNo}</span><div>{a.plate}</div></td><td><Chip kind={a.severity === 'CRITICAL' ? 'CRITICAL' : a.severity}>{a.typeName}</Chip></td><td className="small" style={{ maxWidth: 360 }}>{a.title}</td><td className="small">{a.outcome ? a.outcome.replace('_', ' ').toLowerCase() : a.status.toLowerCase()}{a.note ? <div className="muted">{a.note}</div> : null}</td><td className="small">{a.handledBy || '—'}</td></tr>
                  ))}</tbody>
                </table>
              </div>
            </Section>
          ) : null}

          {d.cases.length || d.trips.some((t) => t.recovery) ? (
            <Section n={S()} title="Cases and recoveries">
              {d.cases.length ? (
                <table className="t">
                  <thead><tr><th>Case</th><th>Trip</th><th>What</th><th>Status</th><th>Result</th><th className="right">Loss</th><th>Police ref</th></tr></thead>
                  <tbody>{d.cases.map((c) => <tr key={c.caseNo}><td className="num"><Link href={`/cases/${c._id}`}>{c.caseNo}</Link></td><td className="num small">{c.tripNo}</td><td className="small">{c.title}</td><td>{c.status.toLowerCase()}</td><td className="small">{c.outcome?.replace(/_/g, ' ').toLowerCase() || '—'}</td><td className="right num small">{c.lossKg ? `${n0(c.lossKg)} kg` : ''}{c.lossRs ? ` · ₹${n0(c.lossRs)}` : ''}</td><td className="small">{c.firNo || '—'}</td></tr>)}</tbody>
                </table>
              ) : null}
              {d.trips.some((t) => t.recovery) ? (
                <table className="t" style={{ marginTop: 10 }}>
                  <thead><tr><th>Trip</th><th>Vehicle</th><th className="right">Amount</th><th>Status</th><th>Note no.</th></tr></thead>
                  <tbody>{d.trips.filter((t) => t.recovery).map((t) => <tr key={t._id}><td className="num small">{t.tripNo}</td><td><Plate value={t.plate} /></td><td className="right num">₹{n0(t.recovery.amount)}</td><td className="small">{(t.recovery.status || '').toLowerCase()}</td><td className="num small">{t.recovery.noteNo || '—'}</td></tr>)}</tbody>
                </table>
              ) : null}
            </Section>
          ) : null}

          {photos && d.photos.length ? (
            <Section n={S()} title="Photos" note="The latest photos from these trips, as taken at the gates." br>
              <div className="proof-photos rep-photos">
                {d.photos.map((p) => (
                  <figure key={p.id}><a href={`/api/photos/${p.id}`} target="_blank" rel="noreferrer"><img src={`/api/photos/${p.id}`} alt="" loading="lazy" /></a><figcaption className="small">{p.tripNo} · {p.stage === 'LOAD' ? 'loading' : 'unloading'} · {p.slot.toLowerCase()}</figcaption></figure>
                ))}
              </div>
            </Section>
          ) : null}
          <p className="muted small rep-foot">Made by Vigilode from the trip records, tracker positions, weighbridge slips and gate photos. Times in IST.</p>
        </div>
      )}
    </main>
  );
}
