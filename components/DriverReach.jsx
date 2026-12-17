'use client';
// Reaching the driver without any message service: the link opens WhatsApp or the SMS app on your own phone,
// with the message already written. Also the masked call through the company number, when Twilio is set up.
import { useState } from 'react';
import { Camera, FileText, MapPin, MessageCircle, MessageSquare, PhoneCall } from 'lucide-react';
import { api, useMe } from './api';
import { toast } from './Toaster';

function Links({ links }) {
  if (!links) return null;
  return (
    <div className="row gap-s" style={{ marginTop: 6 }}>
      <a className="btn sm green" href={links.whatsapp} target="_blank" rel="noreferrer"><MessageCircle size={14} />WhatsApp</a>
      <a className="btn sm ghost" href={links.sms}><MessageSquare size={14} />SMS</a>
      <button type="button" className="btn sm ghost" onClick={() => navigator.clipboard?.writeText(links.link).then(() => toast('Link copied.')).catch(() => toast(links.link))}>Copy link</button>
    </div>
  );
}

export default function DriverReach({ tripId, alertId, active = true, compact = false }) {
  const me = useMe();
  const [open, setOpen] = useState(null);
  const [links, setLinks] = useState({});
  const [busy, setBusy] = useState('');
  const make = async (kind) => {
    setBusy(kind);
    try {
      const url = kind === 'pass' ? `/api/trips/${tripId}/pass-link` : kind === 'snap' ? `/api/trips/${tripId}/snap-link` : `/api/trips/${tripId}/drive-link`;
      const r = await api(url, { method: 'POST', body: {} });
      setLinks((x) => ({ ...x, [kind]: r }));
      setOpen(kind);
    } catch (e) { toast(e.message, 'error'); } finally { setBusy(''); }
  };
  const bridge = async () => {
    setBusy('call');
    try { const r = await api(`/api/alerts/${alertId}/bridge`, { method: 'POST', body: {} }); toast(r.note); } catch (e) { toast(e.message, 'error'); } finally { setBusy(''); }
  };
  return (
    <div className={`reach${compact ? ' compact' : ''}`}>
      <div className="row gap-s">
        {alertId && me?.config?.twilio ? <button type="button" className="btn sm" disabled={!!busy} onClick={bridge} data-testid="masked-call"><PhoneCall size={14} />Call through the company number</button> : null}
        {active && ['OWNER', 'ADMIN', 'MANAGER', 'CONTROL', 'SUPERVISOR'].includes(me?.user?.role) ? <button type="button" className={`btn sm ${open === 'snap' ? '' : 'ghost'}`} disabled={!!busy} onClick={() => make('snap')} data-testid="snap-link"><Camera size={14} />Ask for a live photo</button> : null}
        <button type="button" className={`btn sm ${open === 'pass' ? '' : 'ghost'}`} disabled={!!busy} onClick={() => make('pass')} data-testid="pass-link"><FileText size={14} />Send the trip pass</button>
        {active ? <button type="button" className={`btn sm ${open === 'drive' ? '' : 'ghost'}`} disabled={!!busy} onClick={() => make('drive')}><MapPin size={14} />Phone position link</button> : null}
      </div>
      {open ? <Links links={links[open]} /> : null}
      {open === 'snap' ? <p className="small muted">The driver opens the link and his camera takes a photo of the load, with where his phone is. It arrives on the trip page.</p> : null}
      {open === 'drive' ? <p className="small muted">For drivers with a smartphone: while the page is open, his phone's position is compared with the tracker's.</p> : null}
    </div>
  );
}
