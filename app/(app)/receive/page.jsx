'use client';
// Unloading point: scan the plate and the tracker, look at the journey, check the driver and the seal,
// inspect a flagged truck, photograph the load from the same angles as at loading, weigh, then complete.
// The Complete button stays locked (and blurred) until everything the trip needs is done.
import { useEffect, useState } from 'react';
import Link from 'next/link';
import PlateScanner from '@/components/PlateScanner';
import QrScanner from '@/components/QrScanner';
import PhotoInput from '@/components/PhotoInput';
import PhotoSlots from '@/components/PhotoSlots';
import CameraShot from '@/components/CameraShot';
import Correction from '@/components/Correction';
import { api, getLocation, useMe } from '@/components/api';
import { Plate, Chip, Field, YesNo, Seg, ErrorText, useAction } from '@/components/ui';
import { clock, dayTime, duration, kg, VERDICT } from '@/lib/format';
import MarkTile from '@/components/MarkTile';
import SlipReader from '@/components/SlipReader';
import LiveWeight from '@/components/LiveWeight';
import NfcSeal from '@/components/NfcSeal';
import FaceMatch from '@/components/FaceMatch';

function Inspection({ trip, onSaved }) {
  const me = useMe();
  const i = trip.inspection || {};
  const [f, setF] = useState({ sealOk: i.done ? i.sealOk : null, tarpaulinOk: i.done ? i.tarpaulinOk : null, trackerOk: i.done ? i.trackerOk : null, loadLevelOk: i.done ? i.loadLevelOk : null, verdict: i.done ? i.verdict : '', remarks: i.remarks || '', photoIds: i.photoIds || [] });
  const [run, busy, error] = useAction();
  const set = (p) => setF((x) => ({ ...x, ...p }));
  const minLen = trip.flagged ? 20 : 3;
  const needPhoto = trip.flagged && me.config.requireInspectionPhoto && !me.config.photosOptional;
  const ready = f.remarks.trim().length >= minLen && (!trip.flagged || f.verdict) && (!needPhoto || f.photoIds.length > 0);
  // Flags that came up after the inspection was saved (a shortage found at the tare weighing, a seal mismatch).
  const fresh = i.done ? (trip.flags || []).filter((x) => !x.void && +new Date(x.raisedAt || 0) > +new Date(i.at)) : [];
  return (
    <div className={`card col ${trip.flagged ? 'flag' : ''}`}>
      <h2>{trip.flagged ? 'Deep inspection (compulsory)' : 'Inspection'}</h2>
      {fresh.length ? <div className="banner amber">New since you saved the inspection. Add to your remarks what you found about it, then press “Update inspection”:<ul>{fresh.map((x, k) => <li key={k}>{x.text}</li>)}</ul></div> : null}
      {trip.flagged ? (
        <p className="small">Before unloading: climb up and look at the load. Compare the heap with the loading photo. Check the tarpaulin ropes and knots, the seal, the tail-gate, any water on the load, hidden spaces under the body, the cabin, and that the tracker is where it was fixed.</p>
      ) : null}
      <div className="grid g2">
        <YesNo label="Seal intact?" value={f.sealOk} onChange={(v) => set({ sealOk: v })} />
        <YesNo label="Tarpaulin tied as it left?" value={f.tarpaulinOk} onChange={(v) => set({ tarpaulinOk: v })} />
        <YesNo label="Tracker still in place?" value={f.trackerOk} onChange={(v) => set({ trackerOk: v })} />
        <YesNo label="Load level looks full?" value={f.loadLevelOk} onChange={(v) => set({ loadLevelOk: v })} />
      </div>
      <Field label="What did you find?">
        <Seg value={f.verdict} onChange={(v) => set({ verdict: v })} options={[['CLEAR', 'Nothing wrong', 'green'], ['SUSPECT', 'Something suspicious', 'amber'], ['THEFT', 'Material is missing', 'red']]} />
      </Field>
      <Field label="Inspection remarks" hint={`Write what you checked and what you saw. ${Math.max(0, minLen - f.remarks.trim().length)} more characters needed.`}>
        <textarea value={f.remarks} onChange={(e) => set({ remarks: e.target.value })} data-testid="remarks" />
      </Field>
      <Field label={needPhoto ? 'Photos of the load (at least one)' : 'Photos of the load'}>
        <PhotoInput value={f.photoIds} onChange={(ids) => set({ photoIds: ids })} kind="INSPECTION" label="Take a photo" />
      </Field>
      <ErrorText>{error}</ErrorText>
      <button className="btn big" disabled={busy || !ready} onClick={() => run(async () => onSaved((await api(`/api/trips/${trip._id}/inspection`, { method: 'POST', body: f })).trip))} data-testid="save-inspection">{i.done ? 'Update inspection' : 'Save inspection'}</button>
    </div>
  );
}

