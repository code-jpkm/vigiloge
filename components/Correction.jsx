'use client';
// "Ask for a correction": nothing on a trip changes after it is submitted unless a second person approves.
import { useState } from 'react';
import { api } from './api';
import { Modal, Field, ErrorText, useAction } from './ui';

const LOAD = [['driverName', 'Driver name', 'text'], ['driverPhone', 'Driver mobile', 'tel'], ['tareKg', 'Empty weight at loading (kg)', 'number'], ['grossKg', 'Loaded weight at loading (kg)', 'number'], ['slipNo', 'Loading slip number', 'text'], ['sealNo', 'Seal number', 'text'], ['challanNo', 'Challan number', 'text'], ['transitPassNo', 'Transit pass number', 'text'], ['ewayNo', 'E-way bill number', 'text']];
const UNLOAD = [['unloadGrossKg', 'Loaded weight at unloading (kg)', 'number'], ['unloadTareKg', 'Empty weight at unloading (kg)', 'number']];

export default function Correction({ trip, side = 'BOTH', onClose, onDone }) {
  const [f, setF] = useState({});
  const [reason, setReason] = useState('');
  const [sent, setSent] = useState(false);
  const [run, busy, error] = useAction();
  const fields = [...(side !== 'UNLOAD' ? LOAD : []), ...(side !== 'LOAD' && trip.unload?.at ? UNLOAD : [])];
  const any = Object.values(f).some((v) => String(v).trim() !== '');
  const send = () => run(async () => {
    await api(`/api/trips/${trip._id}/correction`, { method: 'POST', body: { reason, changes: f } });
    setSent(true);
    onDone?.();
  });
  return (
    <Modal title={`Ask for a correction · ${trip.tripNo}`} onClose={onClose}>
      {sent ? (
        <div className="col"><div className="banner green">Sent. A manager or admin will approve or refuse it. Until then the trip stays as it is, and both versions are kept.</div><button className="btn" onClick={onClose}>Done</button></div>
      ) : (
        <div className="col">
          <p className="small muted">Fill in only what is wrong, with the right value. You cannot change the trip yourself.</p>
          <div className="grid g2">
            {fields.map(([k, label, type]) => <Field key={k} label={label}><input type={type} className={type === 'text' ? '' : 'num'} value={f[k] ?? ''} onChange={(e) => setF({ ...f, [k]: e.target.value })} data-testid={`fix-${k}`} /></Field>)}
          </div>
          <Field label="Why is the correction needed?" hint="At least 10 characters."><textarea value={reason} onChange={(e) => setReason(e.target.value)} data-testid="fix-reason" /></Field>
          <ErrorText>{error}</ErrorText>
          <button className="btn amber big" disabled={busy || !any || reason.trim().length < 10} onClick={send} data-testid="fix-send">Send for approval</button>
        </div>
      )}
    </Modal>
  );
}
