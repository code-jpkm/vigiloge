'use client';
// Loading point: scan the plate, scan the tracker, pick the destination, enter the load and papers,
// check the driver, take the photos, then press Start when the truck drives out.
// After Start there is nothing more this screen can do: a mistake is corrected only by approval.
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { ChevronRight, Printer } from 'lucide-react';
import MapView from '@/components/MapView';
import PlacePicker from '@/components/PlacePicker';
import PlateScanner from '@/components/PlateScanner';
import QrScanner from '@/components/QrScanner';
import PhotoSlots, { SLOT_NAME } from '@/components/PhotoSlots';
import CameraShot from '@/components/CameraShot';
import Correction from '@/components/Correction';
import { api, getLocation, useMe } from '@/components/api';
import { Plate, Chip, Field, Modal, Seg, ErrorText, useAction } from '@/components/ui';
import { clock, kg, tonnes } from '@/lib/format';
import { distM, fmtDist } from '@/lib/geo';
import { ask } from '@/components/Toaster';
import MarkTile from '@/components/MarkTile';
import SlipReader from '@/components/SlipReader';
import LiveWeight from '@/components/LiveWeight';
import NfcSeal from '@/components/NfcSeal';
import { BriefingPlayer } from '@/components/Briefing';
import DriverReach from '@/components/DriverReach';

const BLANK = {
  step: 1, plate: null, vehicle: null, tracker: null, tracker2: null, fromSiteId: '', from: null, toSiteId: '', to: null, routeId: '', materialId: '', tareKg: '', grossKg: '', slipNo: '', moisturePct: '',
  challanNo: '', transitPassNo: '', transitValidTill: '', ewayNo: '', ewayValidTill: '', driverName: '', driverPhone: '', driverLanguage: 'hi', driver: null, consentMethod: '', briefed: false,
  transporterId: '', sealNo: '', tarpaulin: true, photos: [],
};
const DRAFT = 'vgl_load_draft';
const STEPS = 6;
const TERMS = {
  en: 'A GPS tracker is fixed on this truck for this trip and your journey is watched on a map. If the truck stops, the control room will phone you and the call is recorded. Do you agree?',
  hi: 'इस ट्रिप के लिए गाड़ी पर जीपीएस ट्रैकर लगाया गया है और आपकी यात्रा नक्शे पर देखी जाती है। गाड़ी रुकने पर कंट्रोल रूम आपको फ़ोन करेगा और वह कॉल रिकॉर्ड होगी। क्या आप सहमत हैं?',
  bn: 'এই ট্রিপের জন্য গাড়িতে জিপিএস ট্র্যাকার লাগানো হয়েছে এবং আপনার যাত্রা মানচিত্রে দেখা হয়। গাড়ি থামলে কন্ট্রোল রুম আপনাকে ফোন করবে এবং সেই কল রেকর্ড করা হবে। আপনি কি রাজি?',
};