function SealCheck({ trip, onSaved }) {
  const [seen, setSeen] = useState('');
  const [broken, setBroken] = useState(false);
  const [run, busy, error] = useAction();
  const s = trip.seal;
  return (
    <div className={`card col ${s?.at ? (s.ok ? 'ok' : 'flag') : ''}`}>
      <h2>Seal check</h2>
      {s?.at ? (
        <p style={{ fontWeight: 700, color: s.ok ? 'var(--green)' : 'var(--red)' }}>{s.ok ? `Seal ${s.seen} matches the one fitted at loading.` : `Seal ${s.seen} does NOT match the one fitted at loading. The truck is flagged.`}</p>
      ) : (
        <>
          <p className="small muted">This truck left with a numbered seal. Read the number on the seal that is on the truck now and type it. The number fitted at loading is not shown here.</p>
          <Field label="Seal number on the truck now"><input type="text" className="num" value={seen} onChange={(e) => setSeen(e.target.value.toUpperCase())} autoCapitalize="characters" data-testid="seal-seen" /></Field>
          <label className="check"><input type="checkbox" checked={broken} onChange={(e) => setBroken(e.target.checked)} /> The seal is broken, cut or missing</label>
          <ErrorText>{error}</ErrorText>
          <button className="btn big" disabled={busy || (!seen.trim() && !broken)} onClick={() => run(async () => onSaved((await api(`/api/trips/${trip._id}/seal`, { method: 'POST', body: { sealSeen: seen.trim() || 'NONE', broken } })).trip))} data-testid="save-seal">Check the seal</button>
        </>
      )}
    </div>
  );
}

function DriverMatch({ trip, onSaved }) {
  const face = (trip.photos || []).find((p) => p.slot === 'DRIVER' && p.stage === 'LOAD');
  const [run, busy, error] = useAction();
  if (!face) return null;
  const m = trip.driverMatch;
  const say = (same) => run(async () => onSaved((await api(`/api/trips/${trip._id}/driver-match`, { method: 'POST', body: { same } })).trip));
  return (
    <div className={`card col ${m?.at ? (m.same ? 'ok' : 'flag') : ''}`}>
      <h2>Is this the same driver?</h2>
      <div className="row" style={{ alignItems: 'flex-start' }}>
        <a href={`/api/photos/${face.id}`} target="_blank" rel="noreferrer"><img src={`/api/photos/${face.id}`} alt="Driver at loading" style={{ width: 132, height: 132, objectFit: 'cover', borderRadius: 16 }} /></a>
        <div className="col grow gap-s">
          <p>Photographed at {trip.fromName}: <b>{trip.driverName}</b></p>
          {m?.at ? <p style={{ fontWeight: 700, color: m.same ? 'var(--green)' : 'var(--red)' }}>{m.same ? 'You said he is the same man.' : 'You said he is NOT the same man. The truck is flagged.'}</p> : (
            <>
              <p className="small muted">Look at the man who brought the truck. Compare him with this photo.</p>
              <FaceMatch tripId={trip._id} loadingPhotoId={face.id} result={trip.faceMatch} onSaved={onSaved} />
              <div className="row"><button className="btn green" disabled={busy} onClick={() => say(true)} data-testid="driver-same">Same man</button><button className="btn red" disabled={busy} onClick={() => say(false)}>Different man</button></div>
            </>
          )}
          <ErrorText>{error}</ErrorText>
        </div>
      </div>
    </div>
  );
}

