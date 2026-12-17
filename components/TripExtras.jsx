'use client';
// The parts of the trip sheet added in version 3: speed graph, papers and risk, the photos of both ends
// side by side, checkpoint sightings, corrections, the second check, shortage money, the police link and the case.
import { useState } from 'react';
import Link from 'next/link';
import { FileText, FolderOpen, Link2, PencilLine, Printer, Receipt } from 'lucide-react';
import { api, useMe } from './api';
import { Chip, Field, Modal, ErrorText, useAction } from './ui';
import PhotoSlots from './PhotoSlots';
import Correction from './Correction';
import { clock, dayTime, kg, rupees } from '@/lib/format';
import { ask } from './Toaster';

/** Speed against time for the whole journey. Stops show as gaps on the floor; `at` marks the replay position. */
export function SpeedGraph({ track, at, onPick }) {
  if (!track || track.length < 3) return null;
  const W = 1000, H = 74;
  const t0 = track[0][2], t1 = track[track.length - 1][2];
  const top = Math.max(40, ...track.map((p) => p[3] || 0));
  const x = (t) => ((t - t0) / Math.max(1, t1 - t0)) * W;
  const y = (v) => H - 4 - ((v || 0) / top) * (H - 10);
  const line = track.map((p, i) => `${i ? 'L' : 'M'}${x(p[2]).toFixed(1)} ${y(p[3]).toFixed(1)}`).join(' ');
  const cur = at != null ? track[at] : null;
  const pick = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const t = t0 + ((e.clientX - r.left) / r.width) * (t1 - t0);
    let best = 0;
    for (let i = 1; i < track.length; i++) if (Math.abs(track[i][2] - t) < Math.abs(track[best][2] - t)) best = i;
    onPick?.(best);
  };
  return (
    <div className="card tight no-print">
      <div className="row" style={{ marginBottom: 4 }}><b className="small">Speed</b><span className="small muted">0 to {Math.round(top)} km/h · tap the graph to jump there on the map</span></div>
      <svg className="speed" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" onClick={pick} role="img" aria-label="Speed along the journey" style={{ cursor: 'pointer' }}>
        <path d={`${line} L${W} ${H} L0 ${H} Z`} style={{ fill: 'color-mix(in srgb, var(--primary) 14%, transparent)' }} />
        <path d={line} fill="none" stroke="var(--primary)" strokeWidth="2" vectorEffect="non-scaling-stroke" />
        {cur ? <line x1={x(cur[2])} x2={x(cur[2])} y1="0" y2={H} stroke="var(--ink)" strokeWidth="2" vectorEffect="non-scaling-stroke" /> : null}
      </svg>
      <div className="row small muted"><span>{clock(t0)}</span><span className="grow" /><span>{clock(t1)}</span></div>
    </div>
  );
}

