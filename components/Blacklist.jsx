'use client';
// Putting a truck, a driver or a transporter on the blacklist, from the blacklist screen or straight from a
// trip, a case or the truck's record. The loading gate then refuses it.
import { useEffect, useState } from 'react';
import { Ban } from 'lucide-react';
import { api, useMe } from '@/components/api';
import { Field, Modal, ErrorText, Seg, useAction } from '@/components/ui';
import { toast } from '@/components/Toaster';

const WHO = { VEHICLE: 'truck', DRIVER: 'driver', TRANSPORTER: 'transporter' };
const DURATION = [['0', 'For good'], ['30', '1 month'], ['90', '3 months'], ['180', '6 months'], ['date', 'Until a date']];

export function BlacklistForm({ kind: firstKind = 'VEHICLE', preset = {}, onClose, onSaved, fixed = false }) {
  const [kind, setKind] = useState(firstKind);
  const [f, setF] = useState({ plate: preset.plate || '', name: preset.name || '', phone: preset.phone || '', transporterId: preset.transporterId || '', reason: preset.reason || '', tripNo: preset.tripNo || '', length: '0', until: '' });
  const [transporters, setTransporters] = useState([]);
  const [run, busy, error] = useAction();
  useEffect(() => { api('/api/admin/transporters').then((r) => setTransporters(r.items || [])).catch(() => {}); }, []);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const save = () => run(async () => {
    const body = { kind, reason: f.reason, tripNo: f.tripNo, plate: f.plate, name: f.name, phone: f.phone, transporterId: f.transporterId };
    if (f.length === 'date') body.until = f.until;
    else if (f.length !== '0') body.days = +f.length;
    await api('/api/blacklist', { method: 'POST', body });
    toast(`On the blacklist. The loading gate will refuse this ${WHO[kind]}.`);
    onSaved?.();
  });
  return (
    <Modal title={`Blacklist a ${WHO[kind]}`} onClose={onClose}>
      <div className="col">
        {!fixed ? <Seg value={kind} onChange={setKind} options={[['VEHICLE', 'Truck'], ['DRIVER', 'Driver'], ['TRANSPORTER', 'Transporter']]} /> : null}
        {kind === 'VEHICLE' ? <Field label="Vehicle number" hint="It need not have come before: it will be stopped the first time it does."><input type="text" className="num" value={f.plate} onChange={set('plate')} placeholder="WB 39 A 1120" data-testid="bl-plate" /></Field> : null}
        {kind === 'DRIVER' ? (
          <div className="grid g2">
            <Field label="Driver's mobile number"><input type="tel" className="num" value={f.phone} onChange={set('phone')} placeholder="98xxxxxxxx" data-testid="bl-phone" /></Field>
            <Field label="Driver's name" hint="Needed if he is new"><input type="text" value={f.name} onChange={set('name')} /></Field>
          </div>
        ) : null}
        {kind === 'TRANSPORTER' ? (
          <Field label="Transporter" hint="None of its trucks will be loaded while it is on the list.">
            <select value={f.transporterId} onChange={set('transporterId')} data-testid="bl-transporter"><option value="">Choose</option>{transporters.map((t) => <option key={t._id} value={t._id}>{t.name}</option>)}</select>
          </Field>
        ) : null}
        {kind !== 'TRANSPORTER' ? (
          <Field label="Transporter (optional)"><select value={f.transporterId} onChange={set('transporterId')}><option value="">Not known</option>{transporters.map((t) => <option key={t._id} value={t._id}>{t.name}</option>)}</select></Field>
        ) : null}
        <Field label="Reason" hint="What happened. Everyone who opens the list sees it, and the gate shows it."><textarea rows={3} value={f.reason} onChange={set('reason')} placeholder="Came in 640 kg short twice in March; case CASE-0012 proved theft" data-testid="bl-reason" /></Field>
        <Field label="How long"><Seg value={f.length} onChange={(length) => setF({ ...f, length })} options={DURATION} /></Field>
        {f.length === 'date' ? <Field label="Until"><input type="date" value={f.until} onChange={set('until')} /></Field> : null}
        <Field label="Trip number (optional)" hint="The trip that led to this"><input type="text" className="num" value={f.tripNo} onChange={set('tripNo')} /></Field>
        <ErrorText>{error}</ErrorText>
        <button className="btn red big" disabled={busy || f.reason.trim().length < 5} onClick={save} data-testid="bl-save"><Ban size={18} />Put on the blacklist</button>
      </div>
    </Modal>
  );
}

/** A "Blacklist this truck" button for the trip page, a case or a record. Only people who may decide see it. */
export function BlacklistButton({ kind, preset, label, small = true }) {
  const me = useMe();
  const [open, setOpen] = useState(false);
  if (!['OWNER', 'ADMIN', 'MANAGER'].includes(me?.user?.role)) return null;
  return (
    <>
      <button type="button" className={`btn ghost ${small ? 'sm' : ''}`} onClick={() => setOpen(true)} data-testid={`bl-${kind.toLowerCase()}`}><Ban size={15} />{label || `Blacklist this ${WHO[kind]}`}</button>
      {open ? <BlacklistForm kind={kind} preset={preset} fixed onClose={() => setOpen(false)} onSaved={() => setOpen(false)} /> : null}
    </>
  );
}
