'use client';
// Trackers: add each GPS unit, print its QR label, see battery and last signal, and check its connection.
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { api, useMe } from '@/components/api';
import TrackerBoard from '@/components/TrackerBoard';
import { Kanban, List, RotateCcw, Trash2 } from 'lucide-react';
import { Chip, Field, Modal, ErrorText, useAction, useTicker } from '@/components/ui';
import { ago, dayTime, CUSTODY } from '@/lib/format';
import { confirmAsk, toast } from '@/components/Toaster';

const STATUS = { FREE: ['Ready', 'green'], ON_TRIP: ['On a trip', 'blue'], RETURNING: ['Coming back', 'amber'], CHARGING: ['Charging', ''], FAULTY: ['Faulty', 'red'], LOST: ['Lost', 'red'] };

// The SMS that set up a tracker, each with a Copy button.
function Sms({ text, why }) {
  return (
    <div className="row" style={{ gap: 10, alignItems: 'center', marginTop: 6, flexWrap: 'wrap' }}>
      <b className="num" style={{ padding: '4px 10px', borderRadius: 8, background: 'rgba(255,255,255,0.08)' }}>{text}</b>
      <button type="button" className="btn sm ghost" onClick={() => navigator.clipboard?.writeText(text).catch(() => {})}>Copy</button>
      <span className="small muted">{why}</span>
    </div>
  );
}

