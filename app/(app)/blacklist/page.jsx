'use client';
// The blacklist: trucks, drivers and transporters the loading gate refuses. Why, since when, until when and
// by whom; one-time passes from the office; the full history; and who is worth a look.
import { useEffect, useState } from 'react';
import { Ban, ShieldOff, TicketCheck, History, Truck, UserRound, Building2, Lightbulb } from 'lucide-react';
import { api } from '@/components/api';
import { Plate, Chip, Field, Modal, ErrorText, Seg, useAction } from '@/components/ui';
import { BlacklistForm } from '@/components/Blacklist';
import { toast } from '@/components/Toaster';
import { dayTime } from '@/lib/format';

const day = (v) => (v ? new Date(v).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const ACTION = { ADD: ['Put on the list', 'red'], REMOVE: ['Taken off', 'green'], EXPIRED: ['Ban ended', 'green'], ALLOW_ONCE: ['Allowed once', 'amber'], USED_ONCE: ['Loaded with a pass', 'amber'], BLOCKED: ['Stopped at the gate', 'red'] };
const KINDS = { VEHICLE: 'Truck', DRIVER: 'Driver', TRANSPORTER: 'Transporter' };

function Decide({ what, onClose, onSaved }) {
  const [reason, setReason] = useState('');
  const [hours, setHours] = useState('3');
  const [run, busy, error] = useAction();
  const once = what.mode === 'once';
  return (
    <Modal title={once ? `Let ${what.label} load once` : `Take ${what.label} off the blacklist`} onClose={onClose}>
      <div className="col">
        <p className="muted">{once ? 'The gate will let it through one time in the next few hours. The ban stays; the pass and its reason are written to the history.' : 'The gate will load it again. The reason is written to the history.'}</p>
        {once ? <Field label="For the next"><Seg value={hours} onChange={setHours} options={[['1', '1 hour'], ['3', '3 hours'], ['8', '8 hours'], ['24', '24 hours']]} /></Field> : null}
        <Field label="Reason"><textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={once ? 'Urgent dispatch, cleared by the MD on the phone' : 'Recovery paid in full; transporter gave a written undertaking'} data-testid="bl-why" /></Field>
        <ErrorText>{error}</ErrorText>
        <button className={`btn ${once ? 'amber' : 'green'}`} disabled={busy || reason.trim().length < 5} onClick={() => run(async () => {
          await api(once ? '/api/blacklist/allow-once' : '/api/blacklist/remove', { method: 'POST', body: { kind: what.kind, key: what.key, reason, hours: +hours } });
          toast(once ? 'Pass given. It is in the history.' : 'Taken off the blacklist.');
          onSaved();
        })} data-testid="bl-decide">{once ? 'Give the one-time pass' : 'Take off the list'}</button>
      </div>
    </Modal>
  );
}

function Row({ kind, x, d, onDecide }) {
  const key = kind === 'VEHICLE' ? x.plate : kind === 'DRIVER' ? x.phone : String(x._id);
  const label = kind === 'VEHICLE' ? x.plate : x.name;
  return (
    <div className="card tight bl-row" data-testid="bl-row">
      <div className="row" style={{ alignItems: 'flex-start', gap: 14 }}>
        <span className="bl-ico">{kind === 'VEHICLE' ? <Truck size={18} /> : kind === 'DRIVER' ? <UserRound size={18} /> : <Building2 size={18} />}</span>
        <div className="grow col" style={{ gap: 4 }}>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            {kind === 'VEHICLE' ? <Plate value={x.plate} /> : <b>{x.name}</b>}
            {kind === 'DRIVER' ? <span className="num muted">{x.phone}</span> : null}
            {x.transporter ? <span className="muted small">{x.transporter}</span> : null}
            <Chip kind="red">{x.until ? `Until ${day(x.until)}` : 'For good'}</Chip>
            {x.allowOnceUntil ? <Chip kind="amber">May load once till {dayTime(x.allowOnceUntil)}</Chip> : null}
          </div>
          <p style={{ margin: 0 }}>{x.reason}</p>
          <p className="muted small" style={{ margin: 0 }}>
            Since {day(x.since)}{x.by ? ` · by ${x.by}` : ''}{x.tripNo ? ` · trip ${x.tripNo}` : ''}
            {x.stats?.trips ? ` · ${x.stats.trips} trips, ${x.stats.flagged || 0} flagged` : ''}
          </p>
        </div>
        {d.canDecide ? (
          <div className="col" style={{ gap: 6 }}>
            {d.canPass && !x.allowOnceUntil ? <button className="btn ghost sm" onClick={() => onDecide({ mode: 'once', kind, key, label })}><TicketCheck size={15} />Allow once</button> : null}
            <button className="btn ghost sm" onClick={() => onDecide({ mode: 'remove', kind, key, label })} data-testid="bl-remove"><ShieldOff size={15} />Take off</button>
          </div>
        ) : null}
      </div>
    </div>
  );
}

export default function Blacklist() {
  const [d, setD] = useState(null);
  const [tab, setTab] = useState('VEHICLE');
  const [form, setForm] = useState(null);
  const [decide, setDecide] = useState(null);
  const [error, setError] = useState('');
  const load = () => api('/api/blacklist').then(setD).catch((e) => setError(e.message));
  useEffect(() => { load(); }, []);
  if (!d) return <main className="page"><p className="muted">{error || 'Loading…'}</p></main>;
  const list = tab === 'VEHICLE' ? d.vehicles : tab === 'DRIVER' ? d.drivers : tab === 'TRANSPORTER' ? d.transporters : [];
  return (
    <main className="page">
      <div className="page-head">
        <div>
          <h1>Blacklist</h1>
          <p className="page-sub">Trucks, drivers and transporters on this list are stopped at the loading gate. {d.vehicles.length} trucks · {d.drivers.length} drivers · {d.transporters.length} transporters</p>
        </div>
        {d.canDecide ? (
          <div className="row">
            <button className="btn amber" onClick={() => setForm({ kind: 'VEHICLE' })} data-testid="bl-add-truck"><Ban size={17} />Blacklist a truck</button>
            <button className="btn ghost" onClick={() => setForm({ kind: 'DRIVER' })}>Blacklist a driver</button>
            <button className="btn ghost" onClick={() => setForm({ kind: 'TRANSPORTER' })}>Blacklist a transporter</button>
          </div>
        ) : null}
      </div>

      {d.suggest.length && d.canDecide ? (
        <div className="card">
          <h2 className="row" style={{ gap: 8 }}><Lightbulb size={18} />Worth a look</h2>
          <p className="muted small">Short beyond the limit far more often than the rest of your fleet in the last 90 days, or a case proved theft, and not on the list yet.</p>
          <div className="grid g3" style={{ marginTop: 10 }}>
            {d.suggest.map((s) => (
              <div key={`${s.kind}${s.key}`} className="card tight col" style={{ gap: 6 }}>
                <div className="row" style={{ gap: 8 }}>{s.kind === 'VEHICLE' ? <Plate value={s.key} /> : <b>{s.name}</b>}<span className="grow" /><Chip kind="amber">{KINDS[s.kind]}</Chip></div>
                <span className="small">{s.caseNo ? `Case ${s.caseNo} proved theft. ` : ''}{s.trips ? `${s.short} of ${s.trips} trips short, ${s.flagged} flagged, ${Math.round(s.shortKg).toLocaleString('en-IN')} kg lost` : ''}</span>
                <button className="btn ghost sm" style={{ alignSelf: 'flex-start' }} onClick={() => setForm({ kind: s.kind, preset: s.kind === 'VEHICLE' ? { plate: s.key, reason: s.caseNo ? `Case ${s.caseNo} proved theft` : `${s.short} of ${s.trips} trips short in 90 days` } : { phone: s.key, name: s.name, reason: `${s.short} of ${s.trips} trips short in 90 days` } })}><Ban size={15} />Blacklist</button>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      <div className="tabs" role="tablist">
        {[['VEHICLE', `Trucks (${d.vehicles.length})`], ['DRIVER', `Drivers (${d.drivers.length})`], ['TRANSPORTER', `Transporters (${d.transporters.length})`], ['LOG', 'History']].map(([k, l]) => (
          <button key={k} role="tab" className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>
        ))}
      </div>

      {tab !== 'LOG' ? (
        <div className="col" style={{ gap: 10 }}>
          {list.length ? list.map((x) => <Row key={x._id} kind={tab} x={x} d={d} onDecide={setDecide} />) : <div className="card"><p className="muted">Nobody on this list.</p></div>}
        </div>
      ) : (
        <div className="card">
          <h2 className="row" style={{ gap: 8 }}><History size={18} />Every change, newest first</h2>
          <table className="t">
            <thead><tr><th>When</th><th>What</th><th>Who</th><th>Reason</th><th>By</th></tr></thead>
            <tbody>
              {d.log.map((l) => (
                <tr key={l._id}>
                  <td className="nowrap small">{dayTime(l.at)}</td>
                  <td><Chip kind={ACTION[l.action]?.[1]}>{ACTION[l.action]?.[0] || l.action}</Chip>{l.until ? <span className="muted small"> until {day(l.until)}</span> : null}</td>
                  <td>{l.kind === 'VEHICLE' ? <Plate value={l.label} /> : <span>{KINDS[l.kind]}: <b>{l.label}</b></span>}</td>
                  <td className="small">{l.reason}{l.tripNo ? <span className="muted"> · trip {l.tripNo}</span> : null}</td>
                  <td className="small nowrap">{l.byName}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!d.log.length ? <p className="muted">Nothing yet.</p> : null}
        </div>
      )}
      {form ? <BlacklistForm kind={form.kind} preset={form.preset || {}} onClose={() => setForm(null)} onSaved={() => { setForm(null); load(); }} /> : null}
      {decide ? <Decide what={decide} onClose={() => setDecide(null)} onSaved={() => { setDecide(null); load(); }} /> : null}
    </main>
  );
}
