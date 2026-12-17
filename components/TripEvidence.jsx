'use client';
// Version 5 evidence on the trip sheet: live photos from the driver's phone, the phone's position against the
// tracker's, toll crossings, check-posts passed, the automatic face check, the AI photo comparison and the
// e-way bill as the GST system has it. Each part shows only when there is something to show.
import { useState } from 'react';
import { BadgeCheck, Bot, FileCheck2, Route as RouteIcon, ScanFace, Smartphone, TriangleAlert } from 'lucide-react';
import { api, useMe } from './api';
import { toast } from './Toaster';
import DriverReach from './DriverReach';
import SpinView from './SpinView';
import { dayTime, clock } from '@/lib/format';
import { fmtDist } from '@/lib/geo';

const Row = ({ ok, children }) => <div className="listrow small" style={{ color: ok === false ? 'var(--red)' : undefined }}>{ok === false ? <TriangleAlert size={15} /> : ok ? <BadgeCheck size={15} style={{ color: 'var(--green)' }} /> : null}<span className="grow">{children}</span></div>;

export default function TripEvidence({ trip, reload }) {
  const me = useMe();
  const [busy, setBusy] = useState('');
  const active = ['LOADING', 'RUNNING', 'ARRIVED', 'RECEIVED'].includes(trip.status);
  const act = async (what, url) => {
    setBusy(what);
    try { await api(url, { method: 'POST', body: {} }); toast('Done.'); reload(); } catch (e) { toast(e.message, 'error'); } finally { setBusy(''); }
  };
  const ph = trip.phonePos;
  const canAi = me?.config?.ai && (trip.photos || []).some((p) => p.stage === 'UNLOAD');
  return (
    <div className="card col gap-s">
      <h2>Driver, phone and papers</h2>
      <DriverReach tripId={trip._id} active={active} />
      <SpinView photos={trip.photos} />
      {(trip.snaps || []).length ? (
        <div className="thumbs">
          {trip.snaps.map((s) => (
            <a key={String(s.photoId)} href={`/api/photos/${s.photoId}`} target="_blank" rel="noreferrer" title={dayTime(s.at)}>
              <img src={`/api/photos/${s.photoId}`} alt="Live photo from the driver" />
              <small style={{ color: s.apartM > 1500 ? 'var(--red)' : undefined }}>{clock(s.at)}{s.apartM != null ? ` · ${fmtDist(s.apartM)} from tracker` : ''}</small>
            </a>
          ))}
        </div>
      ) : null}
      {ph?.at ? <Row ok={ph.apartM == null ? null : ph.apartM <= 1500}><Smartphone size={14} style={{ verticalAlign: -2 }} /> Driver's phone {dayTime(ph.at)}{ph.apartM != null ? ` · ${fmtDist(ph.apartM)} from the tracker` : ''}{ph.battery ? ` · battery ${ph.battery}%` : ''}</Row> : null}
      {ph?.sim?.at ? <Row ok={ph.sim.apartM == null ? null : ph.sim.apartM <= 5000}>Network location of his phone {dayTime(ph.sim.at)}{ph.sim.apartM != null ? ` · ${fmtDist(ph.sim.apartM)} from the tracker` : ''}</Row> : null}
      {(trip.tolls || []).map((x, i) => <Row key={i} ok={x.apartM == null ? null : x.apartM <= 5000}>Toll {x.plaza} at {clock(x.at)}{x.apartM != null ? ` · tracker ${fmtDist(x.apartM)} away` : ' · tracker silent then'}</Row>)}
      {(trip.passedChecks || []).map((x) => <Row key={String(x.zoneId)} ok><RouteIcon size={14} style={{ verticalAlign: -2 }} /> Through check-post {x.name} at {clock(x.at)}</Row>)}
      {trip.faceMatch?.at ? <Row ok={trip.faceMatch.same}><ScanFace size={14} style={{ verticalAlign: -2 }} /> Automatic face check: {trip.faceMatch.same ? 'same man' : 'different man'} ({Math.round(trip.faceMatch.score * 100)}%) · {trip.faceMatch.byName}</Row> : null}
      {trip.aiCompare?.at ? (
        <Row ok={trip.aiCompare.verdict === 'SAME' ? true : trip.aiCompare.verdict === 'CHANGED' ? false : null}>
          <Bot size={14} style={{ verticalAlign: -2 }} /> AI photo check: <b>{trip.aiCompare.verdict === 'SAME' ? 'the load looks the same' : trip.aiCompare.verdict === 'CHANGED' ? 'the load looks different' : 'not sure'}</b> ({Math.round(trip.aiCompare.confidence * 100)}%). {trip.aiCompare.findings?.join(' ')}
        </Row>
      ) : null}
      {trip.ewb?.checkedAt ? <Row ok={trip.ewb.vehicleMatches !== false && trip.ewb.active !== false && trip.ewb.validNow !== false}><FileCheck2 size={14} style={{ verticalAlign: -2 }} /> E-way bill {trip.ewb.no}: {trip.ewb.status || 'found'}{trip.ewb.vehicle ? `, vehicle ${trip.ewb.vehicle}` : ''}{trip.ewb.validUpto ? `, valid up to ${trip.ewb.validUpto}` : ''}</Row> : null}
      {trip.briefing?.at ? <Row ok>Rules briefing played to the driver ({trip.briefing.lang || ''}) by {trip.briefing.byName}</Row> : null}
      <div className="row gap-s no-print">
        {canAi ? <button type="button" className="btn ghost sm" disabled={!!busy} onClick={() => act('ai', `/api/trips/${trip._id}/ai-compare`)} data-testid="ai-compare"><Bot size={14} />{busy === 'ai' ? 'Comparing the photos…' : 'Compare load photos with AI'}</button> : null}
        {trip.docs?.ewayNo ? <button type="button" className="btn ghost sm" disabled={!!busy} onClick={() => act('ewb', `/api/trips/${trip._id}/ewb-check`)}><FileCheck2 size={14} />Check the e-way bill with GST</button> : null}
      </div>
    </div>
  );
}
