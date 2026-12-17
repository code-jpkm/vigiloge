'use client';
// Checkpoint: one of your own people at a fixed point on the way scans each passing truck.
// The scan is checked against where the tracker says the truck is, so a tracker riding on
// another vehicle is caught at once. A check weighbridge can enter the weight here too.
import { useEffect, useState } from 'react';
import PlateScanner from '@/components/PlateScanner';
import CameraShot from '@/components/CameraShot';
import { api, getLocation } from '@/components/api';
import { Plate, Chip, Field, YesNo, ErrorText, PageHead, useAction } from '@/components/ui';
import { dayTime, kg } from '@/lib/format';

export default function Checkpoint() {
  const [scan, setScan] = useState(null);
  const [f, setF] = useState({ place: '', sealOk: null, tarpaulinOk: null, grossKg: '', note: '', photoId: null });
  const [shot, setShot] = useState(false);
  const [result, setResult] = useState(null);
  const [recent, setRecent] = useState([]);
  const [run, busy, error, setError] = useAction();
  const load = () => api('/api/checkpoint/recent').then((r) => setRecent(r.items)).catch(() => {});
  useEffect(() => {
    load();
    try { const p = window.localStorage.getItem('vgl_checkpoint'); if (p) setF((x) => ({ ...x, place: p })); } catch { /* ignore */ }
  }, []);
  const reset = () => { setScan(null); setResult(null); setError(''); setF((x) => ({ place: x.place, sealOk: null, tarpaulinOk: null, grossKg: '', note: '', photoId: null })); };
  const send = () => run(async () => {
    const loc = await getLocation();
    try { window.localStorage.setItem('vgl_checkpoint', f.place); } catch { /* ignore */ }
    const r = await api('/api/checkpoint', { method: 'POST', body: { plate: scan.plate, loc, ...f }, queue: 'Checkpoint scan' });
    setResult(r.queued ? { queued: true, plate: scan.plate, warnings: [] } : r);
    load();
  });

  if (result?.queued) {
    return (
      <main className="page narrow col">
        <div className="card col">
          <div className="row"><Plate value={result.plate} large /><span className="grow" /><Chip kind="amber">Saved on this phone</Chip></div>
          <p>There is no signal here. The scan is kept on this phone and will be sent by itself when the signal is back. Nothing needs to be typed again.</p>
          <button className="btn amber big" onClick={reset}>Scan the next truck</button>
        </div>
      </main>
    );
  }
  if (result) {
    const bad = result.warnings.length > 0;
    return (
      <main className="page narrow col">
        <div className={`card col ${bad ? 'flag' : 'ok'}`}>
          <div className="row"><Plate value={result.plate} large /><span className="grow" /><Chip kind={bad ? 'CRITICAL' : 'green'}>{bad ? 'Problem' : 'Recorded'}</Chip></div>
          <p>Trip <b className="num">{result.tripNo}</b> · {result.materialName} for {result.toName} · driver {result.driverName}</p>
          {result.flagged ? <p style={{ fontWeight: 750, color: 'var(--red)' }}>This truck is flagged. Look at it closely.</p> : null}
          {bad ? <ul style={{ margin: 0, paddingLeft: 18, fontWeight: 650 }}>{result.warnings.map((x) => <li key={x}>{x}</li>)}</ul> : <p className="muted small">The tracker and the truck are together. Nothing else to do.</p>}
          {result.midway ? <p className="small">Weighed here: short by <b className="num">{kg(result.midway.shortKg)}</b> ({result.midway.shortPct}%) · {result.midway.within ? 'within the limit' : 'OUTSIDE the limit'}</p> : null}
          {bad ? <p className="small">The control room has been alerted. Keep the truck here if you safely can, and phone them.</p> : null}
        </div>
        <button className="btn amber big" onClick={reset}>Next truck</button>
      </main>
    );
  }

  return (
    <main className="page narrow col">
      <PageHead title="Checkpoint" accent="scan" note="Scan every loaded truck that passes. It takes ten seconds." />
      {!scan ? <PlateScanner onResult={(r) => { setError(''); setScan(r); }} title="Scan the number plate of the passing truck" /> : (
        <div className="col">
          <div className="row"><Plate value={scan.plate} large /><span className="grow" /><button className="btn ghost sm" onClick={reset}>Scan again</button></div>
          <Field label="Where are you standing?"><input type="text" value={f.place} onChange={(e) => setF({ ...f, place: e.target.value })} placeholder="Bridge checkpoint, toll plaza, check weighbridge …" /></Field>
          <div className="grid g2">
            <YesNo label="Seal intact? (if you can see it)" value={f.sealOk} onChange={(v) => setF({ ...f, sealOk: v })} />
            <YesNo label="Tarpaulin tied and untouched?" value={f.tarpaulinOk} onChange={(v) => setF({ ...f, tarpaulinOk: v })} />
          </div>
          <Field label="Weight on this weighbridge — gross (kg)" hint="Only at a check weighbridge. Leave empty otherwise."><input type="number" className="num" inputMode="numeric" value={f.grossKg} onChange={(e) => setF({ ...f, grossKg: e.target.value })} data-testid="cp-gross" /></Field>
          <Field label="Anything you noticed"><textarea value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
          <div className="row">{f.photoId ? <a href={`/api/photos/${f.photoId}`} target="_blank" rel="noreferrer"><img src={`/api/photos/${f.photoId}`} alt="Truck at the checkpoint" style={{ width: 86, height: 86, objectFit: 'cover', borderRadius: 14 }} /></a> : null}<button className="btn ghost" onClick={() => setShot(true)}>{f.photoId ? 'Take the photo again' : 'Photo of the truck'}</button></div>
          <ErrorText>{error}</ErrorText>
          <button className="btn amber big" disabled={busy} onClick={send} data-testid="cp-send">{busy ? 'Checking…' : 'Record this truck'}</button>
        </div>
      )}
      {recent.length ? <h3 style={{ marginTop: 14 }}>Trucks you recorded</h3> : null}
      <div className="col gap-s">
        {recent.map((r, i) => <div className="card tight row" key={i}><Plate value={r.plate} /><span className="grow small">{r.tripNo}{r.place ? ` · ${r.place}` : ''}{r.grossKg ? ` · ${kg(r.grossKg)}` : ''}</span><span className="small muted">{dayTime(r.at)}</span></div>)}
      </div>
      {shot ? <CameraShot kind="CHECKPOINT" slot="CHECKPOINT" label="Truck at the checkpoint" onClose={() => setShot(false)} onDone={(id) => { setF({ ...f, photoId: id }); setShot(false); }} /> : null}
    </main>
  );
}
