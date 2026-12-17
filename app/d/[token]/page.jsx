'use client';
// For drivers with a smartphone: while this page stays open, the phone's position is sent every half minute and
// compared with the tracker's. The screen is kept awake. Nothing is installed.
import { use, useEffect, useRef, useState } from 'react';
import { MapPin, Play, Square } from 'lucide-react';
import { Plate } from '@/components/ui';

export default function DriveLink({ params }) {
  const { token } = use(params);
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const [on, setOn] = useState(false);
  const [last, setLast] = useState(null);
  const watch = useRef(null);
  const lock = useRef(null);
  const lastSent = useRef(0);
  useEffect(() => {
    fetch(`/api/public/drive/${token}`).then(async (r) => { const j = await r.json(); if (r.ok) setD(j); else setError(j.error || 'This link does not work.'); }).catch(() => setError('No signal. Try again.'));
    return () => stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);
  const post = async (p) => {
    if (Date.now() - lastSent.current < 25000) return;
    lastSent.current = Date.now();
    let battery;
    try { battery = navigator.getBattery ? Math.round((await navigator.getBattery()).level * 100) : undefined; } catch { /* no battery info */ }
    try {
      const r = await fetch(`/api/public/drive/${token}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-vigilode': '1' }, body: JSON.stringify({ lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy, battery }) });
      const j = await r.json().catch(() => ({}));
      if (j.stop) { stop(); setError('The trip has ended. You can close this page.'); return; }
      if (r.ok) setLast(new Date());
    } catch { /* weak signal: next one */ }
  };
  const start = async () => {
    if (!navigator.geolocation) { setError('This phone cannot share its location.'); return; }
    watch.current = navigator.geolocation.watchPosition(post, () => setError('Location is off. Switch it on and allow it for this page.'), { enableHighAccuracy: true, maximumAge: 15000, timeout: 30000 });
    try { lock.current = await navigator.wakeLock?.request('screen'); } catch { /* not supported */ }
    setOn(true);
  };
  function stop() {
    if (watch.current != null) navigator.geolocation?.clearWatch(watch.current);
    watch.current = null;
    lock.current?.release?.().catch(() => {});
    lock.current = null;
    setOn(false);
  }
  return (
    <main className="page narrow col">
      <div className="card col" style={{ textAlign: 'center', alignItems: 'center' }}>
        {d ? <Plate value={d.plate} large /> : null}
        <h1 style={{ fontSize: '1.3rem' }}>Trip to {d?.toName || '…'}</h1>
        <p>यह पेज यात्रा के दौरान खुला रखें · এই পাতা যাত্রার সময় খোলা রাখুন · Keep this page open during the trip.</p>
        {!on ? <button className="btn amber big" style={{ width: '100%' }} onClick={start} disabled={!d?.active}><Play size={20} />Start · शुरू करें · শুরু করুন</button> : <button className="btn ghost big" style={{ width: '100%' }} onClick={stop}><Square size={18} />Stop</button>}
        {on ? <p style={{ color: 'var(--green)', fontWeight: 800 }}><MapPin size={16} style={{ verticalAlign: -3 }} /> Sharing{last ? ` · last sent ${last.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}` : '…'}</p> : null}
        {error ? <p className="err">{error}</p> : null}
        <p className="small muted">Only the position of this phone is sent, and only while this page is open.</p>
      </div>
    </main>
  );
}
