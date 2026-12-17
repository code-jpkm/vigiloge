'use client';
// Everything that waits for a second person: trips with a critical flag, corrections, contested
// shortages, new-phone requests and anonymous tips.
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { api, useMe } from '@/components/api';
import { Plate, Chip, Field, Modal, ErrorText, PageHead, useAction } from '@/components/ui';
import { dayTime, kg, rupees } from '@/lib/format';

function Decide({ title, hint, min = 10, yes, no, onYes, onNo, onClose }) {
  const [text, setText] = useState('');
  const [run, busy, error] = useAction();
  return (
    <Modal title={title} onClose={onClose}>
      <div className="col">
        {hint ? <p className="small muted">{hint}</p> : null}
        <Field label="Your remarks"><textarea value={text} onChange={(e) => setText(e.target.value)} data-testid="decide-text" /></Field>
        <ErrorText>{error}</ErrorText>
        <div className="row">
          <button className="btn green grow" disabled={busy || text.trim().length < min} onClick={() => run(() => onYes(text))} data-testid="decide-yes">{yes}</button>
          {no ? <button className="btn red grow" disabled={busy || text.trim().length < 5} onClick={() => run(() => onNo(text))}>{no}</button> : null}
        </div>
      </div>
    </Modal>
  );
}

export default function Approvals() {
  const me = useMe();
  const role = me.user.role;
  const office = ['OWNER', 'ADMIN', 'MANAGER'].includes(role);
  const [d, setD] = useState(null);
  const [tips, setTips] = useState(null);
  const [act, setAct] = useState(null);
  const [error, setError] = useState('');
  const load = () => api('/api/approvals').then((x) => { setD(x); setError(''); }).catch((e) => setError(e.message));
  useEffect(() => {
    load();
    const t = setInterval(load, 15000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => { if (['OWNER', 'ADMIN'].includes(role)) api('/api/tips').then((r) => setTips(r.items)).catch(() => {}); }, [role, d?.tips]);
  const done = async () => { setAct(null); await load(); };
  if (!d) return <main className="page"><ErrorText>{error}</ErrorText><p className="empty">Loading…</p></main>;
  const count = d.trips.length + d.corrections.length + d.disputes.length + d.phones.length + d.tips;
  return (
    <main className="page" style={{ maxWidth: 1080 }}>
      <PageHead title="Waiting for a" accent="second person" tag={count ? `${count} waiting` : 'Nothing waiting'} tagKind={count ? 'red' : 'green'} note="No one closes a critical trip, changes an entry or releases money alone." />
      <ErrorText>{error}</ErrorText>

      <h3 style={{ margin: '6px 0 10px' }}>Trucks at unloading that need a second check ({d.trips.length})</h3>
      {!d.trips.length ? <p className="muted small">None.</p> : null}
      <div className="col">
        {d.trips.map((t) => (
          <div className="card col flag" key={t._id} style={{ gap: 10 }}>
            <div className="row"><Plate value={t.plate} large /><span className="num muted small">{t.tripNo}</span><span className="grow" /><Chip kind="CRITICAL">{t.reason}</Chip></div>
            <p className="small">{t.fromName} → <b>{t.toName}</b> · driver {t.driverName} · received by {t.receivedBy}</p>
            <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>{t.flags.map((f, i) => <li key={i}>{f}</li>)}</ul>
            {t.inspection ? <p className="small"><b>Inspection by {t.inspection.byName}: {t.inspection.verdict}</b> — {t.inspection.remarks}</p> : <p className="small" style={{ color: 'var(--orange)', fontWeight: 700 }}>Inspection not written yet.</p>}
            {t.unload ? <p className="small">Short by <b className="num">{kg(t.unload.shortKg)}</b> ({t.unload.shortPct}%) · {t.unload.within ? 'within the limit' : 'OUTSIDE the limit'}</p> : <p className="small" style={{ color: 'var(--orange)', fontWeight: 700 }}>Weights not entered yet.</p>}
            <div className="row">
              <button className="btn amber" disabled={!t.inspection || !t.unload} onClick={() => setAct({ kind: 'trip', t })} data-testid="approve-trip">I have checked this truck myself — approve</button>
              <Link className="btn ghost" href={`/trips/${t._id}`}>Trip sheet</Link>
            </div>
          </div>
        ))}
      </div>

      {(office || role === 'AUDITOR') ? (
        <>
          <h3 style={{ margin: '24px 0 10px' }}>Corrections asked for ({d.corrections.length})</h3>
          {!d.corrections.length ? <p className="muted small">None.</p> : null}
          <div className="col">
            {d.corrections.map((c) => (
              <div className="card col" key={c._id} style={{ gap: 8 }}>
                <div className="row"><Plate value={c.plate} /><span className="num muted small">{c.tripNo}</span><span className="grow" /><span className="small muted">{c.askedByName} · {dayTime(c.askedAt)}</span></div>
                <table className="t"><thead><tr><th>Item</th><th>Entered</th><th>Should be</th></tr></thead>
                  <tbody>{Object.entries(c.changes).map(([k, x]) => <tr key={k}><td>{x.label}</td><td className="num">{String(x.from)}</td><td className="num"><b>{String(x.to)}</b></td></tr>)}</tbody></table>
                <p className="small"><b>Reason:</b> {c.reason}</p>
                {office ? <div className="row"><button className="btn" onClick={() => setAct({ kind: 'correction', c })} data-testid="decide-correction">Decide</button><Link className="btn ghost" href={`/trips/${c.tripId}`}>Trip sheet</Link></div> : null}
              </div>
            ))}
          </div>
        </>
      ) : null}

      {office ? (
        <>
          <h3 style={{ margin: '24px 0 10px' }}>Shortages contested by transporters ({d.disputes.length})</h3>
          {!d.disputes.length ? <p className="muted small">None.</p> : null}
          <div className="col">
            {d.disputes.map((t) => (
              <div className="card col" key={t._id} style={{ gap: 8 }}>
                <div className="row"><Plate value={t.plate} /><span className="num muted small">{t.tripNo}</span><b>{t.transporterName}</b><span className="grow" /><span className="small muted">{dayTime(t.dispute.at)}</span></div>
                <p className="small">Short by <b className="num">{kg(t.unload?.shortKg)}</b> ({t.unload?.shortPct}%, allowed {t.tolerancePct}%){t.recovery?.amount ? <> · recovery {rupees(t.recovery.amount)}</> : null}</p>
                <p className="small"><b>{t.dispute.byName} says:</b> {t.dispute.text}</p>
                <div className="row"><button className="btn" onClick={() => setAct({ kind: 'dispute', t })}>Decide</button><Link className="btn ghost" href={`/trips/${t._id}`}>Trip sheet and evidence</Link></div>
              </div>
            ))}
          </div>
        </>
      ) : null}

      {['OWNER', 'ADMIN'].includes(role) ? (
        <>
          <h3 style={{ margin: '24px 0 10px' }}>People asking to use a new phone ({d.phones.length})</h3>
          {!d.phones.length ? <p className="muted small">None.</p> : null}
          <div className="col gap-s">
            {d.phones.map((u) => (
              <div className="card tight row" key={u._id}>
                <span className="grow"><b>{u.name}</b> <span className="muted small num">{u.username} · {u.role} · asked {dayTime(u.at)}</span><br /><span className="small muted">{u.label}</span></span>
                <button className="btn sm green" onClick={async () => { await api(`/api/admin/users/${u._id}/phone`, { method: 'POST', body: { action: 'approve' } }); load(); }}>Allow this phone</button>
                <button className="btn sm ghost" onClick={async () => { await api(`/api/admin/users/${u._id}/phone`, { method: 'POST', body: { action: 'refuse' } }); load(); }}>Refuse</button>
              </div>
            ))}
          </div>

          <h3 style={{ margin: '24px 0 10px' }}>Anonymous tips ({(tips || []).filter((x) => x.status === 'NEW').length} new)</h3>
          <p className="small muted" style={{ marginBottom: 10 }}>Anyone can send one without signing in, at <b className="num">/tip</b> on this site. Put that address on a notice at each gate. Nothing about the sender is stored.</p>
          <div className="col gap-s">
            {(tips || []).slice(0, 30).map((x) => (
              <div className={`card tight col gap-s ${x.status === 'NEW' ? 'warn' : ''}`} key={x._id}>
                <div className="row"><Chip kind={x.status === 'NEW' ? 'amber' : ''}>{x.status}</Chip>{x.plate ? <span className="num small">{x.plate}</span> : null}{x.place ? <span className="small muted">{x.place}</span> : null}<span className="grow" /><span className="small muted">{dayTime(x.at)}</span></div>
                <p className="small">{x.text}</p>
                {x.contact ? <p className="small muted">Contact given: {x.contact}</p> : null}
                <div className="row">
                  {x.tripId ? <Link className="btn ghost sm" href={`/trips/${x.tripId}`}>Trip {x.tripNo}</Link> : null}
                  {x.status === 'NEW' ? <button className="btn sm" onClick={async () => { await api(`/api/tips/${x._id}`, { method: 'POST', body: { status: 'SEEN' } }); load(); }}>Mark as read</button> : null}
                  {x.status !== 'CLOSED' ? <button className="btn ghost sm" onClick={async () => { await api(`/api/tips/${x._id}`, { method: 'POST', body: { status: 'CLOSED' } }); load(); }}>Close</button> : null}
                </div>
              </div>
            ))}
            {tips && !tips.length ? <p className="muted small">No tips yet.</p> : null}
          </div>
        </>
      ) : null}

      {act?.kind === 'trip' ? <Decide title={`Second check: ${act.t.tripNo}`} hint="Write what you checked yourself at the truck. Your name goes on the trip beside the receiver's." yes="Approve" onClose={() => setAct(null)} onYes={async (remarks) => { await api(`/api/trips/${act.t._id}/approve`, { method: 'POST', body: { remarks } }); await done(); }} /> : null}
      {act?.kind === 'correction' ? <Decide title={`Correction: ${act.c.tripNo}`} hint="Approving changes the trip and keeps both versions. Refusing leaves the trip as it is." min={0} yes="Approve the change" no="Refuse" onClose={() => setAct(null)} onYes={async (note) => { await api(`/api/corrections/${act.c._id}/decide`, { method: 'POST', body: { ok: true, note } }); await done(); }} onNo={async (note) => { await api(`/api/corrections/${act.c._id}/decide`, { method: 'POST', body: { ok: false, note } }); await done(); }} /> : null}
      {act?.kind === 'dispute' ? <Decide title={`Contested shortage: ${act.t.tripNo}`} hint="Accepting waives the recovery. Your reply is shown to the transporter." yes="Accept their case" no="Reject" onClose={() => setAct(null)} onYes={async (reply) => { await api(`/api/trips/${act.t._id}/dispute`, { method: 'POST', body: { accept: true, reply } }); await done(); }} onNo={async (reply) => { await api(`/api/trips/${act.t._id}/dispute`, { method: 'POST', body: { accept: false, reply } }); await done(); }} /> : null}
    </main>
  );
}
