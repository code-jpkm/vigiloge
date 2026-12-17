'use client';
// The trip sheet: one truck's whole story on one page.
import { use, useEffect, useMemo, useState } from 'react';
import MapView from '@/components/MapView';
import { api, useMe } from '@/components/api';
import { Plate, Chip, StatusChip, Modal, Field, ErrorText, useAction } from '@/components/ui';
import { dayTime, clock, duration, kg, tonnes, ago, VERDICT, ZONE, CALL, REASON_NAME } from '@/lib/format';
import { SpeedGraph, TripTools, TripBanners, TripPanels } from '@/components/TripExtras';
import TripEvidence from '@/components/TripEvidence';
import { BlacklistButton } from '@/components/Blacklist';
import { TRUCK_COLOR } from '@/lib/truckIcon';
import { bearing } from '@/lib/geo';
import { AllowStopButton } from '@/components/AllowStop';
import { EngineCutPanel } from '@/components/EngineCut';
import AlertMedia from '@/components/AlertMedia';

const STOP_COLOR = { UNEXPLAINED: '#c4311d', RED: '#c4311d', OVERSTAY: '#d9630c', JAM: '#f2a100', NOENTRY: '#6b3fa0', CHECKPOST: '#5d6670', REST: '#1c7a4c', SITE: '#1d5fa6', SHORT: '#8d897c' };