/** Buttons in the trip sheet's header and the small windows they open. */
export function TripTools({ trip, extras, reload }) {
  const me = useMe();
  const role = me.user.role;
  const [fix, setFix] = useState(false);
  const [caseOpen, setCaseOpen] = useState(false);
  const [share, setShare] = useState(false);
  const [title, setTitle] = useState('');
  const [who, setWho] = useState('');
  const [hours, setHours] = useState(6);
  const [made, setMade] = useState(null);
  const [run, busy, error] = useAction();
  const act = ['OWNER', 'ADMIN', 'MANAGER', 'CONTROL'].includes(role);
  const live = ['RUNNING', 'ARRIVED'].includes(trip.status);
  const url = (s) => `${window.location.origin}/watch/${s.token}`;
  return (
    <>
      {trip.status !== 'CANCELLED' ? <Link className="btn ghost" href={`/trips/${trip._id}/pass`}><Printer size={15} />Trip pass</Link> : null}
      {['RECEIVED', 'COMPLETED'].includes(trip.status) ? <Link className="btn ghost" href={`/trips/${trip._id}/pod`}><FileText size={15} />Proof of delivery</Link> : null}
      <Link className="btn ghost" href={`/trips/${trip._id}/proof`} data-testid="proof-report"><FileText size={15} />Proof report</Link>
      {trip.recovery?.status ? <Link className="btn ghost" href={`/trips/${trip._id}/debit`}><Receipt size={15} />Debit note</Link> : null}
      {role !== 'AUDITOR' && trip.status !== 'CANCELLED' ? <button className="btn ghost" onClick={() => setFix(true)}><PencilLine size={15} />Ask for a correction</button> : null}
      {extras?.case ? <Link className="btn ghost" href={`/cases/${extras.case._id}`}><FolderOpen size={15} />{extras.case.caseNo}</Link> : act && !trip.sim ? <button className="btn ghost" onClick={() => { setTitle((trip.flags || []).filter((f) => !f.void).slice(-1)[0]?.text || ''); setCaseOpen(true); }}><FolderOpen size={15} />Open a case</button> : null}
      {act && live && !trip.sim ? <button className="btn ghost" onClick={() => { setMade(null); setShare(true); }}><Link2 size={15} />Live link for the police</button> : null}
      {fix ? <Correction trip={trip} onClose={() => setFix(false)} onDone={reload} /> : null}
      {caseOpen ? (
        <Modal title="Open a case for this trip" onClose={() => setCaseOpen(false)}>
          <div className="col">
            <p className="small muted">A case keeps everything about this event in one file: the stops, the alerts, the calls, the photos and your notes. It can be printed as an evidence pack.</p>
            <Field label="What happened, in one line"><input type="text" value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
            <ErrorText>{error}</ErrorText>
            <button className="btn amber big" disabled={busy || title.trim().length < 5} onClick={() => run(async () => { const r = await api('/api/cases', { method: 'POST', body: { tripId: trip._id, title } }); window.location.href = `/cases/${r.item._id}`; })}>Open the case</button>
          </div>
        </Modal>
      ) : null}
      {share ? (
        <Modal title="Live link for one truck" onClose={() => { setShare(false); reload(); }}>
          <div className="col">
            {made ? (
              <>
                <div className="banner green">The link is ready. Send it by WhatsApp or SMS. It shows only this truck, and stops working at {dayTime(made.expiresAt)}.</div>
                <input type="text" readOnly value={url(made)} onFocus={(e) => e.target.select()} className="num" data-testid="share-url" />
                <button className="btn" onClick={() => navigator.clipboard?.writeText(url(made)).catch(() => {})}>Copy the link</button>
              </>
            ) : (
              <>
                <p className="small muted">Anyone with the link sees this truck's position on a map without signing in: no other trucks, no rules, and only the last hour of its path.</p>
                <Field label="Who is it for?"><input type="text" value={who} onChange={(e) => setWho(e.target.value)} placeholder="For example: Raniganj police station, SI Das" /></Field>
                <Field label="How many hours should it work?"><input type="number" className="num" min={1} max={72} value={hours} onChange={(e) => setHours(e.target.value)} /></Field>
                <ErrorText>{error}</ErrorText>
                <button className="btn amber big" disabled={busy || who.trim().length < 3} onClick={() => run(async () => setMade((await api(`/api/trips/${trip._id}/share`, { method: 'POST', body: { note: who, hours } })).item))}>Make the link</button>
              </>
            )}
            {(extras?.shares || []).length ? <h3>Links that are working now</h3> : null}
            {(extras?.shares || []).map((s) => (
              <div className="card tight row" key={s._id}><span className="grow small"><b>{s.note}</b><br /><span className="muted">until {dayTime(s.expiresAt)} · opened {s.hits} times · made by {s.createdByName}</span></span><button className="btn ghost sm" onClick={() => run(async () => { await api(`/api/shares/${s._id}/stop`, { method: 'POST', body: {} }); reload(); })}>Switch off</button></div>
            ))}
          </div>
        </Modal>
      ) : null}
    </>
  );
}