export default function Loading() {
  const me = useMe();
  const cfg = me.config;
  const [base, setBase] = useState(null);
  const [drafts, setDrafts] = useState([]);
  const [recent, setRecent] = useState([]);
  const [w, setW] = useState(null); // the wizard, or null when on the list
  const [saved, setSaved] = useState(null); // an entry left half-way on this phone
  const [picker, setPicker] = useState(''); // '', 'from' or 'to'
  const [hidden, setHidden] = useState(false);
  const [selfieFor, setSelfieFor] = useState(null);
  const [fixing, setFixing] = useState(null);
  const [run, busy, error, setError] = useAction();
  const [startError, setStartError] = useState({});
  const set = (patch) => setW((x) => ({ ...x, ...patch }));

  const load = async () => {
    const [d, r] = await Promise.all([api('/api/trips?scope=loading&limit=50'), api('/api/trips?scope=incoming&limit=15')]);
    setDrafts(d.items);
    setRecent(r.items);
  };
  useEffect(() => {
    api('/api/trips/base').then(setBase).catch((e) => setError(e.message));
    load().catch(() => {});
    try { const s = JSON.parse(window.localStorage.getItem(DRAFT) || 'null'); if (s?.plate && Date.now() - s.savedAt < 6 * 3600000) setSaved(s); } catch { /* nothing saved */ }
    const t = setInterval(() => load().catch(() => {}), 20000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // What is typed stays on this phone until the trip is saved, so a lost signal or a closed screen loses nothing.
  useEffect(() => {
    if (!w?.plate) return;
    try { window.localStorage.setItem(DRAFT, JSON.stringify({ ...w, savedAt: Date.now() })); } catch { /* storage not available */ }
  }, [w]);
  const forget = () => { try { window.localStorage.removeItem(DRAFT); } catch { /* ignore */ } setSaved(null); };

  const loadingSites = useMemo(() => (base?.sites || []).filter((s) => s.kind !== 'UNLOADING' && (!base.mySites.length || base.mySites.includes(s._id) || ['OWNER', 'ADMIN'].includes(me.user.role))), [base, me]);
  const destSites = useMemo(() => (base?.sites || []).filter((s) => s.kind !== 'LOADING' && s._id !== w?.fromSiteId), [base, w?.fromSiteId]);
  // The loading place and the destination: a saved place, or one found by search or pinned on the map.
  const from = (base?.sites || []).find((s) => s._id === w?.fromSiteId) || w?.from || null;
  const toPlace = (base?.sites || []).find((s) => s._id === w?.toSiteId) || w?.to || null;
  const fromSaved = useMemo(() => (cfg.allowCustomStart ? (base?.sites || []).filter((s) => s.kind !== 'UNLOADING') : loadingSites), [base, cfg.allowCustomStart, loadingSites]);
  const material = (base?.materials || []).find((m) => m._id === w?.materialId);
  const net = Number(w?.grossKg) - Number(w?.tareKg);

  const begin = () => { setError(''); forget(); setW({ ...BLANK, fromSiteId: loadingSites.length === 1 ? loadingSites[0]._id : '' }); };
  // The top bar's "New trip" button lands here with ?new=1: open a new truck straight away, once.
  useEffect(() => {
    if (!base || w || typeof window === 'undefined' || !window.location.search.includes('new=1')) return;
    window.history.replaceState(null, '', window.location.pathname);
    begin();
  }, [base]);
  const leave = () => { setW(null); forget(); };

  const onPlate = (r) => run(async () => {
    const v = await api(`/api/trips/vehicle?plate=${r.plate}`);
    set({ plate: r, vehicle: v, step: v.blacklisted || v.transporterBlacklisted || v.busy ? 1 : 2, tareKg: v.tareKg ? String(v.tareKg) : '', transporterId: v.transporterId || '', driverName: v.lastDriver?.name || '', driverPhone: v.lastDriver?.phone || '' });
  });
  const onTracker = (scan) => run(async () => {
    const t = await api('/api/trips/tracker', { method: 'POST', body: scan });
    set({ tracker: { ...t, scan } });
  });
  const onTracker2 = (scan) => run(async () => {
    const t = await api('/api/trips/tracker', { method: 'POST', body: scan });
    if (t.code === w.tracker.code) throw new Error('That is the main tracker. The hidden one must be a different tracker.');
    if (t.busy || t.problems.length) throw new Error(t.busy ? `Tracker ${t.code} is already on another truck.` : t.problems[0]);
    set({ tracker2: { ...t, scan } });
    setHidden(false);
  });
  // The driver, looked up as soon as his number is complete.
  const phoneDigits = (w?.driverPhone || '').replace(/\D/g, '');
  useEffect(() => {
    if (!w || !/^[6-9]\d{9}$/.test(phoneDigits)) return undefined;
    let live = true;
    api(`/api/trips/driver?phone=${phoneDigits}`).then((d) => { if (live) setW((x) => (x ? { ...x, driver: d, driverName: x.driverName || d.name, driverLanguage: d.known ? d.language : x.driverLanguage } : x)); }).catch(() => {});
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phoneDigits, !!w]);

  const save = () => run(async () => {
    const body = {
      plate: w.plate.plate, plateMethod: w.plate.method, platePhotoId: w.plate.photoId, plateRawText: w.plate.rawText, ...w.tracker.scan,
      qr2: w.tracker2?.scan?.qr, code2: w.tracker2?.scan?.code,
      fromSiteId: w.fromSiteId || undefined, from: w.fromSiteId ? undefined : w.from || undefined, toSiteId: w.toSiteId || undefined, to: w.toSiteId ? undefined : w.to, routeId: w.routeId || undefined, materialId: w.materialId,
      tareKg: w.tareKg, grossKg: w.grossKg, slipNo: w.slipNo, bridge: w.bridge, bridgeOperator: w.bridgeOperator, nfcSeal: w.nfcSeal, moisturePct: w.moisturePct, challanNo: w.challanNo, transitPassNo: w.transitPassNo, transitValidTill: w.transitValidTill || undefined, ewayNo: w.ewayNo, ewayValidTill: w.ewayValidTill || undefined,
      driverName: w.driverName, driverPhone: w.driverPhone, driverLanguage: w.driverLanguage, consentMethod: w.consentMethod || undefined, briefed: w.briefed, transporterId: w.transporterId || undefined,
      sealNo: w.sealNo, tarpaulin: w.tarpaulin, photos: w.photos,
    };
    await api('/api/trips', { method: 'POST', body });
    leave();
    await load();
    if (w.from) api('/api/trips/base').then(setBase).catch(() => {}); // a new loading place is now a saved one
  });

  const reallyStart = async (trip, selfieId) => {
    setStartError((m) => ({ ...m, [trip._id]: 'Checking your location…' }));
    const loc = await getLocation();
    try {
      await api(`/api/trips/${trip._id}/start`, { method: 'POST', body: { loc, selfieId } });
      setStartError((m) => ({ ...m, [trip._id]: '' }));
      await load();
    } catch (e) {
      setStartError((m) => ({ ...m, [trip._id]: e.message }));
    }
  };
  const start = (trip) => (cfg.requireSelfie && !cfg.photosOptional && !trip.sim ? setSelfieFor(trip) : reallyStart(trip));
  const drop = async (trip) => {
    const reason = await ask({ title: `${trip.plate} is not going after all`, label: 'Why is this truck not going?', min: 5, okText: 'Cancel this truck', danger: true });
    if (!reason) return;
    try {
      await api(`/api/trips/${trip._id}/cancel`, { method: 'POST', body: { reason } });
      await load();
    } catch (e) {
      setStartError((m) => ({ ...m, [trip._id]: e.message }));
    }
  };

  if (!base) return <main className="page narrow"><ErrorText>{error}</ErrorText><p className="empty">Loading…</p></main>;

  // ---------- list ----------
  if (!w) {
    const mine = recent.filter((t) => t.status !== 'LOADING');
    return (
      <main className="page narrow col">
        <div className="page-head"><h1>Loading <em>point</em></h1></div>
        <button className="btn amber big" onClick={begin} data-testid="new-truck">+ New truck</button>
        {saved ? (
          <div className="banner blue row">
            <span className="grow">You were entering <b className="num">{saved.plate.plate}</b> at {clock(saved.savedAt)}. Nothing was lost.</span>
            <button className="btn sm" onClick={() => { setW({ ...BLANK, ...saved }); setSaved(null); }}>Continue</button>
            <button className="btn ghost sm" onClick={forget}>Discard</button>
          </div>
        ) : null}
        {!loadingSites.length && !cfg.allowCustomStart ? <div className="banner amber">No loading place is set up for you yet. Ask the admin to add one on the Places screen.</div> : null}
        <h3>Ready to leave ({drafts.length})</h3>
        {!drafts.length ? <p className="muted small">No truck is waiting. Tap “New truck” when the next one is being loaded.</p> : null}
        {drafts.map((t) => (
          <div key={t._id} className="card col">
            <div className="row"><Plate value={t.plate} /><span className="num muted small">{t.tripNo}</span><span className="grow" /><Chip kind="amber">Tracker {t.deviceCode}</Chip>{t.deviceCode2 ? <Chip kind="ink">+ hidden {t.deviceCode2}</Chip> : null}</div>
            <p>To <b>{t.toName}</b> · {t.materialName} · <span className="num">{kg(t.weights?.netKg)}</span> net</p>
            {t.mark?.num ? <div className="markline"><span className="small"><b>Paint this mark on top of the heap</b>, big and clear, then photograph it:</span><MarkTile m={t.mark} /></div> : null}
            {!t.briefing?.at ? <BriefingPlayer tripId={t._id} onDone={load} /> : <p className="small muted">Rules briefing played to the driver.</p>}
            <DriverReach tripId={t._id} compact />
            {t.driverCode ? <p className="small">Trip code for the driver: <b className="num" style={{ fontSize: '1.15rem', letterSpacing: '0.2em' }}>{t.driverCode}</b> · it is printed on his pass; he must read it out at the unloading gate.</p> : null}
            <button className="btn green big" onClick={() => start(t)} data-testid="start-trip">TRUCK IS LEAVING — START JOURNEY</button>
            {startError[t._id] ? <p className="err small">{startError[t._id]}</p> : <p className="muted small">Press only when the truck drives out of the gate, standing beside it. A started journey cannot be stopped or changed from here.</p>}
            <div className="row">
              <Link className="btn ghost sm" href={`/trips/${t._id}/pass`}><Printer size={15} />Trip pass for the driver</Link>
              <button className="btn ghost sm" onClick={() => drop(t)}>Truck is not going after all</button>
            </div>
          </div>
        ))}
        <h3>On the way from here</h3>
        {!mine.length ? <p className="muted small">Nothing on the road yet.</p> : null}
        {mine.map((t) => (
          <div key={t._id} className="card tight col" style={{ gap: 8 }}>
            <div className="row"><Plate value={t.plate} /><span className="grow" /><Chip kind="blue">{t.status === 'RUNNING' ? 'On the way' : 'Reached'}</Chip></div>
            <div className="row"><span className="grow small muted">To {t.toName} · left {clock(t.startedAt)}</span><button className="btn ghost sm" onClick={() => setFixing(t)}>Something was entered wrong</button></div>
          </div>
        ))}
        {selfieFor ? <CameraShot kind="SELFIE" slot="SELFIE" label="A photo of you, to start the journey" facing="user" onClose={() => setSelfieFor(null)} onDone={(id) => { const t = selfieFor; setSelfieFor(null); reallyStart(t, id); }} /> : null}
        {fixing ? <Correction trip={fixing} side="LOAD" onClose={() => setFixing(null)} /> : null}
      </main>
    );
  }

  // ---------- wizard ----------
  const v = w.vehicle;
  const t = w.tracker;
  const d = w.driver;
  const destOk = !!((w.fromSiteId || w.from) && (w.toSiteId || w.to));
  const loadOk = w.materialId && Number(w.tareKg) >= 500 && net > 0 && (!cfg.requireDocs || w.challanNo.trim()) && (!w.ewayNo.trim() || /^\d{12}$/.test(w.ewayNo.replace(/\s/g, '')));
  // Asked on practice trips too, so staff learn the step; it is compulsory only on real ones.
  const needConsent = cfg.requireConsent && d && !d.consent;
  const driverOk = w.driverName.trim().length >= 2 && /^[6-9]\d{9}$/.test(phoneDigits) && !d?.blacklisted && (!needConsent || w.consentMethod || t?.simulated);
  const highRisk = v?.risk === 'HIGH' || d?.watch;
  const need = new Set(material?.photoSlots || []);
  if (cfg.requireLoadPhotos) ['FRONT', 'BACK', 'LEFT', 'RIGHT', 'TOP'].forEach((s) => need.add(s));
  if (cfg.requireMountPhoto) need.add('MOUNT');
  if (cfg.requireDriverPhoto) need.add('DRIVER');
  if (highRisk) { need.add('TOP'); if (w.sealNo.trim()) need.add('SEAL'); }
  // The 360° walk-around: eight photos from the same eight places all round the truck, repeated at unloading.
  if (cfg.walkaround === 'required' || (cfg.walkaround === 'high-risk' && highRisk)) ['W1', 'W2', 'W3', 'W4', 'W5', 'W6', 'W7', 'W8'].forEach((s) => need.add(s));
  // With "Photos are optional" (Rules), every photo can still be taken but none stops the truck.
  const photosOptional = !!cfg.photosOptional;
  const slots = ['FRONT', 'BACK', 'LEFT', 'RIGHT', 'TOP', 'MARK', 'MOUNT', 'SEAL', 'SLIP', 'DRIVER', ...(cfg.walkaround !== 'off' ? ['W1', 'W2', 'W3', 'W4', 'W5', 'W6', 'W7', 'W8'] : [])].map((s) => [s, need.has(s) && !photosOptional]);
  const missing = t?.simulated || photosOptional ? [] : [...need].filter((s) => !w.photos.some((p) => p.slot === s));
  // Why a Next button is greyed out, in plain words under it.
  const destWhy = [!(w.fromSiteId || w.from) && 'the loading place', !(w.toSiteId || w.to) && 'where the truck is going'].filter(Boolean);
  const loadWhy = [
    !w.materialId && 'the material (tap one at the top)',
    !(Number(w.tareKg) >= 500) && 'the empty weight (tare), at least 500 kg',
    Number(w.tareKg) >= 500 && !(net > 0) && 'a loaded weight (gross) more than the empty weight',
    cfg.requireDocs && !w.challanNo.trim() && 'the challan number',
    w.ewayNo.trim() && !/^\d{12}$/.test(w.ewayNo.replace(/\s/g, '')) && 'an e-way bill number of 12 digits (or leave it empty)',
  ].filter(Boolean);
  const driverWhy = [
    !/^[6-9]\d{9}$/.test(phoneDigits) && "the driver's 10-digit mobile number",
    w.driverName.trim().length < 2 && "the driver's name",
    d?.blacklisted && 'a driver who is not blacklisted',
    needConsent && !w.consentMethod && !t?.simulated && 'how the driver agreed to tracking (consent, below)',
  ].filter(Boolean);
  const Needed = ({ why }) => (why.length ? <p className="small needed" data-testid="still-needed">Still needed: {why.join(', ')}.</p> : null);
  const routes = (base.routes || []).filter((r) => r.fromSiteId === w.fromSiteId && r.toSiteId === w.toSiteId);
  const over = v?.capacityKg && Number(w.grossKg) > v.capacityKg;
  return (
    <main className="page narrow col">
      <div className="row"><h1 className="grow">New <em>truck</em></h1><button className="btn ghost sm" onClick={leave}>Cancel</button></div>
      <div className="steps">{Array.from({ length: STEPS }, (_, i) => i + 1).map((n) => <i key={n} className={n < w.step ? 'done' : n === w.step ? 'now' : ''} />)}</div>
      {w.plate ? <div className="row"><Plate value={w.plate.plate} large />{t && w.step > 2 ? <Chip kind="amber">Tracker {t.code}</Chip> : null}{w.tracker2 && w.step > 2 ? <Chip kind="ink">+ hidden {w.tracker2.code}</Chip> : null}</div> : null}
      <ErrorText>{error}</ErrorText>

      {w.step === 1 && !w.plate && <PlateScanner onResult={onPlate} title="1. Scan the number plate" />}
      {w.step === 1 && w.plate && v && (
        <div className="col">
          {v.blacklisted ? <div className="banner red">This truck is BLACKLISTED: {v.blacklistReason || 'no reason recorded'}. Do not load it. Call the office.</div> : null}
          {v.transporterBlacklisted ? <div className="banner red">This truck's transporter is BLACKLISTED ({v.transporterBlacklisted}). Do not load it. Call the office.</div> : null}
          {v.busy ? <div className="banner red">This truck already has trip {v.busy.tripNo} that is not finished. Call the control room.</div> : null}
          <button className="btn ghost" onClick={() => set({ plate: null, vehicle: null })}>Scan a different truck</button>
        </div>
      )}

      {w.step === 2 && !t && (
        <div className="col">
          {v?.watch ? <div className="banner amber">This truck is on the WATCH-LIST{v.watchReason ? `: ${v.watchReason}` : ''}. Extra photos and a seal are needed.</div> : v?.risk === 'HIGH' ? <div className="banner amber">High-risk truck: it has been flagged or short on earlier trips. Fit a seal, photograph the load from above, and note the seal number.</div> : null}
          {(v?.expired || []).map((x) => <div key={x} className="banner amber">Truck papers: {x}. Tell the office.</div>)}
          {v ? <p className="muted small">{v.known ? `Known truck · ${v.trips} trips${v.flaggedTrips ? ` · flagged on ${v.flaggedTrips}` : ''}${v.tareKg ? ` · usual empty weight ${kg(v.tareKg)}` : ''}` : 'First trip for this truck.'}</p> : null}
          <QrScanner onResult={onTracker} title="2. Scan the tracker QR" onCancel={() => set({ step: 1, plate: null, vehicle: null })} />
        </div>
      )}
      {w.step === 2 && t && (
        <div className="col">
          {t.busy ? <div className="banner red">Tracker {t.code} is already on truck {t.busy.plate} (trip {t.busy.tripNo}). Take another tracker.</div> : null}
          {t.problems.map((p) => <div key={p} className="banner red">{p}</div>)}
          {!t.busy && !t.problems.length ? (
            <>
              <div className="card ok">
                <p><b>Tracker {t.code} is linked to this truck.</b></p>
                <p className="small muted">Battery {t.battery != null ? `${t.battery}%` : 'not known yet'} · {t.reporting ? 'reporting to the control room' : 'not reporting yet (switch it on; it must report before the truck can start)'}</p>
              </div>
              <div className="banner amber">Now fix tracker {t.code} on the truck body: metal surface, out of the driver's sight, magnet flat and firm.</div>
              {hidden ? <QrScanner onResult={onTracker2} title="Scan the second, hidden tracker" onCancel={() => setHidden(false)} /> : w.tracker2 ? (
                <div className="card tight row"><span className="grow"><b>Hidden tracker {w.tracker2.code}</b> will ride on this truck too. Fix it in a different place. If the two ever move apart, the control room is alerted at once.</span><button className="btn ghost sm" onClick={() => set({ tracker2: null })}>Remove</button></div>
              ) : <button className="btn ghost" onClick={() => setHidden(true)}>Add a second, hidden tracker (for a costly or risky load)</button>}
              {!hidden ? <button className="btn big" onClick={() => set({ step: 3 })} data-testid="tracker-fixed">Tracker is fixed — next</button> : null}
            </>
          ) : null}
          {!hidden ? <button className="btn ghost" onClick={() => set({ tracker: null, tracker2: null })}>Scan another tracker</button> : null}
        </div>
      )}

      {w.step === 3 && (
        <div className="col">
          <h2>3. Where from, where to?</h2>
          <div className="trip-ends" data-testid="trip-ends">
            {cfg.allowCustomStart ? (
              <button type="button" className="trip-end" onClick={() => setPicker('from')} data-testid="from-pick">
                <span className="end-dot from" />
                <span className="grow"><small>Loading place</small><b>{from?.name || 'Search or drop a pin'}</b></span>
                <ChevronRight size={18} />
              </button>
            ) : loadingSites.length !== 1 ? (
              <label className="trip-end static">
                <span className="end-dot from" />
                <select className="grow" value={w.fromSiteId} onChange={(e) => set({ fromSiteId: e.target.value, from: null, toSiteId: '', routeId: '' })} aria-label="Loading place">
                  <option value="">Choose the loading place…</option>
                  {loadingSites.map((s) => <option key={s._id} value={s._id}>{s.name}</option>)}
                </select>
              </label>
            ) : (
              <div className="trip-end static"><span className="end-dot from" /><span className="grow"><small>Loading place</small><b>{loadingSites[0].name}</b></span></div>
            )}
            {cfg.allowCustomDestination ? (
              <button type="button" className="trip-end" onClick={() => setPicker('to')} data-testid="to-pick">
                <span className="end-dot to" />
                <span className="grow"><small>Destination</small><b>{toPlace?.name || 'Search or drop a pin'}</b></span>
                {from && toPlace ? <span className="num small muted nowrap">{fmtDist(distM(from, toPlace) * 1.3)}</span> : null}
                <ChevronRight size={18} />
              </button>
            ) : (
              <div className="trip-end static"><span className="end-dot to" /><span className="grow"><small>Destination</small><b>{toPlace?.name || 'Choose below'}</b></span></div>
            )}
          </div>
          {destSites.length ? (
            <div className="col gap-s">
              <span className="small muted">Saved destinations</span>
              <div className="chips-row">
                {destSites.map((s) => (
                  <button key={s._id} type="button" className={`chip-btn${w.toSiteId === s._id ? ' on' : ''}`} onClick={() => set({ toSiteId: s._id, to: null, routeId: '' })} data-testid="dest">
                    {s.name}{from ? <small className="num"> · {fmtDist(distM(from, s) * 1.3)}</small> : null}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
          {from && toPlace ? (
            <div className="ends-map">
              <MapView
                markers={[
                  { id: 'from', lat: from.lat, lon: from.lon, color: '#1d5fa6', size: 24, label: `From: ${from.name}`, showLabel: true },
                  { id: 'to', lat: toPlace.lat, lon: toPlace.lon, color: '#c4311d', size: 24, label: `To: ${toPlace.name}`, showLabel: true },
                ]}
                lines={[{ points: [[from.lat, from.lon], [toPlace.lat, toPlace.lon]], color: '#8d897c', weight: 3, dashed: true }]}
                fitKey={`${from.lat},${from.lon}>${toPlace.lat},${toPlace.lon}`}
                style={{ height: '100%' }}
              />
            </div>
          ) : null}
          {routes.length > 1 ? (
            <Field label="Approved route">
              <select value={w.routeId} onChange={(e) => set({ routeId: e.target.value })}>
                <option value="">Choose…</option>
                {routes.map((r) => <option key={r._id} value={r._id}>{r.name} ({r.distanceKm} km)</option>)}
              </select>
            </Field>
          ) : null}
          <Needed why={destWhy} />
          <button className="btn big" disabled={!destOk} onClick={() => set({ step: 4 })} data-testid="dest-next">Next</button>
          {picker === 'from' ? (
            <PlacePicker
              kind="from"
              saved={fromSaved}
              value={from ? { siteId: w.fromSiteId, name: from.name, lat: from.lat, lon: from.lon, address: w.from?.address } : null}
              other={toPlace}
              onClose={() => setPicker('')}
              onPick={(p) => {
                set(p.siteId ? { fromSiteId: p.siteId, from: null, routeId: '', ...(w.toSiteId === p.siteId ? { toSiteId: '' } : {}) } : { fromSiteId: '', from: { lat: p.lat, lon: p.lon, name: p.name, address: p.address }, routeId: '' });
                setPicker('');
              }}
            />
          ) : null}
          {picker === 'to' ? (
            <PlacePicker
              kind="to"
              saved={destSites}
              value={toPlace ? { siteId: w.toSiteId, name: toPlace.name, lat: toPlace.lat, lon: toPlace.lon } : null}
              other={from}
              onClose={() => setPicker('')}
              onPick={(p) => {
                set(p.siteId ? { toSiteId: p.siteId, to: null, routeId: '' } : { toSiteId: '', to: { lat: p.lat, lon: p.lon, name: p.name, radiusM: 300 }, routeId: '' });
                setPicker('');
              }}
            />
          ) : null}
        </div>
      )}

      {w.step === 4 && (
        <div className="col">
          <h2>4. What is loaded?</h2>
          <Field label="Material">
            <div className="seg">{base.materials.map((m) => <button key={m._id} type="button" className={w.materialId === m._id ? 'on' : ''} onClick={() => set({ materialId: m._id })} data-testid="material">{m.name}</button>)}</div>
          </Field>
          <div className="grid g2">
            <Field label="Empty weight — tare (kg)" hint={v?.tareKg ? `Usual for this truck: ${kg(v.tareKg)}` : ''}><input type="number" className="num" inputMode="numeric" value={w.tareKg} onChange={(e) => set({ tareKg: e.target.value })} data-testid="tare" /></Field>
            <Field label="Loaded weight — gross (kg)" hint={v?.capacityKg ? `Registered laden weight: ${kg(v.capacityKg)}` : ''}><input type="number" className="num" inputMode="numeric" value={w.grossKg} onChange={(e) => set({ grossKg: e.target.value })} data-testid="gross" /></Field>
          </div>
          <div className={`card tight ${net > 0 ? 'ok' : ''}`}><p className="muted small">Material weight — net</p><p className="num" style={{ fontSize: '1.3rem', fontWeight: 800 }}>{net > 0 ? `${kg(net)} · ${tonnes(net)}` : '—'}</p></div>
          {over ? <div className="banner amber">Overloaded: {kg(w.grossKg)} is above this truck's registered {kg(v.capacityKg)}. It is recorded on the trip.</div> : null}
          <div className="grid g2">
            <LiveWeight onGross={(r) => set({ grossKg: String(r.kg), bridge: w.bridge || r.bridge })} onTare={(r) => set({ tareKg: String(r.kg), bridge: w.bridge || r.bridge })} />
            <SlipReader onRead={(r) => set({ grossKg: String(r.grossKg), tareKg: String(r.tareKg), ...(r.slipNo ? { slipNo: r.slipNo } : {}) })} />
            <Field label="Weighbridge slip number"><input type="text" value={w.slipNo} onChange={(e) => set({ slipNo: e.target.value })} /></Field>
            <div className="grid g2">
              <Field label="Weighbridge" hint="Name or number of the weighbridge used"><input type="text" value={w.bridge || ''} onChange={(e) => set({ bridge: e.target.value })} /></Field>
              <Field label="Weighbridge operator"><input type="text" value={w.bridgeOperator || ''} onChange={(e) => set({ bridgeOperator: e.target.value })} /></Field>
            </div>
            <Field label="Moisture % (if tested)"><input type="number" className="num" inputMode="decimal" value={w.moisturePct} onChange={(e) => set({ moisturePct: e.target.value })} /></Field>
          </div>
          <h3>Papers</h3>
          <div className="grid g2">
            <Field label={`Challan number${cfg.requireDocs ? '' : ' (if any)'}`}><input type="text" value={w.challanNo} onChange={(e) => set({ challanNo: e.target.value })} data-testid="challan" /></Field>
            <Field label="E-way bill number (12 digits)" hint={w.ewayNo.trim() && !/^\d{12}$/.test(w.ewayNo.replace(/\s/g, '')) ? 'This is not 12 digits yet.' : ''}><input type="text" className="num" inputMode="numeric" value={w.ewayNo} onChange={(e) => set({ ewayNo: e.target.value })} /></Field>
            <Field label="E-way bill valid till"><input type="datetime-local" value={w.ewayValidTill} onChange={(e) => set({ ewayValidTill: e.target.value })} /></Field>
            <Field label="Transit pass number"><input type="text" value={w.transitPassNo} onChange={(e) => set({ transitPassNo: e.target.value })} /></Field>
            <Field label="Transit pass valid till"><input type="datetime-local" value={w.transitValidTill} onChange={(e) => set({ transitValidTill: e.target.value })} /></Field>
          </div>
          <Needed why={loadWhy} />
          <div className="row"><button className="btn ghost" onClick={() => set({ step: 3 })}>Back</button><button className="btn big grow" style={{ width: 'auto' }} disabled={!loadOk} onClick={() => set({ step: 5 })} data-testid="load-next">Next</button></div>
        </div>
      )}

      {w.step === 5 && (
        <div className="col">
          <h2>5. Driver and seal</h2>
          <div className="grid g2">
            <Field label="Driver mobile" hint="The control room calls this number if the truck stops."><input type="tel" className="num" inputMode="numeric" value={w.driverPhone} onChange={(e) => set({ driverPhone: e.target.value, driver: null, consentMethod: '' })} data-testid="driver-phone" /></Field>
            <Field label="Driver name"><input type="text" value={w.driverName} onChange={(e) => set({ driverName: e.target.value })} data-testid="driver-name" /></Field>
          </div>
          {d?.blacklisted ? <div className="banner red">This driver is BLACKLISTED: {d.blacklistReason || 'no reason recorded'}. Do not load. Call the office.</div> : null}
          {d?.watch ? <div className="banner amber">This driver is on the WATCH-LIST{d.watchReason ? `: ${d.watchReason}` : ''}. Extra photos are needed.</div> : null}
          {d ? <p className="muted small">{d.known ? `Known driver · ${d.trips} trips${d.flaggedTrips ? ` · flagged on ${d.flaggedTrips}` : ''}` : 'First trip for this driver.'}</p> : null}
          <Field label="Driver’s language (for the trip pass and calls)">
            <Seg value={w.driverLanguage} onChange={(x) => set({ driverLanguage: x })} options={[['hi', 'Hindi'], ['bn', 'Bengali'], ['en', 'English']]} />
          </Field>
          {needConsent ? (
            <div className="card col warn">
              <h3>Driver’s consent (once only)</h3>
              <p className="small muted">Read this to him, or let him read it:</p>
              <p style={{ fontWeight: 650 }}>{TERMS[w.driverLanguage]}</p>
              <Field label="How did he agree?">
                <Seg value={w.consentMethod} onChange={(x) => set({ consentMethod: x })} options={[['SIGNED', 'Signed the form'], ['THUMB', 'Thumb print on the form'], ['READ_OUT', 'Heard it and said yes']]} />
              </Field>
              <p className="small muted">The date, the method and your name are stored with this driver. If he does not agree, do not load the truck.</p>
            </div>
          ) : null}
          {d && !d.briefed ? <label className="check"><input type="checkbox" checked={w.briefed} onChange={(e) => set({ briefed: e.target.checked })} /> I told him the rules: rest only at the approved places, call before any other stop, do not open the seal or tarpaulin</label> : null}
          <Field label="Transporter">
            <select value={w.transporterId} onChange={(e) => set({ transporterId: e.target.value })}>
              <option value="">Not listed</option>
              {base.transporters.map((x) => <option key={x._id} value={x._id}>{x.name}</option>)}
            </select>
          </Field>
          <div className="grid g2">
            <Field label={`Seal number${highRisk ? ' (fit a seal on this truck)' : ' (if sealed)'}`}><input type="text" value={w.sealNo} onChange={(e) => set({ sealNo: e.target.value })} /></Field>
            <div className="row"><NfcSeal label={w.nfcSeal ? `NFC seal ${w.nfcSeal} read · read again` : 'Tap the NFC seal (if fitted)'} onRead={(serial) => set({ nfcSeal: serial })} />{w.nfcSeal ? <button type="button" className="btn ghost sm" onClick={() => set({ nfcSeal: '' })}>Remove</button> : null}</div>
            <label className="check" style={{ alignSelf: 'end' }}><input type="checkbox" checked={w.tarpaulin} onChange={(e) => set({ tarpaulin: e.target.checked })} /> Tarpaulin tied over the load</label>
          </div>
          <Needed why={driverWhy} />
          <div className="row"><button className="btn ghost" onClick={() => set({ step: 4 })}>Back</button><button className="btn big grow" style={{ width: 'auto' }} disabled={!driverOk} onClick={() => set({ step: 6 })} data-testid="driver-next">Next</button></div>
        </div>
      )}

      {w.step === 6 && (
        <div className="col">
          <h2>6. Photos, then save</h2>
          <p className="small muted">Each photo is taken here, now, and is stamped with the time and place. The unloading side sees them beside its own photos of the same angle.{photosOptional ? ' Photos are optional: take the ones you can. The top photo is the one that shows a lowered load.' : need.size ? '' : ' None is compulsory for this truck, but the top photo is the one that shows a lowered load.'}</p>
          <PhotoSlots slots={slots} value={w.photos} onChange={(photos) => set({ photos })} kind="LOAD" />
          <div className="card">
            <dl className="kv">
              <dt>Truck</dt><dd className="num">{w.plate.plate}</dd>
              <dt>Tracker</dt><dd className="num">{t.code}{w.tracker2 ? ` + hidden ${w.tracker2.code}` : ''}</dd>
              <dt>From</dt><dd>{from?.name}</dd>
              <dt>To</dt><dd>{toPlace?.name}</dd>
              <dt>Material</dt><dd>{material?.name}</dd>
              <dt>Tare / gross</dt><dd className="num">{kg(w.tareKg)} / {kg(w.grossKg)}</dd>
              <dt>Net</dt><dd className="num">{kg(net)}</dd>
              <dt>Driver</dt><dd>{w.driverName} · <span className="num">{w.driverPhone}</span></dd>
              {w.challanNo ? (<><dt>Challan</dt><dd className="num">{w.challanNo}</dd></>) : null}
              {w.sealNo ? (<><dt>Seal</dt><dd className="num">{w.sealNo}</dd></>) : null}
            </dl>
          </div>
          {missing.length ? <div className="banner amber">Still needed: {missing.map((s) => SLOT_NAME[s]).join(', ')}.</div> : null}
          <button className="btn amber big" disabled={busy || missing.length > 0} onClick={save} data-testid="save-trip">{busy ? 'Saving…' : 'Save — truck is ready'}</button>
          <button className="btn ghost" onClick={() => set({ step: 5 })}>Back</button>
          <p className="muted small">Next, when the truck drives out, press “Start journey” on the list.</p>
        </div>
      )}
    </main>
  );
}
