'use client';
// Control room: every truck on the map, and the alert inbox beside it.
import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import MapView from '@/components/MapView';
import AlertBoard from '@/components/AlertBoard';
import DriverReach from '@/components/DriverReach';
import { AllowStopButton, activeAllowance } from '@/components/AllowStop';
import { EngineWaiting } from '@/components/EngineCut';
import AlertMedia from '@/components/AlertMedia';
import { TRUCK_COLOR } from '@/lib/truckIcon';
import { toast } from '@/components/Toaster';
import { Earth, Kanban, Map as MapIcon } from 'lucide-react';
import { api, useMe } from '@/components/api';
import { Plate, Chip, StatusChip, Modal, Field, Seg, ErrorText, useAction } from '@/components/ui';
import { ago, clock, dayTime, duration, VERDICT, ZONE, CALL, REASON_NAME } from '@/lib/format';
import { fmtDist } from '@/lib/geo';

const SEV_COLOR = { CRITICAL: '#c4311d', ALERT: '#d9630c', WATCH: '#f2a100' };

// Says the alert out loud, for a control room where nobody is looking at the screen. Plates are spelt out.
function speak(a) {
  try {
    if (!window.speechSynthesis) return;
    const plate = String(a.plate || '').split('').join(' ');
    const u = new SpeechSynthesisUtterance(`${a.severity === 'CRITICAL' ? 'Critical alert' : 'Alert'}. Truck ${plate}. ${a.title.replace(/ - /g, ', ')}.`);
    u.rate = 0.95;
    u.lang = 'en-IN';
    window.speechSynthesis.speak(u);
  } catch { /* no voice */ }
}

function beep(times = 2) {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    const ctx = new Ctx();
    for (let i = 0; i < times; i++) {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = 620;
      o.connect(g);
      g.connect(ctx.destination);
      g.gain.setValueAtTime(0.0001, ctx.currentTime + i * 0.35);
      g.gain.exponentialRampToValueAtTime(0.09, ctx.currentTime + i * 0.35 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + i * 0.35 + 0.28);
      o.start(ctx.currentTime + i * 0.35);
      o.stop(ctx.currentTime + i * 0.35 + 0.3);
    }
    setTimeout(() => ctx.close(), times * 400 + 300);
  } catch { /* sound not available */ }
}

function CloseAlert({ alert, onDone, onClose }) {
  const [outcome, setOutcome] = useState('');
  const [note, setNote] = useState('');
  const [run, busy, error] = useAction();
  return (
    <Modal title="Close this alert" onClose={onClose}>
      <div className="col">
        <p><b>{alert.title}</b></p>
        <Field label="What did it turn out to be?">
          <Seg value={outcome} onChange={setOutcome} options={[['FALSE_ALARM', 'False alarm'], ['EXPLAINED', 'Explained'], ['SUSPICIOUS', 'Suspicious', 'amber'], ['THEFT', 'Theft', 'red']]} />
        </Field>
        <Field label="Note" hint="What you checked and what you found. The truck stays flagged for inspection at unloading either way.">
          <textarea value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <ErrorText>{error}</ErrorText>
        <button className="btn big" disabled={busy || !outcome || note.trim().length < 5} onClick={() => run(async () => { await api(`/api/alerts/${alert._id}/close`, { method: 'POST', body: { outcome, note } }); onDone(); })}>Close alert</button>
      </div>
    </Modal>
  );
}

