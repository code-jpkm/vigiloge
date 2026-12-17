'use client';
// The transporter's own screen: where their trucks are, their score, what shortage will be recovered,
// and the right to contest a shortage with the evidence shown to both sides.
// It shows no zones, no alert reasons and no live map, so it cannot be used to learn the watch rules.
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Truck, Weight, Scale, IndianRupee, Medal } from 'lucide-react';
import { api } from '@/components/api';
import { Plate, Chip, StatusChip, Stat, PageHead, Modal, Field, ErrorText, useAction } from '@/components/ui';
import { SLOT_NAME } from '@/components/PhotoSlots';
import { dayTime, kg, rupees } from '@/lib/format';

function Evidence({ tripNo, onClose, onDone }) {
  const [d, setD] = useState(null);
  const [text, setText] = useState('');
  const [run, busy, error] = useAction();
  useEffect(() => { api(`/api/portal/trip/${encodeURIComponent(tripNo)}`).then((r) => setD(r.trip)).catch(() => {}); }, [tripNo]);
  const t = d;
  return (
    <Modal title={`Trip ${tripNo}`} onClose={onClose} wide>
      {!t ? <p className="empty">Loading…</p> : (
        <div className="col">
          <div className="row"><Plate value={t.plate} /><span className="small">{t.fromName} → {t.toName} · {t.materialName} · driver {t.driverName}</span></div>
          <table className="t">
            <thead><tr><th /><th className="right">At loading</th><th className="right">At unloading</th></tr></thead>
            <tbody>
              <tr><td>Gross</td><td className="right num">{kg(t.weights?.grossKg)}</td><td className="right num">{kg(t.unload?.grossKg)}</td></tr>
              <tr><td>Tare</td><td className="right num">{kg(t.weights?.tareKg)}</td><td className="right num">{kg(t.unload?.tareKg)}</td></tr>
              <tr><td><b>Net</b></td><td className="right num"><b>{kg(t.weights?.netKg)}</b></td><td className="right num"><b>{kg(t.unload?.netKg)}</b></td></tr>
              <tr><td>Slip number</td><td className="right num">{t.weights?.slipNo || '-'}</td><td className="right num">{t.unload?.slipNo || '-'}</td></tr>
            </tbody>
          </table>
          {t.unload ? <p style={{ fontWeight: 700, color: t.unload.withinTolerance ? 'var(--green)' : 'var(--red)' }}>Short by {kg(t.unload.shortKg)} ({t.unload.shortPct}%) · allowed {t.tolerancePct}%</p> : null}
          {t.seal ? <p className="small">Seal fitted at loading: <b className="num">{t.seal.fitted}</b> · seen at unloading: <b className="num">{t.seal.seen || 'not checked'}</b>{t.seal.ok === false ? <b style={{ color: 'var(--red)' }}> · does not match</b> : ''}</p> : null}
          {t.inspection ? <p className="small"><b>Inspection by {t.inspection.byName}: {t.inspection.verdict}</b> — {t.inspection.remarks}</p> : null}
          {t.photos?.length ? <div className="thumbs big">{t.photos.map((p) => <a key={p.id} href={`/api/photos/${p.id}`} target="_blank" rel="noreferrer"><img src={`/api/photos/${p.id}`} alt={SLOT_NAME[p.slot]} /><small>{SLOT_NAME[p.slot]} · {p.stage === 'LOAD' ? 'loading' : 'unloading'}</small></a>)}</div> : null}
          {t.dispute ? (
            <div className={`banner ${t.dispute.status === 'OPEN' ? 'amber' : 'blue'}`}>You contested this on {dayTime(t.dispute.at)}: {t.dispute.text}<br /><b>{t.dispute.status === 'OPEN' ? 'Waiting for a decision.' : `${t.dispute.status === 'ACCEPTED' ? 'Accepted' : 'Rejected'} by ${t.dispute.decidedBy}: ${t.dispute.reply}`}</b></div>
          ) : t.unload?.withinTolerance === false ? (
            <>
              <Field label="Contest this shortage" hint="Say why the shortage is not your driver's fault, and what proves it (your own slip number, a photo, a document). At least 20 characters."><textarea value={text} onChange={(e) => setText(e.target.value)} data-testid="dispute-text" /></Field>
              <ErrorText>{error}</ErrorText>
              <button className="btn amber" disabled={busy || text.trim().length < 20} onClick={() => run(async () => { await api('/api/portal/dispute', { method: 'POST', body: { tripNo, text } }); onDone(); })}>Send to the company</button>
            </>
          ) : null}
          <div className="row"><Link className="btn ghost sm" href={`/trips/${tripNo}/pod`}>Proof of delivery</Link>{t.recovery?.status ? <Link className="btn ghost sm" href={`/trips/${tripNo}/debit`}>Debit note</Link> : null}</div>
        </div>
      )}
    </Modal>
  );
}

