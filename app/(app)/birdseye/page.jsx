'use client';
// Bird's-eye: the whole operation from above, in 3D on satellite pictures. Live, or the replay of any day.
import { bearing } from '@/lib/geo';
import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { Box, Clapperboard, Crosshair, Maximize2, Orbit, Pause, Play, Radio, Rotate3d, Search, X } from 'lucide-react';
import Map3D from '@/components/Map3D';
import { api } from '@/components/api';
import { Plate, Chip } from '@/components/ui';
import { ago, clock, kg, STATUS } from '@/lib/format';

const KIND_NAME = { crit: 'Critical', flag: 'Flagged', stop: 'Standing', ok: 'Moving' };
const COLORS = ['#ffd24a', '#7cf2c9', '#9fb0ff', '#ff9bd2', '#ffb36b', '#8be9ff', '#c3a6ff', '#b4f28b'];
const today = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);

function at(pts, t) {
  if (t < pts[0][0] || t > pts[pts.length - 1][0] + 600000) return null;
  let lo = 0, hi = pts.length - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (pts[mid][0] <= t) lo = mid; else hi = mid; }
  const a = pts[lo], b = pts[Math.min(hi, pts.length - 1)];
  if (t >= b[0] || a === b) return { lat: b[1], lon: b[2], speed: b[3], i: hi };
  const k = (t - a[0]) / (b[0] - a[0]);
  return { lat: a[1] + (b[1] - a[1]) * k, lon: a[2] + (b[2] - a[2]) * k, speed: Math.round(a[3] + (b[3] - a[3]) * k), i: lo };
}

