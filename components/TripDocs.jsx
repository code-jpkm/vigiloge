'use client';
// Three printable papers made from a trip: the driver's trip pass, the proof of delivery, and the
// debit note for a shortage beyond the allowed limit. "Print" in the browser also saves them as PDF.
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Printer, Send, Link2 } from 'lucide-react';
import { api, useMe } from './api';
import { Plate, Chip, Seg, ErrorText, useAction } from './ui';
import { dayTime, kg, rupees } from '@/lib/format';
import { SLOT_NAME } from './PhotoSlots';
import { ask, toast } from './Toaster';

// A link the customer can open without signing in. Copied to the clipboard when the browser allows it.
function PodLink({ id }) {
  const [url, setUrl] = useState('');
  const [run, busy] = useAction();
  const make = () => run(async () => {
    const r = await api(`/api/trips/${id}/pod-link`, { method: 'POST', body: { days: 90 } });
    const full = `${window.location.origin}${r.path}`;
    setUrl(full);
    try { await navigator.clipboard.writeText(full); toast('Link copied. It works for 90 days without signing in.'); } catch { toast('Link made. Copy it from the box.'); }
  });
  return url ? <input type="text" readOnly value={url} onFocus={(e) => e.target.select()} style={{ minWidth: 280 }} data-testid="pod-url" /> : <button className="btn ghost" disabled={busy} onClick={make} data-testid="pod-link"><Link2 size={16} />Share a link with the customer</button>;
}

function Sheet({ title, sub, children, back, extra }) {
  const me = useMe();
  return (
    <main className="page doc" style={{ maxWidth: 860 }}>
      <div className="row no-print" style={{ marginBottom: 12 }}>
        <button className="btn amber" onClick={() => window.print()}><Printer size={16} />Print or save as PDF</button>
        {extra}
        <span className="grow" />
        {back ? <Link className="btn ghost" href={back}>Back</Link> : null}
      </div>
      <div className="paper">
        <div className="row" style={{ alignItems: 'flex-end', borderBottom: '2px solid var(--ink)', paddingBottom: 10, marginBottom: 14 }}>
          <div className="grow"><p className="small muted">{me?.config?.companyName || 'Vigilode'}</p><h1 style={{ fontSize: '1.6rem' }}>{title}</h1></div>
          <p className="small muted" style={{ textAlign: 'right' }}>{sub}</p>
        </div>
        {children}
      </div>
    </main>
  );
}

export function TripPass({ id }) {
  const me = useMe();
  const [lang, setLang] = useState('');
  const [d, setD] = useState(null);
  const [note, setNote] = useState('');
  const [run, busy, error] = useAction();
  useEffect(() => { api(`/api/trips/${id}/pass${lang ? `?lang=${lang}` : ''}`).then((x) => { setD(x); if (!lang) setLang(x.pass.language); }).catch((e) => setNote(e.message)); }, [id, lang]);
  if (!d) return <main className="page"><p className={note ? 'err' : 'empty'}>{note || 'Loading…'}</p></main>;
  const { pass, trip } = d;
  const t = pass.labels;
  const back = ['LOADER'].includes(me.user.role) ? '/load' : `/trips/${id}`;
  return (
    <Sheet title={`${t.pass} · ${trip.tripNo}`} sub={dayTime(trip.startedAt || new Date())} back={back} extra={<>
      <Seg value={lang} onChange={setLang} options={[['hi', 'हिन्दी'], ['bn', 'বাংলা'], ['en', 'English']]} />
      <button className="btn ghost" disabled={busy} onClick={() => run(async () => setNote((await api(`/api/trips/${id}/pass/send`, { method: 'POST', body: { lang } })).note))}><Send size={15} />Send to his phone</button>
    </>}>
      <ErrorText>{error}</ErrorText>
      {note ? <p className="banner blue no-print" style={{ marginBottom: 12 }}>{note}</p> : null}
      <div className="row" style={{ marginBottom: 14 }}><Plate value={trip.plate} large /><div><b style={{ fontSize: '1.1rem' }}>{trip.driverName}</b><br /><span className="num small">{trip.driverPhone}</span></div></div>
      <dl className="kv" style={{ fontSize: '1.05rem' }}>
        <dt>{t.to}</dt><dd>{trip.toName}</dd>
        <dt>{t.load}</dt><dd>{trip.materialName}</dd>
        {pass.sosNumber ? (<><dt>{t.sos}</dt><dd className="num" style={{ fontWeight: 800, color: '#c0142d' }}>{pass.sosNumber}</dd></>) : null}
        {pass.code ? (<><dt>{t.code}</dt><dd className="num" style={{ fontSize: '1.7rem', letterSpacing: '0.3em', fontWeight: 800 }} data-testid="pass-code">{pass.code}</dd></>) : null}
        {pass.controlRoomPhone ? (<><dt>{t.help}</dt><dd className="num" style={{ fontSize: '1.35rem' }}>{pass.controlRoomPhone}</dd></>) : null}
      </dl>
      <h3 style={{ margin: '18px 0 8px' }}>{pass.rest.length ? t.rest : t.none}</h3>
      {pass.rest.length ? (
        <table className="t"><tbody>{pass.rest.map((r) => <tr key={r.name}><td><b>{r.name}</b></td><td className="num">{r.km} km</td><td className="num">{r.maxMinutes ? `${t.upto} ${r.maxMinutes} ${t.min}` : ''}</td></tr>)}</tbody></table>
      ) : null}
      <h3 style={{ margin: '18px 0 8px' }}>{t.rules}</h3>
      <p style={{ fontSize: '1.08rem', lineHeight: 1.6 }}>{pass.rules}</p>
      {!pass.controlRoomPhone ? <p className="small muted no-print" style={{ marginTop: 12 }}>No control room number is printed: add it under Rules → Alerts.</p> : null}
    </Sheet>
  );
}

