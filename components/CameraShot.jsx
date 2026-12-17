'use client';
// A photo taken live, inside the app: the camera opens here, the picture is stamped with the time,
// the place and the person's name, and goes straight to the server. Nothing is read from the gallery
// unless the camera cannot be opened at all, and such a picture is marked "not live".
import { useEffect, useRef, useState } from 'react';
import { Camera, RefreshCw } from 'lucide-react';
import { getLocation, uploadPhoto, shrinkImage, useMe } from './api';
import { Modal } from './ui';

function stampOn(canvas, lines) {
  const ctx = canvas.getContext('2d');
  const size = Math.max(13, Math.round(canvas.width / 46));
  const pad = Math.round(size * 0.6);
  const h = lines.length * (size + 4) + pad * 2;
  ctx.fillStyle = 'rgba(8, 12, 24, 0.62)';
  ctx.fillRect(0, canvas.height - h, canvas.width, h);
  ctx.fillStyle = '#fff';
  ctx.font = `600 ${size}px system-ui, sans-serif`;
  ctx.textBaseline = 'top';
  lines.forEach((t, i) => ctx.fillText(t, pad, canvas.height - h + pad + i * (size + 4)));
}

const stampLines = (loc, name, label, live, extra) => {
  const d = new Date();
  const when = `${d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })} ${d.toLocaleTimeString('en-IN', { hour12: false })}`;
  return [`${when} · ${label} · ${live ? 'LIVE CAMERA' : 'FROM GALLERY'}${extra ? ` · ${extra}` : ''}`, `${loc ? `${loc.lat.toFixed(5)}, ${loc.lon.toFixed(5)} (within ${Math.round(loc.acc)} m)` : 'location not available'} · ${name} · Vigilode`];
};

export default function CameraShot({ kind = 'OTHER', slot = '', label = 'Photo', facing = 'environment', extra = '', onDone, onClose }) {
  const me = useMe();
  const video = useRef(null);
  const stream = useRef(null);
  const file = useRef(null);
  const loc = useRef(null);
  const [state, setState] = useState('opening'); // opening | live | nocam
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [side, setSide] = useState(facing);
  const fileOk = !me?.config?.cameraOnly;

  useEffect(() => { getLocation(8000).then((l) => { loc.current = l; }); }, []);
  useEffect(() => {
    let dead = false;
    const stop = () => { stream.current?.getTracks().forEach((t) => t.stop()); stream.current = null; };
    (async () => {
      setState('opening');
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('no camera');
        const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: side, width: { ideal: 1600 }, height: { ideal: 1200 } }, audio: false });
        if (dead) { s.getTracks().forEach((t) => t.stop()); return; }
        stream.current = s;
        if (video.current) { video.current.srcObject = s; await video.current.play().catch(() => {}); }
        setState('live');
      } catch {
        if (!dead) setState('nocam');
      }
    })();
    return () => { dead = true; stop(); };
  }, [side]);

  const send = async (canvas, live) => {
    setBusy(true);
    setError('');
    try {
      stampOn(canvas, stampLines(loc.current, me?.user?.name || '', label, live, extra));
      const id = await uploadPhoto(canvas.toDataURL('image/jpeg', 0.8), kind, { live, slot, loc: loc.current });
      onDone(id);
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  };
  const shoot = () => {
    const v = video.current;
    if (!v?.videoWidth) return setError('The camera is not ready yet. Wait a moment.');
    const k = Math.min(1, 1400 / Math.max(v.videoWidth, v.videoHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(v.videoWidth * k);
    canvas.height = Math.round(v.videoHeight * k);
    canvas.getContext('2d').drawImage(v, 0, 0, canvas.width, canvas.height);
    return send(canvas, true);
  };
  const onFile = async (e) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    try {
      const { canvas } = await shrinkImage(f, 1400, 0.8);
      await send(canvas, false);
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <Modal title={label} onClose={busy ? undefined : onClose}>
      <div className="col">
        <div className="camera" style={{ display: state === 'nocam' ? 'none' : undefined }}>
          <video ref={video} playsInline muted style={{ transform: side === 'user' ? 'scaleX(-1)' : undefined }} />
          {state === 'opening' ? <p className="muted small" style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center' }}>Opening the camera…</p> : null}
        </div>
        {state === 'nocam' ? <div className="banner amber">The camera could not be opened here. Allow camera use for this site in the browser, and open Vigilode over https.{fileOk ? ' You can choose a picture instead; it will be marked as not taken live.' : ''}</div> : null}
        {error ? <p className="err small">{error}</p> : null}
        {state === 'live' ? (
          <div className="row">
            <button type="button" className="btn amber big grow" style={{ width: 'auto' }} disabled={busy} onClick={shoot} data-testid="shoot"><Camera size={18} />{busy ? 'Saving…' : 'Take the photo'}</button>
            <button type="button" className="btn ghost" disabled={busy} onClick={() => setSide((s) => (s === 'user' ? 'environment' : 'user'))} aria-label="Switch camera"><RefreshCw size={17} /></button>
          </div>
        ) : null}
        <input ref={file} type="file" accept="image/*" capture={side} className="hide" onChange={onFile} data-testid={`shot-file-${slot || kind}`} />
        {fileOk && state !== 'opening' ? <button type="button" className={`btn ${state === 'nocam' ? 'big' : 'ghost sm'}`} disabled={busy} onClick={() => file.current.click()}>{busy && state === 'nocam' ? 'Saving…' : 'Choose a picture instead'}</button> : null}
        <p className="small muted">The time, the place and your name are printed on the photo.</p>
      </div>
    </Modal>
  );
}