// How to point a tracker at this server: 365GPS models (G50M-L, A50) step by step, and the other families.
function ConnectHelp({ g, onClose }) {
  const [kind, setKind] = useState('topin');
  const host = g?.host || 'your-server';
  const port = g?.publicPort || g?.port || 5023;
  // A name only this computer or office network knows cannot be reached by a tracker on a mobile network.
  const local = /^(localhost|127\.|0\.0\.0\.0|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[?::1)/.test(host) || !host.includes('.') || /\.local$/.test(host);
  return (
    <Modal title="Connecting a GPS tracker" onClose={onClose} wide>
      <div className="col">
        <div className="row" style={{ gap: 8 }}>
          <button type="button" className={`btn sm ${kind === 'topin' ? 'amber' : 'ghost'}`} onClick={() => setKind('topin')}>365GPS trackers (G50M-L, A50)</button>
          <button type="button" className={`btn sm ${kind === 'other' ? 'amber' : 'ghost'}`} onClick={() => setKind('other')}>Other trackers</button>
        </div>
        {local ? (
          <div className="banner amber">This server's address is <b className="num">{host}</b>, which only this computer or office network knows. A tracker on a mobile network needs an address on the internet: run Vigilode on a server with port {port} open, or for a quick test use a tunnel (README, "Reaching your server from the road"). Then use that address in the SMS below.</div>
        ) : null}
        {kind === 'topin' ? (
          <ol style={{ margin: 0, paddingLeft: 20, lineHeight: 1.6 }}>
            <li>Use a <b>nano SIM with data and SMS</b>. Airtel or Vi work best (they still have 2G where 4G is weak); Jio works on 4G only. Try the SIM in a phone first, and switch its SIM PIN off.</li>
            <li>With the tracker off, put the SIM in. Plug in the magnetic charging cable: the tracker switches on. Charge it fully the first time.</li>
            <li>
              Take it outdoors. From your phone, send these SMS to the tracker's SIM number, one at a time. It answers each one by SMS.
              <Sms text={`SERVER,${local ? 'your-public-address' : host},${port}#`} why="send its data to this Vigilode" />
              <Sms text="TIMER,30,300#" why="a position every 30 seconds while moving" />
              <Sms text="HBT,5#" why="a sign of life every 5 minutes while parked" />
              <Sms text="INFO#" why="its state: network, GPS and the server it now uses" />
            </li>
            <li>Within a few minutes it shows on this page under “New trackers heard”. Press <b>Add it</b>. (<span className="num">IMEI#</span> makes it text you its IMEI.)</li>
            <li>Nothing after 5 minutes? Give it the SIM's APN, then restart it: <span className="num">APN,airtelgprs.com#</span> (Airtel), <span className="num">APN,jionet#</span> (Jio) or <span className="num">APN,www#</span> (Vi), then <span className="num">RESET#</span>. On this page, <b>Check</b> on a tracker lists every packet it sent.</li>
            <li>Mount it magnet side on steel, with only plastic, glass or open air above it: behind a plastic bumper, or under the dashboard. GPS cannot see through steel, so not under the load body.</li>
          </ol>
        ) : (
          <>
            <ol style={{ margin: 0, paddingLeft: 20, lineHeight: 1.6 }}>
              <li>Put an activated SIM with a data pack in the tracker and charge it fully.</li>
              <li>Ask the vendor for the SMS that sets the <b>server address and port</b>, and the one that sets the <b>APN</b> of your SIM. For many trackers they look like <span className="num">SERVER,1,{host},{port},0#</span> and <span className="num">APN,jionet#</span>, but the exact words differ by model.</li>
              <li>Send those SMS to the tracker's SIM number, with the tracker switched on outdoors.</li>
              <li>Within a minute or two it appears on this page under “New trackers heard”. Press <b>Add it</b>.</li>
              <li>Ask the vendor to set reporting to <b>every 10 to 30 seconds while moving</b>, and to switch on the <b>removal / tamper alarm</b> if the model has one.</li>
              <li>Print its QR label and stick it on.</li>
            </ol>
            <div className="banner blue">Vigilode reads four tracker languages by itself: GT06 (Concox family), Topin (365GPS: G50M-L, A50), JT/T 808 and H02. If a tracker speaks something else, its raw data still shows under “unreadable data” on this page. Send that to your developer, or forward positions from a Traccar server to <span className="num">/api/ingest/traccar</span>.</div>
            <div className="banner amber">To test without a tracker: install the free “Traccar Client” app on a phone, set its server address to <span className="num">https://{host}/api/ingest/osmand?key=YOUR_INGEST_KEY</span>, add the phone's device ID here as a tracker, and drive around.</div>
          </>
        )}
      </div>
    </Modal>
  );
}

const HANDOVER = [['ISSUED', 'Issued to a site (ready to use)'], ['SENT_BACK', 'Sent back to the loading point'], ['BACK_IN_STOCK', 'Back in stock and charged'], ['CHARGING', 'Put on charge'], ['REPAIR', 'Sent for repair'], ['LOST', 'Reported lost']];

// Who has held this tracker, and every hand-over on its way out and back.
function Custody({ device, sites, canEdit, onClose, onChanged }) {
  const [d, setD] = useState(device);
  const [f, setF] = useState({ action: 'SENT_BACK', siteId: '', note: '' });
  const [run, busy, error] = useAction();
  const log = (d.custody || []).slice().reverse();
  const onTrip = d.status === 'ON_TRIP';
  return (
    <Modal title={`Custody log: ${d.code}`} onClose={onClose} wide>
      <div className="col">
        {d.lastCheckin?.at ? <div className="card tight"><p className="small"><b>Last taken off a truck:</b> {dayTime(d.lastCheckin.at)} by {d.lastCheckin.byName} · {d.lastCheckin.state === 'OK' ? 'in good order' : d.lastCheckin.state.toLowerCase()}{d.lastCheckin.battery != null ? ` · battery ${d.lastCheckin.battery}%` : ''}{d.lastCheckin.note ? ` · ${d.lastCheckin.note}` : ''}</p></div> : null}
        {canEdit && !onTrip ? (
          <div className="card col">
            <h3>Record a hand-over</h3>
            <div className="grid g2">
              <Field label="What happened"><select value={f.action} onChange={(e) => setF({ ...f, action: e.target.value })}>{HANDOVER.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
              <Field label="At which site"><select value={f.siteId} onChange={(e) => setF({ ...f, siteId: e.target.value })}><option value="">Not at a site</option>{sites.map((x) => <option key={x._id} value={x._id}>{x.name}</option>)}</select></Field>
            </div>
            <Field label="Note: who carried it, which vehicle, courier number"><input type="text" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
            <ErrorText>{error}</ErrorText>
            <button className="btn" style={{ alignSelf: 'flex-start' }} disabled={busy} onClick={() => run(async () => { const r = await api(`/api/admin/devices/${d._id}/custody`, { method: 'POST', body: f }); setD(r.item); setF({ ...f, note: '' }); onChanged(); })}>Save the hand-over</button>
          </div>
        ) : onTrip ? <p className="small muted">This tracker is on a trip. Its hand-overs are recorded by the trip itself.</p> : null}
        <div className="scroll-x">
          <table className="t">
            <thead><tr><th>When</th><th>What</th><th>By</th><th>Where</th><th>Trip</th><th>Note</th></tr></thead>
            <tbody>{log.map((c, i) => <tr key={i}><td className="num nowrap small">{dayTime(c.at)}</td><td><b>{CUSTODY[c.action] || c.action}</b></td><td className="small">{c.byName}</td><td className="small">{c.place}</td><td className="num small">{c.tripNo}</td><td className="small">{c.note}</td></tr>)}</tbody>
          </table>
        </div>
        {!log.length ? <p className="empty">Nothing recorded yet for this tracker.</p> : null}
      </div>
    </Modal>
  );
}

function Packets({ device, unknownKey, onClose }) {
  const [data, setData] = useState(null);
  useEffect(() => {
    const load = () => api(device ? `/api/admin/devices/${device._id}/packets` : `/api/admin/packets?key=${unknownKey || ''}`).then(setData).catch(() => {});
    load();
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, [device, unknownKey]);
  const rows = data ? [...(data.live || []), ...(data.saved || [])] : [];
  const seen = new Set();
  const list = rows.filter((r) => { const k = `${r.at}${r.hex}`; if (seen.has(k)) return false; seen.add(k); return true; }).sort((a, b) => +new Date(b.at) - +new Date(a.at)).slice(0, 80);
  return (
    <Modal title={device ? `Connection check: ${device.code}` : unknownKey ? `Packets from ${unknownKey}` : 'Unreadable data on the tracker port'} onClose={onClose} wide>
      <p className="small muted" style={{ marginBottom: 10 }}>Newest first, refreshed every few seconds. Send this list to your developer or the tracker vendor if a tracker connects but shows no position.</p>
      <div className="scroll-x">
        <table className="t">
          <thead><tr><th>Time</th><th>Way</th><th>Protocol</th><th>What</th><th>Raw bytes</th></tr></thead>
          <tbody>
            {list.map((r, i) => (
              <tr key={i}>
                <td className="num nowrap small">{dayTime(r.at)}:{String(new Date(r.at).getSeconds()).padStart(2, '0')}</td>
                <td><Chip kind={r.dir === 'IN' ? 'blue' : ''}>{r.dir === 'IN' ? 'from tracker' : 'our reply'}</Chip></td>
                <td className="small">{r.protocol}</td>
                <td className="small">{r.note}</td>
                <td className="num small" style={{ wordBreak: 'break-all', minWidth: 260 }}>{r.hex}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {data && !list.length ? <p className="empty">Nothing received yet. Switch the tracker on outdoors and wait a minute.</p> : null}
    </Modal>
  );
}

export default function Trackers() {
  const me = useMe();
  const canEdit = ['OWNER', 'ADMIN'].includes(me.user.role);
  const [data, setData] = useState(null);
  const [form, setForm] = useState(null);
  const [labels, setLabels] = useState(null);
  const [packets, setPackets] = useState(null);
  const [custody, setCustody] = useState(null);
  const [sites, setSites] = useState([]);
  const [help, setHelp] = useState(false);
  const [view, setView] = useState('board');
  useEffect(() => { try { if (window.localStorage.getItem('vgl_trk') === 'list') setView('list'); } catch { /* ignore */ } }, []);
  const pick = (v) => { setView(v); try { window.localStorage.setItem('vgl_trk', v); } catch { /* ignore */ } };
  const [run, busy, error, setError] = useAction();
  useTicker(10000);
  useEffect(() => { api('/api/admin/sites').then((r) => setSites(r.items)).catch(() => {}); }, []);

  const load = () => api('/api/admin/devices').then(setData).catch((e) => setError(e.message));
  useEffect(() => {
    load();
    const t = setInterval(load, 10000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const save = () => run(async () => { const r = await api('/api/admin/devices', { method: 'POST', body: form }); setForm(null); toast(r.back ? `${r.item.code} is back, with its history` : `${r.item.code} added`); await load(); });
  const setStatus = (d, status) => run(async () => { await api(`/api/admin/devices/${d._id}`, { method: 'PUT', body: { status } }); await load(); });
  const toggleCapture = (d) => run(async () => { await api(`/api/admin/devices/${d._id}`, { method: 'PUT', body: { capture: !d.capture } }); await load(); });
  const toggleRelay = (d) => run(async () => {
    if (!d.relay && !(await confirmAsk(`Mark ${d.code} as wired to the truck's engine relay? Only do this for a tracker that is really wired to the relay, on a truck whose owner has agreed in writing. Cutting the engine still needs two people and the switch under Rules → Security.`, 'Yes, it is wired'))) return;
    await api(`/api/admin/devices/${d._id}`, { method: 'PUT', body: { relay: !d.relay } });
    await load();
  });
  // Delete a tracker from the list, and add it back with one tap (same code, history kept).
  const remove = (d) => run(async () => {
    if (!(await confirmAsk(`Delete ${d.code}? It goes off the trackers list and is no longer followed. Its old trips and history are kept. To add it again, tap "Add back" under Deleted trackers, or add its IMEI again: it comes back as ${d.code}.`, 'Delete tracker', true))) return;
    await api(`/api/admin/devices/${d._id}`, { method: 'DELETE', body: {} });
    toast(`${d.code} deleted`);
    await load();
  });
  const addBack = (r) => run(async () => {
    const x = await api(`/api/admin/devices/${r._id}/back`, { method: 'POST', body: {} });
    toast(`${x.item.code} is back on the list`);
    await load();
  });
  const print = async (ids) => {
    const r = await api(`/api/admin/devices/labels${ids ? `?ids=${ids.join(',')}` : ''}`);
    setLabels(r.items);
  };

  if (labels) {
    return (
      <main className="page">
        <div className="page-head no-print">
          <h1>QR <em>labels</em></h1>
          <div className="row"><button className="btn" onClick={() => window.print()}>Print</button><button className="btn ghost" onClick={() => setLabels(null)}>Back</button></div>
        </div>
        <p className="muted small no-print" style={{ marginBottom: 12 }}>Print on sticker paper, cut along the dashed lines, and stick one on each tracker. Cover it with clear tape so coal dust and rain do not wear it off.</p>
        <div className="labels">
          {labels.map((l) => (
            <div className="label" key={l.code}>
              <div dangerouslySetInnerHTML={{ __html: l.svg }} />
              <b>{l.code}</b>
              <small>{l.imei}</small>
            </div>
          ))}
        </div>
      </main>
    );
  }

  const g = data?.gateway;
  return (
    <main className="page">
      <div className="page-head">
        <h1>GPS <em>trackers</em></h1>
        <div className="row">
          <button className="btn ghost" onClick={() => setHelp(true)}>How to connect a tracker</button>
          <button className="btn ghost" onClick={() => print()}>Print all QR labels</button>
          {canEdit ? <button className="btn amber" onClick={() => setForm({ imei: '', simNumber: '', model: 'G50M-L', notes: '', simulated: false })}>+ Add tracker</button> : null}
        </div>
      </div>
      <ErrorText>{error}</ErrorText>

      {g ? (
        <div className={`card tight ${g.listening ? 'ok' : 'flag'}`} style={{ marginBottom: 12 }}>
          {g.listening ? (
            <p>Tracker gateway is listening. Point every tracker at <b className="num">{g.host}</b> port <b className="num">{g.publicPort || g.port}</b> (TCP). {g.connections} connected now{g.lastPacketAt ? ` · last data ${ago(g.lastPacketAt)}` : ' · no data received yet'}.</p>
          ) : <p><b>The tracker gateway is not running.</b> {g.error || 'Check TRACKER_PORT on the server.'}</p>}
        </div>
      ) : null}

      {data?.unknown?.length ? (
        <div className="card warn" style={{ marginBottom: 12 }}>
          <h3>New trackers heard, not added yet</h3>
          {data.unknown.map((u) => (
            <div key={u.key} className="row" style={{ marginTop: 8 }}>
              <b className="num">{u.key}</b>
              {u.was ? <Chip kind="amber">deleted {u.was.code}</Chip> : null}
              <span className="small muted">{u.protocol} · {u.count} messages · last {ago(u.lastAt)}{u.lastPos ? ' · has GPS position' : ' · no GPS position yet'}</span>
              <span className="grow" />
              <button className="btn ghost sm" onClick={() => setPackets({ unknownKey: u.key })}>See packets</button>
              {canEdit && u.was ? <button className="btn sm" disabled={busy} onClick={() => addBack(u.was)}><RotateCcw size={13} /> Add back as {u.was.code}</button> : null}
              {canEdit && !u.was ? <button className="btn sm" onClick={() => setForm({ imei: u.key.length === 15 ? u.key : '', altId: u.key.length === 15 ? '' : u.key, simNumber: '', model: u.protocol === 'topin' ? 'G50M-L' : 'A50L', notes: '', simulated: false })}>Add it</button> : null}
            </div>
          ))}
        </div>
      ) : null}

      <div className="row" style={{ marginBottom: 12 }}>
        <div className="seg">{[['board', 'Board', Kanban], ['list', 'List', List]].map(([k, l, I]) => <button key={k} type="button" className={view === k ? 'on' : ''} onClick={() => pick(k)} data-testid={`trk-${k}`}><I size={15} />{l}</button>)}</div>
        <span className="small muted">{(data?.items || []).length} trackers</span>
      </div>
      {view === 'board' ? <TrackerBoard items={data?.items || []} sites={sites} can={['OWNER', 'ADMIN', 'MANAGER'].includes(me.user.role)} onChanged={load} onDelete={canEdit ? remove : null} /> : (
      <div className="card scroll-x" style={{ padding: 0 }}>
        <table className="t">
          <thead><tr><th>Code</th><th>IMEI</th><th>Status</th><th>Battery</th><th>Last signal</th><th>Protocol</th><th>On truck</th><th>Held at</th><th /></tr></thead>
          <tbody>
            {(data?.items || []).map((d) => {
              const [label, color] = STATUS[d.status] || [d.status, ''];
              const stale = d.lastSeenAt && Date.now() - +new Date(d.lastSeenAt) > 15 * 60000;
              return (
                <tr key={d._id}>
                  <td className="num"><Link href={`/admin/trackers/${d._id}`}><b>{d.code}</b></Link>{d.simulated ? <> <Chip>practice</Chip></> : null}{d.shadow ? <> <Chip kind="ink">hidden</Chip></> : null}</td>
                  <td className="num small">{d.imei}{d.altId ? <><br />ID {d.altId}</> : null}</td>
                  <td><Chip kind={color}>{label}</Chip></td>
                  <td className="num" style={{ color: d.battery != null && d.battery <= 20 ? 'var(--red)' : undefined }}>{d.battery != null ? `${d.battery}%` : '—'}{d.charging ? ' ⚡' : ''}</td>
                  <td className="small" style={{ color: stale && d.status === 'ON_TRIP' ? 'var(--red)' : undefined }}>{d.lastSeenAt ? ago(d.lastSeenAt) : 'never'}{d.lastPos?.lat != null ? '' : ' · no GPS yet'}</td>
                  <td className="small">{d.protocol || '—'}{d.tzOffsetMin ? ` · clock +${d.tzOffsetMin} min` : ''}</td>
                  <td className="small num">{d.trip ? `${d.trip.plate} · ${d.trip.tripNo}` : ''}</td>
                  <td className="small">{sites.find((x) => x._id === d.siteId)?.name || ''}{d.statusAt && d.status === 'RETURNING' ? <span className="muted"> · {ago(d.statusAt)}</span> : null}</td>
                  <td className="nowrap right">
                    <Link className="btn sm" href={`/admin/trackers/${d._id}`}>Map &amp; history</Link>{' '}
                    <button className="btn ghost sm" onClick={() => setCustody(d)}>Custody</button>{' '}
                    <button className="btn ghost sm" onClick={() => setPackets({ device: d })}>Check</button>{' '}
                    <button className="btn ghost sm" onClick={() => print([d._id])}>QR</button>{' '}
                    {canEdit && d.status === 'RETURNING' ? <button className="btn sm" disabled={busy} onClick={() => setStatus(d, 'FREE')}>Back &amp; charged</button> : null}
                    {canEdit && d.status === 'FREE' ? <button className="btn ghost sm" disabled={busy} onClick={() => setStatus(d, 'FAULTY')}>Mark faulty</button> : null}
                    {canEdit && ['FAULTY', 'LOST', 'CHARGING'].includes(d.status) ? <button className="btn ghost sm" disabled={busy} onClick={() => setStatus(d, 'FREE')}>Mark ready</button> : null}{' '}
                    {canEdit ? <button className="btn ghost sm" disabled={busy} onClick={() => toggleCapture(d)} title="Keep every raw packet from this tracker for diagnosis">{d.capture ? 'Stop recording' : 'Record packets'}</button> : null}{' '}
                    {canEdit ? <button className="btn ghost sm" disabled={busy} onClick={() => toggleRelay(d)} title="Wired to the engine relay, so the control room can cut the engine (two people must agree)">{d.relay ? 'Engine relay: wired' : 'Wired to engine?'}</button> : null}{' '}
                    {canEdit && d.status !== 'ON_TRIP' ? <button className="btn ghost sm tdel-btn" disabled={busy} onClick={() => remove(d)} data-testid={`ldel-${d.code}`}><Trash2 size={13} /> Delete</button> : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {data && !data.items.length ? <p className="empty">No trackers yet. Add the first one with its 15-digit IMEI.</p> : null}
      </div>
      )}
      {data?.removed?.length ? (
        <div className="card" style={{ marginTop: 12 }} data-testid="deleted-trackers">
          <h3>Deleted trackers</h3>
          <p className="small muted">Add one back with one tap. It keeps its code, SIM number and history.</p>
          {data.removed.map((r) => (
            <div key={r._id} className="row" style={{ marginTop: 8 }}>
              <b className="num">{r.code}</b>
              <span className="small muted"><span className="num">{r.imei || `ID ${r.altId}`}</span>{r.model ? ` · ${r.model}` : ''}{r.simNumber ? <> · SIM <span className="num">{r.simNumber}</span></> : null}{r.removedAt ? ` · deleted ${ago(r.removedAt)}` : ''}</span>
              <span className="grow" />
              <Link className="btn ghost sm" href={`/admin/trackers/${r._id}`}>History</Link>
              {canEdit ? <button className="btn sm" disabled={busy} onClick={() => addBack(r)} data-testid={`back-${r.code}`}><RotateCcw size={13} /> Add back</button> : null}
            </div>
          ))}
        </div>
      ) : null}
      <p className="row" style={{ marginTop: 10 }}><button className="btn ghost sm" onClick={() => setPackets({})}>See unreadable data received on the tracker port</button></p>

      {form ? (
        <Modal title="Add a tracker" onClose={() => setForm(null)}>
          <div className="col">
            {!form.simulated ? <Field label="IMEI (15 digits, printed on the tracker and its box)"><input type="text" className="num" inputMode="numeric" maxLength={15} value={form.imei} onChange={(e) => setForm({ ...form, imei: e.target.value.replace(/\D/g, '') })} /></Field> : null}
            {!form.simulated ? <Field label="Tracker ID, only if it is not the IMEI" hint="Some trackers, and phones running Traccar Client, identify themselves with a different number. Leave empty otherwise."><input type="text" className="num" inputMode="numeric" value={form.altId || ''} onChange={(e) => setForm({ ...form, altId: e.target.value.replace(/\D/g, '') })} /></Field> : null}
            <Field label="SIM number in the tracker"><input type="text" className="num" value={form.simNumber} onChange={(e) => setForm({ ...form, simNumber: e.target.value })} /></Field>
            <Field label="Model"><input type="text" value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} /></Field>
            <Field label="Notes"><input type="text" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>
            <label className="check"><input type="checkbox" checked={form.simulated} onChange={(e) => setForm({ ...form, simulated: e.target.checked })} /> Practice tracker (no hardware; used by Practice mode)</label>
            <ErrorText>{error}</ErrorText>
            <button className="btn big" disabled={busy || (!form.simulated && form.imei.length !== 15 && !((form.altId || '').length >= 4 && !form.imei))} onClick={save}>Add tracker</button>
            <p className="small muted">The tracker gets the next free code (VG-0001, VG-0002 …) and its own QR label. A deleted tracker comes back with its old code.</p>
          </div>
        </Modal>
      ) : null}
      {packets ? <Packets {...packets} onClose={() => setPackets(null)} /> : null}
      {custody ? <Custody device={custody} sites={sites} canEdit={['OWNER', 'ADMIN', 'MANAGER'].includes(me.user.role)} onClose={() => setCustody(null)} onChanged={load} /> : null}
      {help ? <ConnectHelp g={g} onClose={() => setHelp(false)} /> : null}
    </main>
  );
}