export default function Portal() {
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(null);
  const load = () => api('/api/portal').then((x) => { setD(x); setError(''); }).catch((e) => setError(e.message));
  useEffect(() => {
    load();
    const t = setInterval(load, 30000);
    return () => clearInterval(t);
  }, []);
  if (error) return <main className="page"><p className="err">{error}</p></main>;
  if (!d) return <main className="page"><p className="empty">Loading…</p></main>;
  const t = d.totals;
  return (
    <main className="page">
      <PageHead title="Your trucks," accent="trip by trip" note="Last 60 days. Shortage beyond the allowed limit is charged at the material rate. You can contest any charge with your evidence." />
      <div className="grid g4">
        <Stat icon={<Truck size={18} />} label="On the road now" value={d.active.length} foot={<><b>{t.trips}</b> trips completed</>} />
        <Stat icon={<Weight size={18} />} label="Tonnes carried" value={t.loadedT.toLocaleString('en-IN')} unit="t" foot="completed trips" />
        <Stat kind={t.shortPct > 0.5 ? 'red' : 'green'} icon={<Scale size={18} />} label="Shortage" value={t.shortKg.toLocaleString('en-IN')} unit="kg" foot={<><b>{t.shortPct}%</b> of what was loaded</>} />
        <Stat kind={t.score == null ? '' : t.score >= 80 ? 'green' : 'red'} icon={<Medal size={18} />} label="Your score" value={t.score ?? '—'} unit={t.score == null ? '' : '/100'} foot={<><b>{t.clean}</b> clean trips · {rupees(t.recovery)} to be recovered</>} />
      </div>
      <h3 style={{ margin: '22px 0 10px' }}>On the road</h3>
      {!d.active.length ? <p className="muted small">None of your trucks is on a trip right now.</p> : null}
      <div className="grid g2">
        {d.active.map((x) => (
          <div className="card col" key={x._id} style={{ gap: 10 }}>
            <div className="row"><Plate value={x.plate} /><StatusChip status={x.status} /><span className="grow" /><span className="small muted num">{x.tripNo}</span></div>
            <p className="small">{x.fromName} → <b>{x.toName}</b> · {x.materialName} · <span className="num">{kg(x.weights?.netKg)}</span></p>
            <div className="bar"><i style={{ width: `${x.progressPct || 0}%` }} /></div>
            <p className="small muted">{x.driverName} · <a className="num" href={`tel:${x.driverPhone}`}>{x.driverPhone}</a>{x.etaAt ? ` · expected ${dayTime(x.etaAt)}` : ''}</p>
          </div>
        ))}
      </div>
      <h3 style={{ margin: '22px 0 10px' }}>Completed</h3>
      <div className="card scroll-x" style={{ padding: 0 }}>
        <table className="t">
          <thead><tr><th>Trip</th><th>Truck</th><th>Route</th><th className="right">Loaded</th><th className="right">Received</th><th className="right">Short</th><th>Result</th><th className="right">Recovery</th><th>Done</th><th /></tr></thead>
          <tbody>
            {d.done.map((x) => (
              <tr key={x.tripNo}>
                <td className="num">{x.tripNo}</td><td><Plate value={x.plate} /></td><td className="small">{x.fromName} → {x.toName}</td>
                <td className="right num">{kg(x.netKg)}</td><td className="right num">{kg(x.receivedKg)}</td><td className="right num">{kg(x.shortKg)} ({x.shortPct}%)</td>
                <td>{x.within ? <Chip kind="green">Within limit</Chip> : <Chip kind="red">Over limit</Chip>} {x.flagged ? <Chip kind="amber">Flagged</Chip> : null} {x.dispute ? <Chip kind={x.dispute === 'OPEN' ? 'amber' : x.dispute === 'ACCEPTED' ? 'green' : ''}>{x.dispute === 'OPEN' ? 'Contested' : x.dispute === 'ACCEPTED' ? 'Your case accepted' : 'Contest rejected'}</Chip> : null}</td>
                <td className="right num" style={{ color: x.recovery ? 'var(--red)' : undefined, fontWeight: 700 }}>{x.recovery ? rupees(x.recovery) : x.recoveryStatus === 'WAIVED' ? 'waived' : '—'}</td><td className="small nowrap">{dayTime(x.completedAt)}</td>
                <td className="nowrap"><button className="btn ghost sm" onClick={() => setOpen(x.tripNo)}>{!x.within && !x.dispute ? 'Evidence / contest' : 'Evidence'}</button></td>
              </tr>
            ))}
          </tbody>
        </table>
        {!d.done.length ? <p className="empty">No completed trips in the last 60 days.</p> : null}
      </div>
      {open ? <Evidence tripNo={open} onClose={() => setOpen(null)} onDone={() => { setOpen(null); load(); }} /> : null}
    </main>
  );
}
