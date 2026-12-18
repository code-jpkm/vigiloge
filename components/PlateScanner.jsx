'use client';
// Scan a vehicle number plate with the phone camera. Point the camera so the plate sits inside the
// frame: the number is read by itself, shown for a yes/no check, and the photo is kept with the trip.
// Typing is offered only after two failed scans, and is recorded as "typed".
import { useEffect, useRef, useState } from 'react';
import { shrinkImage, uploadPhoto, useMe } from './api';
import { readPlate, getWorker } from './plateOcr';
import { cleanPlate, isValidPlate } from '@/lib/plates';
import { Plate, ErrorText, Field } from './ui';

// The yellow frame, as a share of the visible camera picture.
const FRAME = { left: 0.07, top: 0.3, width: 0.86, height: 0.4 };

function frameBox(video, shown) {
  // The video is shown "cover" style in a 4:3 window, so part of it is hidden. Map the frame back to video pixels.
  const vw = video.videoWidth, vh = video.videoHeight;
  const ca = shown.clientWidth / shown.clientHeight;
  let visW = vw, visH = vh, offX = 0, offY = 0;
  if (vw / vh > ca) { visW = vh * ca; offX = (vw - visW) / 2; } else { visH = vw / ca; offY = (vh - visH) / 2; }
  return { x: offX + FRAME.left * visW, y: offY + FRAME.top * visH, w: FRAME.width * visW, h: FRAME.height * visH };
}

