'use client';
// "Read the slip": take a photo of the weighbridge slip and the weights are filled in from it, on the
// phone itself. The person still checks the figures before saving; nothing is saved by this alone.
import { useRef, useState } from 'react';
import { ScanText } from 'lucide-react';
import { readSlip } from '@/lib/slip';
import { toast } from './Toaster';

let worker = null;
async function getWorker() {
  if (!worker) {
    worker = (async () => {
      const { createWorker } = await import('tesseract.js');
      return createWorker('eng', 1, { workerPath: '/ocr/worker.min.js', corePath: '/ocr', langPath: '/ocr/lang', gzip: true });
    })().catch((e) => { worker = null; throw e; });
  }
  return worker;
}

export default function SlipReader({ onRead }) {
  const input = useRef(null);
  const [busy, setBusy] = useState(false);
  const pick = async (file) => {
    if (!file) return;
    setBusy(true);
    try {
      const img = await createImageBitmap(file);
      const scale = Math.min(1, 1800 / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * scale);
      c.height = Math.round(img.height * scale);
      const g = c.getContext('2d');
      g.filter = 'grayscale(1) contrast(1.5)';
      g.drawImage(img, 0, 0, c.width, c.height);
      const w = await getWorker();
      const { data } = await w.recognize(c);
      const r = readSlip(data.text);
      if (!r.grossKg) { toast('Could not read the weights. Take the photo straight, close and in good light, or type them.', 'warn'); return; }
      onRead(r);
      toast(`Read from the slip: gross ${r.grossKg.toLocaleString('en-IN')} kg, tare ${r.tareKg.toLocaleString('en-IN')} kg. Check them before saving.`);
    } catch (e) {
      toast(`The slip reader did not start: ${e.message}`, 'error');
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  };
  return (
    <>
      <input ref={input} type="file" accept="image/*" capture="environment" hidden onChange={(e) => pick(e.target.files?.[0])} />
      <button type="button" className="btn ghost sm" disabled={busy} onClick={() => input.current?.click()}><ScanText size={15} />{busy ? 'Reading the slip…' : 'Read the weights from the slip'}</button>
    </>
  );
}
