'use client';
// Automatic driver check at unloading: the face in the loading photo against a photo of the man standing at the
// gate, worked out on this phone (nothing leaves it but the result). The face models load from this server.
// The receiver still decides; a "different" result only raises an alert for a person to look at.
import { useRef, useState } from 'react';
import { ScanFace } from 'lucide-react';
import { api, shrinkImage } from './api';
import { toast } from './Toaster';

let lib = null;
function loadLib() {
  if (!lib) {
    lib = (async () => {
      const f = await import('@vladmandic/face-api/dist/face-api.esm.js');
      await f.nets.tinyFaceDetector.loadFromUri('/face');
      await f.nets.faceLandmark68Net.loadFromUri('/face');
      await f.nets.faceRecognitionNet.loadFromUri('/face');
      return f;
    })().catch((e) => { lib = null; throw e; });
  }
  return lib;
}
const loadImg = (src) => new Promise((resolve, reject) => { const i = new Image(); i.crossOrigin = 'anonymous'; i.onload = () => resolve(i); i.onerror = () => reject(new Error('Photo could not be opened.')); i.src = src; });

async function faceOf(f, img) {
  const r = await f.detectSingleFace(img, new f.TinyFaceDetectorOptions({ inputSize: 416, scoreThreshold: 0.35 })).withFaceLandmarks().withFaceDescriptor();
  return r?.descriptor || null;
}

/** loadingPhotoId: the DRIVER photo taken at loading. */
export default function FaceMatch({ tripId, loadingPhotoId, result, onSaved }) {
  const input = useRef(null);
  const [busy, setBusy] = useState(false);
  const check = async (file) => {
    if (!file) return;
    setBusy(true);
    try {
      const f = await loadLib();
      const before = await faceOf(f, await loadImg(`/api/photos/${loadingPhotoId}`));
      if (!before) throw new Error('No clear face in the loading photo, so compare by eye.');
      const { canvas } = await shrinkImage(file, 900, 0.9);
      const now = await faceOf(f, canvas);
      if (!now) throw new Error('No face found in the new photo. Take it straight on, close, in good light.');
      const distance = f.euclideanDistance(before, now);
      const r = await api(`/api/trips/${tripId}/face-match`, { method: 'POST', body: { distance: +distance.toFixed(3) } });
      onSaved(r.trip);
      toast(distance < 0.5 ? 'The faces match.' : distance < 0.6 ? 'The faces probably match. Look carefully.' : 'The faces do NOT match. Check the man\'s licence.', distance < 0.6 ? 'ok' : 'warn');
    } catch (e) {
      toast(e.message || 'The face check did not work on this phone. Compare by eye.', 'warn');
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  };
  return (
    <div className="row" style={{ alignItems: 'center' }}>
      <input ref={input} type="file" accept="image/*" capture="user" hidden onChange={(e) => check(e.target.files?.[0])} />
      <button type="button" className="btn ghost sm" disabled={busy} onClick={() => input.current?.click()} data-testid="face-check"><ScanFace size={15} />{busy ? 'Checking the face…' : 'Check his face automatically'}</button>
      {result?.at ? <span className="small" style={{ fontWeight: 700, color: result.same ? 'var(--green)' : 'var(--red)' }}>{result.same ? `Faces match (${Math.round(result.score * 100)}%)` : `Faces do not match (${Math.round(result.score * 100)}%)`}</span> : null}
    </div>
  );
}