export default function BirdsEye() {
  const box = useRef(null);
  const [mode, setMode] = useState('live');
  const [places, setPlaces] = useState({ sites: [], zones: [], routes: [] });
  const [live, setLive] = useState(null);
  const [dash, setDash] = useState(null);
  const [error, setError] = useState('');
  const [threeD, setThreeD] = useState(true);
  const [base, setBase] = useState('hybrid');
  const [tour, setTour] = useState(false);
  const [orbit, setOrbit] = useState(false);
  const [sel, setSel] = useState(null);
  const [follow, setFollow] = useState(false);
  const [focus, setFocus] = useState(null);
  const [fit, setFit] = useState(0);
  const [tab, setTab] = useState('trucks');
  const [q, setQ] = useState('');
  const [panel, setPanel] = useState(true);
  // replay
  const [day, setDay] = useState(today);
  const [rep, setRep] = useState(null);
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(600);

  useEffect(() => {
    try { const v = JSON.parse(window.localStorage.getItem('vgl_bird') || '{}'); if (v.base) setBase(v.base); if (v.threeD === false) setThreeD(false); } catch { /* ignore */ }
    api('/api/places').then((p) => { setPlaces(p); setFit((x) => x + 1); }).catch((e) => setError(e.message));
  }, []);
  useEffect(() => { try { window.localStorage.setItem('vgl_bird', JSON.stringify({ base, threeD })); } catch { /* ignore */ } }, [base, threeD]);
  useEffect(() => {
    if (mode !== 'live') return undefined;
    const a = () => api('/api/live').then((d) => { setLive(d); setError(''); }).catch((e) => setError(e.message));
    const b = () => api('/api/dash?days=1').then(setDash).catch(() => {});
    a(); b();
    const t1 = setInterval(a, 8000), t2 = setInterval(b, 60000);
    return () => { clearInterval(t1); clearInterval(t2); };
  }, [mode]);

  // ---- live picture ----
  const trips = useMemo(() => live?.trips || [], [live]);
  const liveTrucks = useMemo(() => trips.filter((x) => x.lastPos?.lat != null && x.status !== 'LOADING').map((x) => ({
    id: x._id, lat: x.lastPos.lat, lon: x.lastPos.lon, plate: x.plate, sel: x._id === sel, course: x.lastPos.course || 0,
    kind: x.flagLevel === 'CRITICAL' ? 'crit' : x.flagged ? 'flag' : x.standingSince ? 'stop' : 'ok',
    label: x.standingSince ? `standing ${Math.round((live.now - +new Date(x.standingSince)) / 60000)} min` : x.status === 'ARRIVED' ? 'at the gate' : x.eta?.minutesLeft != null ? `${Math.round(x.lastPos.speed || 0)} km/h · ${x.eta.minutesLeft >= 60 ? `${Math.floor(x.eta.minutesLeft / 60)}h ${x.eta.minutesLeft % 60}m` : `${x.eta.minutesLeft}m`} left` : `${Math.round(x.lastPos.speed || 0)} km/h`,
  })), [trips, sel, live?.now]);
  const flows = useMemo(() => {
    const m = new Map();
    for (const x of trips) {
      if (x.status !== 'RUNNING' || x.from?.lat == null || x.to?.lat == null) continue;
      const key = `${x.fromName}>${x.toName}`;
      const f = m.get(key) || { key, from: x.from, to: x.to, n: 0 };
      f.n++;
      m.set(key, f);
    }
    return [...m.values()];
  }, [trips]);
  const sites = useMemo(() => places.sites.map((s) => {
    const loading = trips.filter((x) => x.status === 'LOADING' && x.fromName === s.name).length;
    const gate = trips.filter((x) => ['ARRIVED', 'RECEIVED'].includes(x.status) && x.toName === s.name).length;
    return { ...s, sub: mode === 'live' ? [loading && `${loading} loading`, gate && `${gate} at the gate`].filter(Boolean).join(' · ') : '' };
  }), [places.sites, trips, mode]);

  // ---- replay picture ----
  const loadDay = async (d) => {
    setError('');
    setPlaying(false);
    setRep(null);
    try {
      const r = await api(`/api/birdseye/replay?day=${d}`);
      r.trips.forEach((x, i) => { x.color = x.flagged ? '#ff4d5e' : COLORS[i % COLORS.length]; });
      const first = Math.min(...r.trips.map((x) => x.pts[0][0]), r.to);
      setRep(r);
      setT(Number.isFinite(first) && r.trips.length ? first : r.from);
      setFit((x) => x + 1);
    } catch (e) { setError(e.message); }
  };
  useEffect(() => { if (mode === 'replay' && !rep) loadDay(day); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [mode]);
  const span = useMemo(() => {
    if (!rep?.trips.length) return rep ? [rep.from, rep.to] : [0, 1];
    return [Math.min(...rep.trips.map((x) => x.pts[0][0])), Math.max(...rep.trips.map((x) => x.pts[x.pts.length - 1][0]))];
  }, [rep]);
  useEffect(() => {
    if (!playing) return undefined;
    const iv = setInterval(() => setT((v) => { const n = v + speed * 100; if (n >= span[1]) { setPlaying(false); return span[1]; } return n; }), 100);
    return () => clearInterval(iv);
  }, [playing, speed, span]);
  const replay = useMemo(() => {
    if (!rep) return { trucks: [], trails: [], pins: [] };
    const trucks = [], trails = [];
    for (const x of rep.trips) {
      const p = at(x.pts, t);
      if (!p) continue;
      const q0 = x.pts[Math.max(0, p.i - 1)];
      trucks.push({ id: x.id, lat: p.lat, lon: p.lon, course: q0 ? bearing({ lat: q0[1], lon: q0[2] }, p) : 0, plate: x.plate, kind: x.level === 'CRITICAL' ? 'crit' : x.flagged ? 'flag' : p.speed < 3 ? 'stop' : 'ok', label: `${p.speed} km/h`, sel: x.id === sel });
      const tail = x.pts.slice(Math.max(0, p.i - 60), p.i + 1).map((q2) => [q2[1], q2[2]]);
      tail.push([p.lat, p.lon]);
      trails.push({ id: x.id, color: x.color, points: tail });
    }
    const pins = rep.alerts.filter((a) => a.t <= t).map((a, i) => ({ id: `${a.t}${i}`, lat: a.lat, lon: a.lon, kind: a.severity === 'CRITICAL' ? 'crit' : 'alert', title: `${clock(a.t)} ${a.plate}: ${a.title}`, tripId: a.tripId }));
    return { trucks, trails, pins };
  }, [rep, t, sel]);

  const trucks = mode === 'live' ? liveTrucks : replay.trucks;
  const selTrip = mode === 'live' ? trips.find((x) => x._id === sel) : null;
  const selRep = mode === 'replay' ? rep?.trips.find((x) => x.id === sel) : null;
  const selPos = trucks.find((x) => x.id === sel);
  useEffect(() => { if (follow && selPos) setFocus({ lat: selPos.lat, lon: selPos.lon, zoom: 15.5, key: `f${Math.round(selPos.lat * 1e4)}:${Math.round(selPos.lon * 1e4)}` }); }, [follow, selPos?.lat, selPos?.lon]); // eslint-disable-line react-hooks/exhaustive-deps
  const pick = (id) => {
    if (!id) return;
    setSel(id);
    setPanel(true);
    const p = trucks.find((x) => x.id === id);
    if (p) setFocus({ lat: p.lat, lon: p.lon, zoom: 15.5, key: `${id}${Date.now()}` });
  };
  const alerts = (live?.alerts || []).filter((a) => a.severity !== 'WATCH');
  const list = trucks.filter((x) => !q || x.plate.toLowerCase().includes(q.toLowerCase().replace(/\s/g, ''))).sort((a, b) => ['crit', 'flag', 'stop', 'ok'].indexOf(a.kind) - ['crit', 'flag', 'stop', 'ok'].indexOf(b.kind));
  const chips = mode === 'live' ? [
    ['On the road', trips.filter((x) => x.status === 'RUNNING').length, ''],
    ['At the gate', trips.filter((x) => x.status === 'ARRIVED').length, ''],
    ['Flagged', trips.filter((x) => x.flagged).length, 'red'],
    ['Alerts waiting', alerts.filter((a) => a.status === 'OPEN').length, 'red'],
    ['Loaded today', dash ? `${dash.period.loadedT} t` : '—', ''],
    ['Patrols on duty', (live?.patrols || []).length, ''],
  ] : [
    ['Trucks that day', rep?.trips.length ?? '—', ''],
    ['On the map now', replay.trucks.length, ''],
    ['Alerts so far', replay.pins.length, replay.pins.length ? 'red' : ''],
  ];
  const fullscreen = () => { const p = document.fullscreenElement ? document.exitFullscreen?.() : box.current?.requestFullscreen?.(); p?.catch?.(() => {}); };

  return (
    <div className="bird" ref={box}>
      <Map3D sites={sites} zones={places.zones} routes={places.routes} trucks={trucks} patrols={mode === 'live' ? live?.patrols || [] : []} flows={mode === 'live' ? flows : []} trails={mode === 'replay' ? replay.trails : []} pins={mode === 'replay' ? replay.pins : []}
        onPick={pick} focus={focus} threeD={threeD} base={base} tour={tour} orbit={orbit} fitKey={fit} onTourEnd={() => setTour(false)} />

      <div className="bird-head">
        <div className="bird-title"><span>Vigilode</span><h1>Bird’s-<em>eye</em></h1></div>
        <div className="bird-chips">{chips.map(([label, v, k]) => <div key={label} className={k && v && v !== '0' ? k : ''}><b className="num">{v}</b><small>{label}</small></div>)}</div>
        {error ? <p className="bird-err">{error}</p> : null}
      </div>

      {panel ? (
        <aside className="bird-panel">
          <div className="row" style={{ flexWrap: 'nowrap' }}>
            {mode === 'live' ? <div className="seg dark grow">{[['trucks', `Trucks (${trucks.length})`], ['alerts', `Alerts (${alerts.length})`]].map(([k, l]) => <button key={k} type="button" className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}</div> : <b className="grow">Trucks that day</b>}
            <button type="button" className="iconbtn dark" aria-label="Hide the list" onClick={() => setPanel(false)}><X size={16} /></button>
          </div>
          {sel && (selTrip || selRep) ? (
            <div className="bird-sel">
              <div className="row gap-s"><Plate value={selTrip?.plate || selRep.plate} /><span className="grow" /><button type="button" className="iconbtn dark" aria-label="Close" onClick={() => { setSel(null); setFollow(false); }}><X size={15} /></button></div>
              <p>{(selTrip || selRep).fromName} → <b>{(selTrip || selRep).toName}</b></p>
              {selTrip ? <p className="small">{(STATUS[selTrip.status] || [selTrip.status])[0]} · {selTrip.driverName} · {Math.round(selTrip.lastPos?.speed || 0)} km/h · {selTrip.lastPos?.t ? ago(selTrip.lastPos.t, live.now) : ''}</p> : null}
              {selTrip?.weights?.netKg ? <p className="small">{selTrip.materialName} · {kg(selTrip.weights.netKg)}</p> : null}
              {selTrip?.flags?.filter((f) => !f.void).slice(-2).map((f, i) => <p key={i} className="small" style={{ color: '#ff8b98', fontWeight: 700 }}>{f.text}</p>)}
              <div className="row gap-s">
                <button type="button" className={`btn sm ${follow ? 'amber' : 'ghost dark'}`} onClick={() => setFollow((v) => !v)}><Crosshair size={14} />{follow ? 'Following' : 'Follow'}</button>
                <Link className="btn sm ghost dark" href={`/trips/${sel}`}>Trip sheet</Link>
                {selTrip?.driverPhone ? <a className="btn sm ghost dark" href={`tel:${selTrip.driverPhone}`}>Call driver</a> : null}
              </div>
            </div>
          ) : null}
          {tab === 'trucks' || mode === 'replay' ? (
            <>
              <div className="bird-search"><Search size={15} /><input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a truck" /></div>
              <div className="bird-list">
                {list.map((x) => (
                  <button key={x.id} type="button" className={`bird-row ${x.kind}${x.id === sel ? ' on' : ''}`} onClick={() => pick(x.id)}>
                    <i /><b className="num">{x.plate}</b><span className="grow" /><small>{x.label}</small>
                  </button>
                ))}
                {!list.length ? <p className="muted small">{mode === 'live' ? 'No truck is on the road right now.' : 'No truck was moving at this time.'}</p> : null}
              </div>
            </>
          ) : (
            <div className="bird-list">
              {alerts.map((a) => (
                <button key={a._id} type="button" className={`bird-alert ${a.severity}`} onClick={() => pick(a.tripId)}>
                  <div className="row gap-s"><Chip kind={a.severity}>{a.severity}</Chip><b className="num small">{a.plate}</b><span className="grow" /><small>{ago(a.at, live.now)}</small></div>
                  <p>{a.title}</p>
                </button>
              ))}
              {!alerts.length ? <p className="muted small">No open alerts.</p> : null}
            </div>
          )}
          <p className="bird-legend"><i className="ok" />moving <i className="stop" />standing <i className="flag" />flagged <i className="crit" />critical</p>
        </aside>
      ) : <button type="button" className="bird-show btn dark" onClick={() => setPanel(true)}>Show the list</button>}

      {mode === 'replay' ? (
        <div className="bird-replay">
          <input type="date" value={day} max={today()} onChange={(e) => { setDay(e.target.value); loadDay(e.target.value); }} />
          <button type="button" className="iconbtn dark big" aria-label={playing ? 'Pause' : 'Play'} disabled={!rep?.trips.length} onClick={() => { if (t >= span[1]) setT(span[0]); setPlaying((v) => !v); }} data-testid="replay-play">{playing ? <Pause size={18} /> : <Play size={18} />}</button>
          <b className="num clock">{rep ? clock(t) : '--:--'}</b>
          <input type="range" className="grow" min={span[0]} max={span[1]} step={30000} value={Math.min(Math.max(t, span[0]), span[1])} onChange={(e) => setT(Number(e.target.value))} disabled={!rep?.trips.length} aria-label="Time of day" />
          <select value={speed} onChange={(e) => setSpeed(Number(e.target.value))} aria-label="Replay speed">{[[60, '1 min a second'], [300, '5 min a second'], [600, '10 min a second'], [1800, '30 min a second']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
          {rep && !rep.trips.length ? <span className="small">No tracked movement on this day.</span> : null}
        </div>
      ) : null}

      <div className="bird-tools">
        <div className="seg dark">{[['live', 'Live', Radio], ['replay', 'Replay a day', Clapperboard]].map(([k, l, I]) => <button key={k} type="button" className={mode === k ? 'on' : ''} onClick={() => { setMode(k); setSel(null); setFollow(false); }} data-testid={`mode-${k}`}><I size={15} />{l}</button>)}</div>
        <div className="seg dark">{[['hybrid', 'Satellite + names'], ['satellite', 'Satellite'], ['streets', 'Map']].map(([k, l]) => <button key={k} type="button" className={base === k ? 'on' : ''} onClick={() => setBase(k)}>{l}</button>)}</div>
        <button type="button" className={`btn sm ${threeD ? 'amber' : 'ghost dark'}`} onClick={() => setThreeD((v) => !v)} data-testid="toggle-3d"><Rotate3d size={15} />{threeD ? '3D' : '2D'}</button>
        <button type="button" className={`btn sm ${tour ? 'amber' : 'ghost dark'}`} onClick={() => setTour((v) => !v)} title="Fly from truck to truck, flagged ones first"><Box size={15} />{tour ? 'Touring…' : 'Tour'}</button>
        <button type="button" className={`btn sm ${orbit ? 'amber' : 'ghost dark'}`} onClick={() => setOrbit((v) => !v)} title="Turn slowly around"><Orbit size={15} />Orbit</button>
        <button type="button" className="btn sm ghost dark" onClick={() => { setSel(null); setFollow(false); setFit((x) => x + 1); }}>See everything</button>
        <button type="button" className="iconbtn dark" aria-label="Full screen" onClick={fullscreen}><Maximize2 size={16} /></button>
      </div>
    </div>
  );
}