// The mark painted on the load at loading, and the 4-digit code on the driver's pass. The receiver is not told
// either: he picks the mark he sees from four, and types the code the driver reads out.
function IdentityCheck({ trip, onSaved }) {
  const [opts, setOpts] = useState([]);
  const [pick, setPick] = useState(null);
  const [intact, setIntact] = useState(null);
  const [noMark, setNoMark] = useState(false);
  const [code, setCode] = useState('');
  const [noCode, setNoCode] = useState(false);
  const [run, busy, error] = useAction();
  const c = trip.idCheck;
  useEffect(() => { if (trip.hasMark && !c?.at) api(`/api/trips/${trip._id}/marks`).then((r) => setOpts(r.options)).catch(() => {}); }, [trip._id, trip.hasMark, c?.at]);
  if (!trip.hasMark && !trip.hasCode) return null;
  if (c?.at) {
    const good = c.codeOk !== false && c.markOk !== false && c.markIntact !== false;
    return (
      <div className={`card col ${good ? 'ok' : 'flag'}`}>
        <h2>Load mark and trip code</h2>
        {c.markOk != null ? <p style={{ fontWeight: 700, color: c.markOk && c.markIntact ? 'var(--green)' : 'var(--red)' }}>{c.markOk && c.markIntact ? 'The mark on the load is the one painted at loading, and it is unbroken.' : 'The mark on the load does not match, or it is broken. The truck is flagged.'}</p> : null}
        {c.codeOk != null ? <p style={{ fontWeight: 700, color: c.codeOk ? 'var(--green)' : 'var(--red)' }}>{c.codeOk ? 'The driver gave the right trip code.' : 'The driver could not give the right trip code. The truck is flagged.'}</p> : null}
        <p className="small muted">Checked by {c.byName} at {clock(c.at)}</p>
      </div>
    );
  }
  const ready = (!trip.hasMark || noMark || (pick != null && intact != null)) && (!trip.hasCode || noCode || code.length === 4);
  return (
    <div className="card col">
      <h2>Load mark and trip code</h2>
      {trip.hasMark ? (
        <>
          <p className="small muted">Climb up and look at the top of the heap. A mark was painted there at loading. Tap the one you see.</p>
          <div className="markpick">{opts.map((m, i) => <MarkTile key={i} m={m} picked={pick === i} onClick={() => { setPick(i); setNoMark(false); }} testid={`mark-${i}`} />)}</div>
          <label className="check"><input type="checkbox" checked={noMark} onChange={(e) => { setNoMark(e.target.checked); if (e.target.checked) setPick(null); }} /> There is no mark on the load, or none of these</label>
          {pick != null ? <YesNo label="Is the mark whole: no digging, smudging or reshaping of the heap around it?" value={intact} onChange={setIntact} /> : null}
        </>
      ) : null}
      {trip.hasCode ? (
        <>
          <Field label="Trip code the driver reads from his pass" hint="Four digits. Do not tell him any number; let him read it out.">
            <input type="text" className="num" inputMode="numeric" maxLength={4} value={code} disabled={noCode} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 4))} style={{ fontSize: '1.6rem', letterSpacing: '0.4em', maxWidth: 200 }} data-testid="trip-code" />
          </Field>
          <label className="check"><input type="checkbox" checked={noCode} onChange={(e) => { setNoCode(e.target.checked); if (e.target.checked) setCode(''); }} /> The driver has no pass or cannot give the code</label>
        </>
      ) : null}
      <ErrorText>{error}</ErrorText>
      <button className="btn big" disabled={busy || !ready} onClick={() => run(async () => onSaved((await api(`/api/trips/${trip._id}/identity`, { method: 'POST', body: { pick, intact: intact === true, noMark, code, noCode } })).trip))} data-testid="save-identity">Check the mark and the code</button>
    </div>
  );
}

function NfcCheck({ trip, onSaved }) {
  const [run, busy, error] = useAction();
  if (!trip.hasNfc) return null;
  const n = trip.nfc || {};
  return (
    <div className={`card col ${n.checked ? (n.ok ? 'ok' : 'flag') : ''}`}>
      <h2>NFC seal</h2>
      {n.checked ? <p style={{ fontWeight: 700, color: n.ok ? 'var(--green)' : 'var(--red)' }}>{n.ok ? 'The NFC seal is the one fitted at loading.' : 'The NFC seal is NOT the one fitted at loading. The truck is flagged.'}</p> : (
        <>
          <p className="small muted">An NFC seal was fitted at loading. Hold the back of this phone flat on it.</p>
          <NfcSeal label="Tap the NFC seal" onRead={(serial) => run(async () => onSaved((await api(`/api/trips/${trip._id}/nfc`, { method: 'POST', body: { serial } })).trip))} />
          {busy ? <p className="small muted">Checking…</p> : null}
          <p className="small muted">The phone needs NFC switched on and Chrome. If this phone has no NFC, use the supervisor's phone.</p>
        </>
      )}
      <ErrorText>{error}</ErrorText>
    </div>
  );
}