function useTripDoc(id) {
  const me = useMe();
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    (async () => {
      try {
        if (me.user.role === 'TRANSPORTER') {
          const r = await api(`/api/portal/trip/${id}`);
          setD({ trip: r.trip, ratePerTonne: 0, outside: true });
        } else {
          const [a, b] = await Promise.all([api(`/api/trips/${id}`), api(`/api/trips/${id}/extras`).catch(() => ({}))]);
          setD({ trip: a.trip, ratePerTonne: b.ratePerTonne || 0 });
        }
      } catch (e) { setError(e.message); }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  return [d, error];
}

function Weights({ t }) {
  return (
    <table className="t">
      <thead><tr><th /><th className="right">At loading</th><th className="right">At unloading</th></tr></thead>
      <tbody>
        <tr><td>Gross</td><td className="right num">{kg(t.weights?.grossKg)}</td><td className="right num">{kg(t.unload?.grossKg)}</td></tr>
        <tr><td>Tare (empty)</td><td className="right num">{kg(t.weights?.tareKg)}</td><td className="right num">{kg(t.unload?.tareKg)}</td></tr>
        <tr><td><b>Net</b></td><td className="right num"><b>{kg(t.weights?.netKg)}</b></td><td className="right num"><b>{kg(t.unload?.netKg)}</b></td></tr>
        <tr><td>Weighbridge slip</td><td className="right num">{t.weights?.slipNo || '-'}</td><td className="right num">{t.unload?.slipNo || '-'}</td></tr>
      </tbody>
    </table>
  );
}

export function ProofOfDelivery({ id }) {
  const [d, error] = useTripDoc(id);
  if (!d) return <main className="page"><p className={error ? 'err' : 'empty'}>{error || 'Loading…'}</p></main>;
  const t = d.trip;
  const flags = (t.flags || []).filter((f) => !f.void);
  const pics = (stage) => (t.photos || []).filter((p) => p.stage === stage);
  return (
    <Sheet title="Proof of delivery" sub={<><b className="num">{t.tripNo}</b><br />{dayTime(t.completedAt || t.startedAt)}</>} back={d.outside ? '/portal' : `/trips/${t._id || id}`} extra={!d.outside && t.status === 'COMPLETED' ? <PodLink id={t._id || id} /> : null}>
      <div className="row" style={{ marginBottom: 12 }}><Plate value={t.plate} large /><span className="grow" />{t.status === 'COMPLETED' ? <Chip kind="green">Delivered</Chip> : <Chip kind="amber">{t.status}</Chip>}{t.flagged ? <Chip kind="red">Flagged on the way</Chip> : <Chip kind="green">No flags</Chip>}</div>
      <dl className="kv">
        <dt>From → to</dt><dd>{t.fromName} → {t.toName}</dd>
        <dt>Material</dt><dd>{t.materialName}</dd>
        <dt>Driver</dt><dd>{t.driverName}</dd>
        <dt>Transporter</dt><dd>{t.transporterName || '-'}</dd>
        <dt>Left / delivered</dt><dd>{dayTime(t.startedAt)} / {dayTime(t.completedAt)}</dd>
        {t.docs?.challanNo || t.docs?.ewayNo ? (<><dt>Papers</dt><dd className="num">{[t.docs.challanNo && `challan ${t.docs.challanNo}`, t.docs.ewayNo && `e-way ${t.docs.ewayNo}`, t.docs.transitPassNo && `transit pass ${t.docs.transitPassNo}`].filter(Boolean).join(' · ')}</dd></>) : null}
        {t.seal ? (<><dt>Seal</dt><dd>{d.outside ? `fitted ${t.seal.fitted}, arrived as ${t.seal.seen || 'not checked'}` : `${t.sealNo || '-'}${t.seal?.at ? `, arrived as ${t.seal.seen}` : ''}`} {t.seal.ok === false ? <b style={{ color: 'var(--red)' }}>· DOES NOT MATCH</b> : null}</dd></>) : null}
      </dl>
      <h3 style={{ margin: '16px 0 6px' }}>Weights</h3>
      <Weights t={t} />
      {t.unload ? <p style={{ marginTop: 10, fontWeight: 750, color: t.unload.withinTolerance ? 'var(--green)' : 'var(--red)' }}>Short by {kg(t.unload.shortKg)} ({t.unload.shortPct}%) · allowed {t.tolerancePct}% · {t.unload.withinTolerance ? 'within the limit' : 'OUTSIDE the limit'}</p> : null}
      {t.quality?.grade || t.quality?.moisturePct != null || t.quality?.sampleNo ? <p className="small" style={{ marginTop: 6 }}>Quality: {[t.quality.grade && `grade ${t.quality.grade}`, t.quality.moisturePct != null && `moisture ${t.quality.moisturePct}%`, t.quality.sampleNo && `sample ${t.quality.sampleNo}`].filter(Boolean).join(' · ')}</p> : null}
      {!d.outside && flags.length ? (<><h3 style={{ margin: '16px 0 6px' }}>Flags on the way</h3><ul className="small" style={{ margin: 0, paddingLeft: 18 }}>{flags.map((f, i) => <li key={i}>{dayTime(f.at)} · {f.text}</li>)}</ul></>) : null}
      {t.inspection?.verdict ? (<><h3 style={{ margin: '16px 0 6px' }}>Inspection at unloading</h3><p className="small"><b>{t.inspection.verdict}</b> by {t.inspection.byName}: {t.inspection.remarks}</p></>) : null}
      {t.approval?.at ? <p className="small" style={{ marginTop: 6 }}>Second check by {t.approval.byName}: {t.approval.remarks}</p> : null}
      {['LOAD', 'UNLOAD'].map((stage) => (pics(stage).length ? (
        <div key={stage}><h3 style={{ margin: '16px 0 6px' }}>Photos at {stage === 'LOAD' ? 'loading' : 'unloading'}</h3>
          <div className="thumbs big">{pics(stage).map((p) => <a key={p.id} href={`/api/photos/${p.id}`} target="_blank" rel="noreferrer"><img src={`/api/photos/${p.id}`} alt={SLOT_NAME[p.slot]} /><small>{SLOT_NAME[p.slot]}</small></a>)}</div></div>
      ) : null))}
      <div className="row" style={{ marginTop: 34, gap: 40 }}><div className="grow sign">Received by{t.receive?.byName ? `: ${t.receive.byName}` : ''}</div><div className="grow sign">Driver: {t.driverName}</div></div>
    </Sheet>
  );
}

export function DebitNote({ id }) {
  const me = useMe();
  const [d, error] = useTripDoc(id);
  const [rec, setRec] = useState(null);
  const [run, busy, actError] = useAction();
  if (!d) return <main className="page"><p className={error ? 'err' : 'empty'}>{error || 'Loading…'}</p></main>;
  const t = d.trip;
  const r = rec || t.recovery;
  if (!r?.status) return <main className="page"><p className="empty">This trip has no shortage beyond the allowed limit, so there is nothing to recover.</p></main>;
  const allowedKg = (t.weights.netKg * (t.tolerancePct || 0)) / 100;
  const office = ['OWNER', 'ADMIN', 'MANAGER'].includes(me.user.role);
  const setStatus = (status) => run(async () => {
    const note = status === 'WAIVED' ? await ask({ title: 'Waive this recovery', label: 'Why is it waived?', min: 10, okText: 'Waive it' }) : '';
    if (status === 'WAIVED' && !note) return;
    setRec((await api(`/api/trips/${id}/recovery`, { method: 'POST', body: { status, note } })).recovery);
  });
  return (
    <Sheet title="Debit note for shortage" sub={<><b className="num">{r.noteNo || 'DRAFT'}</b><br />{dayTime(r.at)}</>} back={d.outside ? '/portal' : `/trips/${t._id || id}`} extra={office ? <>
      {r.status === 'DRAFT' ? <button className="btn" disabled={busy} onClick={() => setStatus('RAISED')}>Raise it (gives it a number)</button> : null}
      {r.status === 'RAISED' ? <button className="btn green" disabled={busy} onClick={() => setStatus('SETTLED')}>Mark as settled</button> : null}
      {['DRAFT', 'RAISED'].includes(r.status) ? <button className="btn ghost" disabled={busy} onClick={() => setStatus('WAIVED')}>Waive</button> : null}
    </> : null}>
      <ErrorText>{actError}</ErrorText>
      <div className="row" style={{ marginBottom: 12 }}><div className="grow"><p className="small muted">To</p><b style={{ fontSize: '1.15rem' }}>{t.transporterName || 'Transporter'}</b></div><Chip kind={{ DRAFT: 'amber', RAISED: 'red', SETTLED: 'green', WAIVED: '' }[r.status]}>{r.status}</Chip></div>
      <dl className="kv">
        <dt>Trip</dt><dd className="num">{t.tripNo} · {dayTime(t.completedAt)}</dd>
        <dt>Truck</dt><dd className="num">{t.plate}</dd>
        <dt>Driver</dt><dd>{t.driverName}</dd>
        <dt>Route</dt><dd>{t.fromName} → {t.toName}</dd>
        <dt>Material</dt><dd>{t.materialName}</dd>
      </dl>
      <h3 style={{ margin: '16px 0 6px' }}>Weights</h3>
      <Weights t={t} />
      <table className="t" style={{ marginTop: 14 }}>
        <tbody>
          <tr><td>Shortage (loaded net less received net)</td><td className="right num">{kg(t.unload?.shortKg)}</td></tr>
          <tr><td>Allowed in transit ({t.tolerancePct}% of the loaded net)</td><td className="right num">− {kg(allowedKg)}</td></tr>
          <tr><td><b>Shortage to be recovered</b></td><td className="right num"><b>{kg(r.kg)}</b></td></tr>
          {d.ratePerTonne ? <tr><td>Rate</td><td className="right num">{rupees(d.ratePerTonne)} a tonne</td></tr> : null}
          <tr><td><b>Amount</b></td><td className="right num" style={{ fontSize: '1.2rem' }}><b>{rupees(r.amount)}</b></td></tr>
        </tbody>
      </table>
      {!r.amount ? <p className="small muted no-print" style={{ marginTop: 8 }}>The amount is zero because this material has no rate. Set the rate per tonne under Lists and people → Materials.</p> : null}
      {r.note ? <p className="small" style={{ marginTop: 10 }}>Note: {r.note}</p> : null}
      {t.dispute?.at ? <p className="small" style={{ marginTop: 6 }}>Contested by the transporter on {dayTime(t.dispute.at)}: {t.dispute.text} — <b>{t.dispute.status}</b>{t.dispute.reply ? `: ${t.dispute.reply}` : ''}</p> : null}
      <div className="row" style={{ marginTop: 34, gap: 40 }}><div className="grow sign">For {me?.config?.companyName || 'the company'}</div><div className="grow sign">Accepted by the transporter</div></div>
    </Sheet>
  );
}
