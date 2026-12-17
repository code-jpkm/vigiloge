'use client';
// Proof of delivery for the customer, opened from a link without signing in: what was sent, what arrived,
// when, and the checks made at the gate. It can be printed or saved as a PDF.
import { use, useEffect, useState } from 'react';
import { BadgeCheck, Printer, ShieldCheck, TriangleAlert } from 'lucide-react';
import { Plate } from '@/components/ui';
import { dayTime, kg } from '@/lib/format';

const Tick = ({ ok, children }) => (
  <li className={ok == null ? 'muted' : ok ? 'ok' : 'bad'}>{ok == null ? '–' : ok ? <BadgeCheck size={17} /> : <TriangleAlert size={17} />}<span>{children}</span></li>
);

export default function PublicPod({ params }) {
  const { token } = use(params);
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    fetch(`/api/public/pod/${token}`).then(async (r) => { const j = await r.json(); if (r.ok) setD(j); else setError(j.error || 'This link does not work.'); }).catch(() => setError('No connection. Try again.'));
  }, [token]);
  if (error) return <main className="page pod-pub"><div className="paper"><h1>Proof of delivery</h1><p className="err">{error}</p></div></main>;
  if (!d) return <main className="page pod-pub"><p className="empty">Loading…</p></main>;
  return (
    <main className="page pod-pub doc">
      <div className="row no-print" style={{ marginBottom: 12 }}><button className="btn amber" onClick={() => window.print()}><Printer size={16} />Print or save as PDF</button></div>
      <div className="paper">
        <div className="row" style={{ alignItems: 'flex-end', borderBottom: '2px solid #151b3d', paddingBottom: 10, marginBottom: 16 }}>
          <div className="grow"><p className="small muted">{d.companyName || 'Vigilode'}</p><h1 style={{ fontSize: '1.6rem' }}>Proof of delivery</h1></div>
          <p className="small muted" style={{ textAlign: 'right' }}><b className="num">{d.tripNo}</b><br />{dayTime(d.completedAt)}</p>
        </div>
        <div className="row" style={{ marginBottom: 14 }}><Plate value={d.plate} large /><span className="grow" /><span className="pilltag green"><i />Delivered</span></div>
        <dl className="kv" style={{ fontSize: '1.02rem' }}>
          <dt>From → to</dt><dd>{d.fromName} → {d.toName}</dd>
          <dt>Material</dt><dd>{d.materialName}</dd>
          <dt>Left</dt><dd>{dayTime(d.leftAt)}</dd>
          <dt>Arrived</dt><dd>{dayTime(d.arrivedAt)}</dd>
          <dt>Received by</dt><dd>{d.receivedBy || '-'}</dd>
        </dl>
        <div className="grid g3" style={{ margin: '18px 0' }}>
          <div className="card tight"><small className="muted">Sent (net)</small><div className="num" style={{ fontSize: '1.35rem', fontWeight: 800 }}>{kg(d.sentKg)}</div></div>
          <div className="card tight"><small className="muted">Received (net)</small><div className="num" style={{ fontSize: '1.35rem', fontWeight: 800 }}>{kg(d.receivedKg)}</div></div>
          <div className={`card tight ${d.withinTolerance ? 'ok' : 'flag'}`}><small className="muted">Difference</small><div className="num" style={{ fontSize: '1.35rem', fontWeight: 800 }}>{kg(d.shortKg)} ({d.shortPct}%)</div></div>
        </div>
        <h3>Checks made at the gate</h3>
        <ul className="podchecks">
          <Tick ok={d.withinTolerance}>Weight difference {d.withinTolerance ? 'within' : 'outside'} the allowed limit</Tick>
          <Tick ok={d.sealChecked}>Seal {d.sealChecked == null ? 'not used on this trip' : d.sealChecked ? 'arrived unbroken, same number as fitted' : 'did not match'}</Tick>
          <Tick ok={d.markChecked}>Mark painted on the load {d.markChecked == null ? 'not used on this trip' : d.markChecked ? 'arrived whole and matching' : 'did not match'}</Tick>
          <Tick ok={d.inspected || null}>Load inspected before unloading{d.inspected ? '' : ': not needed on this trip'}</Tick>
        </ul>
        <p className="small muted" style={{ marginTop: 22 }}><ShieldCheck size={14} style={{ verticalAlign: -2 }} /> Tracked from gate to gate by Vigilode. This page was opened from a link valid until {dayTime(d.expiresAt)}.</p>
      </div>
    </main>
  );
}