function SendPatrol({ alert, onDone, onClose }) {
  const [people, setPeople] = useState(null);
  const [run, busy, error] = useAction();
  useEffect(() => { api(`/api/patrol/users?alertId=${alert._id}`).then((r) => setPeople(r.items)).catch(() => setPeople([])); }, [alert._id]);
  return (
    <Modal title="Send a patrol to this truck" onClose={onClose}>
      <div className="col">
        <p><b>{alert.title}</b></p>
        {people && !people.length ? <div className="banner amber">No patrol person is set up. Add people with the Patrol role under Lists and people.</div> : null}
        {(people || []).map((u) => (
          <button key={u._id} className="btn ghost" style={{ justifyContent: 'space-between', borderRadius: 16 }} disabled={busy} onClick={() => run(async () => { await api(`/api/alerts/${alert._id}/patrol`, { method: 'POST', body: { userId: u._id } }); onDone(); })}>
            <span>{u.name}{u.distM != null ? <b style={{ color: 'var(--green)' }}> · {fmtDist(u.distM)} from the truck</b> : null}</span><span className="num small muted">{u.distM == null ? (u.seenAt ? `position ${ago(u.seenAt)}` : 'position not known') : ''} {u.phone || ''}</span>
          </button>
        ))}
        <ErrorText>{error}</ErrorText>
        <p className="small muted">The nearest patrol whose phone has reported in the last 20 minutes is listed first. The task appears on that person's phone with the place and the driver's number. Their report and photos come back onto this alert.</p>
      </div>
    </Modal>
  );
}

function CallBox({ alert, trip, onDone, onClose }) {
  const me = useMe();
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [run, busy, error] = useAction();
  const c = alert.call || {};
  const duress = me.config.duressPhrase;
  const log = (answered) => run(async () => { await api(`/api/alerts/${alert._id}/call-log`, { method: 'POST', body: { note: note || (answered ? '' : 'No answer'), answered, reason: reason || undefined } }); onDone(); });
  return (
    <Modal title="Call the driver" onClose={onClose}>
      <div className="col">
        <div className="card tight">
          <p><b>{trip?.driverName || 'Driver'}</b> · <a className="num" href={`tel:${trip?.driverPhone || c.phone || ''}`}>{trip?.driverPhone || c.phone || 'no number'}</a></p>
          <p className="small muted">{alert.title}</p>
          {alert.tripId ? <DriverReach tripId={alert.tripId} alertId={alert._id} /> : null}
        </div>
        {c.status && c.status !== 'MANUAL' ? (
          <div className="card tight">
            <p className="small"><b>Automatic call:</b> {CALL[c.status] || c.status}{c.answered === false ? ' (not answered)' : ''}</p>
            {c.note ? <p className="small muted">{c.note}</p> : null}
            {c.summary ? <p className="small">{c.summary}</p> : null}
            {c.reason ? <p className="small"><b>Reason given:</b> {REASON_NAME[c.reason] || c.reason}</p> : null}
            {c.mismatch ? <p className="small" style={{ color: 'var(--red)', fontWeight: 700 }}>{c.mismatch}</p> : null}
            {c.transcript ? <pre className="small" style={{ whiteSpace: 'pre-wrap', margin: '6px 0 0', maxHeight: 180, overflow: 'auto' }}>{c.transcript}</pre> : null}
            {c.recordingUrl ? <audio controls preload="none" src={`/api/alerts/${alert._id}/recording`} style={{ width: '100%', marginTop: 6 }} /> : null}
          </div>
        ) : null}
        {(alert.bridges || []).length ? (
          <div className="card tight col gap-s">
            <p className="small"><b>Calls through the company number</b></p>
            {alert.bridges.map((b, i) => <div key={b.sid || i} className="small">{b.by} · {CALL[b.status] || b.status || 'placed'}{b.recordingUrl ? <audio controls preload="none" src={`/api/alerts/${alert._id}/recording?b=${i}`} style={{ width: '100%', marginTop: 4 }} /> : null}</div>)}
          </div>
        ) : null}
        {c.note && (!c.status || c.status === 'MANUAL') ? <div className="banner amber">{c.note}</div> : null}
        <Field label="What reason did he give?" hint="His reason is compared with what the map shows. A reason that does not fit makes the alert stronger.">
          <Seg value={reason} onChange={setReason} options={Object.entries(REASON_NAME)} />
        </Field>
        <Field label="What did the driver say?">
          <textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="His words, where he says he is, how he sounded" />
        </Field>
        {duress ? <div className="banner blue">Duress phrase: if he says “<b>{duress}</b>”, he is being forced. Do not react on the phone. <button type="button" className="btn sm" style={{ marginLeft: 8 }} onClick={() => setNote((n) => `${n} ${duress}`.trim())}>He said it</button></div> : null}
        <ErrorText>{error}</ErrorText>
        <div className="row">
          <button className="btn grow" disabled={busy || note.trim().length < 3} onClick={() => log(true)}>Save what he said</button>
          <button className="btn ghost grow" disabled={busy} onClick={() => log(false)}>He did not answer</button>
        </div>
        <button className="btn ghost" disabled={busy} onClick={() => run(async () => { await api(`/api/alerts/${alert._id}/call`, { method: 'POST', body: {} }); onDone(); })}>Place the automatic call again</button>
      </div>
    </Modal>
  );
}

