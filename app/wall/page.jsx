'use client';
// Wallboard: the office big screen. The whole map, four large numbers and the alerts that are
// waiting, refreshed by itself. No menus and nothing to click by mistake.
import { TRUCK_COLOR } from '@/lib/truckIcon';
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import MapView from '@/components/MapView';
import { api, MeContext } from '@/components/api';
import { Plate, Chip } from '@/components/ui';
import { ago, ZONE } from '@/lib/format';

export default function Wallboard() {
  const [me, setMe] = useState(null);
  const [live, setLive] = useState(null);
  const [places, setPlaces] = useState({ sites: [], zones: [], routes: [] });
  const [dash, setDash] = useState(null);
  const [error, setError] = useState('');
  const [now, setNow] = useState(null);
  useEffect(() => {
    api('/api/auth/me').then(setMe).catch((e) => setError(e.message));
    api('/api/places').then(setPlaces).catch(() => {});
    const a = () => api('/api/live').then((d) => { setLive(d); setError(''); }).catch((e) => setError(e.message));
    const b = () => api('/api/dash?days=1').then(setDash).catch(() => {});
    a(); b(); setNow(new Date());
    const t1 = setInterval(a, 8000), t2 = setInterval(b, 60000), t3 = setInterval(() => setNow(new Date()), 15000);
    return () => { clearInterval(t1); clearInterval(t2); clearInterval(t3); };
  }, []);
  const trips = live?.trips || [];
  const alerts = (live?.alerts || []).filter((a) => a.severity !== 'WATCH');
  const map = useMemo(() => ({
    circles: [
      ...places.sites.map((s) => ({ lat: s.lat, lon: s.lon, radius: s.radiusM, color: '#1d5fa6', label: s.name, showLabel: true })),
      ...places.zones.filter((z) => z.kind === 'RED').map((z) => ({ lat: z.lat, lon: z.lon, radius: z.radiusM, color: ZONE.RED[1], label: z.name, fill: 0.22 })),
    ],
    lines: places.routes.map((r) => ({ points: r.points, color: '#1d5fa6', weight: 3, opacity: 0.4 })),
    markers: [
      ...trips.filter((t) => t.lastPos?.lat != null && t.status !== 'LOADING').map((t) => ({ id: t._id, lat: t.lastPos.lat, lon: t.lastPos.lon, truck: true, course: t.lastPos.course || 0, tag: t.plate, color: t.flagged ? TRUCK_COLOR.flag : t.standingSince ? TRUCK_COLOR.stop : TRUCK_COLOR.ok, pulse: t.flagLevel === 'CRITICAL', text: t.flagged ? '!' : '', label: t.plate, showLabel: !!t.flagged, size: t.flagged ? 32 : 24, z: t.flagged ? 500 : 0 })),
      ...(live?.patrols || []).map((p) => ({ id: `p${p._id}`, lat: p.lat, lon: p.lon, color: '#4b5cf0', text: 'P', label: `Patrol ${p.name}`, size: 24 })),
    ],
  }), [places, trips, live?.patrols]);
  const big = [
    ['On the road', trips.filter((t) => t.status === 'RUNNING').length, ''],
    ['At the gate', trips.filter((t) => t.status === 'ARRIVED').length, ''],
    ['Flagged now', trips.filter((t) => t.flagged).length, 'red'],
    ['Alerts waiting', alerts.filter((a) => a.status === 'OPEN').length, 'red'],
    ['Loaded today', dash ? `${dash.period.loadedT} t` : '—', ''],
    ['Short today', dash ? `${dash.period.shortKg.toLocaleString('en-IN')} kg` : '—', dash?.period.outOfTol ? 'red' : ''],
  ];
  return (
    <MeContext.Provider value={me}>
      <div className="wall">
        <header>
          <b className="brand">Vigilode</b>
          <span className="muted">{me?.config?.companyName || ''}</span>
          <span className="grow" />
          {error ? <span style={{ color: '#ff8b98' }}>{error}</span> : null}
          <span className="num">{now ? now.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false }) : ''}</span>
          <Link href="/control" className="btn ghost sm">Leave the big screen</Link>
        </header>
        <div className="wall-body">
          <div className="wall-map"><MapView {...map} fitKey={`${places.sites.length}:${trips.length > 0}`} /></div>
          <aside>
            <div className="wall-nums">{big.map(([label, v, kind]) => <div key={label} className={kind && v && v !== '0 kg' ? kind : ''}><b className="num">{v}</b><small>{label}</small></div>)}</div>
            <h3>Waiting for action</h3>
            <div className="wall-list">
              {!alerts.length ? <p className="muted">No open alerts. Every truck is behaving.</p> : null}
              {alerts.slice(0, 9).map((a) => (
                <div key={a._id} className={`wall-item ${a.severity}`}>
                  <div className="row gap-s"><Chip kind={a.severity}>{a.severity}</Chip><Plate value={a.plate} /><span className="grow" /><span className="num small">{ago(a.at, live.now)}</span></div>
                  <p>{a.title}</p>
                  <small>{a.status === 'OPEN' ? (a.level === 2 ? 'Not accepted: gone up to the owner' : a.level === 1 ? 'Not accepted: gone up to the managers' : 'Nobody has accepted it yet') : `Accepted by ${a.acceptedBy}`}{a.patrol?.status ? ` · patrol ${a.patrol.name} ${a.patrol.status === 'DONE' ? 'reported' : 'on the way'}` : ''}</small>
                </div>
              ))}
            </div>
          </aside>
        </div>
      </div>
    </MeContext.Provider>
  );
}