export default function TripSheet({ params }) {
  const { id } = use(params);
  const me = useMe();
  const role = me.user.role;
  const wide = ['OWNER', 'ADMIN', 'MANAGER', 'CONTROL', 'AUDITOR', 'SUPERVISOR'].includes(role);
  const [data, setData] = useState(null);
  const [extras, setExtras] = useState(null);
  const [places, setPlaces] = useState({ sites: [], zones: [], routes: [] });
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [cancel, setCancel] = useState(false);
  const [reason, setReason] = useState('');
  const [focus, setFocus] = useState(null);
  const [at, setAt] = useState(null);
  const [run, busy, actError] = useAction();

  const load = () => {
    if (wide) api(`/api/trips/${id}/extras`).then(setExtras).catch(() => {});
    return api(`/api/trips/${id}`).then((d) => { setData(d); setError(''); }).catch((e) => setError(e.message));
  };
  useEffect(() => {
    load();
    if (wide && role !== 'SUPERVISOR') api('/api/places').then(setPlaces).catch(() => {});
    const t = setInterval(load, 10000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const trip = data?.trip;
  const mapData = useMemo(() => {
    if (!trip) return { markers: [], circles: [], lines: [] };
    const route = places.routes.find((r) => r._id === trip.routeId);
    const lines = [];
    if (route) lines.push({ points: route.points, color: '#1d5fa6', weight: 7, opacity: 0.25 });
    if (data.track?.length > 1) lines.push({ points: data.track.map((p) => [p[0], p[1]]), color: '#15181b', weight: 3 });
    const circles = [
      { lat: trip.from?.lat, lon: trip.from?.lon, radius: trip.from?.radiusM, color: '#1d5fa6', label: `From: ${trip.fromName}`, showLabel: true },
      { lat: trip.to?.lat, lon: trip.to?.lon, radius: trip.to?.radiusM, color: '#1c7a4c', label: `To: ${trip.toName}`, showLabel: true },
      ...places.zones.map((z) => ({ lat: z.lat, lon: z.lon, radius: z.radiusM, color: ZONE[z.kind][1], dashed: z.kind !== 'RED', label: `${z.name} · ${ZONE[z.kind][0]}`, fit: false })),
    ];
    const markers = (data.stops || []).filter((s) => s.verdict !== 'SITE').map((s, i) => ({ id: s._id, lat: s.lat, lon: s.lon, color: STOP_COLOR[s.verdict] || '#8d897c', text: String(i + 1), size: 22, label: `${VERDICT[s.verdict] || s.verdict} · ${duration(s.minutes)} from ${clock(s.startAt)}` }));
    if (trip.lastPos?.lat != null && ['RUNNING', 'ARRIVED'].includes(trip.status)) markers.push({ id: 'truck', lat: trip.lastPos.lat, lon: trip.lastPos.lon, color: trip.flagged ? TRUCK_COLOR.flag : TRUCK_COLOR.ok, truck: true, course: trip.lastPos.course || 0, tag: trip.plate, pulse: trip.flagLevel === 'CRITICAL', size: 30, z: 900, label: `${trip.plate} · ${Math.round(trip.lastPos.speed || 0)} km/h` });
    const pt = at != null ? data.track?.[at] : null;
    const prevPt = at > 0 ? data.track?.[at - 1] : null;
    if (pt) markers.push({ id: 'replay', lat: pt[0], lon: pt[1], color: TRUCK_COLOR.replay, truck: true, course: prevPt ? bearing({ lat: prevPt[0], lon: prevPt[1] }, { lat: pt[0], lon: pt[1] }) : 0, size: 26, z: 950, fit: false, label: `${clock(pt[2])} · ${Math.round(pt[3] || 0)} km/h`, showLabel: true });
    return { markers, circles, lines };
  }, [trip, data, places, at]);

  const timeline = useMemo(() => {
    if (!trip) return [];
    const rows = [{ at: trip.createdAt, text: `Truck linked to tracker ${trip.deviceCode} by ${trip.createdByName || 'loading staff'}`, kind: '' }];
    if (trip.startedAt) rows.push({ at: trip.startedAt, text: `Left ${trip.fromName}`, kind: 'blue' });
    for (const s of data.stops || []) if (s.verdict !== 'SHORT' || s.minutes >= 3) rows.push({ at: s.startAt, text: `${VERDICT[s.verdict] || s.verdict}${s.zoneName ? ` at ${s.zoneName}` : ''}: ${duration(s.minutes)}${s.open ? ' so far' : ''}${s.reason ? ` · ${s.reason}` : ''}`, kind: ['UNEXPLAINED', 'RED', 'OVERSTAY'].includes(s.verdict) ? 'red' : s.verdict === 'JAM' ? 'amber' : '', lat: s.lat, lon: s.lon });
    for (const a of data.alerts || []) if (a.type !== 'STOP' || a.media?.length) rows.push({ at: a.at, text: a.title, kind: a.severity, lat: a.lat, lon: a.lon, sub: a.text, media: a.media });
    if (trip.receive?.at) rows.push({ at: trip.receive.at, text: `Received at ${trip.toName} by ${trip.receive.byName}`, kind: 'green' });
    if (trip.inspection?.done) rows.push({ at: trip.inspection.at, text: `Inspection by ${trip.inspection.byName}: ${trip.inspection.verdict}`, kind: trip.inspection.verdict === 'CLEAR' ? 'green' : 'red', sub: trip.inspection.remarks });
    if (trip.unload?.at) rows.push({ at: trip.unload.at, text: `Weighed after unloading: ${kg(trip.unload.netKg)} (short ${kg(trip.unload.shortKg)})`, kind: trip.unload.withinTolerance ? 'green' : 'red' });
    if (trip.completedAt) rows.push({ at: trip.completedAt, text: 'Trip completed', kind: 'green' });
    if (trip.cancelled?.at) rows.push({ at: trip.cancelled.at, text: `Cancelled by ${trip.cancelled.by}: ${trip.cancelled.reason}`, kind: '' });
    return rows.sort((a, b) => +new Date(a.at) - +new Date(b.at));
  }, [trip, data]);

  if (error && !data) return <main className="page"><p className="err">{error}</p></main>;
  if (!trip) return <main className="page"><p className="empty">Loading…</p></main>;
  const liveFlags = (trip.flags || []).filter((f) => !f.void);
  const photos = [trip.plateScan?.photoId, ...(trip.loadPhotoIds || []), trip.receive?.platePhotoId, ...(trip.inspection?.photoIds || []), trip.selfies?.start, trip.selfies?.end, ...(data.alerts || []).flatMap((a) => a.patrol?.photoIds || [])].filter(Boolean);

  return (
    <main className="page">
      <div className="page-head">
        <div className="row">
          <Plate value={trip.plate} large />
          <div>
            <p className="num muted">{trip.tripNo}{trip.sim ? ' · practice' : ''}</p>
            <div className="row gap-s"><StatusChip status={trip.status} />{trip.flagged ? <Chip kind={trip.flagLevel === 'CRITICAL' ? 'CRITICAL' : 'red'}>Flagged</Chip> : null}</div>
          </div>
        </div>
        <div className="row no-print">
          {['OWNER', 'ADMIN', 'MANAGER'].includes(role) && ['LOADING', 'RUNNING', 'ARRIVED', 'RECEIVED'].includes(trip.status) ? <button className="btn ghost" onClick={() => setCancel(true)}>Cancel trip</button> : null}
          {['OWNER', 'ADMIN'].includes(role) && trip.status === 'COMPLETED' && !trip.flagged && !trip.sim ? (
            <button className="btn ghost" disabled={busy} onClick={() => run(async () => { await api(`/api/admin/routes/from-trip/${trip._id}`, { method: 'POST', body: {} }); window.alert('Saved. You can rename or adjust it on the Places screen.'); })}>Save this path as an approved route</button>
          ) : null}
          {wide ? <TripTools trip={trip} extras={extras} reload={load} /> : null}
          <AllowStopButton trip={trip} onDone={load} />
          {!trip.sim ? <BlacklistButton kind="VEHICLE" small={false} preset={{ plate: trip.plate, transporterId: trip.transporterId, tripNo: trip.tripNo }} label="Blacklist truck" /> : null}
          {!trip.sim ? <BlacklistButton kind="DRIVER" small={false} preset={{ phone: trip.driverPhone, name: trip.driverName, transporterId: trip.transporterId, tripNo: trip.tripNo }} label="Blacklist driver" /> : null}
          <button className="btn ghost" onClick={() => window.print()}>Print</button>
        </div>
      </div>
      <ErrorText>{actError || error}</ErrorText>
      {['LOADING', 'RUNNING', 'ARRIVED', 'RECEIVED'].includes(trip.status) && !trip.sim ? <EngineCutPanel tripId={trip._id} /> : null}

      {liveFlags.length ? (
        <div className="banner red" style={{ marginBottom: 12 }}>
          {['COMPLETED', 'CANCELLED'].includes(trip.status) ? 'This trip was flagged.' : 'This truck is flagged. It must be inspected before unloading.'}
          <ul>{liveFlags.map((f, i) => <li key={i}>{clock(f.at)} · {f.text}</li>)}</ul>
        </div>
      ) : null}
      {trip.checks?.length ? <div className="banner amber" style={{ marginBottom: 12 }}><ul style={{ margin: 0 }}>{trip.checks.map((c, i) => <li key={i}>{c.text}</li>)}</ul></div> : null}
      {wide ? <TripBanners trip={trip} extras={extras} reload={load} /> : null}
      {wide || me.user.role === 'SUPERVISOR' ? <div style={{ marginBottom: 12 }}><TripEvidence trip={trip} reload={load} /></div> : null}

      <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))' }}>
        {wide ? (
          <div className="col" style={{ gap: 10 }}>
            <div style={{ minHeight: 420 }}><MapView {...mapData} fitKey={`${trip._id}:${data.track?.length > 1}`} focus={focus} style={{ minHeight: 420 }} /></div>
            {data.track?.length > 2 ? (
              <div className="card tight no-print">
                <div className="row" style={{ flexWrap: 'nowrap' }}>
                  <b className="small nowrap">Replay</b>
                  <input type="range" min={0} max={data.track.length - 1} value={at ?? data.track.length - 1} onChange={(e) => setAt(Number(e.target.value))} style={{ flex: 1, accentColor: 'var(--primary)' }} aria-label="Replay the journey" />
                  <span className="num small nowrap">{at != null ? `${clock(data.track[at][2])} · ${Math.round(data.track[at][3] || 0)} km/h` : 'drag to replay'}</span>
                </div>
              </div>
            ) : null}
            <SpeedGraph track={data.track} at={at} onPick={setAt} />
          </div>
        ) : null}
        <div className="col">
          <div className="card">
            <h3>Trip</h3>
            <dl className="kv" style={{ marginTop: 8 }}>
              <dt>Route</dt><dd>{trip.fromName} → {trip.toName}{trip.routeName ? ` (${trip.routeName})` : ''}</dd>
              <dt>Driver</dt><dd>{trip.driverName} · <a className="num" href={`tel:${trip.driverPhone}`}>{trip.driverPhone}</a></dd>
              <dt>Transporter</dt><dd>{trip.transporterName || '-'}</dd>
              <dt>Tracker</dt><dd className="num">{trip.deviceCode}{data.device ? ` · battery ${data.device.battery ?? '?'}% · heard ${ago(data.device.lastSeenAt)}` : ''}</dd>
              <dt>Started</dt><dd>{trip.startedAt ? dayTime(trip.startedAt) : 'not yet'}</dd>
              <dt>Expected</dt><dd>{trip.etaAt ? `${dayTime(trip.etaAt)} (${duration(trip.expectedMinutes)}, ${trip.distanceKm} km)` : '-'}</dd>
              {trip.counts ? (<><dt>On the road</dt><dd>{trip.counts.stops} stops · {trip.counts.microStops} short halts · standing {duration(trip.counts.stoppedMin || 0)} · {(trip.counts.km || 0).toFixed(1)} km</dd></>) : null}
              <dt>Seal / cover</dt><dd>{trip.sealNo || 'no seal number'}{trip.seal?.at ? <span style={{ color: trip.seal.ok ? 'var(--green)' : 'var(--red)' }}> · arrived as {trip.seal.seen} ({trip.seal.ok ? 'matches' : 'DOES NOT MATCH'})</span> : ''} · tarpaulin {trip.tarpaulin ? 'on' : 'not marked'}</dd>
            </dl>
          </div>
          <div className="card">
            <h3>Weights · {trip.materialName}</h3>
            <table className="t" style={{ marginTop: 6 }}>
              <thead><tr><th /><th className="right">Loaded</th><th className="right">Unloaded</th></tr></thead>
              <tbody>
                <tr><td>Gross</td><td className="right num">{kg(trip.weights?.grossKg)}</td><td className="right num">{kg(trip.unload?.grossKg)}</td></tr>
                <tr><td>Tare (empty)</td><td className="right num">{kg(trip.weights?.tareKg)}</td><td className="right num">{kg(trip.unload?.tareKg)}</td></tr>
                <tr><td><b>Net</b></td><td className="right num"><b>{kg(trip.weights?.netKg)}</b></td><td className="right num"><b>{kg(trip.unload?.netKg)}</b></td></tr>
              </tbody>
            </table>
            {trip.unload?.at ? (
              <p style={{ marginTop: 8, fontWeight: 700, color: trip.unload.withinTolerance ? 'var(--green)' : 'var(--red)' }}>
                Short by {kg(trip.unload.shortKg)} ({trip.unload.shortPct}%) · allowed {trip.tolerancePct}% · {trip.unload.withinTolerance ? 'within tolerance' : 'OUTSIDE tolerance'}
              </p>
            ) : <p className="muted small" style={{ marginTop: 8 }}>{tonnes(trip.weights?.netKg)} loaded. Not weighed at unloading yet.</p>}
          </div>
        </div>
      </div>

      <div className="grid g2" style={{ marginTop: 12 }}>
        <div className="card">
          <h3>What happened</h3>
          {trip.sim ? <p className="muted small" style={{ marginTop: 4 }}>Practice trip: events on the road use speeded-up time, so their clock runs ahead of the staff steps.</p> : null}
          <div className="col gap-s" style={{ marginTop: 8 }}>
            {timeline.map((r, i) => (
              <div key={i} className="row gap-s" style={{ alignItems: 'flex-start', flexWrap: 'nowrap', cursor: r.lat != null ? 'pointer' : undefined }} onClick={() => r.lat != null && setFocus({ lat: r.lat, lon: r.lon, key: i + ':' + Date.now() })}>
                <span className="num muted small nowrap" style={{ width: 92 }}>{dayTime(r.at)}</span>
                <span className="grow">{['CRITICAL', 'ALERT', 'WATCH', 'INFO'].includes(r.kind) ? <Chip kind={r.kind}>{r.kind}</Chip> : null} <span style={{ fontWeight: r.kind === 'red' || r.kind === 'CRITICAL' || r.kind === 'ALERT' ? 700 : 500, color: r.kind === 'red' ? 'var(--red)' : undefined }}>{r.text}</span>{r.sub ? <span className="muted small"> — {r.sub}</span> : null}</span>
                {r.media?.length ? <AlertMedia media={r.media} /> : null}
              </div>
            ))}
          </div>
        </div>
        <div className="col">
          {wide && (data.alerts || []).some((a) => a.call?.status) ? (
            <div className="card">
              <h3>Calls to the driver</h3>
              {(data.alerts || []).filter((a) => a.call?.status).map((a) => (
                <div key={a._id} style={{ marginTop: 8 }}>
                  <p className="small"><b>{clock(a.call.startedAt || a.at)}</b> · {CALL[a.call.status] || a.call.status}{a.call.attempts > 1 ? ` · ${a.call.attempts} tries` : ''} · {a.title}</p>
                  {a.call.reason ? <p className="small">Reason he gave: <b>{REASON_NAME[a.call.reason] || a.call.reason}</b></p> : null}
                  {a.call.mismatch ? <p className="small" style={{ color: 'var(--red)', fontWeight: 700 }}>{a.call.mismatch}</p> : null}
                  {a.call.note ? <p className="small muted">{a.call.note}</p> : null}
                  {a.call.summary ? <p className="small">{a.call.summary}</p> : null}
                  {a.call.transcript ? <pre className="small" style={{ whiteSpace: 'pre-wrap', margin: '4px 0 0' }}>{a.call.transcript}</pre> : null}
                  {a.call.recordingUrl ? <a className="small" href={a.call.recordingUrl} target="_blank" rel="noreferrer">Play the recording</a> : null}
                </div>
              ))}
            </div>
          ) : null}
          {wide ? <TripPanels trip={trip} extras={extras} /> : null}
          {photos.length ? (
            <div className="card">
              <h3>Other photos</h3>
              <div className="thumbs" style={{ marginTop: 8 }}>{photos.map((p) => <a key={p} href={`/api/photos/${p}`} target="_blank" rel="noreferrer"><img src={`/api/photos/${p}`} alt="Trip photo" /></a>)}</div>
            </div>
          ) : null}
          {wide ? (
            <div className="card">
              <h3>Control room notes</h3>
              <div className="col gap-s" style={{ marginTop: 8 }}>
                {(trip.notes || []).map((n, i) => <p key={i} className="small"><b>{n.by}</b> <span className="muted">{dayTime(n.at)}</span> — {n.text}</p>)}
                {!trip.notes?.length ? <p className="muted small">No notes yet.</p> : null}
                {['OWNER', 'ADMIN', 'MANAGER', 'CONTROL'].includes(role) ? (
                  <div className="row no-print">
                    <input type="text" className="grow" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Add a note" style={{ width: 'auto' }} />
                    <button className="btn" disabled={busy || note.trim().length < 2} onClick={() => run(async () => { await api(`/api/trips/${id}/note`, { method: 'POST', body: { text: note } }); setNote(''); await load(); })}>Add</button>
                  </div>
                ) : null}
              </div>
            </div>
          ) : null}
        </div>
      </div>

      {cancel ? (
        <Modal title="Cancel this trip" onClose={() => setCancel(false)}>
          <div className="col">
            <p className="muted">Use this only when the trip really did not happen or was abandoned. The reason is kept in the activity log.</p>
            <Field label="Reason"><textarea value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
            <ErrorText>{actError}</ErrorText>
            <button className="btn red big" disabled={busy || reason.trim().length < 5} onClick={() => run(async () => { await api(`/api/trips/${id}/cancel`, { method: 'POST', body: { reason } }); setCancel(false); await load(); })}>Cancel the trip</button>
          </div>
        </Modal>
      ) : null}
    </main>
  );
}
