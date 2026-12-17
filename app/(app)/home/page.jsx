'use client';
// Home: the owner, admin, manager, control room and auditor get the whole operation; a site supervisor
// gets the same picture for their own sites only.
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Truck, Weight, ShieldAlert, Scale, Timer, PhoneCall, BadgeCheck, Download, Radar, PackagePlus, PackageCheck, MonitorPlay, MapPinned, BatteryWarning, Check, ChevronRight } from 'lucide-react';
import DashBoard from '@/components/DashBoard';
import { api, useMe } from '@/components/api';
import { Plate, Chip, Stat, Seg, StatusChip } from '@/components/ui';
import { Spark, Bars, LineChart, Gauge, Donut, Trace } from '@/components/charts';
import { ago, duration, rupees, ALERT_NAME } from '@/lib/format';

function LiveWatch({ live }) {
  const trips = useMemo(() => (live?.trips || []).filter((t) => ['RUNNING', 'ARRIVED'].includes(t.status)).sort((a, b) => (b.flagLevel === 'CRITICAL') - (a.flagLevel === 'CRITICAL') || b.flagged - a.flagged).slice(0, 3), [live]);
  const [pick, setPick] = useState(null);
  const [track, setTrack] = useState([]);
  const t = trips.find((x) => x._id === pick) || trips[0];
  useEffect(() => {
    if (!t) return undefined;
    const load = () => api(`/api/trips/${t._id}`).then((d) => setTrack((d.track || []).slice(-48).map((p) => p[3] || 0))).catch(() => {});
    load();
    const timer = setInterval(load, 30000);
    return () => clearInterval(timer);
  }, [t?._id]);
  const standing = t?.standingSince ? Math.max(0, (live.now - t.standingSince) / 60000) : 0;
  return (
    <div className="dark col" style={{ gap: 12 }}>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <div><div className="small" style={{ color: '#ff8fa0', font: '700 0.66rem var(--mono)', letterSpacing: '0.12em' }}>● LIVE</div><h2>Truck watch</h2></div>
        {trips.length > 1 ? <div className="seg">{trips.map((x) => <button key={x._id} className={x._id === t._id ? 'on' : ''} onClick={() => setPick(x._id)}>{x.plate.slice(-4)}</button>)}</div> : null}
      </div>
      {!t ? (
        <div className="screen" style={{ padding: 22, textAlign: 'center' }}><p className="muted">No truck is on the road right now.</p></div>
      ) : (
        <>
          <div className="row">
            <Plate value={t.plate} />
            <span className="grow small muted">{t.driverName} · to {t.toName}</span>
            <Chip kind={t.flagged ? (t.flagLevel === 'CRITICAL' ? 'CRITICAL' : 'red') : 'green'}>{t.flagged ? 'Flagged' : 'Clean'}</Chip>
          </div>
          <div className="screen">
            <div className="small" style={{ font: '700 0.62rem var(--mono)', color: '#8f98d1', letterSpacing: '0.1em' }}>SPEED · KM/H</div>
            <Trace data={track} color={t.flagged ? '#ff8fa0' : '#3df0a6'} />
          </div>
          <div className="grid" style={{ gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <div className="tile"><small>Speed</small><b style={{ color: '#3df0a6' }}>{Math.round(t.lastPos?.speed || 0)}</b></div>
            <div className="tile"><small>Standing</small><b style={{ color: standing >= 10 ? '#ff8fa0' : '#7fd4ff' }}>{Math.round(standing)}<span style={{ fontSize: '0.5em' }}> min</span></b></div>
            <div className="tile"><small>Tracker battery</small><b style={{ color: '#ffd166' }}>{t.battery ?? '—'}<span style={{ fontSize: '0.5em' }}>%</span></b></div>
            <div className="tile"><small>Last signal</small><b style={{ fontSize: '1.05rem', color: '#c9b8ff' }}>{t.lastSeenAt ? ago(t.lastSeenAt, live.now) : '—'}</b></div>
          </div>
          <div className="bar" style={{ background: 'rgba(255,255,255,0.1)' }}><i style={{ width: `${t.progressPct || 0}%`, background: 'linear-gradient(90deg,#7fd4ff,#3df0a6)' }} /></div>
          <Link className="btn" href="/control"><Radar size={17} />Open the control room</Link>
        </>
      )}
    </div>
  );
}

// For a new system: the steps that make Vigilode useful, ticked off by themselves as they are done.
function Setup({ s, onHide }) {
  const done = s.steps.filter((x) => x.done).length;
  const hide = () => { api('/api/me/prefs', { method: 'PUT', body: { key: 'setupHidden', value: true } }).catch(() => {}); onHide(); };
  return (
    <div className="card col" style={{ gap: 12 }}>
      <div className="row"><h2 className="grow">Getting <em>started</em></h2><span className="small muted">{done} of {s.steps.length} done</span><button type="button" className="btn ghost sm" onClick={hide}>Hide this</button></div>
      <div className="meter green"><i style={{ width: `${(done / s.steps.length) * 100}%` }} /></div>
      <div className="setup-list">
        {s.steps.map((x, i) => (
          <Link key={x.key} href={x.href} className={`setup-step${x.done ? ' done' : ''}`}>
            <i>{x.done ? <Check size={14} /> : i + 1}</i>
            <div className="grow"><b>{x.title}</b><small>{x.hint}</small></div>
            {x.done ? null : <ChevronRight size={16} />}
          </Link>
        ))}
      </div>
    </div>
  );
}

export default function Home() {
  const me = useMe();
  const role = me.user.role;
  const site = role === 'SUPERVISOR';
  const wide = ['OWNER', 'ADMIN', 'MANAGER', 'CONTROL', 'AUDITOR'].includes(role);
  const [days, setDays] = useState(30);
  const [d, setD] = useState(null);
  const [live, setLive] = useState(null);
  const [error, setError] = useState('');
  const [setup, setSetup] = useState(null);
  useEffect(() => {
    if (!['OWNER', 'ADMIN'].includes(role)) return;
    Promise.all([api('/api/setup'), api('/api/me/prefs')]).then(([x, p]) => { if (!p.prefs?.setupHidden && x.steps.some((y) => !y.done)) setSetup(x); }).catch(() => {});
  }, [role]);

  useEffect(() => {
    const load = () => api(`/api/dash?days=${days}`).then((x) => { setD(x); setError(''); }).catch((e) => setError(e.message));
    load();
    const t = setInterval(load, 30000);
    return () => clearInterval(t);
  }, [days]);
  useEffect(() => {
    if (!wide) return undefined;
    const load = () => api('/api/live').then(setLive).catch(() => {});
    load();
    const t = setInterval(load, 8000);
    return () => clearInterval(t);
  }, [wide]);

  if (!wide && !site) return <main className="page"><p className="empty">Use the menu to open your screen.</p></main>;
  if (error && !d) return <main className="page"><p className="err">{error}</p></main>;
  if (!d) {
    return (
      <main className="page" aria-busy="true">
        <div className="dash">
          <div className="col" style={{ gap: 18 }}><div className="skel-card" style={{ minHeight: 150 }} /><div className="grid g3"><div className="skel-card" /><div className="skel-card" /><div className="skel-card" /></div><div className="skel-card" style={{ minHeight: 280 }} /></div>
          <div className="col" style={{ gap: 18 }}><div className="skel-card" style={{ minHeight: 330 }} /><div className="skel-card" style={{ minHeight: 200 }} /></div>
        </div>
      </main>
    );
  }

  const p = d.period;
  const s = d.series;
  const watching = d.now.onTheWay + d.now.atGate;
  const trackerParts = [
    { label: 'Ready', value: d.trackers.free, color: 'var(--green)' }, { label: 'On trips', value: d.trackers.onTrip, color: 'var(--primary)' },
    { label: 'Coming back', value: d.trackers.returning, color: 'var(--amber)' }, { label: 'Charging', value: d.trackers.charging, color: 'var(--cyan)' }, { label: 'Faulty or lost', value: d.trackers.faulty, color: 'var(--red)' },
  ];
  const maxType = Math.max(1, ...d.alerts.byType.map((x) => x.n));

  const widgets = {};
  if (setup) widgets.setup = { title: 'Getting started', col: 'left', node: <Setup s={setup} onHide={() => setSetup(null)} /> };
  widgets.stats = { title: 'Numbers', col: 'left', node: (
          <div className="grid g3">
            <Stat icon={<Truck size={18} />} label="On the road now" value={d.now.onTheWay} chart={<Spark data={s.map((x) => x.trips)} />}
              foot={<><b>{d.now.loading}</b> loading · <b>{d.now.atGate}</b> at the gate · <b>{d.now.unloading}</b> unloading</>} />
            <Stat icon={<Weight size={18} />} label="Tonnes sent" value={p.loadedT.toLocaleString('en-IN')} unit="t" chart={<Bars data={s.slice(-12).map((x) => x.tonnes)} />}
              foot={<><b>{p.trips}</b> trips in the last {p.days} days</>} />
            <Stat kind={p.flaggedTrips ? 'red' : 'green'} icon={<ShieldAlert size={18} />} label="Flagged trips" value={p.flaggedTrips} chart={<Bars data={s.slice(-12).map((x) => x.flagged)} color="var(--red)" />}
              foot={d.alerts.open ? <><b style={{ color: 'var(--red)' }}>{d.alerts.open}</b> alert{d.alerts.open > 1 ? 's' : ''} waiting for a decision</> : 'No alert is waiting'} />
          </div>
  ) };
  widgets.charts = { title: 'Trips and clean trips', col: 'left', node: (
          <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))' }}>
            <div className="card" style={{ gridColumn: 'span 1' }}>
              <div className="row" style={{ justifyContent: 'space-between', marginBottom: 6 }}>
                <h2>Trips and flags</h2>
                <div className="row small muted"><span><i style={{ display: 'inline-block', width: 9, height: 9, borderRadius: 5, background: 'var(--primary)', marginRight: 5 }} />Trips</span><span><i style={{ display: 'inline-block', width: 9, height: 9, borderRadius: 5, background: 'var(--red)', marginRight: 5 }} />Flagged</span></div>
              </div>
              <LineChart labels={s.map((x) => x.d.slice(3) + '/' + x.d.slice(0, 2))} series={[{ name: 'Trips', color: 'var(--primary)', data: s.map((x) => x.trips) }, { name: 'Flagged', color: 'var(--red)', data: s.map((x) => x.flagged) }]} />
            </div>
            <div className="card" style={{ textAlign: 'center' }}>
              <div className="row" style={{ justifyContent: 'space-between' }}><h2>Clean trips</h2><Chip kind={p.cleanPct >= 90 ? 'green' : p.cleanPct >= 70 ? 'amber' : 'red'}>{p.cleanPct >= 90 ? 'Healthy' : p.cleanPct >= 70 ? 'Watch' : 'Act'}</Chip></div>
              <Gauge value={p.cleanPct} label={`${p.cleanPct}%`} sub="arrived without a flag" color={p.cleanPct >= 90 ? 'var(--green)' : p.cleanPct >= 70 ? 'var(--amber)' : 'var(--red)'} />
              <div className="grid" style={{ gridTemplateColumns: '1fr 1fr 1fr', textAlign: 'left', marginTop: 6 }}>
                <div className="ministat"><small>Short</small><b>{p.shortKg.toLocaleString('en-IN')}<span className="small muted"> kg</span></b></div>
                <div className="ministat"><small>Short %</small><b>{p.shortPct}%</b></div>
                <div className="ministat"><small>Worth</small><b>{rupees(p.shortValue)}</b></div>
              </div>
            </div>
          </div>
  ) };
  widgets.mini = { title: 'Quick figures', col: 'left', node: (
          <div className="grid g4">
            <div className="card tight row"><span className="ico" style={{ color: 'var(--amber)' }}><Scale size={17} /></span><div className="ministat"><small>Outside tolerance</small><b>{p.outOfTol} <span className="small muted">of {p.completed}</span></b></div></div>
            <div className="card tight row"><span className="ico"><Timer size={17} /></span><div className="ministat"><small>Usual trip time</small><b>{p.avgTripMin ? duration(p.avgTripMin) : '—'}</b></div></div>
            <div className="card tight row"><span className="ico" style={{ color: 'var(--green)' }}><BadgeCheck size={17} /></span><div className="ministat"><small>Alert accepted in</small><b>{d.alerts.acceptMin ? `${d.alerts.acceptMin} min` : '—'}</b></div></div>
            <div className="card tight row"><span className="ico" style={{ color: 'var(--violet)' }}><PhoneCall size={17} /></span><div className="ministat"><small>Driver calls answered</small><b>{d.alerts.answered} <span className="small muted">of {d.alerts.calls}</span></b></div></div>
          </div>
  ) };
  widgets.transporters = { title: 'Transporters to watch', col: 'left', node: (
            <div className="card">
              <h2 style={{ marginBottom: 12 }}>Transporters to watch</h2>
              {!d.transporters.length ? <p className="muted small">No trips in this period yet.</p> : null}
              {d.transporters.slice(0, 5).map((t) => (
                <div className="listrow" key={t.name}>
                  <span className="avatar" style={{ background: t.risk >= 50 ? 'linear-gradient(135deg,#ff7a2f,#ee3f58)' : t.risk >= 20 ? 'linear-gradient(135deg,#ffc24d,#ff9d1a)' : 'linear-gradient(135deg,#35d6a4,#10b385)' }}>{t.risk}</span>
                  <div className="grow"><b>{t.name}</b><div className="small muted">{t.trips} trips · {t.flagged} flagged · short {t.shortPct}%{t.justUnder ? ` · ${t.justUnder} just under the limit` : ''}</div></div>
                  <div className={`meter ${t.risk >= 50 ? 'red' : t.risk < 20 ? 'green' : ''}`} style={{ width: 70 }}><i style={{ width: `${Math.max(6, t.risk)}%` }} /></div>
                </div>
              ))}
            </div>
  ) };
  widgets.causes = { title: 'What set off alerts', col: 'left', node: (
            <div className="card">
              <h2 style={{ marginBottom: 12 }}>What set off alerts</h2>
              {!d.alerts.byType.length ? <p className="muted small">Nothing raised in this period.</p> : null}
              {d.alerts.byType.map((a) => (
                <div key={a.type} className="row" style={{ marginBottom: 9, flexWrap: 'nowrap' }}>
                  <span className="small" style={{ width: 150, fontWeight: 650 }}>{ALERT_NAME[a.type] || a.type}</span>
                  <div className="meter grow"><i style={{ width: `${(a.n / maxType) * 100}%` }} /></div>
                  <b className="num" style={{ width: 28, textAlign: 'right' }}>{a.n}</b>
                </div>
              ))}
            </div>
  ) };
  if (wide) widgets.live = { title: 'Truck watch', col: 'right', node: <LiveWatch live={live} /> };
  widgets.attention = { title: 'Needs attention', col: 'right', node: (
          <div className="card">
            <div className="row" style={{ justifyContent: 'space-between', marginBottom: 12 }}><h2>Needs attention</h2>{d.attention.length ? <Chip kind="red">{d.attention.length} flagged</Chip> : <Chip kind="green">All clear</Chip>}</div>
            {!d.attention.length ? <p className="muted small">No flagged truck is on the road.</p> : null}
            {d.attention.map((t) => (
              <Link href={`/trips/${t._id}`} className="listrow" key={t._id} style={{ textDecoration: 'none' }}>
                <div className="grow"><div className="row gap-s"><Plate value={t.plate} /><StatusChip status={t.status} /></div><div className="small muted" style={{ marginTop: 5 }}>{t.reason || 'Flagged'}</div></div>
                <Chip kind={t.flagLevel === 'CRITICAL' ? 'CRITICAL' : 'red'}>{t.flagLevel === 'CRITICAL' ? 'Critical' : 'Alert'}</Chip>
              </Link>
            ))}
          </div>
  ) };
  widgets.trackers = { title: 'Trackers', col: 'right', node: (
          <div className="card">
            <h2 style={{ marginBottom: 12 }}>Trackers</h2>
            <div className="row" style={{ flexWrap: 'nowrap', gap: 16 }}>
              <Donut parts={trackerParts} center={<div><div className="donut-num">{d.trackers.total}</div><div className="small muted">units</div></div>} />
              <div className="col" style={{ gap: 5 }}>{trackerParts.map((x) => <div key={x.label} className="small"><i style={{ display: 'inline-block', width: 9, height: 9, borderRadius: 5, background: x.color, marginRight: 7 }} />{x.label} <b>{x.value}</b></div>)}</div>
            </div>
            {d.trackers.silent.length || d.trackers.lowBattery.length || d.trackers.overdue.length ? (
              <div className="banner amber small" style={{ marginTop: 12, fontWeight: 600 }}>
                <BatteryWarning size={15} style={{ verticalAlign: -2, marginRight: 6 }} />
                {[d.trackers.silent.length ? `silent on a trip: ${d.trackers.silent.join(', ')}` : '', d.trackers.lowBattery.length ? `low battery: ${d.trackers.lowBattery.join(', ')}` : '', d.trackers.overdue.length ? `not returned for 3 days: ${d.trackers.overdue.join(', ')}` : ''].filter(Boolean).join(' · ')}
              </div>
            ) : null}
          </div>
  ) };
  if (d.hotspots.length) widgets.hotspots = { title: 'Places trucks keep stopping', col: 'right', node: (
            <div className="card">
              <h2 style={{ marginBottom: 4 }}>Places trucks keep stopping</h2>
              <p className="small muted" style={{ marginBottom: 10 }}>Unexplained stops that repeat at the same spot. Consider marking them as red zones.</p>
              {d.hotspots.slice(0, 4).map((h) => (
                <div className="listrow" key={`${h.lat}${h.lon}`}>
                  <span className="ico" style={{ color: 'var(--red)' }}><MapPinned size={17} /></span>
                  <div className="grow"><b>{h.n} stops</b> <span className="small muted">· {duration(h.minutes)} in all</span><div className="small muted num">{h.lat}, {h.lon}</div></div>
                  {['OWNER', 'ADMIN'].includes(role) ? <Link className="btn ghost sm" href={`/admin/places?lat=${h.lat}&lon=${h.lon}`}>Mark</Link> : null}
                </div>
              ))}
            </div>
  ) };

  return (
    <main className="page">
      <DashBoard widgets={widgets} prefKey={site ? 'homeSite' : 'home'} head={<>
          <div className="page-head" style={{ marginBottom: 0 }}>
            <div>
              <h1>{site ? 'Site desk' : 'Command desk'}</h1>
              <p className="page-sub">
                <i className={`dot ${d.now.flagged ? 'red' : 'green'}`} />
                <span>{d.now.flagged ? `${d.now.flagged} flagged truck${d.now.flagged > 1 ? 's' : ''} on the road` : `${watching} truck${watching === 1 ? '' : 's'} being watched`}</span>
                <span>· {p.loadedT.toLocaleString('en-IN')} t sent in {p.days} days</span>
                <span>· {p.cleanPct}% clean</span>
              </p>
            </div>
            <div className="row">
              <Seg value={days} onChange={setDays} options={[[7, '7 days'], [30, '30 days'], [90, '90 days']]} />
              {['OWNER', 'ADMIN', 'MANAGER', 'AUDITOR'].includes(role) ? <a className="btn ghost" href={`/api/reports/trips.csv?days=${days}`}><Download size={16} />Download report</a> : null}
            </div>
          </div>

          {site ? (
            <div className="row">
              <Link className="btn amber" href="/load"><PackagePlus size={17} />Load a truck</Link>
              <Link className="btn" href="/receive"><PackageCheck size={17} />Receive a truck</Link>
              <Link className="btn ghost" href="/board"><MonitorPlay size={17} />Gate board</Link>
            </div>
          ) : null}

      </>} />
    </main>
  );
}