function Weights({ trip, onSaved }) {
  const u = trip.unload || {};
  const q = trip.quality || {};
  const [gross, setGross] = useState(u.grossKg ? String(u.grossKg) : '');
  const [tare, setTare] = useState(u.tareKg ? String(u.tareKg) : '');
  const [slip, setSlip] = useState(u.slipNo || '');
  const [bridge, setBridge] = useState(trip.bridge?.unload || '');
  const [operator, setOperator] = useState(trip.bridge?.unloadOperator || '');
  const [grade, setGrade] = useState(q.grade || '');
  const [moist, setMoist] = useState(q.moisturePct != null ? String(q.moisturePct) : '');
  const [sample, setSample] = useState(q.sampleNo || '');
  const [run, busy, error] = useAction();
  const net = Number(gross) - Number(tare);
  const short = trip.weights.netKg - net;
  const pct = net > 0 ? ((short / trip.weights.netKg) * 100).toFixed(2) : null;
  const out = pct != null && Math.abs(pct) > trip.tolerancePct;
  const wet = moist !== '' && trip.loadMoisturePct != null && Number(moist) - trip.loadMoisturePct >= 3;
  return (
    <div className="card col">
      <LiveWeight onGross={(r) => { setGross(String(r.kg)); if (!bridge) setBridge(r.bridge); }} onTare={(r) => { setTare(String(r.kg)); if (!bridge) setBridge(r.bridge); }} />
      <div className="row"><h2 className="grow">Weights after unloading</h2><SlipReader onRead={(r) => { setGross(String(r.grossKg)); setTare(String(r.tareKg)); if (r.slipNo) setSlip(r.slipNo); }} /></div>
      <p className="small muted">Loaded at {trip.fromName}: gross {kg(trip.weights.grossKg)}, tare {kg(trip.weights.tareKg)}, <b>net {kg(trip.weights.netKg)}</b></p>
      <div className="grid g2">
        <Field label="Loaded weight here — gross (kg)"><input type="number" className="num" inputMode="numeric" value={gross} onChange={(e) => setGross(e.target.value)} data-testid="u-gross" /></Field>
        <Field label="Empty weight after unloading — tare (kg)"><input type="number" className="num" inputMode="numeric" value={tare} onChange={(e) => setTare(e.target.value)} data-testid="u-tare" /></Field>
      </div>
      <div className="grid g3">
        <Field label="Weighbridge slip number"><input type="text" value={slip} onChange={(e) => setSlip(e.target.value)} /></Field>
        <Field label="Weighbridge" hint="Name or number of the weighbridge used"><input type="text" value={bridge} onChange={(e) => setBridge(e.target.value)} /></Field>
        <Field label="Weighbridge operator"><input type="text" value={operator} onChange={(e) => setOperator(e.target.value)} /></Field>
      </div>
      {net > 0 ? (
        <div className={`card tight ${out ? 'flag' : 'ok'}`}>
          <p>Received net <b className="num">{kg(net)}</b> · short by <b className="num">{kg(short)}</b> ({pct}%)</p>
          <p className="small" style={{ fontWeight: 700, color: out ? 'var(--red)' : 'var(--green)' }}>{out ? `Outside the allowed ${trip.tolerancePct}%. Saving this flags the truck and the inspection must explain it.` : `Within the allowed ${trip.tolerancePct}%.`}</p>
        </div>
      ) : null}
      <h3>Quality (if tested)</h3>
      <div className="grid g3">
        <Field label="Grade as seen"><input type="text" value={grade} onChange={(e) => setGrade(e.target.value)} placeholder="A, B, mixed, wet …" /></Field>
        <Field label="Moisture %" hint={trip.loadMoisturePct != null ? `At loading: ${trip.loadMoisturePct}%` : ''}><input type="number" className="num" inputMode="decimal" value={moist} onChange={(e) => setMoist(e.target.value)} /></Field>
        <Field label="Sample number"><input type="text" value={sample} onChange={(e) => setSample(e.target.value)} /></Field>
      </div>
      {wet ? <div className="banner amber">Moisture is well above what it was at loading. Water may have been added to make up weight. Saving this flags the truck.</div> : null}
      <ErrorText>{error}</ErrorText>
      <button className="btn big" disabled={busy || !(net > 0)} onClick={() => run(async () => onSaved((await api(`/api/trips/${trip._id}/unload`, { method: 'POST', body: { grossKg: gross, tareKg: tare, slipNo: slip, bridge, bridgeOperator: operator, grade, moisturePct: moist, sampleNo: sample } })).trip))} data-testid="save-weights">{u.at ? 'Update weights' : 'Save weights'}</button>
    </div>
  );
}

