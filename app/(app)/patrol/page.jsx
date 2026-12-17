'use client';
// Patrol: the control room sends you to a truck that stopped. Go, look, photograph, report.
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Navigation, Phone, ScanLine } from 'lucide-react';
import PhotoInput from '@/components/PhotoInput';
import { api, getLocation, useMe } from '@/components/api';
import { Plate, Chip, Field, Seg, ErrorText, PageHead, useAction } from '@/components/ui';
import { dayTime } from '@/lib/format';

const FOUND = [['OK', 'Truck found, nothing wrong', 'green'], ['SUSPICIOUS', 'Something suspicious', 'amber'], ['THEFT_SEEN', 'Material being taken', 'red'], ['NOT_FOUND', 'Truck not there', 'red']];

function Report({ task, onDone }) {
  const [found, setFound] = useState('');
  const [remarks, setRemarks] = useState('');
  const [photoIds, setPhotoIds] = useState([]);
  const [run, busy, error] = useAction();
  const send = () => run(async () => {
    const loc = await getLocation(6000);
    await api(`/api/patrol/${task._id}/report`, { method: 'POST', body: { found, remarks, photoIds, loc }, queue: 'Patrol report' });
    onDone();
  });
  return (
    <div className="col" style={{ gap: 12 }}>
      <Field label="What did you find?"><Seg value={found} onChange={setFound} options={FOUND} /></Field>
      <Field label="What you saw" hint="Who was there, what they were doing, the state of the tarpaulin and the load."><textarea value={remarks} onChange={(e) => setRemarks(e.target.value)} /></Field>
      <Field label="Photos (with the truck and its number plate in the picture)"><PhotoInput value={photoIds} onChange={setPhotoIds} kind="OTHER" label="Take a photo" /></Field>
      <p className="small muted">Your phone's location is sent with the report, to prove you were at the truck.</p>
      <ErrorText>{error}</ErrorText>
      <button className="btn amber big" disabled={busy || !found || remarks.trim().length < 3} onClick={send}>Send report to the control room</button>
    </div>
  );
}