function Handover({ onClose }) {
  const me = useMe();
  const [d, setD] = useState(null);
  const [text, setText] = useState('');
  const [run, busy, error] = useAction();
  const load = () => api('/api/handover').then(setD).catch(() => {});
  useEffect(() => { load(); }, []);
  const canWrite = ['OWNER', 'ADMIN', 'MANAGER', 'CONTROL'].includes(me.user.role);
  return (
    <Modal title="Shift handover" onClose={onClose} wide>
      <div className="col">
        {d ? (
          <div className="card tight">
            <p className="small"><b>Right now:</b> {d.now.openAlerts.length} alert{d.now.openAlerts.length === 1 ? '' : 's'} open · {d.now.flagged.length} flagged truck{d.now.flagged.length === 1 ? '' : 's'} on the road{d.now.flagged.length ? `: ${d.now.flagged.map((t) => t.plate).join(', ')}` : ''}</p>
          </div>
        ) : null}
        {canWrite ? (
          <>
            <Field label="What must the next shift know?" hint="Which trucks to watch, who was called, what is still open. The open alerts and flagged trucks are attached by themselves.">
              <textarea value={text} onChange={(e) => setText(e.target.value)} data-testid="handover-text" />
            </Field>
            <ErrorText>{error}</ErrorText>
            <button className="btn amber" disabled={busy || text.trim().length < 10} onClick={() => run(async () => { await api('/api/handover', { method: 'POST', body: { text } }); setText(''); await load(); })}>Hand over the shift</button>
          </>
        ) : null}
        <h3>Earlier handovers</h3>
        {(d?.items || []).map((x) => (
          <div className="card tight col gap-s" key={x._id}>
            <p className="small"><b>{x.byName}</b> <span className="muted">{dayTime(x.at)} · {x.openAlerts} open alerts · {x.flaggedTrips} flagged trucks{x.watch?.length ? ` (${x.watch.join(', ')})` : ''}</span></p>
            <p>{x.text}</p>
            <p className="small muted">{x.readBy?.length ? `Read by ${x.readBy.map((r) => `${r.name} at ${clock(r.at)}`).join(', ')}` : 'Nobody has marked it as read yet.'}</p>
          </div>
        ))}
        {d && !d.items.length ? <p className="muted small">No handover has been written yet.</p> : null}
      </div>
    </Modal>
  );
}

