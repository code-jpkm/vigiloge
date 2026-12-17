'use client';
// The live link given to the police or a customer: one truck, on a map, until the link runs out.
// No sign-in, no other trucks, no rules, no history beyond the last hour.
import { use, useEffect, useMemo, useState } from 'react';
import MapView from '@/components/MapView';
import { MeContext } from '@/components/api';
import { Plate, Chip } from '@/components/ui';
import { ago, dayTime, STATUS } from '@/lib/format';

export default function Watch({ params }) {
  const { token } = use(params);
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let stop = false;
    const load = async () => {
      try {
        const r = await fetch(`/api/public/watch/${token}`);
        const j = await r.json();
        if (stop) return;
        if (!r.ok) { setError(j.error || 'This link does not work.'); setD(null); return; }
        setD(j); setError('');
      } catch { if (!stop) setError('No connection. Trying again…'); }
    };
    load();
    const t = setInterval(load, 15000);
    return () => { stop = true; clearInterval(t); };
  }, [token]);
  const map = useMemo(() => {
    if (!d) return {};
    const markers = d.lastPos?.lat != null ? [{ id: 'truck', lat: d.lastPos.lat, lon: d.lastPos.lon, color: '#4b5cf0', size: 32, pulse: true, label: d.plate, showLabel: true }] : [];
    return { markers, lines: d.path?.length > 1 ? [{ points: d.path, color: '#151b3d', weight: 4 }] : [], circles: d.to?.lat != null ? [{ lat: d.to.lat, lon: d.to.lon, radius: d.to.radiusM || 300, color: '#1c7a4c', label: `Going to: ${d.toName}`, showLabel: true }] : [] };
  }, [d]);
  if (error && !d) return <main className="page narrow" style={{ paddingTop: 60 }}><div className="card col" style={{ textAlign: 'center' }}><h1>Vigilode</h1><p className="err">{error}</p><p className="muted small">Ask the control room that sent you this link for a new one.</p></div></main>;
  if (!d) return <main className="page"><p className="empty">Loading…</p></main>;
  const live = d.lastPos?.lat != null;
  return (
    <MeContext.Provider value={{ config: { tileUrl: d.tileUrl } }}>
      <main className="page" style={{ maxWidth: 980 }}>
        <div className="card col" style={{ gap: 10, marginBottom: 12 }}>
          <div className="row"><Plate value={d.plate} large /><div><p className="small muted">{d.companyName || 'Vigilode'} · live position</p><b className="num">{d.tripNo}</b></div><span className="grow" /><Chip kind={(STATUS[d.status] || [])[1]}>{(STATUS[d.status] || [d.status])[0]}</Chip></div>
          <p>{d.fromName} → <b>{d.toName}</b> · driver {d.driverName}</p>
          <p className="small muted">{live ? `Last position ${ago(d.lastPos.t, d.now)} · ${Math.round(d.lastPos.speed || 0)} km/h` : 'This truck is no longer on the way, so its position is not shown.'} · this link works until {dayTime(d.expiresAt)}</p>
          {live ? <a className="btn" style={{ alignSelf: 'flex-start' }} href={`https://www.google.com/maps/dir/?api=1&destination=${d.lastPos.lat},${d.lastPos.lon}`} target="_blank" rel="noreferrer">Directions to the truck</a> : null}
        </div>
        <div style={{ height: '62vh', minHeight: 360 }}><MapView {...map} fitKey={live ? 'live' : 'none'} focus={live ? { lat: d.lastPos.lat, lon: d.lastPos.lon, key: `${d.lastPos.t}` } : null} /></div>
      </main>
    </MeContext.Provider>
  );
}
