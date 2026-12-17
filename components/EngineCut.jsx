'use client';
// Engine cut-off on the trip page, and the requests waiting for a second person in the control room.
// Shown only when the owner has switched it on and the truck's tracker is wired to the engine relay.
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Power, PowerOff, ShieldCheck } from 'lucide-react';
import { api } from '@/components/api';
import { Chip, Field, Modal, ErrorText, useAction } from '@/components/ui';
import { toast } from '@/components/Toaster';
import { dayTime, ago } from '@/lib/format';

function Ask({ title, note, button, danger, min = 10, onClose, onSend }) {
  const [reason, setReason] = useState('');
  const [run, busy, error] = useAction();
  return (
    <Modal title={title} onClose={onClose}>
      <div className="col">
        {note ? <div className={`banner ${danger ? 'red' : 'blue'}`}>{note}</div> : null}
        <Field label="Reason" hint="Kept in the audit log with your name."><textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="engine-reason" /></Field>
        <ErrorText>{error}</ErrorText>
        <button className={`btn big ${danger ? 'red' : ''}`} disabled={busy || reason.trim().length < min} onClick={() => run(async () => { await onSend(reason); onClose(); })} data-testid="engine-send">{button}</button>
      </div>
    </Modal>
  );
}

export function EngineCutPanel({ tripId }) {
  const [d, setD] = useState(null);
  const [modal, setModal] = useState(null);
  const [run, busy] = useAction();
  const load = () => api(`/api/trips/${tripId}/engine`).then(setD).catch(() => setD(null));
  useEffect(() => { load(); const t = setInterval(load, 15000); return () => clearInterval(t); }, [tripId]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!d || !d.enabled || !d.relay) return null;
  const p = d.pending;
  const mine = p && String(p.requestedBy) === d.me;
  const send = async (path, body, msg) => { await api(path, { method: 'POST', body }); toast(msg); await load(); };
  return (
    <div className="card engine-card" data-testid="engine-panel">
      <div className="row" style={{ gap: 10 }}>
        <span className={`engine-ico ${d.engineOff ? 'off' : ''}`}>{d.engineOff ? <PowerOff size={18} /> : <Power size={18} />}</span>
        <div className="grow">
          <b>{d.engineOff ? 'Engine cut' : 'Engine cut-off available'}</b>
          <div className="small muted">Tracker {d.deviceCode} is wired to the engine relay · {d.online ? 'connected now' : 'not connected now'}{d.speed != null ? ` · ${Math.round(d.speed)} km/h ${d.posAt ? ago(d.posAt) : ''}` : ''}</div>
        </div>
        {d.engineOff && d.canAsk ? <button className="btn sm" disabled={busy} onClick={() => setModal('restore')}><Power size={15} />Give the engine back</button> : null}
        {!d.engineOff && !p && d.canAsk ? <button className="btn red sm" disabled={busy} onClick={() => setModal('cut')} data-testid="engine-cut"><PowerOff size={15} />Cut the engine</button> : null}
      </div>
      {p ? (
        <div className={`banner ${p.status === 'WAITING_STOP' ? 'red' : 'amber'}`} style={{ marginTop: 10 }}>
          <div><b>{p.words}.</b> Asked by {p.requestedByName} {ago(p.requestedAt)}: “{p.reason}”{p.approvedByName ? ` · agreed by ${p.approvedByName}` : ''}{p.note ? ` · ${p.note}` : ''}</div>
          <div className="row" style={{ gap: 6, marginTop: 8 }}>
            {p.status === 'WAITING_APPROVAL' && d.canAgree && !mine ? <button className="btn red sm" disabled={busy} onClick={() => run(() => send(`/api/engine/${p._id}/agree`, {}, 'Agreed. It is sent the moment the truck stops.'))} data-testid="engine-agree"><ShieldCheck size={15} />I agree: cut it</button> : null}
            {mine || d.canAgree ? <button className="btn ghost sm" disabled={busy} onClick={() => setModal('refuse')}>{mine ? 'Cancel' : 'Do not cut'}</button> : null}
            {p.status === 'WAITING_APPROVAL' && mine ? <span className="small">A different manager must agree within 15 minutes.</span> : null}
          </div>
        </div>
      ) : null}
      {d.commands.length ? (
        <div className="small muted" style={{ marginTop: 10 }}>
          {d.commands.slice(0, 4).map((c) => <div key={c._id}>{dayTime(c.requestedAt)} · {c.action === 'CUT' ? 'Cut' : 'Give back'} · {c.words}{c.answer ? ` (“${c.answer}”)` : ''} · {c.requestedByName}{c.approvedByName ? ` + ${c.approvedByName}` : ''}</div>)}
        </div>
      ) : null}
      {modal === 'cut' ? <Ask title="Cut this truck's engine" danger note="A second manager must agree within 15 minutes. The command is sent only when the truck has stopped (under 5 km/h), never while it is moving. Use it to stop a truck being driven away with your load, not to punish a driver." button="Ask for the cut-off" onClose={() => setModal(null)} onSend={(reason) => send(`/api/trips/${tripId}/engine/cut`, { reason }, 'Asked. A second manager must agree.')} /> : null}
      {modal === 'restore' ? <Ask title="Give the engine back" min={3} button="Give the engine back" onClose={() => setModal(null)} onSend={(reason) => send(`/api/trips/${tripId}/engine/restore`, { reason }, 'Sent to the tracker.')} /> : null}
      {modal === 'refuse' ? <Ask title={mine ? 'Cancel the cut-off' : 'Do not cut the engine'} min={3} button={mine ? 'Cancel it' : 'Turn it down'} onClose={() => setModal(null)} onSend={(note) => send(`/api/engine/${p._id}/refuse`, { note }, 'Done.')} /> : null}
    </div>
  );
}

/** Cut-offs waiting for a second person, at the top of the control room. */
export function EngineWaiting() {
  const [d, setD] = useState(null);
  const load = () => api('/api/engine/waiting').then(setD).catch(() => setD(null));
  useEffect(() => { load(); const t = setInterval(load, 20000); return () => clearInterval(t); }, []);
  if (!d?.items?.length) return null;
  return (
    <div className="banner red engine-waiting">
      {d.items.map((c) => (
        <div key={c._id} className="row" style={{ gap: 8 }}>
          <PowerOff size={16} />
          <span className="grow"><b>{c.plate}</b> · {c.words} · asked by {c.requestedByName}: “{c.reason}”</span>
          <Link className="btn sm" href={`/trips/${c.tripId}`}>Open</Link>
        </div>
      ))}
    </div>
  );
}