function StopSheet({ trip }) {
  const [stops, setStops] = useState(null);
  useEffect(() => { api(`/api/trips/${trip._id}/stops`).then((r) => setStops(r.items)).catch(() => setStops([])); }, [trip._id]);
  if (!stops?.length) return null;
  const bad = (v) => ['UNEXPLAINED', 'RED', 'OVERSTAY'].includes(v);
  return (
    <div className="card">
      <h3>Where this truck stopped on the way</h3>
      <table className="t" style={{ marginTop: 6 }}>
        <tbody>{stops.map((s, i) => <tr key={i}><td className="num nowrap">{clock(s.startAt)}</td><td className="num nowrap">{duration(s.minutes || 0)}</td><td style={{ fontWeight: bad(s.verdict) ? 750 : 500, color: bad(s.verdict) ? 'var(--red)' : undefined }}>{VERDICT[s.verdict] || s.verdict}{s.zoneName ? ` · ${s.zoneName}` : ''}</td></tr>)}</tbody>
      </table>
    </div>
  );
}

const UNLOAD_SLOTS = ['FRONT', 'BACK', 'LEFT', 'RIGHT', 'TOP', 'MARK', 'SEAL', 'SLIP', 'W1', 'W2', 'W3', 'W4', 'W5', 'W6', 'W7', 'W8'];

