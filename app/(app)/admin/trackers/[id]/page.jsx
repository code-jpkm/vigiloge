'use client';
// One tracker on its own page: where it is now, where it went, where it stood, the trips it rode on,
// every hand-over, and the text messages that set it up. Edit its SIM number, or remove it.
import { use, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Battery, BatteryLow, Clock3, Copy, MessageSquare, Navigation, Pencil, Route as RouteIcon, RotateCcw, Satellite, Trash2 } from 'lucide-react';
import MapView from '@/components/MapView';
import { api, useMe } from '@/components/api';
import { Plate, Chip, StatusChip, Modal, Field, ErrorText, Seg, PageHead, Stat, useAction, useTicker } from '@/components/ui';
import { ago, dayTime, clock, duration, kg, CUSTODY } from '@/lib/format';
import { TRUCK_COLOR } from '@/lib/truckIcon';
import { toast, confirmAsk } from '@/components/Toaster';

const STATE = { FREE: ['Ready', 'green'], ON_TRIP: ['On a trip', 'blue'], RETURNING: ['Coming back', 'amber'], CHARGING: ['Charging', ''], FAULTY: ['Faulty', 'red'], LOST: ['Lost', 'red'] };
const PERIODS = [['2', '2 h'], ['24', '24 h'], ['72', '3 days'], ['168', '7 days'], ['720', '30 days']];
const FIRST_TRIPS = 8;

// Places where it stood for 10 minutes or more (within 150 m), from the track itself.
function standings(track) {
  const out = [];
  let i = 0;
  while (i < track.length) {
    const [lat, lon, t0] = track[i];
    let j = i;
    while (j + 1 < track.length) {
      const [la, lo, , sp] = track[j + 1];
      const dy = (la - lat) * 111320;
      const dx = (lo - lon) * 111320 * Math.cos((lat * Math.PI) / 180);
      if (Math.hypot(dx, dy) > 150 || sp > 5) break;
      j += 1;
    }
    const min = (track[j][2] - t0) / 60000;
    if (min >= 10) out.push({ lat, lon, from: t0, to: track[j][2], min: Math.round(min) });
    i = j + 1;
  }
  return out;
}

