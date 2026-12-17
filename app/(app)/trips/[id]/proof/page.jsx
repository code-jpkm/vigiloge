'use client';
// The proof report of one trip: the whole story in order, with its evidence. Route driven, km, time taken, every
// stop with its reason, every alert and what the driver said, the weights, the gate checks, the photos with the
// time, place and fingerprint of each, the tracker's hand-overs and the activity log. Print it or save it as PDF.
import { use, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Printer } from 'lucide-react';
import MapView from '@/components/MapView';
import { api } from '@/components/api';
import { Chip, Plate } from '@/components/ui';
import { dayTime, clock, kg, VERDICT, REASON_NAME } from '@/lib/format';

const mins = (m) => (m == null ? '—' : m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`);
const Yes = ({ ok, children }) => <li className={ok == null ? 'muted' : ok ? 'ok' : 'bad'}>{ok == null ? '–' : ok ? '✓' : '✗'} {children}</li>;

export default function Proof({ params }) {
  const { id } = use(params);
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => { api(`/api/reports/trip/${id}/proof`).then(setD).catch((e) => setError(e.message)); }, [id]);
  const map = useMemo(() => {
    if (!d) return null;
    const t = d.trip;
    return {
      lines: d.track.length > 1 ? [{ points: d.track.map((p) => [p[0], p[1]]), color: '#4b5cf0', weight: 4 }] : [],
      markers: [
        ...(t.from?.lat ? [{ id: 'from', lat: t.from.lat, lon: t.from.lon, color: '#10b385', text: 'A', label: t.fromName }] : []),
        ...(t.to?.lat ? [{ id: 'to', lat: t.to.lat, lon: t.to.lon, color: '#151b3d', text: 'B', label: t.toName }] : []),
        ...d.stops.map((s, i) => ({ id: `s${i}`, lat: s.lat, lon: s.lon, color: ['UNEXPLAINED', 'OVERSTAY', 'RED'].includes(s.verdict) ? '#ee3f58' : '#ffab1a', text: String(i + 1), label: `${VERDICT[s.verdict] || s.verdict} · ${s.minutes || 0} min` })),
      ],
    };
  }, [d]);
  if (error) return <main className="page"><p className="err">{error}</p></main>;
  if (!d) return <main className="page"><div className="skel-card" style={{ minHeight: 500 }} /></main>;
  const t = d.trip;
  const m = t.metrics || {};
  const rv = t.review;
  const events = [
    { at: t.createdAt, what: `Trip created at ${t.fromName} by ${t.createdByName || 'loading staff'}; plate ${t.plateScan?.method === 'SCAN' ? 'scanned' : 'typed'}, tracker ${t.deviceScan?.method === 'SCAN' ? 'scanned' : 'typed'}` },
    t.startedAt && { at: t.startedAt, what: `Left ${t.fromName} with ${kg(t.weights?.netKg)} net${t.weights?.slipNo ? ` (slip ${t.weights.slipNo})` : ''}` },
    ...d.stops.map((s, i) => ({ at: s.startAt, what: `Stop ${i + 1}: ${s.minutes || 0} min, ${(VERDICT[s.verdict] || s.verdict || '').toLowerCase()}${s.zoneName ? ` at ${s.zoneName}` : ''}${s.reason ? ` - ${s.reason}` : ''}`, bad: ['UNEXPLAINED', 'OVERSTAY', 'RED'].includes(s.verdict) })),
    ...d.alerts.map((a) => ({ at: a.at, what: `${a.severity}: ${a.title}${a.call?.reason ? `; driver said: ${(REASON_NAME[a.call.reason] || a.call.reason).toLowerCase()}` : ''}${a.outcome ? `; closed as ${a.outcome.toLowerCase().replace('_', ' ')} by ${a.closedBy}` : ''}`, bad: a.severity === 'CRITICAL' })),
    (t.arrival?.at || t.receive?.at) && { at: t.arrival?.at || t.receive?.at, what: `Arrived at ${t.toName}` },
    t.receive?.at && { at: t.receive.at, what: `Received by ${t.receive.byName}; plate ${t.receive.plateMethod === 'SCAN' ? 'scanned' : 'typed'}` },
    t.unload?.at && { at: t.unload.at, what: `Weighed: ${kg(t.unload.netKg)} received, short ${kg(t.unload.shortKg)} (${t.unload.shortPct}%), ${t.unload.withinTolerance ? 'within' : 'OVER'} the ${t.tolerancePct}% allowed`, bad: !t.unload.withinTolerance },
    t.completedAt && { at: t.completedAt, what: 'Completed' },
  ].filter(Boolean).sort((a, b) => +new Date(a.at) - +new Date(b.at));
  const photo = (p) => d.photos.find((x) => String(x._id) === String(p));
  const allPhotos = [...(t.photos || []).map((p) => ({ ...p, meta: photo(p.id) })), ...(t.snaps || []).map((s) => ({ id: s.photoId, slot: 'LIVE', stage: 'DRIVER PHONE', at: s.at, meta: photo(s.photoId) }))];
  return (
    <main className="page doc report">
      <div className="row no-print" style={{ marginBottom: 12 }}>
        <Link className="btn ghost" href={`/trips/${id}`}>Back to the trip</Link>
        <span className="grow" />
        <button className="btn amber" onClick={() => window.print()}><Printer size={16} />Print or save as PDF</button>
      </div>
      <div className="paper col" style={{ gap: 16 }}>
        <div className="row" style={{ borderBottom: '2px solid var(--ink)', paddingBottom: 8, alignItems: 'flex-end' }}>
          <div className="grow"><p className="small muted">{d.companyName || 'Vigilode'} · trip proof report</p><h1 style={{ fontSize: '1.5rem', margin: 0 }}>{t.tripNo}</h1></div>
          <div style={{ textAlign: 'right' }}><Plate value={t.plate} large /><p className="small muted">made {dayTime(d.generatedAt)} by {d.by}</p></div>
        </div>
        {rv ? <div className={`banner ${rv.verdict === 'CLEAN' ? 'green' : rv.verdict === 'REVIEW' ? 'amber' : 'red'}`}><b>AI inspection: {rv.verdict.toLowerCase()}.</b> {rv.summary}</div> : null}
        <div className="grid g2">
          <dl className="kv">
            <dt>Route</dt><dd>{t.fromName} → {t.toName}</dd>
            <dt>Material</dt><dd>{t.materialName}</dd>
            <dt>Driver</dt><dd>{t.driverName} · {t.driverPhone}</dd>
            <dt>Transporter</dt><dd>{t.transporterName}</dd>
            <dt>Tracker</dt><dd>{t.deviceCode}{d.tracker?.imei ? ` (IMEI ${d.tracker.imei})` : ''}{t.deviceCode2 ? ` + hidden ${t.deviceCode2}` : ''}</dd>
          </dl>
          <dl className="kv">
            <dt>Distance</dt><dd>{m.gpsKm != null ? `${m.gpsKm} km driven (tracker)` : 'no GPS track stored'} · planned {t.distanceKm} km</dd>
            <dt>Time taken</dt><dd>{mins(m.transitMin)} on the road{m.loadingMin != null ? ` · loading ${mins(m.loadingMin)}` : ''}{m.unloadingMin != null ? ` · unloading ${mins(m.unloadingMin)}` : ''}</dd>
            <dt>Stops</dt><dd>{m.stops ?? d.stops.length} stop{(m.stops ?? d.stops.length) === 1 ? '' : 's'}, {mins(m.stopMin)}{m.unexplainedMin ? ` · ${mins(m.unexplainedMin)} unexplained` : ''}</dd>
            <dt>Top speed</dt><dd>{m.maxSpeed != null ? `${m.maxSpeed} km/h` : 'no GPS track stored'}</dd>
            <dt>Driving</dt><dd>{m.driving ? `${m.driving.score} out of 100 (${m.driving.grade.toLowerCase()}): ${m.driving.brakes} hard brakes, ${m.driving.speedUps} sudden speed-ups, ${m.driving.turns} sharp turns, ${m.driving.overMin} min over ${m.driving.limitKmh} km/h` : 'not enough tracker points to judge'}</dd>
            <dt>Weights</dt><dd>{kg(t.weights?.netKg)} sent → {kg(t.unload?.netKg)} received{t.unload?.at ? ` · short ${kg(t.unload.shortKg)} (${t.unload.shortPct}%)` : ''}</dd>
          </dl>
        </div>
        {map ? <div className="proof-map"><MapView {...map} fitKey={t._id} tools={false} style={{ height: 360 }} /></div> : null}
        <div className="grid g2">
          <div>
            <h2>Gate checks</h2>
            <ul className="podchecks">
              <Yes ok={t.plateScan?.method === 'SCAN'}>Number plate scanned at loading</Yes>
              <Yes ok={t.receive?.plateMethod === 'SCAN' ? true : t.receive?.at ? false : null}>Number plate scanned at unloading</Yes>
              <Yes ok={t.sealNo ? !!t.seal?.ok : null}>Seal {t.sealNo ? `${t.sealNo}` : 'not used'}</Yes>
              <Yes ok={t.idCheck?.markOk == null ? null : t.idCheck.markOk && t.idCheck.markIntact}>Load mark {t.mark?.num ? `${t.mark.shapes} ${t.mark.num} ${t.mark.color}` : ''}</Yes>
              <Yes ok={t.idCheck?.codeOk ?? null}>Driver's trip code</Yes>
              <Yes ok={t.nfc?.ok ?? null}>NFC seal</Yes>
              <Yes ok={t.driverMatch?.at ? !!t.driverMatch.same : null}>Same driver at both ends (by eye)</Yes>
              <Yes ok={t.faceMatch?.at ? !!t.faceMatch.same : null}>Automatic face check</Yes>
              <Yes ok={t.aiCompare?.verdict ? t.aiCompare.verdict === 'SAME' : null}>Load photos compared</Yes>
              <Yes ok={t.briefing?.at ? true : null}>Rules briefing played</Yes>
            </ul>
          </div>
          <div>
            <h2>Procedure steps</h2>
            <ul className="podchecks">{(m.sop || []).map((x) => <Yes key={x.name} ok={x.ok}>{x.name}</Yes>)}</ul>
            {m.sopPct != null ? <p className="small muted">{m.sopPct}% of the steps done</p> : null}
          </div>
        </div>
        <div>
          <h2>What happened, in order</h2>
          <table className="t"><tbody>{events.map((e, i) => <tr key={i} className={e.bad ? 'row-flag' : ''}><td className="nowrap small num">{dayTime(e.at)}</td><td className="small">{e.what}</td></tr>)}</tbody></table>
        </div>
        <div>
          <h2>Photos</h2>
          <div className="proof-photos">
            {allPhotos.map((p) => (
              <figure key={String(p.id)}>
                <a href={`/api/photos/${p.id}`} target="_blank" rel="noreferrer"><img src={`/api/photos/${p.id}`} alt={p.slot} loading="lazy" /></a>
                <figcaption className="small"><b>{p.stage === 'LOAD' ? 'Loading' : p.stage === 'UNLOAD' ? 'Unloading' : p.stage} · {String(p.slot || '').toLowerCase()}</b><br />{dayTime(p.meta?.createdAt || p.at)}{p.meta?.lat ? ` · ${p.meta.lat.toFixed(5)}, ${p.meta.lon.toFixed(5)}` : ''}<br /><span className="muted">{p.meta?.live ? 'taken in the app camera' : 'picked from the phone'} · {p.meta?.sha256 ? `fingerprint ${p.meta.sha256.slice(0, 12)}…` : ''}</span></figcaption>
              </figure>
            ))}
          </div>
          {!allPhotos.length ? <p className="muted small">No photos on this trip.</p> : null}
        </div>
        {d.tracker?.custody?.length ? (
          <div><h2>Tracker hand-overs</h2><table className="t"><tbody>{d.tracker.custody.map((c, i) => <tr key={i}><td className="small nowrap">{dayTime(c.at)}</td><td className="small">{c.action}</td><td className="small">{c.byName}</td><td className="small muted">{c.note}</td></tr>)}</tbody></table></div>
        ) : null}
        <div>
          <h2>Activity log</h2>
          <p className="small muted">Every entry is chained to the one before it with a fingerprint, so an entry changed later breaks the chain.</p>
          <table className="t"><tbody>{d.log.map((x) => <tr key={x.seq}><td className="small num">#{x.seq}</td><td className="small nowrap">{dayTime(x.at)}</td><td className="small">{x.userName}</td><td className="small">{x.summary}</td><td className="small num muted">{String(x.hash || '').slice(0, 10)}</td></tr>)}</tbody></table>
        </div>
      </div>
    </main>
  );
}