export default function Patrol() {
  const me = useMe();
  const mine = me.user.role === 'PATROL';
  const [items, setItems] = useState(null);
  const [open, setOpen] = useState(null);
  const [error, setError] = useState('');
  const [duty, setDuty] = useState(false);
  const [lastPing, setLastPing] = useState(null);
  // On duty, the phone tells the control room where it is every minute, so the nearest patrol can be sent.
  useEffect(() => {
    if (!mine) return undefined;
    try { setDuty(window.localStorage.getItem('vgl_duty') === '1'); } catch { /* ignore */ }
    return undefined;
  }, [mine]);
  useEffect(() => {
    if (!duty) return undefined;
    const ping = async () => { const loc = await getLocation(10000); if (loc) { await api('/api/patrol/ping', { method: 'POST', body: { loc } }).catch(() => {}); setLastPing(new Date()); } };
    ping();
    const t = setInterval(ping, 60000);
    return () => clearInterval(t);
  }, [duty]);
  const toggleDuty = () => setDuty((v) => { try { window.localStorage.setItem('vgl_duty', v ? '0' : '1'); } catch { /* ignore */ } return !v; });
  const load = () => api('/api/patrol/tasks').then((r) => { setItems(r.items); setError(''); }).catch((e) => setError(e.message));
  useEffect(() => {
    load();
    const t = setInterval(load, 15000);
    return () => clearInterval(t);
  }, []);
  const todo = (items || []).filter((x) => x.patrol?.status !== 'DONE');
  const done = (items || []).filter((x) => x.patrol?.status === 'DONE');
  return (
    <main className="page narrow">
      <PageHead title={mine ? 'Your patrol' : 'Patrol'} accent="tasks" tag={todo.length ? `${todo.length} waiting` : 'Nothing waiting'} tagKind={todo.length ? 'red' : 'green'} />
      {mine ? (
        <div className={`card tight row ${duty ? 'ok' : ''}`} style={{ marginBottom: 12 }}>
          <span className="grow small">{duty ? <><b>On duty.</b> The control room sees where you are{lastPing ? ` (sent at ${lastPing.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false })})` : ''}. Keep this screen open.</> : <><b>Off duty.</b> Switch on when your shift starts, so the nearest patrol can be sent to a stopped truck.</>}</span>
          <button className={`btn sm ${duty ? 'ghost' : 'amber'}`} onClick={toggleDuty} data-testid="duty">{duty ? 'Go off duty' : 'Start duty'}</button>
          <Link className="btn ghost sm" href="/checkpoint"><ScanLine size={15} />Checkpoint scan</Link>
        </div>
      ) : null}
      <ErrorText>{error}</ErrorText>
      {!items ? <p className="empty">Loading…</p> : null}
      {items && !todo.length ? <p className="muted">No truck needs a visit right now. Keep this screen open: new tasks appear here by themselves.</p> : null}
      <div className="col">
        {todo.map((x) => {
          const where = x.lastPos?.lat != null && ['RUNNING', 'ARRIVED'].includes(x.tripStatus) ? x.lastPos : { lat: x.lat, lon: x.lon };
          return (
            <div className="card flag col" key={x._id} style={{ gap: 10 }}>
              <div className="row"><Plate value={x.plate} large /><span className="grow" /><Chip kind={x.severity}>{x.severity}</Chip></div>
              <p style={{ fontWeight: 750 }}>{x.title}</p>
              <p className="small muted">{x.text}</p>
              <p className="small">Sent by {x.patrol.by} at {dayTime(x.patrol.assignedAt)}{!mine ? ` to ${x.patrol.name}` : ''} · {x.materialName} for {x.toName}</p>
              <div className="row">
                {where.lat != null ? <a className="btn grow" href={`https://www.google.com/maps/dir/?api=1&destination=${where.lat},${where.lon}`} target="_blank" rel="noreferrer"><Navigation size={17} />Take me there</a> : null}
                {x.driverPhone ? <a className="btn ghost" href={`tel:${x.driverPhone}`}><Phone size={16} />{x.driverName}</a> : null}
              </div>
              {mine ? (open === x._id ? <Report task={x} onDone={() => { setOpen(null); load(); }} /> : <button className="btn amber big" onClick={() => setOpen(x._id)}>I am at the truck — report</button>) : null}
            </div>
          );
        })}
      </div>
      {done.length ? <h3 style={{ margin: '22px 0 10px' }}>Reported</h3> : null}
      <div className="col gap-s">
        {done.map((x) => (
          <div className="card tight" key={x._id}>
            <div className="row"><Plate value={x.plate} /><Chip kind={x.patrol.found === 'OK' ? 'green' : 'red'}>{(FOUND.find((f) => f[0] === x.patrol.found) || [])[1]}</Chip><span className="grow" /><span className="small muted">{x.patrol.name} · {dayTime(x.patrol.reportedAt)}{x.patrol.responseMin != null ? ` · reached in ${x.patrol.responseMin} min` : ''}{x.patrol.distM != null ? ` · ${x.patrol.distM < 1000 ? `${x.patrol.distM} m` : `${(x.patrol.distM / 1000).toFixed(1)} km`} from the truck's position` : ''}</span></div>
            <p className="small" style={{ marginTop: 6 }}>{x.patrol.remarks}</p>
            {x.patrol.photoIds?.length ? <div className="thumbs" style={{ marginTop: 8 }}>{x.patrol.photoIds.map((p) => <a key={p} href={`/api/photos/${p}`} target="_blank" rel="noreferrer"><img src={`/api/photos/${p}`} alt="Patrol photo" /></a>)}</div> : null}
          </div>
        ))}
      </div>
    </main>
  );
}