const fmtAcc = (m) => (m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.max(50, Math.round((m || 0) / 50) * 50)} m`);
// The rough position from phone towers, when it is newer than the last GPS position.
const roughOf = (d) => (d?.cellPos?.lat != null && (!d.lastPos?.t || +new Date(d.cellPos.t) > +new Date(d.lastPos.t)) ? d.cellPos : null);

// Why the position is old while the tracker is still talking to us, from what it sent lately.
function gpsWhy(d, now, has365, cellOn) {
  const heard = d.connected || (d.lastSeenAt && now - +new Date(d.lastSeenAt) < 15 * 60000);
  const age = d.lastPos?.t ? now - +new Date(d.lastPos.t) : Infinity;
  if (!d.active || !heard || age < 10 * 60000) return null;
  const g = d.gps || {};
  const lately = (at) => at && now - at < 20 * 60000;
  const head = age === Infinity ? 'No GPS position yet' : `No new position for ${duration(age / 60000)}`;
  if (lately(g.noFixAt) && !(g.fixAt > g.noFixAt)) return `${head}: it is sending positions without a satellite fix, so it cannot see the sky (indoors, in a cabin or under metal). Put it where it can see the open sky.`;
  if (lately(g.cellAt) && !(g.fixAt > g.cellAt)) {
    const rough = roughOf(d);
    const fresh = rough && now - +new Date(rough.t) < 30 * 60000;
    const extra = fresh ? ` The orange circle on the map is its rough position from those towers: within ${fmtAcc(rough.accM)}, ${ago(rough.t)}.`
      : cellOn ? ' Its rough position from the towers will show on the map shortly.'
      : ' With a Google key (GOOGLE_MAPS_API_KEY) Vigilode shows its rough position from the towers.';
    return `${head}: it is reporting from cell towers only, with no GPS signal.${extra} For an exact position, put it where it can see the open sky.`;
  }
  return `${head}, though it is connected: it checks in every few minutes but sends no GPS. It sends its position only while it moves, so it is most likely standing still. Move it${has365 ? ', or text STATICREP,1# (below) so it also reports while parked' : ''}.`;
}

function Commands({ d, gateway }) {
  const sim = String(d.simNumber || '').replace(/[^\d+]/g, '');
  const host = gateway?.host;
  const list = [
    ['Check its settings', 'INFO#', 'It texts back the server, its IMEI, battery and interval.'],
    ['Restart it', 'RESET#', 'Use this when it has gone quiet, for example after an update of Vigilode.'],
    ['Stay awake', 'SENDS,0#', 'It never sleeps, so a parked truck never looks like a dead tracker.'],
    ['Report while parked', 'STATICREP,1#', 'It sends its position while standing still too, so a parked truck stays on the map and Start works. Uses more battery.'],
    ['Report every 30 seconds', 'TIMER,30,300#', 'How often it sends its position while moving.'],
    host && gateway.port ? ['Point it at Vigilode', `SERVER,${host},${gateway.port}#`, 'Only needed after a factory reset or a new tracker.'] : null,
  ].filter(Boolean);
  const copy = async (text) => {
    try { await navigator.clipboard.writeText(text); toast('Copied'); } catch { toast(text); }
  };
  return (
    <div className="card col" style={{ gap: 10 }}>
      <div className="row"><MessageSquare size={18} /><h3 className="grow" style={{ margin: 0 }}>Text a command to the tracker</h3></div>
      <p className="small muted">{sim ? <>Its SIM number is <b className="num">{d.simNumber}</b>. On your phone, <b>Text it</b> opens Messages with the command filled in.</> : <>Add its SIM number (Edit, above) to text it straight from here.</>}</p>
      <div className="col gap-s">
        {list.map(([label, cmd, why]) => (
          <div key={cmd} className="cmd-row">
            <div className="grow">
              <b>{label}</b>
              <code className="num">{cmd}</code>
              <small className="muted">{why}</small>
            </div>
            <div className="row gap-s" style={{ flexWrap: 'nowrap' }}>
              <button type="button" className="btn ghost sm" onClick={() => copy(cmd)} aria-label={`Copy ${cmd}`}><Copy size={14} /></button>
              {sim ? <a className="btn sm" href={`sms:${sim}?&body=${encodeURIComponent(cmd)}`}>Text it</a> : null}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function TrackerPage({ params }) {
  const { id } = use(params);
  const me = useMe();
  const router = useRouter();
  const canEdit = ['OWNER', 'ADMIN'].includes(me.user.role);
  const [hours, setHours] = useState('24');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [edit, setEdit] = useState(null);
  const [follow, setFollow] = useState(true);
  const [messages, setMessages] = useState(null);
  const [allTrips, setAllTrips] = useState(false);
  const [run, busy, actError] = useAction();
  useTicker(10000);

  const load = () => api(`/api/admin/devices/${id}/history?hours=${hours}`).then((r) => { setData(r); setError(''); }).catch((e) => setError(e.message));
  useEffect(() => {
    load();
    const t = setInterval(load, 10000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, hours]);
  const showMessages = () => api(`/api/admin/devices/${id}/packets`).then((r) => setMessages([...(r.live || []), ...(r.saved || [])].sort((a, b) => +new Date(b.at) - +new Date(a.at)).slice(0, 30))).catch((e) => setError(e.message));

  const d = data?.device;
  const trip = data?.trip;
  const stops = useMemo(() => standings(data?.track || []), [data]);
  const mapData = useMemo(() => {
    if (!d) return { markers: [], lines: [], circles: [] };
    const track = data.track || [];
    const lines = track.length > 1 ? [{ points: track.map((p) => [p[0], p[1]]), color: '#4b5cf0', weight: 4 }] : [];
    const markers = stops.map((s, i) => ({ id: `s${i}`, lat: s.lat, lon: s.lon, color: '#d9630c', text: String(i + 1), size: 22, label: `Stood ${duration(s.min)} from ${clock(s.from)}` }));
    if (track.length > 1) markers.push({ id: 'start', lat: track[0][0], lon: track[0][1], color: '#8d897c', size: 12, label: `Start of this view · ${dayTime(track[0][2])}` });
    if (d.lastPos?.lat != null) {
      markers.push(trip
        ? { id: 'now', lat: d.lastPos.lat, lon: d.lastPos.lon, color: TRUCK_COLOR.ok, truck: true, course: d.lastPos.course || 0, tag: trip.plate, size: 30, z: 900, pulse: !!d.connected, label: `${trip.plate} · ${Math.round(d.lastPos.speed || 0)} km/h · ${ago(d.lastPos.t)}` }
        : { id: 'now', lat: d.lastPos.lat, lon: d.lastPos.lon, color: '#ec5a2e', size: 24, z: 900, pulse: !!d.connected, label: `${d.code} · last position ${ago(d.lastPos.t)}`, showLabel: true });
    }
    const circles = trip ? [
      { lat: trip.from?.lat, lon: trip.from?.lon, radius: trip.from?.radiusM, color: '#1d5fa6', label: `From: ${trip.fromName}`, showLabel: true },
      { lat: trip.to?.lat, lon: trip.to?.lon, radius: trip.to?.radiusM, color: '#1c7a4c', label: `To: ${trip.toName}`, showLabel: true },
    ].filter((c) => c.lat != null) : [];
    const rough = roughOf(d);
    if (rough) {
      const how = rough.via === 'wifi' ? 'Wi-Fi and phone towers' : 'phone towers';
      circles.push({ lat: rough.lat, lon: rough.lon, radius: Math.max(150, rough.accM || 500), color: '#d9630c', dashed: true, fill: 0.1, label: `Rough position from ${how}: within ${fmtAcc(rough.accM)} · ${ago(rough.t)}` });
      markers.push({ id: 'rough', lat: rough.lat, lon: rough.lon, color: '#d9630c', size: 18, z: 850, label: `About here (from ${how}) · ${ago(rough.t)}`, showLabel: true });
    }
    return { markers, lines, circles };
  }, [d, data, trip, stops]);

  const saveEdit = () => run(async () => {
    await api(`/api/admin/devices/${id}`, { method: 'PUT', body: edit });
    setEdit(null);
    toast('Saved');
    await load();
  });
  const remove = () => run(async () => {
    if (!(await confirmAsk(`Delete ${d.code}? It goes off the trackers list and is no longer followed. Its old trips and history are kept. To add it again, tap "Add back" under Deleted trackers, or add its IMEI again: it comes back as ${d.code}.`, 'Delete tracker', true))) return;
    await api(`/api/admin/devices/${id}`, { method: 'DELETE', body: {} });
    toast(`${d.code} deleted`);
    router.push('/admin/trackers');
  });
  const addBack = () => run(async () => {
    await api(`/api/admin/devices/${id}/back`, { method: 'POST', body: {} });
    toast(`${d.code} is back on the list`);
    await load();
  });

  if (!data) return <main className="page"><ErrorText>{error}</ErrorText>{!error ? <p className="empty">Loading…</p> : null}</main>;
  const [label, color] = STATE[d.status] || [d.status, ''];
  const low = d.battery != null && d.battery < 25;
  const stale = !d.lastSeenAt || Date.now() - +new Date(d.lastSeenAt) > 15 * 60000;
  const has365 = d.protocol === 'topin' || (!d.protocol && /G50/i.test(d.model || ''));
  const why = gpsWhy(d, Date.now(), has365, !!data.cellFix?.on);
  const rough = roughOf(d);
  return (
    <main className="page">
      <p className="no-print" style={{ marginBottom: 6 }}><Link href="/admin/trackers" className="small muted"><ArrowLeft size={13} style={{ verticalAlign: -2 }} /> All trackers</Link></p>
      <PageHead title={d.code} accent={d.model || 'tracker'} tag={d.active ? label : 'Deleted'} tagKind={d.active ? color : 'red'} note={d.connected ? 'connected now' : d.lastSeenAt ? `heard ${ago(d.lastSeenAt)}` : 'never heard'}>
        {canEdit && d.active ? <button className="btn ghost" onClick={() => setEdit({ simNumber: d.simNumber || '', model: d.model || '', notes: d.notes || '', altId: d.altId || '' })}><Pencil size={15} /> Edit</button> : null}
        {canEdit && d.active ? <button className="btn ghost" disabled={busy || !!trip} title={trip ? 'It is on a trip' : ''} onClick={remove}><Trash2 size={15} /> Delete</button> : null}
        {canEdit && !d.active ? <button className="btn" disabled={busy} onClick={addBack}><RotateCcw size={15} /> Add back</button> : null}
      </PageHead>
      <ErrorText>{error || actError}</ErrorText>
      {!d.active ? <div className="banner red" style={{ marginBottom: 12 }}>This tracker was deleted. Its history is kept below. Tap <b>Add back</b> to put it on the list again as {d.code}.</div> : null}

      {trip ? (
        <div className="card tight row" style={{ marginBottom: 12 }}>
          <Plate value={trip.plate} />
          <span className="grow">On trip <Link href={`/trips/${trip._id}`}><b className="num">{trip.tripNo}</b></Link>: {trip.fromName} → <b>{trip.toName}</b></span>
          <StatusChip status={trip.status} />
        </div>
      ) : null}

      <div className="grid g4" style={{ marginBottom: 12 }}>
        <Stat kind={low ? 'red' : 'green'} icon={low ? <BatteryLow size={18} /> : <Battery size={18} />} label="Battery" value={d.battery != null ? d.battery : '—'} unit={d.battery != null ? '%' : ''} foot={d.charging ? 'charging now' : low ? 'charge it before a trip' : 'not charging'} />
        <Stat kind={stale ? 'amber' : 'green'} icon={<Satellite size={18} />} label="Last signal" value={d.lastSeenAt ? ago(d.lastSeenAt) : 'never'} foot={d.connected ? <>connected now · <b>{d.protocol || 'tracker'}</b></> : <>{d.protocol || 'not heard yet'}{d.imei ? <> · IMEI <b className="num">{d.imei}</b></> : null}</>} />
        <Stat icon={<RouteIcon size={18} />} label={`Distance · last ${PERIODS.find(([k]) => k === hours)?.[1]}`} value={data.km} unit="km" foot={<>moving <b>{duration(data.movingMin)}</b> · {data.points} points</>} />
        <Stat kind={why ? 'amber' : undefined} icon={<Clock3 size={18} />} label="Last position" value={d.lastPos?.t ? ago(d.lastPos.t) : '—'} foot={rough ? <>rough position {ago(rough.t)} · <a href={`https://www.google.com/maps?q=${rough.lat},${rough.lon}`} target="_blank" rel="noreferrer">open in Google Maps</a></> : d.lastPos?.lat != null ? <>{Math.round(d.lastPos.speed || 0)} km/h · <a href={`https://www.google.com/maps?q=${d.lastPos.lat},${d.lastPos.lon}`} target="_blank" rel="noreferrer">open in Google Maps</a></> : 'no GPS position yet'} />
      </div>
      {why ? <div className="banner amber gps-why" style={{ marginBottom: 12 }}>{why}</div> : null}

      <div className="card" style={{ padding: 0, marginBottom: 12, overflow: 'hidden' }}>
        <div className="row map-head" style={{ padding: '12px 14px' }}>
          <Navigation size={17} />
          <b className="grow">Where it went</b>
          <Seg value={hours} onChange={setHours} options={PERIODS} />
          <label className="check small"><input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} /> Follow</label>
        </div>
        <div style={{ height: '56vh', minHeight: 360 }} data-testid="tracker-map">
          <MapView {...mapData} fitKey={`${id}:${hours}:${(data.track || []).length > 1}`} focus={follow && (rough || d.lastPos?.lat != null) ? { lat: (rough || d.lastPos).lat, lon: (rough || d.lastPos).lon, key: `${(rough || d.lastPos).t}` } : null} style={{ height: '100%' }} />
        </div>
        {!(data.track || []).length ? <p className="small muted" style={{ padding: '10px 14px' }}>No positions in this period. {d.lastPos?.lat != null ? 'The dot is its last known position.' : 'It has not sent a GPS position yet: keep it under open sky.'}</p> : null}
        {stops.length ? (
          <div className="small" style={{ padding: '10px 14px' }}>
            <b>Where it stood 10 minutes or more:</b>{' '}
            {stops.map((s, i) => <span key={i} className="stood">{i + 1}. {duration(s.min)} from {clock(s.from)}</span>)}
          </div>
        ) : null}
      </div>

      <div className="grid g2" style={{ alignItems: 'start', marginBottom: 12 }}>
        <div className="card col" style={{ gap: 8 }}>
          <h3 style={{ margin: 0 }}>Details</h3>
          <dl className="kv">
            <dt>SIM number</dt><dd className="num">{d.simNumber || <span className="muted">not added</span>}</dd>
            <dt>IMEI</dt><dd className="num">{d.imei || '—'}{d.altId ? ` · ID ${d.altId}` : ''}</dd>
            <dt>Model</dt><dd>{d.model || '—'}</dd>
            <dt>Held at</dt><dd>{d.siteName || <span className="muted">no site set</span>}</dd>
            {d.notes ? (<><dt>Notes</dt><dd>{d.notes}</dd></>) : null}
            <dt>Added</dt><dd>{dayTime(d.createdAt)}</dd>
          </dl>
        </div>
        {has365 && d.active ? <Commands d={d} gateway={data.gateway} /> : null}
      </div>

      <div className="card col" style={{ gap: 10, marginBottom: 12 }}>
        <div className="row"><h3 className="grow" style={{ margin: 0 }}>Trips with this tracker</h3>{data.trips.length ? <span className="small muted">{data.trips.length >= 25 ? 'last 25' : data.trips.length}</span> : null}</div>
        {data.trips.length ? (
          <div className="scroll-x">
            <table className="t">
              <thead><tr><th>Trip</th><th>Truck</th><th>Way</th><th>When</th><th>Status</th><th className="right">Net / short</th></tr></thead>
              <tbody>
                {(allTrips ? data.trips : data.trips.slice(0, FIRST_TRIPS)).map((t) => (
                  <tr key={t._id} className={t.flagged ? 'flag' : ''}>
                    <td className="num nowrap"><Link href={`/trips/${t._id}`}><b>{t.tripNo}</b></Link>{t.hidden ? <> <Chip kind="ink">hidden</Chip></> : null}{t.practice ? <> <Chip>practice</Chip></> : null}</td>
                    <td><Plate value={t.plate} /></td>
                    <td className="small">{t.fromName} → {t.toName}<span className="muted"> · {t.materialName}</span></td>
                    <td className="small nowrap">{dayTime(t.startedAt || t.createdAt)}</td>
                    <td>{t.flagged ? <Chip kind="red">Flagged</Chip> : <StatusChip status={t.status} />}</td>
                    <td className="num small right nowrap">{t.netKg != null ? kg(t.netKg) : '—'}{t.shortKg != null ? <><br /><span style={{ color: t.shortPct > 0.5 ? 'var(--red)' : undefined }}>{t.shortKg > 0 ? `short ${kg(t.shortKg)}` : 'no shortage'}</span></> : null}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="empty">No trips yet. Link it to a truck on the Loading screen.</p>}
        {data.trips.length > FIRST_TRIPS ? <button className="btn ghost sm" style={{ alignSelf: 'flex-start' }} onClick={() => setAllTrips((v) => !v)}>{allTrips ? 'Show fewer' : `Show all ${data.trips.length}`}</button> : null}
      </div>

      <div className="card col" style={{ gap: 10, marginBottom: 12 }}>
        <h3 style={{ margin: 0 }}>History</h3>
        {data.custody.length ? (
          <div className="scroll-x">
            <table className="t">
              <thead><tr><th>When</th><th>What</th><th>By</th><th>Where</th><th>Trip</th><th>Note</th></tr></thead>
              <tbody>{data.custody.map((c, i) => <tr key={i}><td className="num nowrap small">{dayTime(c.at)}</td><td><b>{CUSTODY[c.action] || c.action}</b></td><td className="small">{c.byName}</td><td className="small">{c.place}</td><td className="num small">{c.tripNo}</td><td className="small">{c.note}</td></tr>)}</tbody>
            </table>
          </div>
        ) : <p className="empty">Nothing recorded yet.</p>}
      </div>

      <div className="card col" style={{ gap: 10 }}>
        <div className="row"><h3 className="grow" style={{ margin: 0 }}>Last messages from the tracker</h3><button className="btn ghost sm" onClick={showMessages}>{messages ? 'Refresh' : 'Show'}</button></div>
        {messages ? (messages.length ? (
          <div className="scroll-x">
            <table className="t">
              <thead><tr><th>Time</th><th>Way</th><th>What</th></tr></thead>
              <tbody>{messages.map((p, i) => <tr key={i}><td className="num small nowrap">{clock(p.at)}</td><td className="small">{p.dir === 'OUT' ? 'our reply' : 'from tracker'}</td><td className="small">{p.note}</td></tr>)}</tbody>
            </table>
          </div>
        ) : <p className="empty">Nothing received recently.</p>) : <p className="small muted">The raw messages, to check a tracker that connects but shows no position.</p>}
      </div>

      {edit ? (
        <Modal title={`Edit ${d.code}`} onClose={() => setEdit(null)}>
          <div className="col">
            <Field label="SIM number in the tracker" hint="Changed the SIM? Put the new one in, then update the number here. The tracker keeps its settings."><input type="tel" className="num" value={edit.simNumber} onChange={(e) => setEdit({ ...edit, simNumber: e.target.value })} data-testid="edit-sim" /></Field>
            <Field label="Model"><input type="text" value={edit.model} onChange={(e) => setEdit({ ...edit, model: e.target.value })} /></Field>
            <Field label="Notes"><input type="text" value={edit.notes} onChange={(e) => setEdit({ ...edit, notes: e.target.value })} /></Field>
            <Field label="Tracker ID, only if it is not the IMEI"><input type="text" className="num" inputMode="numeric" value={edit.altId} onChange={(e) => setEdit({ ...edit, altId: e.target.value.replace(/\D/g, '') })} /></Field>
            <ErrorText>{actError}</ErrorText>
            <button className="btn big" disabled={busy} onClick={saveEdit}>Save</button>
          </div>
        </Modal>
      ) : null}
    </main>
  );
}
