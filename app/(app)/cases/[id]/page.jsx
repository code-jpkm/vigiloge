'use client';
// One case file. On screen it is a working page; printed, it is the evidence pack for a police
// complaint or an insurance claim: what was loaded, every stop and alert in order, the calls,
// the weights at both ends, the photos and the notes.
import { use, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Printer } from 'lucide-react';
import MapView from '@/components/MapView';
import { BlacklistButton } from '@/components/Blacklist';
import { api, useMe } from '@/components/api';
import { Plate, Chip, Field, Modal, Seg, ErrorText, useAction } from '@/components/ui';
import { dayTime, duration, kg, rupees, VERDICT, CALL, CASE_OUTCOME as OUTCOME } from '@/lib/format';

export default function CaseFile({ params }) {
  const { id } = use(params);
  const me = useMe();
  const role = me.user.role;
  const [d, setD] = useState(null);
  const [note, setNote] = useState('');
  const [closing, setClosing] = useState(false);
  const [f, setF] = useState({ outcome: '', lossKg: '', lossRs: '', firNo: '', note: '' });
  const [run, busy, error] = useAction();
  const [loadError, setLoadError] = useState('');
  const load = () => api(`/api/cases/${id}`).then(setD).catch((e) => setLoadError(e.message));
  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [id]);

  const rows = useMemo(() => {
    if (!d?.trip) return [];
    const t = d.trip;
    const out = [{ at: t.createdAt, text: `Loaded at ${t.fromName} by ${t.createdByName || 'loading staff'}: ${kg(t.weights?.netKg)} ${t.materialName}, tracker ${t.deviceCode}${t.sealNo ? `, seal ${t.sealNo}` : ''}` }];
    if (t.startedAt) out.push({ at: t.startedAt, text: `Left ${t.fromName} for ${t.toName}` });
    for (const s of d.stops) if (s.verdict !== 'SITE' && (s.verdict !== 'SHORT' || s.minutes >= 3)) out.push({ at: s.startAt, text: `${VERDICT[s.verdict] || s.verdict}${s.zoneName ? ` at ${s.zoneName}` : ''}: ${duration(s.minutes || 0)}${s.reason ? ` (${s.reason})` : ''}${s.lat != null ? ` at ${s.lat.toFixed(5)}, ${s.lon.toFixed(5)}` : ''}`, bad: ['UNEXPLAINED', 'RED', 'OVERSTAY'].includes(s.verdict) });
    for (const a of d.alerts) {
      if (a.type !== 'STOP' && a.severity !== 'INFO') out.push({ at: a.at, text: `${a.severity}: ${a.title}${a.text ? ` — ${a.text}` : ''}`, bad: a.severity !== 'WATCH' });
      if (a.call?.status) out.push({ at: a.call.endedAt || a.call.startedAt || a.at, text: `Call to driver (${CALL[a.call.status] || a.call.status})${a.call.reason ? `, reason given: ${a.call.reason.toLowerCase()}` : ''}${a.call.summary ? `: ${a.call.summary}` : ''}${a.call.mismatch ? ` — ${a.call.mismatch}` : ''}` });
      if (a.patrol?.reportedAt) out.push({ at: a.patrol.reportedAt, text: `Patrol ${a.patrol.name}: ${a.patrol.found} — ${a.patrol.remarks}` });
      if (a.closedAt && a.closedBy !== 'System') out.push({ at: a.closedAt, text: `Alert closed by ${a.closedBy} as ${a.outcome}: ${a.closeNote}` });
    }
    for (const s of t.sightings || []) out.push({ at: s.at, text: `Seen by ${s.byName}${s.place ? ` at ${s.place}` : ''}${s.grossKg ? `, weighed ${kg(s.grossKg)}` : ''}${s.note ? `: ${s.note}` : ''}` });
    if (t.receive?.at) out.push({ at: t.receive.at, text: `Received at ${t.toName} by ${t.receive.byName}` });
    if (t.seal?.at) out.push({ at: t.seal.at, text: `Seal check: arrived as ${t.seal.seen} — ${t.seal.ok ? 'matches' : 'DOES NOT MATCH'}`, bad: !t.seal.ok });
    if (t.inspection?.done) out.push({ at: t.inspection.at, text: `Inspection by ${t.inspection.byName}: ${t.inspection.verdict} — ${t.inspection.remarks}`, bad: t.inspection.verdict !== 'CLEAR' });
    if (t.unload?.at) out.push({ at: t.unload.at, text: `Weighed at unloading: net ${kg(t.unload.netKg)}, short ${kg(t.unload.shortKg)} (${t.unload.shortPct}%, allowed ${t.tolerancePct}%)`, bad: t.unload.withinTolerance === false });
    if (t.approval?.at) out.push({ at: t.approval.at, text: `Second check by ${t.approval.byName}: ${t.approval.remarks}` });
    if (t.completedAt) out.push({ at: t.completedAt, text: 'Trip completed' });
    return out.filter((r) => r.at).sort((a, b) => +new Date(a.at) - +new Date(b.at));
  }, [d]);

  if (loadError) return <main className="page"><p className="err">{loadError}</p></main>;
  if (!d) return <main className="page"><p className="empty">Loading…</p></main>;
  const c = d.case;
  const t = d.trip;
  const badStops = d.stops.filter((s) => ['UNEXPLAINED', 'RED', 'OVERSTAY'].includes(s.verdict) && s.lat != null);
  const photos = t ? [...(t.photos || []).map((p) => p.id), ...(t.loadPhotoIds || []), ...(t.inspection?.photoIds || []), ...d.alerts.flatMap((a) => a.patrol?.photoIds || []), ...(t.sightings || []).map((s) => s.photoId)].filter(Boolean) : [];
  const overKg = t?.unload?.withinTolerance === false ? Math.max(0, t.unload.shortKg - (t.weights.netKg * (t.tolerancePct || 0)) / 100) : 0;
  return (
    <main className="page doc" style={{ maxWidth: 980 }}>
      <div className="page-head">
        <div>
          <p className="muted small">{d.companyName || 'Vigilode'} · incident case file</p>
          <h1><span className="num">{c.caseNo}</span> <em>{c.status === 'OPEN' ? 'open' : 'closed'}</em></h1>
        </div>
        <div className="row no-print">
          <button className="btn amber" onClick={() => window.print()}><Printer size={16} />Print the evidence pack</button>
          {t ? <Link className="btn ghost" href={`/trips/${t._id}`}>Trip sheet</Link> : null}
          <Link className="btn ghost" href={`/cases/${c._id}/letter?kind=police`} data-testid="letter-police">Letter to the police</Link>
          <Link className="btn ghost" href={`/cases/${c._id}/letter?kind=insurance`}>Insurance claim letter</Link>
          {c.status === 'OPEN' && ['OWNER', 'ADMIN', 'MANAGER'].includes(role) ? <button className="btn" onClick={() => setClosing(true)}>Close the case</button> : null}
          <BlacklistButton kind="VEHICLE" small={false} preset={{ plate: c.plate, tripNo: c.tripNo, transporterId: t?.transporterId, reason: `Case ${c.caseNo}: ${c.title || ''}`.slice(0, 280) }} label="Blacklist truck" />
          {t?.driverPhone ? <BlacklistButton kind="DRIVER" small={false} preset={{ phone: t.driverPhone, name: t.driverName, tripNo: c.tripNo, transporterId: t.transporterId, reason: `Case ${c.caseNo}: ${c.title || ''}`.slice(0, 280) }} label="Blacklist driver" /> : null}
        </div>
      </div>
      <div className="card col" style={{ gap: 8 }}>
        <div className="row"><Plate value={c.plate} large /><span className="grow" />{c.status === 'CLOSED' ? <Chip kind={OUTCOME[c.outcome]?.[1]}>{OUTCOME[c.outcome]?.[0]}</Chip> : <Chip kind="amber">Open</Chip>}</div>
        <p style={{ fontWeight: 750, fontSize: '1.08rem' }}>{c.title}</p>
        {t ? (
          <dl className="kv">
            <dt>Trip</dt><dd className="num">{t.tripNo} · {dayTime(t.startedAt || t.createdAt)}</dd>
            <dt>Route</dt><dd>{t.fromName} → {t.toName}</dd>
            <dt>Driver</dt><dd>{t.driverName} · <span className="num">{t.driverPhone}</span></dd>
            <dt>Transporter</dt><dd>{t.transporterName || '-'}</dd>
            <dt>Load</dt><dd>{t.materialName} · net {kg(t.weights?.netKg)} loaded{t.unload?.at ? ` · ${kg(t.unload.netKg)} received` : ''}</dd>
            {t.unload?.at ? (<><dt>Shortage</dt><dd style={{ color: t.unload.withinTolerance ? undefined : 'var(--red)' }}>{kg(t.unload.shortKg)} ({t.unload.shortPct}%) · {kg(overKg)} beyond the allowed {t.tolerancePct}%{d.ratePerTonne ? ` · worth ${rupees((overKg / 1000) * d.ratePerTonne)}` : ''}</dd></>) : null}
            {t.docs?.challanNo || t.docs?.ewayNo ? (<><dt>Papers</dt><dd className="num">{[t.docs.challanNo && `challan ${t.docs.challanNo}`, t.docs.ewayNo && `e-way ${t.docs.ewayNo}`, t.docs.transitPassNo && `transit pass ${t.docs.transitPassNo}`].filter(Boolean).join(' · ')}</dd></>) : null}
            {c.status === 'CLOSED' ? (<><dt>Result</dt><dd>{OUTCOME[c.outcome]?.[0]}{c.lossKg ? ` · ${kg(c.lossKg)} lost` : ''}{c.lossRs ? ` · ${rupees(c.lossRs)}` : ''}{c.firNo ? ` · police reference ${c.firNo}` : ''} · closed by {c.closedByName} on {dayTime(c.closedAt)}</dd></>) : null}
          </dl>
        ) : null}
      </div>

      {badStops.length ? (
        <div className="card" style={{ marginTop: 12 }}>
          <h3>Where it stopped without a reason</h3>
          <div className="no-print" style={{ height: 300, marginTop: 8 }}>
            <MapView markers={badStops.map((s, i) => ({ id: s._id, lat: s.lat, lon: s.lon, color: '#c4311d', text: String(i + 1), size: 24, label: `${duration(s.minutes || 0)} from ${dayTime(s.startAt)}` }))} circles={t ? [{ lat: t.from?.lat, lon: t.from?.lon, radius: t.from?.radiusM, color: '#1d5fa6', label: t.fromName }, { lat: t.to?.lat, lon: t.to?.lon, radius: t.to?.radiusM, color: '#1c7a4c', label: t.toName }] : []} fitKey={c._id} />
          </div>
          <table className="t" style={{ marginTop: 8 }}>
            <thead><tr><th>#</th><th>From</th><th>Length</th><th>Kind</th><th>Place on the map</th></tr></thead>
            <tbody>{badStops.map((s, i) => <tr key={s._id}><td>{i + 1}</td><td className="num nowrap">{dayTime(s.startAt)}</td><td className="num">{duration(s.minutes || 0)}</td><td>{VERDICT[s.verdict]}{s.zoneName ? ` · ${s.zoneName}` : ''}</td><td className="num">{s.lat.toFixed(5)}, {s.lon.toFixed(5)}</td></tr>)}</tbody>
          </table>
        </div>
      ) : null}

      <div className="card" style={{ marginTop: 12 }}>
        <h3>What happened, in order</h3>
        <div className="col gap-s" style={{ marginTop: 8 }}>
          {rows.map((r, i) => <div key={i} className="row gap-s" style={{ alignItems: 'flex-start', flexWrap: 'nowrap' }}><span className="num muted small nowrap" style={{ width: 96 }}>{dayTime(r.at)}</span><span className="grow small" style={{ fontWeight: r.bad ? 700 : 500, color: r.bad ? 'var(--red)' : undefined }}>{r.text}</span></div>)}
        </div>
      </div>

      {photos.length ? (
        <div className="card" style={{ marginTop: 12 }}>
          <h3>Photos ({photos.length})</h3>
          <div className="thumbs big" style={{ marginTop: 8 }}>{photos.map((p) => <a key={p} href={`/api/photos/${p}`} target="_blank" rel="noreferrer"><img src={`/api/photos/${p}`} alt="Evidence" /></a>)}</div>
        </div>
      ) : null}

      <div className="card" style={{ marginTop: 12 }}>
        <h3>Case notes</h3>
        <div className="col gap-s" style={{ marginTop: 8 }}>
          {(c.notes || []).map((n, i) => <p key={i} className="small"><b>{n.by}</b> <span className="muted">{dayTime(n.at)}</span> — {n.text}</p>)}
          {!c.notes?.length ? <p className="muted small">No notes yet.</p> : null}
          {c.status === 'OPEN' && ['OWNER', 'ADMIN', 'MANAGER', 'CONTROL'].includes(role) ? (
            <div className="row no-print">
              <input type="text" className="grow" style={{ width: 'auto' }} value={note} onChange={(e) => setNote(e.target.value)} placeholder="What was done, who was spoken to, what was found" />
              <button className="btn" disabled={busy || note.trim().length < 3} onClick={() => run(async () => { await api(`/api/cases/${id}/note`, { method: 'POST', body: { text: note } }); setNote(''); await load(); })}>Add</button>
            </div>
          ) : null}
          <ErrorText>{error}</ErrorText>
        </div>
      </div>
      <p className="small muted print-only" style={{ marginTop: 14 }}>Printed from Vigilode on {new Date().toLocaleString('en-IN')}. Times are from the server clock. The activity log behind this file is chained, so a removed or altered entry shows.</p>

      {closing ? (
        <Modal title={`Close ${c.caseNo}`} onClose={() => setClosing(false)}>
          <div className="col">
            <Field label="How did it end?"><Seg value={f.outcome} onChange={(v) => setF({ ...f, outcome: v })} options={Object.entries(OUTCOME).map(([k, [label, color]]) => [k, label, color])} /></Field>
            <div className="grid g2">
              <Field label="Material lost (kg)"><input type="number" className="num" value={f.lossKg} onChange={(e) => setF({ ...f, lossKg: e.target.value })} /></Field>
              <Field label="Value lost (₹)"><input type="number" className="num" value={f.lossRs} onChange={(e) => setF({ ...f, lossRs: e.target.value })} /></Field>
            </div>
            <Field label="Police complaint or claim number (if any)"><input type="text" value={f.firNo} onChange={(e) => setF({ ...f, firNo: e.target.value })} /></Field>
            <Field label="Closing note"><textarea value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
            <ErrorText>{error}</ErrorText>
            <button className="btn big" disabled={busy || !f.outcome || f.note.trim().length < 10} onClick={() => run(async () => { await api(`/api/cases/${id}/close`, { method: 'POST', body: f }); setClosing(false); await load(); })}>Close the case</button>
          </div>
        </Modal>
      ) : null}
    </main>
  );
}
