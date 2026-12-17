'use client';
// Scan the QR label on a tracker with the phone camera. Falls back to a photo of the label, and
// last of all to typing the code printed under the QR (which is recorded as "typed").
import { useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import { shrinkImage } from './api';
import { Field } from './ui';

export default function QrScanner({ onResult, onCancel, title = 'Scan the tracker QR' }) {
  const video = useRef(null);
  const file = useRef(null);
  const [state, setState] = useState('starting'); // starting | live | nocam
  const [typing, setTyping] = useState(false);
  const [code, setCode] = useState('');
  const [note, setNote] = useState('');
  const done = useRef(false);

  useEffect(() => {
    let stream = null;
    let timer = null;
    const canvas = document.createElement('canvas');
    (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('no camera');
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } }, audio: false });
        if (!video.current) return;
        video.current.srcObject = stream;
        await video.current.play();
        setState('live');
        timer = setInterval(() => {
          const v = video.current;
          if (!v || done.current || v.readyState < 2 || !v.videoWidth) return;
          const k = Math.min(1, 720 / v.videoWidth);
          canvas.width = Math.round(v.videoWidth * k);
          canvas.height = Math.round(v.videoHeight * k);
          const g = canvas.getContext('2d', { willReadFrequently: true });
          g.drawImage(v, 0, 0, canvas.width, canvas.height);
          const img = g.getImageData(0, 0, canvas.width, canvas.height);
          const hit = jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' });
          if (hit?.data) {
            done.current = true;
            navigator.vibrate?.(80);
            onResult({ qr: hit.data });
            // allow another try if this label is refused
            setTimeout(() => { done.current = false; }, 3000);
          }
        }, 180);
      } catch {
        setState('nocam');
      }
    })();
    return () => {
      clearInterval(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onFile = async (e) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    try {
      const { canvas } = await shrinkImage(f, 1400, 0.9);
      const img = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
      const hit = jsQR(img.data, img.width, img.height);
      if (hit?.data) onResult({ qr: hit.data });
      else setNote('No QR found in that photo. Hold the phone straight over the label and try again.');
    } catch {
      setNote('That photo could not be read.');
    }
  };

  return (
    <div className="col">
      <h2>{title}</h2>
      <div className="cam" style={{ display: state === 'nocam' ? 'none' : undefined }}>
        <video ref={video} playsInline muted />
        <div className="aim" />
      </div>
      {state === 'starting' && <p className="muted small">Starting the camera…</p>}
      {state === 'live' && <p className="muted small">Hold the QR label inside the yellow frame.</p>}
      {state === 'nocam' && <div className="banner amber">The camera could not be opened here. Allow camera access for this site, or take a photo of the label.</div>}
      {note ? <p className="err small">{note}</p> : null}
      <input ref={file} type="file" accept="image/*" capture="environment" className="hide" onChange={onFile} />
      <div className="row">
        <button className="btn ghost grow" onClick={() => file.current.click()}>Take a photo of the label</button>
        <button className="btn ghost grow" onClick={() => setTyping((v) => !v)} data-testid="qr-type">Label damaged? Type the code</button>
      </div>
      {typing && (
        <div className="col">
          <Field label="Code printed under the QR" hint="The control room will see that the code was typed, not scanned.">
            <input type="text" className="num" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="VG-0001" autoCapitalize="characters" data-testid="qr-code" />
          </Field>
          <button className="btn" disabled={!/^[A-Z]{2}-\d{3,6}$/.test(code.trim())} onClick={() => onResult({ code: code.trim() })}>Use this code</button>
        </div>
      )}
      {onCancel ? <button className="btn ghost" onClick={onCancel}>Back</button> : null}
    </div>
  );
}
