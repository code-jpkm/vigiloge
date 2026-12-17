'use client';
// The driver called: he has to stop (breakdown, food, police, a jam). The control room allows the stop for so
// many minutes where the truck stands; nothing is raised while it lasts, and standing on after it is flagged.
import { useState } from 'react';
import { Hourglass } from 'lucide-react';
import { api, useMe } from '@/components/api';
import { Field, Modal, ErrorText, Seg, useAction } from '@/components/ui';
import { toast } from '@/components/Toaster';
import { clock } from '@/lib/format';

const REASONS = [['BREAKDOWN', 'Breakdown'], ['FOOD', 'Food or rest'], ['FUEL', 'Fuel'], ['POLICE', 'Police or check-post'], ['JAM', 'Traffic jam'], ['TOILET', 'Toilet'], ['OTHER', 'Other']];
const MINUTES = [['10', '10 min'], ['20', '20 min'], ['30', '30 min'], ['45', '45 min'], ['60', '1 hour'], ['120', '2 hours']];

export const activeAllowance = (t) => (t?.allowances || []).find((x) => +new Date(x.until) > Date.now());

export function AllowStopButton({ trip, onDone, label = 'Allow a stop' }) {
  const me = useMe();
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ reason: 'BREAKDOWN', minutes: '30', note: '' });
  const [run, busy, error] = useAction();
  if (!['OWNER', 'ADMIN', 'MANAGER', 'CONTROL', 'SUPERVISOR'].includes(me?.user?.role) || !['RUNNING', 'ARRIVED'].includes(trip?.status)) return null;
  const now = activeAllowance(trip);
  return (
    <>
      <button type="button" className="btn ghost sm" onClick={(e) => { e.stopPropagation(); setOpen(true); }} data-testid="allow-stop"><Hourglass size={15} />{now ? `Allowed till ${clock(now.until)}` : label}</button>
      {open ? (
        <Modal title={`Allow a stop for ${trip.plate}`} onClose={() => setOpen(false)}>
          <div className="col" onClick={(e) => e.stopPropagation()}>
            <p className="muted">The stop is allowed where the truck stands now. Nothing is raised while it lasts; the open stop alert is closed as explained. If the truck still stands when the time is up, it is flagged.</p>
            <Field label="Why"><Seg value={f.reason} onChange={(reason) => setF({ ...f, reason })} options={REASONS} /></Field>
            <Field label="For how long"><Seg value={f.minutes} onChange={(minutes) => setF({ ...f, minutes })} options={MINUTES} /></Field>
            <Field label="Note (optional)"><input type="text" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} placeholder="Driver says the radiator hose burst; mechanic coming" /></Field>
            <ErrorText>{error}</ErrorText>
            <div className="row">
              <button className="btn amber grow" disabled={busy} onClick={() => run(async () => {
                const r = await api(`/api/trips/${trip._id}/allow-stop`, { method: 'POST', body: { ...f, minutes: +f.minutes } });
                toast(`Stop allowed till ${clock(r.allowance.until)}.${r.closedAlerts ? ' The stop alert is closed as explained.' : ''}`);
                setOpen(false);
                onDone?.();
              })} data-testid="allow-stop-save">Allow the stop</button>
              {now ? <button className="btn ghost" disabled={busy} onClick={() => run(async () => { await api(`/api/trips/${trip._id}/allow-stop/end`, { method: 'POST', body: {} }); toast('The allowed stop is over.'); setOpen(false); onDone?.(); })}>End it now</button> : null}
            </div>
          </div>
        </Modal>
      ) : null}
    </>
  );
}