/** Banners at the top of the trip sheet: risk, second check, payment hold, dispute. */
export function TripBanners({ trip, extras, reload }) {
  const me = useMe();
  const role = me.user.role;
  const office = ['OWNER', 'ADMIN', 'MANAGER'].includes(role);
  const [remarks, setRemarks] = useState('');
  const [run, busy, error] = useAction();
  const canApprove = ['OWNER', 'ADMIN', 'MANAGER', 'SUPERVISOR', 'AUDITOR'].includes(role);
  const release = () => run(async () => {
    const reason = await ask({ title: 'Release the payment hold', label: 'Why is the hold released?', min: 10, okText: 'Release the hold' });
    if (!reason) return;
    await api(`/api/trips/${trip._id}/hold`, { method: 'POST', body: { reason } });
    reload();
  });
  return (
    <>
      {trip.risk?.level && trip.risk.level !== 'LOW' ? (
        <div className={`banner ${trip.risk.level === 'HIGH' ? 'amber' : 'blue'}`} style={{ marginBottom: 12 }}>
          {trip.risk.level === 'HIGH' ? 'High-risk trip' : 'Medium-risk trip'}, judged before it started:
          <ul>{trip.risk.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
        </div>
      ) : null}
      {trip.surprise?.zoneName ? <div className="banner blue" style={{ marginBottom: 12 }}>Picked for a surprise weighment at <b>{trip.surprise.zoneName}</b>: {trip.surprise.doneAt ? `done at ${clock(trip.surprise.doneAt)}` : trip.surprise.toldAt ? 'the truck is near it now. Phone the driver and send him there.' : 'the control room is told when the truck comes near. The driver and the loading staff do not know.'}</div> : null}
      {trip.needsApproval && trip.status === 'RECEIVED' && !trip.approval?.at ? (
        <div className="card col warn" style={{ marginBottom: 12 }}>
          <h3>This trip waits for a second person</h3>
          <p className="small">{trip.approval?.reason || 'It has a critical flag'}. Someone other than the person who loaded, received or inspected it must look at the truck and approve before it can be completed.</p>
          {canApprove ? (
            <>
              <Field label="What you checked yourself"><textarea value={remarks} onChange={(e) => setRemarks(e.target.value)} /></Field>
              <ErrorText>{error}</ErrorText>
              <button className="btn amber" style={{ alignSelf: 'flex-start' }} disabled={busy || remarks.trim().length < 10} onClick={() => run(async () => { await api(`/api/trips/${trip._id}/approve`, { method: 'POST', body: { remarks } }); reload(); })}>Approve</button>
            </>
          ) : null}
        </div>
      ) : null}
      {extras?.hold ? (
        <div className="banner amber row" style={{ marginBottom: 12 }}>
          <span className="grow">PAYMENT HOLD: do not pay the freight for this trip yet. {trip.unload?.withinTolerance === false && !['SETTLED', 'WAIVED'].includes(trip.recovery?.status) ? `The shortage of ${kg(trip.recovery?.kg)} beyond the limit is not recovered or waived.` : `The inspection found: ${trip.inspection?.verdict}.`}</span>
          {office ? <button className="btn sm" disabled={busy} onClick={release}>Release the hold</button> : null}
        </div>
      ) : trip.hold?.released ? <div className="banner green" style={{ marginBottom: 12 }}>Payment hold released by {trip.hold.byName} on {dayTime(trip.hold.at)}: {trip.hold.reason}</div> : null}
      {trip.dispute?.at ? <div className={`banner ${trip.dispute.status === 'OPEN' ? 'amber' : 'blue'}`} style={{ marginBottom: 12 }}>Shortage contested by {trip.dispute.byName} ({dayTime(trip.dispute.at)}): {trip.dispute.text} — <b>{trip.dispute.status}</b>{trip.dispute.reply ? `: ${trip.dispute.reply}` : ''}{trip.dispute.status === 'OPEN' && office ? <> · <Link href="/approvals">decide on the Approvals screen</Link></> : null}</div> : null}
    </>
  );
}

/** Cards lower down the trip sheet. */
export function TripPanels({ trip, extras }) {
  const load = Object.fromEntries((trip.photos || []).filter((p) => p.stage === 'LOAD').map((p) => [p.slot, p.id]));
  const unload = (trip.photos || []).filter((p) => p.stage === 'UNLOAD');
  const slots = [...new Set([...Object.keys(load), ...unload.map((p) => p.slot)])].map((s) => [s, false]);
  const d = trip.docs || {};
  const q = trip.quality || {};
  const papers = [d.challanNo && ['Challan', d.challanNo], d.ewayNo && ['E-way bill', `${d.ewayNo}${d.ewayValidTill ? ` · valid till ${dayTime(d.ewayValidTill)}` : ''}`], d.transitPassNo && ['Transit pass', `${d.transitPassNo}${d.transitValidTill ? ` · valid till ${dayTime(d.transitValidTill)}` : ''}`]].filter(Boolean);
  const quality = [q.grade && `grade ${q.grade}`, q.moisturePct != null && `moisture ${q.moisturePct}%${trip.loadMoisturePct != null ? ` (was ${trip.loadMoisturePct}% at loading)` : ''}`, q.sampleNo && `sample ${q.sampleNo}`].filter(Boolean);
  const r = trip.recovery;
  return (
    <>
      {papers.length || quality.length || trip.deviceCode2 || trip.checkin?.at || trip.driverMatch?.at || trip.approval?.at || r?.status ? (
        <div className="card">
          <h3>Papers and checks</h3>
          <dl className="kv" style={{ marginTop: 8 }}>
            {papers.map(([k, v]) => [<dt key={`${k}a`}>{k}</dt>, <dd key={`${k}b`} className="num">{v}</dd>])}
            {quality.length ? (<><dt>Quality at unloading</dt><dd>{quality.join(' · ')}</dd></>) : null}
            {trip.deviceCode2 ? (<><dt>Hidden tracker</dt><dd className="num">{trip.deviceCode2}{extras?.device2 ? ` · battery ${extras.device2.battery ?? '?'}%` : ''}</dd></>) : null}
            {trip.driverMatch?.at ? (<><dt>Driver at unloading</dt><dd style={{ color: trip.driverMatch.same ? 'var(--green)' : 'var(--red)' }}>{trip.driverMatch.same ? 'same man as in the loading photo' : 'NOT the man in the loading photo'} ({trip.driverMatch.byName})</dd></>) : null}
            {trip.approval?.at ? (<><dt>Second check</dt><dd>{trip.approval.byName}, {dayTime(trip.approval.at)}: {trip.approval.remarks}</dd></>) : null}
            {trip.checkin?.at ? (<><dt>Tracker taken off</dt><dd>{trip.checkin.state === 'OK' ? 'in good order' : trip.checkin.state.toLowerCase()}{trip.checkin.battery != null ? ` · battery ${trip.checkin.battery}%` : ''}{trip.checkin.note ? ` · ${trip.checkin.note}` : ''} ({trip.checkin.byName})</dd></>) : null}
            {r?.status ? (<><dt>Recovery</dt><dd>{kg(r.kg)} beyond the limit · {rupees(r.amount)} · <Chip kind={{ DRAFT: 'amber', RAISED: 'red', SETTLED: 'green' }[r.status] || ''}>{r.status}</Chip>{r.noteNo ? <span className="num"> {r.noteNo}</span> : null}</dd></>) : null}
          </dl>
        </div>
      ) : null}
      {slots.length ? (
        <div className="card col">
          <h3>The load at both ends</h3>
          <PhotoSlots slots={slots} value={unload} onChange={() => {}} compare={load} readOnly />
        </div>
      ) : null}
      {(trip.sightings || []).length ? (
        <div className="card">
          <h3>Seen on the way by your own people</h3>
          <div className="col gap-s" style={{ marginTop: 8 }}>
            {trip.sightings.map((s, i) => (
              <div key={i} className="row gap-s" style={{ alignItems: 'flex-start' }}>
                {s.photoId ? <a href={`/api/photos/${s.photoId}`} target="_blank" rel="noreferrer"><img src={`/api/photos/${s.photoId}`} alt="Checkpoint" style={{ width: 54, height: 54, objectFit: 'cover', borderRadius: 10 }} /></a> : null}
                <p className="small grow"><b>{dayTime(s.at)} · {s.byName}</b>{s.place ? ` at ${s.place}` : ''}{s.grossKg ? ` · weighed ${kg(s.grossKg)}` : ''}{s.trackerDistM != null ? ` · tracker ${s.trackerDistM > 1500 ? `${(s.trackerDistM / 1000).toFixed(1)} km AWAY` : 'with the truck'}` : ''}{s.sealOk === false ? ' · seal broken' : ''}{s.tarpaulinOk === false ? ' · tarpaulin open' : ''}{s.note ? ` — ${s.note}` : ''}</p>
              </div>
            ))}
          </div>
        </div>
      ) : null}
      {(extras?.corrections || []).length ? (
        <div className="card">
          <h3>Corrections</h3>
          <div className="col gap-s" style={{ marginTop: 8 }}>
            {extras.corrections.map((c) => (
              <div key={c._id} className="small">
                <p><Chip kind={{ PENDING: 'amber', APPROVED: 'green', REJECTED: 'red' }[c.status]}>{c.status}</Chip> asked by <b>{c.askedByName}</b> {dayTime(c.askedAt)}{c.decidedByName ? ` · decided by ${c.decidedByName}` : ''}</p>
                <p>{Object.values(c.changes).map((x) => `${x.label}: ${x.from} → ${x.to}`).join(' · ')}</p>
                <p className="muted">Reason: {c.reason}{c.decisionNote ? ` · ${c.decisionNote}` : ''}</p>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </>
  );
}