export default function ControlRoom() {
  const me = useMe();
  const canAct = ['OWNER', 'ADMIN', 'MANAGER', 'CONTROL'].includes(me.user.role);
  const [live, setLive] = useState(null);
  const [places, setPlaces] = useState({ sites: [], zones: [], routes: [] });
  const [tab, setTab] = useState('alerts');
  const [sel, setSel] = useState(null);
  const [focus, setFocus] = useState(null);
  const [practice, setPractice] = useState(false);
  const [sound, setSound] = useState(true);
  const [voice, setVoice] = useState(false);
  const voiceRef = useRef(voice);
  voiceRef.current = voice;
  const [view, setView] = useState('map');
  useEffect(() => { try { const v = window.localStorage.getItem('vgl_room'); if (v === 'board') setView('board'); setVoice(window.localStorage.getItem('vgl_voice') === '1'); } catch { /* ignore */ } }, []);
  const pickView = (v) => { setView(v); try { window.localStorage.setItem('vgl_room', v); } catch { /* ignore */ } };
  const pickVoice = (v) => { setVoice(v); try { window.localStorage.setItem('vgl_voice', v ? '1' : '0'); } catch { /* ignore */ } };
  const [closing, setClosing] = useState(null);
  const [calling, setCalling] = useState(null);
  const [patrolFor, setPatrolFor] = useState(null);
  const [handover, setHandover] = useState(false);
  const [lastNote, setLastNote] = useState(null);
  const [error, setError] = useState('');
  const seen = useRef(null);
  const soundRef = useRef(sound);
  soundRef.current = sound;

  const load = async () => {
    try {
      const d = await api(`/api/live${practice ? '?practice=1' : ''}`);
      setLive(d);
      setError('');
      const loud = d.alerts.filter((a) => a.status === 'OPEN' && a.severity !== 'WATCH').map((a) => `${a._id}:${a.severity}`);
      if (seen.current && soundRef.current && loud.some((k) => !seen.current.has(k))) beep(1);
      if (seen.current && voiceRef.current) for (const a of d.alerts) if (a.status === 'OPEN' && a.severity !== 'WATCH' && !seen.current.has(`${a._id}:${a.severity}`)) speak(a);
      seen.current = new Set(loud);
    } catch (e) {
      setError(e.message);
    }
  };
  useEffect(() => { api('/api/places').then(setPlaces).catch(() => {}); }, []);
  // The newest handover note stays on top until the person on duty marks it as read.
  const loadNote = () => api('/api/handover').then((r) => { const x = r.items[0]; setLastNote(x && Date.now() - +new Date(x.at) < 16 * 3600000 && x.byName !== me.user.name && !x.readBy?.some((b) => b.name === me.user.name) ? x : null); }).catch(() => {});
  useEffect(() => { loadNote(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);
  useEffect(() => {
    seen.current = null;
    load();
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [practice]);

  const trips = live?.trips || [];
  const alerts = live?.alerts || [];
  const now = live?.now || Date.now();
  const tripById = useMemo(() => new Map(trips.map((t) => [t._id, t])), [trips]);
  const worst = useMemo(() => {
    const m = new Map();
    for (const a of alerts) if (!m.has(a.tripId)) m.set(a.tripId, a.severity);
    return m;
  }, [alerts]);

  const mapData = useMemo(() => {
    const circles = [
      ...places.sites.map((s) => ({ lat: s.lat, lon: s.lon, radius: s.radiusM, color: '#1d5fa6', label: s.name, showLabel: true })),
      ...places.zones.map((z) => ({ lat: z.lat, lon: z.lon, radius: z.radiusM, color: ZONE[z.kind][1], dashed: z.kind !== 'RED', label: `${z.name} · ${ZONE[z.kind][0]}`, fill: z.kind === 'RED' ? 0.22 : 0.1 })),
    ];
    const lines = places.routes.map((r) => ({ points: r.points, color: '#1d5fa6', weight: 3, opacity: 0.45 }));
    const markers = trips.filter((t) => t.lastPos?.lat != null && t.status !== 'LOADING').map((t) => {
      const sev = worst.get(t._id);
      const color = t.flagged ? (t.flagLevel === 'CRITICAL' ? TRUCK_COLOR.crit : TRUCK_COLOR.flag) : sev === 'WATCH' || t.standingSince ? TRUCK_COLOR.stop : TRUCK_COLOR.ok;
      return { id: t._id, lat: t.lastPos.lat, lon: t.lastPos.lon, color, truck: true, course: t.lastPos.course || 0, tag: t.plate, pulse: t.flagLevel === 'CRITICAL', text: t.flagged ? '!' : '', label: `${t.plate} · ${t.lastPos.speed ? `${Math.round(t.lastPos.speed)} km/h` : 'standing'}`, showLabel: sel === t._id, size: sel === t._id ? 32 : 26, z: t.flagged ? 500 : 0, onClick: () => { setSel(t._id); setTab('trucks'); } };
    });
    for (const p of live?.patrols || []) markers.push({ id: `p${p._id}`, lat: p.lat, lon: p.lon, color: '#4b5cf0', text: 'P', size: 24, label: `Patrol ${p.name}`, showLabel: false });
    return { circles, lines, markers };
  }, [places, trips, worst, sel, live?.patrols]);

  const pick = (tripId, lat, lon) => {
    setSel(tripId);
    const t = tripById.get(tripId);
    const p = lat != null ? { lat, lon } : t?.lastPos;
    if (p?.lat != null) setFocus({ lat: p.lat, lon: p.lon, key: `${tripId}:${Date.now()}` });
  };
  const act = async (fn) => { try { await fn(); await load(); } catch (e) { setError(e.message); } };
  const standing = (t) => (t.sim ? t.stop?.minutes || 0 : t.standingSince ? Math.max(0, (now - t.standingSince) / 60000) : 0);
  const moving = trips.filter((t) => t.status === 'RUNNING').length;
  const flagged = trips.filter((t) => t.flagged).length;

  return (
    <main className="page">
    <div className="room-head">
      <div className="seg">{[['map', 'Map and list', MapIcon], ['board', 'Alert board', Kanban]].map(([k, l, I]) => <button key={k} type="button" className={view === k ? 'on' : ''} onClick={() => pickView(k)} data-testid={`view-${k}`}><I size={15} />{l}</button>)}</div>
      <Link className="btn ghost sm" href="/birdseye"><Earth size={15} />Bird’s-eye 3D</Link>
      <span className="grow" />
      <label className="small"><input type="checkbox" checked={voice} onChange={(e) => pickVoice(e.target.checked)} /> Speak new alerts aloud</label>
    </div>
    <EngineWaiting />
    {view === 'board' ? (
      <AlertBoard alerts={live?.alerts || []} now={now} canAct={canAct} practice={practice} onAsk={(k, a) => (k === 'close' ? setClosing(a) : setPatrolFor(a))} onCall={setCalling} onChanged={load} notify={toast} />
    ) : (
    <div className="room">
      <MapView {...mapData} fitKey={`${places.sites.length}:${trips.length > 0}`} focus={focus} />
      <aside className="room-side">
        <div className="room-bar">
          <b className="num">{moving}</b> on the way · <b className="num" style={{ color: flagged ? 'var(--red)' : undefined }}>{flagged}</b> flagged
          <span className="grow" />
          <button className="btn ghost sm" onClick={() => setHandover(true)}>Handover</button>
          <label><input type="checkbox" checked={sound} onChange={(e) => setSound(e.target.checked)} /> Sound</label>
          <label><input type="checkbox" checked={practice} onChange={(e) => setPractice(e.target.checked)} /> Practice trips</label>
        </div>
        {error ? <div className="room-bar" style={{ color: 'var(--red)' }}>{error}</div> : null}
        {lastNote ? (
          <div className="room-bar" style={{ display: 'block', background: 'var(--amber-soft)' }}>
            <p className="small"><b>Handover from {lastNote.byName}</b> · {dayTime(lastNote.at)}</p>
            <p className="small" style={{ margin: '4px 0 8px' }}>{lastNote.text}</p>
            {canAct ? <button className="btn sm" onClick={async () => { await api(`/api/handover/${lastNote._id}/read`, { method: 'POST', body: {} }).catch(() => {}); loadNote(); }}>I have read it</button> : null}
          </div>
        ) : null}
        <div className="tabs">
          <button className={tab === 'alerts' ? 'on' : ''} onClick={() => setTab('alerts')}>Alerts ({alerts.length})</button>
          <button className={tab === 'trucks' ? 'on' : ''} onClick={() => setTab('trucks')}>Trucks ({trips.length})</button>
        </div>
        <div className="room-list">
          {!live ? <p className="muted">Loading…</p> : null}
          {tab === 'alerts' && live && !alerts.length ? <p className="muted" style={{ padding: 16, textAlign: 'center' }}>No open alerts. Every truck is behaving.</p> : null}
          {tab === 'alerts' && alerts.map((a) => {
            const t = tripById.get(a.tripId);
            const running = a.type === 'STOP' && t?.stop && String(t.stop._id) === String(a.stopId);
            return (
              <div key={a._id} className={`room-item ${a.severity}${sel === a.tripId ? ' sel' : ''}`} onClick={() => pick(a.tripId, a.lat, a.lon)}>
                <div className="row gap-s">
                  <Chip kind={a.severity}>{a.severity}</Chip>
                  <Plate value={a.plate} />
                  {a.sim ? <Chip>practice</Chip> : null}
                  <span className="grow" />
                  <span className="muted small num">{ago(a.at, now)}</span>
                </div>
                <p style={{ fontWeight: 700, margin: '7px 0 2px' }}>{a.title}</p>
                {a.text ? <p className="muted small">{a.text}</p> : null}
                {running ? <p className="small" style={{ color: 'var(--orange)', fontWeight: 700 }}>Still standing · {duration(standing(t))} so far</p> : null}
                {a.status === 'ACCEPTED' ? <p className="small muted">Accepted by {a.acceptedBy} at {clock(a.acceptedAt)}</p> : a.level ? <p className="small" style={{ color: 'var(--red)', fontWeight: 700 }}>Nobody accepted it: gone up to the {a.level === 2 ? 'owner' : 'managers'}</p> : null}
                {a.patrol?.status ? <p className="small" style={{ fontWeight: 650 }}>Patrol {a.patrol.name}: {a.patrol.status === 'DONE' ? `reported - ${a.patrol.remarks || ''}` : 'on the way'}</p> : null}
                {a.call?.status ? <p className="small muted">Driver call: {CALL[a.call.status] || a.call.status}{a.call.reason ? ` · says ${(REASON_NAME[a.call.reason] || a.call.reason).toLowerCase()}` : ''}{a.call.summary ? ` · ${a.call.summary.slice(0, 90)}` : ''}</p> : null}
                {a.call?.mismatch ? <p className="small" style={{ color: 'var(--red)', fontWeight: 700 }}>{a.call.mismatch}</p> : null}
                <div className="row gap-s" style={{ marginTop: 8 }} onClick={(e) => e.stopPropagation()}>
                  {canAct && a.status === 'OPEN' ? <button className="btn amber sm" onClick={() => act(() => api(`/api/alerts/${a._id}/accept`, { method: 'POST', body: {} }))}>Accept</button> : null}
                  {canAct && a.severity !== 'WATCH' ? <button className="btn ghost sm" onClick={() => setCalling(a)}>Call driver</button> : null}
                  {canAct && a.severity !== 'WATCH' && a.patrol?.status !== 'DONE' ? <button className="btn ghost sm" onClick={() => setPatrolFor(a)}>{a.patrol?.status ? 'Patrol sent' : 'Send patrol'}</button> : null}
                  {canAct && a.type === 'STOP' && tripById.get(a.tripId) ? <AllowStopButton trip={tripById.get(a.tripId)} onDone={load} label="Allow stop" /> : null}
                  {canAct ? <button className="btn ghost sm" onClick={() => setClosing(a)}>Close</button> : null}
                  <Link className="btn ghost sm" href={`/trips/${a.tripId}`}>Trip sheet</Link>
                  <AlertMedia media={a.media} />
                </div>
              </div>
            );
          })}
          {tab === 'trucks' && live && !trips.length ? <p className="muted" style={{ padding: 16, textAlign: 'center' }}>No trucks on the road right now.</p> : null}
          {tab === 'trucks' && trips.map((t) => (
            <div key={t._id} className={`room-item ${t.flagged ? t.flagLevel || 'ALERT' : ''}${sel === t._id ? ' sel' : ''}`} onClick={() => pick(t._id)}>
              <div className="row gap-s">
                <Plate value={t.plate} />
                <StatusChip status={t.status} />
                {t.flagged ? <Chip kind="red">Flagged</Chip> : null}
                {t.risk?.level === 'HIGH' ? <Chip kind="amber">High risk</Chip> : null}
                {t.deviceCode2 ? <Chip kind="ink">2 trackers</Chip> : null}
                {t.sim ? <Chip>practice</Chip> : null}
                {activeAllowance(t) ? <Chip kind="green">Stop allowed till {clock(activeAllowance(t).until)}</Chip> : null}
                <span className="grow" />
                <AllowStopButton trip={t} onDone={load} />
                <Link className="btn ghost sm" href={`/trips/${t._id}`} onClick={(e) => e.stopPropagation()}>Open</Link>
              </div>
              <p className="small" style={{ margin: '7px 0 5px' }}>{t.fromName} → <b>{t.toName}</b> · {t.materialName}</p>
              {t.status !== 'LOADING' ? <div className="bar"><i style={{ width: `${t.progressPct || 0}%` }} /></div> : null}
              {t.eta?.minutesLeft != null || t.liveRisk ? (
                <p className="small" style={{ marginTop: 5, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                  {t.eta?.minutesLeft != null ? <span><b>{t.eta.minutesLeft >= 60 ? `${Math.floor(t.eta.minutesLeft / 60)} h ${t.eta.minutesLeft % 60} min` : `${t.eta.minutesLeft} min`}</b> to go · arrives {clock(t.eta.at)} · {t.eta.remainingKm} km{t.eta.lateMin >= 20 ? <b style={{ color: 'var(--red)' }}> · {t.eta.lateMin} min late</b> : null}</span> : null}
                  {t.liveRisk ? <span className={`riskchip ${t.liveRisk.level}`} title={(t.liveRisk.reasons || []).join(' · ')}>AI risk {t.liveRisk.score}</span> : null}
                </p>
              ) : null}
              <p className="small muted" style={{ marginTop: 5 }}>
                {t.stop ? `${VERDICT[t.stop.verdict] || 'Standing'}${t.stop.zoneName ? ` (${t.stop.zoneName})` : ''} · ${duration(standing(t))} · ` : ''}
                {t.status === 'LOADING' ? 'Not started yet · ' : `signal ${ago(t.lastSeenAt, now)} · `}
                {t.battery != null ? `battery ${t.battery}% · ` : ''}
                {t.driverName} <a className="num" href={`tel:${t.driverPhone}`} onClick={(e) => e.stopPropagation()}>{t.driverPhone}</a>
              </p>
            </div>
          ))}
        </div>
      </aside>
    </div>
    )}
      {closing ? <CloseAlert alert={closing} onClose={() => setClosing(null)} onDone={() => { setClosing(null); load(); }} /> : null}
      {calling ? <CallBox alert={calling} trip={tripById.get(calling.tripId)} onClose={() => setCalling(null)} onDone={() => { setCalling(null); load(); }} /> : null}
      {patrolFor ? <SendPatrol alert={patrolFor} onClose={() => setPatrolFor(null)} onDone={() => { setPatrolFor(null); load(); }} /> : null}
      {handover ? <Handover onClose={() => { setHandover(false); loadNote(); }} /> : null}
    </main>
  );
}
