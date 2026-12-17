'use client';
// A live photo asked by the control room: the driver opens the link and the phone's camera takes the picture.
// The phone's position goes with it, to compare with the tracker.
import { use, useEffect, useRef, useState } from 'react';
import { Camera, CheckCircle2 } from 'lucide-react';
import { Plate } from '@/components/ui';
import { shrinkImage, getLocation } from '@/components/api';

export default function SnapLink({ params }) {
  const { token } = use(params);
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(0);
  const input = useRef(null);
  useEffect(() => {
    fetch(`/api/public/snap/${token}`).then(async (r) => { const j = await r.json(); if (r.ok) setD(j); else setError(j.error || 'This link does not work.'); }).catch(() => setError('No signal. Try again.'));
  }, [token]);
  const send = async (file) => {
    if (!file) return;
    setBusy(true);
    setError('');
    try {
      const [{ dataUrl }, loc] = await Promise.all([shrinkImage(file, 1600, 0.8), getLocation(12000)]);
      const r = await fetch(`/api/public/snap/${token}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-vigilode': '1' }, body: JSON.stringify({ data: dataUrl, lat: loc?.lat, lon: loc?.lon, acc: loc?.acc }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'The photo did not go. Try again.');
      setSent((n) => n + 1);
    } catch (e) { setError(e.message); } finally { setBusy(false); if (input.current) input.current.value = ''; }
  };
  if (!d && !error) return <main className="page narrow"><p className="empty">…</p></main>;
  return (
    <main className="page narrow col">
      <div className="card col" style={{ textAlign: 'center', alignItems: 'center' }}>
        {d ? <Plate value={d.plate} large /> : null}
        <h1 style={{ fontSize: '1.4rem' }}>फ़ोटो भेजें · ছবি পাঠান · Send a photo</h1>
        {d ? <p>Photo of <b>{d.what}</b>, now.</p> : null}
        <input ref={input} type="file" accept="image/*" capture="environment" hidden onChange={(e) => send(e.target.files?.[0])} />
        {d ? <button className="btn amber big" style={{ width: '100%' }} disabled={busy} onClick={() => input.current?.click()}><Camera size={20} />{busy ? 'Sending…' : 'कैमरा खोलें · Open the camera'}</button> : null}
        {sent ? <p style={{ color: 'var(--green)', fontWeight: 800 }}><CheckCircle2 size={18} style={{ verticalAlign: -3 }} /> Sent. धन्यवाद · ধন্যবাদ · Thank you.</p> : null}
        {error ? <p className="err">{error}</p> : null}
        <p className="small muted">Allow the location when the phone asks: it shows the control room where the photo was taken.</p>
      </div>
    </main>
  );
}