export default function PlateScanner({ onResult, onCancel, title = 'Scan the number plate' }) {
  const me = useMe();
  const input = useRef(null);
  const video = useRef(null);
  const stream = useRef(null);
  const loop = useRef(null);
  const busy = useRef(false);
  const lastHit = useRef('');
  const shot = useRef({ photoId: null, raw: '' });
  const [stage, setStage] = useState('start'); // start | live | reading | confirm | edit | failed
  const [preview, setPreview] = useState('');
  const [found, setFound] = useState(null);
  const [text, setText] = useState('');
  const [fails, setFails] = useState(0);
  const [error, setError] = useState('');

  const stopCamera = () => {
    clearInterval(loop.current);
    loop.current = null;
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
  };
  useEffect(() => stopCamera, []);

  const grab = () => {
    const v = video.current;
    const c = document.createElement('canvas');
    c.width = v.videoWidth;
    c.height = v.videoHeight;
    c.getContext('2d').drawImage(v, 0, 0);
    return c;
  };

  // A full photo is kept as proof; the reader works on the framed part first.
  const settle = async (canvas, box, already) => {
    stopCamera();
    setStage('reading');
    setError('');
    try {
      const k = Math.min(1, 1600 / Math.max(canvas.width, canvas.height));
      const small = document.createElement('canvas');
      small.width = Math.round(canvas.width * k);
      small.height = Math.round(canvas.height * k);
      small.getContext('2d').drawImage(canvas, 0, 0, small.width, small.height);
      const dataUrl = small.toDataURL('image/jpeg', 0.82);
      setPreview(dataUrl);
      const photoId = await uploadPhoto(dataUrl, 'PLATE');
      const r = already || await readPlate({ canvas, box, photoId, useServer: !!me?.config?.plateServer });
      shot.current = { photoId, raw: r.raw };
      if (r.plate) {
        setFound(r.plate);
        setStage('confirm');
      } else {
        setFails((n) => n + 1);
        setStage('failed');
      }
    } catch (err) {
      setError(err.message || 'Could not read the photo.');
      setFails((n) => n + 1);
      setStage('failed');
    }
  };

  const openCamera = async () => {
    setError('');
    setPreview('');
    lastHit.current = '';
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('no camera');
      stream.current = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
      setStage('live');
      getWorker().catch(() => {});
    } catch {
      // No live camera here (permission refused, or a desktop): use the phone's own camera app instead.
      input.current.click();
    }
  };

  // Once the live view is on screen: attach the stream and keep trying to read the framed part.
  useEffect(() => {
    if (stage !== 'live' || !video.current || !stream.current) return undefined;
    const v = video.current;
    v.srcObject = stream.current;
    v.play().catch(() => {});
    loop.current = setInterval(async () => {
      if (busy.current || v.readyState < 2 || !v.videoWidth) return;
      busy.current = true;
      try {
        const canvas = grab();
        const box = frameBox(v, v.parentElement);
        const r = await readPlate({ canvas, box, quick: true });
        if (r.plate && loop.current) {
          // Two matching reads in a row, so one lucky misread is not accepted.
          if (lastHit.current === r.plate) { navigator.vibrate?.(80); await settle(canvas, box, r); } else lastHit.current = r.plate;
        }
      } catch {
        // keep trying
      } finally {
        busy.current = false;
      }
    }, 700);
    return () => { clearInterval(loop.current); loop.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage]);

  const capture = () => {
    const v = video.current;
    if (!v?.videoWidth) return;
    const canvas = grab();
    settle(canvas, frameBox(v, v.parentElement));
  };

  const onFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const { canvas } = await shrinkImage(file, 2000, 0.9);
      await settle(canvas, null);
    } catch (err) {
      setError(err.message || 'Could not read the photo.');
      setFails((n) => n + 1);
      setStage('failed');
    }
  };

  const typed = cleanPlate(text);
  const finish = (plate, method) => onResult({ plate, method, photoId: shot.current.photoId, rawText: shot.current.raw });
  // Photos optional (Rules): the number may be typed without a photo of the plate.
  const typeOk = !!me?.config?.photosOptional;

  return (
    <div className="col">
      <h2>{title}</h2>
      <input ref={input} type="file" accept="image/*" capture="environment" className="hide" onChange={onFile} data-testid="plate-file" />

      {stage === 'start' && (
        <>
          <div className="banner blue">Stand in front of the truck, 2 to 3 metres away, and fit the number plate inside the yellow frame. The number is read by itself.</div>
          <button className="btn amber big" onClick={openCamera}>Open camera</button>
          <button className="btn ghost" onClick={() => input.current.click()}>Take a photo instead</button>
          {typeOk ? <button className="btn ghost" onClick={() => { setText(''); setStage('edit'); }} data-testid="plate-type">Type the number</button> : null}
        </>
      )}

      {stage === 'live' && (
        <>
          <div className="cam">
            <video ref={video} playsInline muted />
            <div className="aim" style={{ inset: `${FRAME.top * 100}% ${FRAME.left * 100}%` }} />
          </div>
          <p className="muted small">Fit the whole number plate inside the yellow frame and hold steady.</p>
          <button className="btn amber big" onClick={capture}>Read it now</button>
          <button className="btn ghost" onClick={() => { stopCamera(); input.current.click(); }}>Take a photo instead</button>
        </>
      )}

      {preview && stage !== 'live' && stage !== 'start' ? <div className="cam"><img src={preview} alt="Number plate photo" /></div> : null}
      {stage === 'reading' && <div className="card tight"><p><b>Reading the number…</b></p></div>}

      {stage === 'confirm' && (
        <div className="col">
          <div className="card ok" style={{ textAlign: 'center' }}>
            <p className="muted small">Number read from the photo</p>
            <div style={{ margin: '10px 0' }}><Plate value={found} large /></div>
            <p><b>Is this the number on the truck?</b></p>
          </div>
          <button className="btn green big" onClick={() => finish(found, 'SCAN')}>Yes, correct</button>
          <div className="row">
            <button className="btn ghost grow" onClick={openCamera}>Scan again</button>
            <button className="btn ghost grow" onClick={() => { setText(found); setStage('edit'); }}>One letter is wrong</button>
          </div>
        </div>
      )}

      {stage === 'failed' && (
        <div className="col">
          <div className="card warn">
            <p><b>Could not read a number from this photo.</b></p>
            <p className="small muted">Go closer, wipe mud off the plate, avoid glare, keep the plate level, and try again.</p>
          </div>
          <ErrorText>{error}</ErrorText>
          <button className="btn amber big" onClick={openCamera}>Scan again</button>
          {(fails >= 2 && shot.current.photoId) || typeOk ? (
            <button className="btn ghost" onClick={() => { setText(''); setStage('edit'); }}>{shot.current.photoId ? 'Type the number (the photo is kept)' : 'Type the number'}</button>
          ) : null}
        </div>
      )}

      {stage === 'edit' && (
        <div className="col">
          <Field label="Vehicle number" hint={shot.current.photoId ? 'The photo stays with the trip and the control room sees that the number was typed or corrected.' : 'The control room sees that the number was typed.'}>
            <input type="text" className="num" value={text} onChange={(e) => setText(e.target.value.toUpperCase())} autoCapitalize="characters" autoComplete="off" placeholder="WB23C4567" data-testid="plate-typed" />
          </Field>
          {typed && !isValidPlate(typed) ? <p className="small err">Not a valid Indian vehicle number yet.</p> : null}
          <button className="btn big" disabled={!isValidPlate(typed)} onClick={() => finish(typed, found ? 'SCAN_CORRECTED' : 'TYPED')}>Use this number</button>
          <button className="btn ghost" onClick={openCamera}>Scan again instead</button>
        </div>
      )}

      {onCancel ? <button className="btn ghost" onClick={() => { stopCamera(); onCancel(); }}>Back</button> : null}
    </div>
  );
}