export default function Unloading() {
  const me = useMe();
  const [incoming, setIncoming] = useState(null);
  const [mode, setMode] = useState('list'); // list | plate | tracker | work
  const [trip, setTrip] = useState(null);
  const [scan, setScan] = useState(null);
  const [tracker, setTracker] = useState({ state: 'OK', note: '' });
  const [selfie, setSelfie] = useState(false);
  const [fixing, setFixing] = useState(false);
  const [run, busy, error, setError] = useAction();

  const load = () => api('/api/trips?scope=incoming&limit=100').then((r) => setIncoming(r.items)).catch((e) => setError(e.message));
  useEffect(() => {
    load();
    const t = setInterval(load, 20000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // While a truck waits for the second person, look again every few seconds.
  useEffect(() => {
    if (mode !== 'work' || !trip?.needsApproval || trip.approval?.at) return undefined;
    const t = setInterval(() => api(`/api/trips/${trip._id}`).then((r) => setTrip(r.trip)).catch(() => {}), 8000);
    return () => clearInterval(t);
  }, [mode, trip?._id, trip?.needsApproval, trip?.approval?.at]);

  const back = () => { setMode('list'); setTrip(null); setScan(null); setError(''); setTracker({ state: 'OK', note: '' }); load(); };
  const open = (t) => { setError(''); setTrip(t); setMode(t.status === 'RECEIVED' ? 'work' : 'plate'); };

  const onPlate = (r) => run(async () => {
    const found = (await api('/api/trips/find', { method: 'POST', body: { plate: r.plate } })).trip;
    setScan(r);
    setTrip(found);
    setMode(found.status === 'RECEIVED' ? 'work' : 'tracker');
  });
  const onTracker = (q) => run(async () => {
    const loc = await getLocation();
    const r = await api(`/api/trips/${trip._id}/receive`, { method: 'POST', body: { plate: scan.plate, plateMethod: scan.method, platePhotoId: scan.photoId, ...q, loc } });
    setTrip(r.trip);
    setMode('work');
  });
  const finish = (selfieId) => run(async () => {
    await api(`/api/trips/${trip._id}/complete`, { method: 'POST', body: { tracker, selfieId } });
    back();
  });
  const complete = () => (me.config.requireSelfie && !me.config.photosOptional && !trip.sim ? setSelfie(true) : finish());
  const savePhotos = (photos) => run(async () => setTrip((await api(`/api/trips/${trip._id}/photos`, { method: 'POST', body: { photos } })).trip));

  if (mode === 'list') {
    return (
      <main className="page narrow col">
        <div className="page-head"><h1>Unloading <em>point</em></h1></div>
        <button className="btn amber big" onClick={() => { setError(''); setMode('plate'); }} data-testid="receive-truck">Receive a truck — scan its number plate</button>
        <ErrorText>{error}</ErrorText>
        <h3>Coming to this site ({incoming?.length ?? 0})</h3>
        {incoming && !incoming.length ? <p className="muted small">No truck is on the way right now.</p> : null}
        {(incoming || []).map((t) => (
          <div key={t._id} className={`card tight col gap-s ${t.flagged ? 'flag' : ''}`} onClick={() => open(t)} style={{ cursor: 'pointer' }}>
            <div className="row">
              <Plate value={t.plate} />
              {t.flagged ? <Chip kind="CRITICAL">Flagged — check deeply</Chip> : null}
              <span className="grow" />
              <Chip kind={t.status === 'RUNNING' ? 'blue' : t.status === 'ARRIVED' ? 'green' : 'ink'}>{t.status === 'RUNNING' ? 'On the way' : t.status === 'ARRIVED' ? 'At the gate' : 'Unloading'}</Chip>
            </div>
            <p className="small">From {t.fromName} · {t.materialName} · <span className="num">{kg(t.weights?.netKg)}</span> · {t.status === 'RUNNING' ? `expected ${dayTime(t.etaAt)}` : t.status === 'ARRIVED' ? `reached ${clock(t.arrival?.at)}` : t.needsApproval && !t.approval?.at ? 'waiting for the second check' : 'finish the steps'}</p>
          </div>
        ))}
      </main>
    );
  }

  if (mode === 'plate') {
    return (
      <main className="page narrow col">
        <ErrorText>{error}</ErrorText>
        <PlateScanner key={error} onResult={onPlate} onCancel={back} title="1. Scan the number plate of the truck at the gate" />
      </main>
    );
  }

  if (mode === 'tracker') {
    return (
      <main className="page narrow col">
        <div className="row"><Plate value={trip.plate} large /></div>
        {trip.flagged ? <div className="banner red">FLAGGED TRUCK. Do not let it unload until you have inspected it.</div> : null}
        <p className="muted small">Trip {trip.tripNo} from {trip.fromName}. It left with tracker <b className="num">{trip.deviceCode}</b>.</p>
        <ErrorText>{error}</ErrorText>
        {busy ? <p className="muted">Checking the tracker and your location…</p> : <QrScanner key={error} onResult={onTracker} onCancel={back} title="2. Scan the QR on the tracker fixed to this truck" />}
      </main>
    );
  }

  const blockers = trip.blockers || [];
  const liveFlags = (trip.flags || []).filter((f) => !f.void);
  const atLoading = Object.fromEntries((trip.photos || []).filter((p) => p.stage === 'LOAD').map((p) => [p.slot, p.id]));
  const now = (trip.photos || []).filter((p) => p.stage === 'UNLOAD');
  const slots = UNLOAD_SLOTS.filter((s) => atLoading[s] || ['TOP', 'BACK'].includes(s)).map((s) => [s, false]);
  const waiting = trip.needsApproval && !trip.approval?.at;
  return (
    <main className="page narrow col">
      <div className="row"><Plate value={trip.plate} large /><span className="grow" /><button className="btn ghost sm" onClick={back}>Back to list</button></div>
      <p className="muted small">Trip {trip.tripNo} · from {trip.fromName} · driver {trip.driverName} · received {clock(trip.receive?.at)} by {trip.receive?.byName}</p>
      {liveFlags.length ? (
        <div className="banner red">
          FLAGGED — CHECK THIS TRUCK DEEPLY BEFORE UNLOADING
          <ul>{liveFlags.map((f, i) => <li key={i}>{dayTime(f.at)} · {f.text}</li>)}</ul>
        </div>
      ) : <div className="banner green">No flags on this trip.</div>}
      {trip.receive?.trackerWithTruck === false ? <div className="banner amber">The tracker's GPS is not showing at this site. Check that the tracker you scanned was really on this truck.</div> : null}

      <StopSheet trip={trip} />
      <DriverMatch key={`d${trip.driverMatch?.at || ''}`} trip={trip} onSaved={setTrip} />
      <IdentityCheck key={`id${trip.idCheck?.at || ''}`} trip={trip} onSaved={setTrip} />
      <NfcCheck trip={trip} onSaved={setTrip} />
      <div className="card col">
        <h3>The load, then and now</h3>
        <p className="small muted">Take each photo from the same side as the loading photo beside it. Compare the height and shape of the heap, the marking on top and the tarpaulin knots.</p>
        <PhotoSlots slots={slots} value={now} onChange={savePhotos} kind="INSPECTION" compare={atLoading} />
        {trip.loadPhotoIds?.length ? <div className="thumbs">{trip.loadPhotoIds.map((p) => <a key={p} href={`/api/photos/${p}`} target="_blank" rel="noreferrer"><img src={`/api/photos/${p}`} alt="Load at loading" /></a>)}</div> : null}
      </div>
      {trip.hasSeal ? <SealCheck key={`s${trip.seal?.at || ''}`} trip={trip} onSaved={setTrip} /> : null}
      {(trip.flagged || trip.inspection?.required) ? <Inspection key={`i${trip.inspection?.at || ''}`} trip={trip} onSaved={setTrip} /> : null}
      <Weights key={`w${trip.unload?.at || ''}`} trip={trip} onSaved={setTrip} />
      {!(trip.flagged || trip.inspection?.required) ? <Inspection key="opt" trip={trip} onSaved={setTrip} /> : null}

      {trip.needsApproval ? (
        <div className={`card col ${trip.approval?.at ? 'ok' : 'warn'}`}>
          <h2>Second check</h2>
          {trip.approval?.at ? <p style={{ fontWeight: 700, color: 'var(--green)' }}>Approved by {trip.approval.byName} at {clock(trip.approval.at)}: {trip.approval.remarks}</p> : (
            <>
              <p>This trip needs a second person before it can be closed{trip.approval?.reason ? ` (${trip.approval.reason.toLowerCase()})` : ' (critical flag)'}. Call your supervisor, manager or the auditor to the truck. They approve it from their own login, on the Approvals screen.</p>
              {['OWNER', 'ADMIN', 'SUPERVISOR'].includes(me.user.role) ? <Link className="btn" href="/approvals">Open Approvals</Link> : <p className="small muted">This screen checks again by itself every few seconds.</p>}
            </>
          )}
        </div>
      ) : null}

      <div className="card col">
        <h2>Finish</h2>
        {blockers.length ? (
          <div className="banner amber">
            The trip cannot be completed yet:
            <ul>{blockers.map((b) => <li key={b}>{b}</li>)}</ul>
          </div>
        ) : null}
        <Field label={`Tracker ${trip.deviceCode}: take it off the truck. What state is it in?`}>
          <Seg value={tracker.state} onChange={(state) => setTracker({ ...tracker, state })} options={[['OK', 'Fine', 'green'], ['DAMAGED', 'Damaged', 'amber'], ['MISSING', 'Not on the truck', 'red']]} />
        </Field>
        {tracker.state !== 'OK' ? <Field label="What is wrong with it?"><input type="text" value={tracker.note} onChange={(e) => setTracker({ ...tracker, note: e.target.value })} /></Field> : null}
        {trip.deviceCode2 ? <div className="banner blue">This truck also carries a hidden tracker, <b className="num">{trip.deviceCode2}</b>. Ask the control room where it was fixed, take it off, and send both back.</div> : null}
        <ErrorText>{error}</ErrorText>
        <button className={`btn green big${blockers.length ? ' locked' : ''}`} disabled={busy || blockers.length > 0 || (tracker.state !== 'OK' && tracker.note.trim().length < 3)} onClick={complete} data-testid="complete">{waiting ? 'Waiting for the second check' : 'Complete trip'}</button>
        {trip.unload?.at ? <button className="btn ghost sm" style={{ alignSelf: 'flex-start' }} onClick={() => setFixing(true)}>A weight was entered wrong</button> : null}
      </div>
      {selfie ? <CameraShot kind="SELFIE" slot="SELFIE" label="A photo of you, to complete the trip" facing="user" onClose={() => setSelfie(false)} onDone={(id) => { setSelfie(false); finish(id); }} /> : null}
      {fixing ? <Correction trip={trip} side="UNLOAD" onClose={() => setFixing(false)} /> : null}
    </main>
  );
}
