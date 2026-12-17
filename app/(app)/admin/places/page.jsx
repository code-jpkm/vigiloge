'use client';
// Places: loading and unloading sites, the zones that explain or condemn a stop, and approved routes.
import { useEffect, useMemo, useRef, useState } from 'react';
import MapView from '@/components/MapView';
import { api, getLocation } from '@/components/api';
import { Chip, Field, Seg, Modal, ErrorText, useAction } from '@/components/ui';
import { readPlacesFile } from '@/lib/importPlaces';
import { ZONE } from '@/lib/format';
import { lineLengthM, fmtDist, nearestOnLine } from '@/lib/geo';
import { confirmAsk } from '@/components/Toaster';

const KIND_HELP = {
  RED: 'Theft-prone spot. Any stop here is a critical alert at once, and a truck that takes too long to pass through is flagged.',
  REST: 'Authorised halt (dhaba, fuel pump, parking). A stop here raises nothing until the allowed minutes are over.',
  NOENTRY: 'Town entry closed to trucks at certain hours. A stop here during those hours is only watched, not flagged.',
  CHECKPOST: 'Police, mining or toll check. A short stop here is normal; a long one is flagged.',
  DEADZONE: 'A stretch where mobile network is known to be missing. Tracker silence that begins here is expected for the minutes you allow, and only then raises an alert.',
  WEIGH: 'A weighbridge on the way that you trust. A share of trips (set under Rules) is sent here for a surprise weighment; the driver learns only when he is near.',
};
const SITE_KIND = { LOADING: 'Loading only', UNLOADING: 'Unloading only', BOTH: 'Loading and unloading' };
// The buttons on top: one per kind of place, in plain words.
const ADD = [['RED', '+ Red area', 'red'], ['REST', '+ Driver stop', 'green'], ['NOENTRY', '+ No-entry'], ['CHECKPOST', '+ Check-post'], ['DEADZONE', '+ No-network area'], ['WEIGH', '+ Check weighbridge']];
const NEW_TITLE = { RED: 'New red area', REST: 'New driver stop', NOENTRY: 'New no-entry point', CHECKPOST: 'New check-post', DEADZONE: 'New no-network area', WEIGH: 'New check weighbridge' };
const PURPOSE = [['FOOD', 'Food or tea'], ['FUEL', 'Fuel'], ['REST', 'Rest or parking'], ['TOILET', 'Toilet'], ['POLICE', 'Police check'], ['OTHER', 'Other']];
const ZONE_DEFAULTS = {
  RED: { radiusM: 400, maxMinutes: '' },
  REST: { radiusM: 200, maxMinutes: 30, nightMaxMinutes: 20, purpose: 'FOOD' },
  NOENTRY: { radiusM: 300, windows: [{ from: '08:00', to: '11:00' }, { from: '17:00', to: '21:00' }] },
  CHECKPOST: { radiusM: 200, maxMinutes: 20 },
  DEADZONE: { radiusM: 1500, maxMinutes: 25 },
  WEIGH: { radiusM: 200 },
};

function ImportFile({ onClose, onDone }) {
  const input = useRef(null);
  const [kind, setKind] = useState('RED');
  const [radius, setRadius] = useState(300);
  const [found, setFound] = useState(null);
  const [result, setResult] = useState(null);
  const [run, busy, error, setError] = useAction();
  const read = async (e) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    setError('');
    setResult(null);
    try {
      if (f.size > 4 * 1024 * 1024) throw new Error('That file is too large (over 4 MB).');
      setFound({ name: f.name, ...readPlacesFile(f.name, await f.text(), kind, Number(radius) || 300) });
    } catch (err) {
      setFound(null);
      setError(err.message || 'This file could not be read.');
    }
  };
  return (
    <Modal title="Bring in places from a map file" onClose={onClose} wide>
      <div className="col">
        <p className="small muted">Works with KML (export from Google My Maps or Google Earth), GeoJSON, or a spreadsheet saved as CSV with the columns <span className="num">name, kind, lat, lon, radius, minutes</span>. Points become zones, lines become approved routes. The kind is read from each place's name or folder (red, rest, dhaba, police, toll, no entry, weighbridge); anything else gets the kind you choose here.</p>
        <div className="grid g2">
          <Field label="Kind for places with no clear kind"><select value={kind} onChange={(e) => setKind(e.target.value)}>{Object.entries(ZONE).map(([k, v]) => <option key={k} value={k}>{v[0]}</option>)}</select></Field>
          <Field label="Radius for points (metres)"><input type="number" className="num" value={radius} onChange={(e) => setRadius(e.target.value)} /></Field>
        </div>
        <input ref={input} type="file" accept=".kml,.geojson,.json,.csv,.txt" className="hide" onChange={read} data-testid="import-file" />
        <button className="btn" onClick={() => input.current.click()}>Choose the file</button>
        {found ? (
          <div className="card tight col gap-s">
            <p><b>{found.name}</b>: {found.zones.length} places and {found.routes.length} routes found.</p>
            <div className="small muted" style={{ maxHeight: 160, overflow: 'auto' }}>{found.zones.slice(0, 60).map((z, i) => <div key={i}>{ZONE[z.kind]?.[0] || z.kind}: {z.name}</div>)}{found.routes.map((r, i) => <div key={`r${i}`}>Route: {r.name} ({r.points.length} points)</div>)}</div>
          </div>
        ) : null}
        {result ? <div className={`banner ${result.skipped.length ? 'amber' : 'green'}`}>Added {result.zones} places and {result.routes} routes.{result.skipped.length ? <ul>{result.skipped.slice(0, 12).map((x) => <li key={x}>{x}</li>)}</ul> : null}</div> : null}
        <ErrorText>{error}</ErrorText>
        <button className="btn amber big" disabled={busy || !found || (!found.zones.length && !found.routes.length)} onClick={() => run(async () => { setResult(await api('/api/admin/import-places', { method: 'POST', body: { zones: found.zones, routes: found.routes } })); setFound(null); onDone(); })}>Add them</button>
      </div>
    </Modal>
  );
}

export default function Places() {
  const [data, setData] = useState({ sites: [], zones: [], routes: [] });
  const [edit, setEdit] = useState(null); // { type: 'site' | 'zone' | 'route', ...fields }
  const [focus, setFocus] = useState(null);
  const [run, busy, error, setError] = useAction();
  const [note, setNote] = useState('');
  const [importing, setImporting] = useState(false);

  const load = async () => {
    const [s, z, r] = await Promise.all([api('/api/admin/sites'), api('/api/admin/zones'), api('/api/admin/routes')]);
    setData({ sites: s.items, zones: z.items, routes: r.items });
  };
  useEffect(() => {
    load().catch((e) => setError(e.message));
    // Arriving from "places trucks keep stopping": start a red zone on that spot.
    const q = new URLSearchParams(window.location.search);
    const lat = Number(q.get('lat')), lon = Number(q.get('lon'));
    if (q.get('lat') && Number.isFinite(lat) && Number.isFinite(lon)) {
      const kind = ZONE_DEFAULTS[q.get('kind')] ? q.get('kind') : 'RED';
      const dead = kind === 'DEADZONE';
      const r = Number(q.get('r'));
      setEdit({
        type: 'zone', shape: 'CIRCLE', maxMinutes: '', windows: [], ...ZONE_DEFAULTS[kind], kind,
        name: (q.get('name') || (dead ? 'No network stretch' : '')).slice(0, 80),
        note: (q.get('note') || (dead ? 'Learnt from trackers going silent here on many trips' : 'Repeated unexplained stops')).slice(0, 300),
        ...(r >= 50 && r <= 5000 ? { radiusM: Math.round(r) } : {}), lat, lon,
      });
      setFocus({ lat, lon, key: 'from-link' });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const set = (p) => setEdit((x) => ({ ...x, ...p }));
  const poly = edit?.type === 'zone' && edit.shape === 'POLY';
  const onMapClick = (lat, lon) => {
    if (!edit) return;
    const q = [+lat.toFixed(6), +lon.toFixed(6)];
    if (edit.type === 'route' || poly) set({ points: [...(edit.points || []), q] });
    else set({ lat: q[0], lon: q[1] });
  };

  const save = () => run(async () => {
    const path = { site: 'sites', zone: 'zones', route: 'routes' }[edit.type];
    const body = { ...edit };
    if (edit.type === 'zone' && edit.shape !== 'POLY') body.points = null;
    if (edit.type === 'zone' && edit.kind !== 'NOENTRY') body.windows = [];
    await api(`/api/admin/${path}${edit._id ? `/${edit._id}` : ''}`, { method: edit._id ? 'PUT' : 'POST', body });
    setEdit(null);
    await load();
  });
  const remove = () => run(async () => {
    if (!(await confirmAsk('Remove this from the map? Past trips keep their records.', 'Remove', true))) return;
    const path = { site: 'sites', zone: 'zones', route: 'routes' }[edit.type];
    await api(`/api/admin/${path}/${edit._id}`, { method: 'DELETE', body: {} });
    setEdit(null);
    await load();
  });

  // Ask the public OpenStreetMap routing service for the road between the two sites (best effort).
  const suggest = async () => {
    const a = data.sites.find((s) => s._id === edit.fromSiteId);
    const b = data.sites.find((s) => s._id === edit.toSiteId);
    if (!a || !b) return setNote('Choose the From and To sites first.');
    setNote('Asking for the road route…');
    try {
      const r = await fetch(`https://router.project-osrm.org/route/v1/driving/${a.lon},${a.lat};${b.lon},${b.lat}?overview=full&geometries=geojson`);
      const j = await r.json();
      const coords = j.routes?.[0]?.geometry?.coordinates;
      if (!coords) throw new Error('none');
      const step = Math.max(1, Math.ceil(coords.length / 600));
      const pts = coords.filter((_, i) => i % step === 0 || i === coords.length - 1).map((c) => [+c[1].toFixed(6), +c[0].toFixed(6)]);
      set({ points: pts, expectedMinutes: edit.expectedMinutes || Math.round((j.routes[0].duration / 60) * 1.6) });
      setNote(`Road route drawn: ${fmtDist(j.routes[0].distance)}. Check it follows the road your trucks really take; tap the map to add points, or clear and draw by hand.`);
    } catch {
      setNote('The routing service did not answer. Draw the route by tapping along the road, or save a clean finished trip as the route from its trip sheet.');
    }
  };

  const mapData = useMemo(() => {
    const busy2 = !!edit;
    const open = (type, item) => () => { if (!busy2) start(type, item); };
    const circles = data.sites.filter((s) => !(edit?.type === 'site' && edit._id === s._id)).map((s) => ({ lat: s.lat, lon: s.lon, radius: s.radiusM, color: '#1d5fa6', label: s.name, showLabel: true, onClick: open('site', s) }));
    const polygons = [];
    for (const z of data.zones) {
      if (edit?.type === 'zone' && edit._id === z._id) continue;
      const look = { color: ZONE[z.kind][1], dashed: z.kind !== 'RED', label: `${z.name} · ${ZONE[z.kind][0]}`, fill: z.kind === 'RED' ? 0.22 : 0.1, onClick: open('zone', z) };
      if (z.points?.length >= 3) polygons.push({ points: z.points, ...look });
      else circles.push({ lat: z.lat, lon: z.lon, radius: z.radiusM, ...look });
    }
    const lines = data.routes.filter((r) => !(edit?.type === 'route' && edit._id === r._id)).map((r) => ({ points: r.points, color: '#1d5fa6', weight: 4, opacity: 0.55 }));
    return { circles, polygons, lines, markers: [] };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, edit?._id, edit?.type, !!edit]);

  // The shape being changed gets handles: drag the centre or the edge, or the corners of a free shape.
  const editShape = useMemo(() => {
    if (!edit) return null;
    if (edit.type === 'route') return { line: edit.points || [], onLine: (points) => set({ points }) };
    if (poly) return { polygon: edit.points || [], onPolygon: (points) => set({ points }) };
    if (edit.lat == null) return null;
    const color = edit.type === 'site' ? '#15181b' : ZONE[edit.kind]?.[1] || '#4b5cf0';
    return { circle: { lat: edit.lat, lon: edit.lon, radius: Number(edit.radiusM) || 300, color }, onCircle: (lat, lon, radiusM) => set({ lat, lon, radiusM }) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [edit, poly]);

  const start = (type, item) => {
    setError('');
    setNote('');
    if (item) { setEdit({ type, ...item, shape: item.points?.length >= 3 ? 'POLY' : 'CIRCLE' }); if (item.lat != null) setFocus({ lat: item.lat, lon: item.lon, key: item._id + Date.now() }); return; }
    if (type === 'site') setEdit({ type, name: '', kind: 'BOTH', radiusM: 300, address: '' });
    if (type === 'zone') setEdit({ type, name: '', kind: 'RED', shape: 'CIRCLE', radiusM: 300, maxMinutes: '', windows: [{ from: '08:00', to: '11:00' }], note: '' });
    if (ZONE_DEFAULTS[type]) setEdit({ type: 'zone', name: '', kind: type, shape: 'CIRCLE', maxMinutes: '', nightMaxMinutes: '', windows: [], note: '', purpose: '', ...ZONE_DEFAULTS[type] });
    if (type === 'route') setEdit({ type, name: '', fromSiteId: '', toSiteId: '', points: [], corridorM: 500, expectedMinutes: '' });
  };

  return (
    <main className="page">
      <div className="page-head">
        <div>
          <h1>Places on the <em>map</em></h1>
          <p className="page-sub">Loading and unloading sites, approved routes, red areas where trucks must not stop, and the stops a driver is allowed to make.</p>
        </div>
      </div>
      <div className="place-tools" data-testid="place-tools">
        {ADD.map(([k, label, tone]) => <button key={k} type="button" className={`btn ${tone === 'red' ? 'red' : tone === 'green' ? 'green' : 'ghost'}`} onClick={() => start(k)} data-testid={`add-${k.toLowerCase()}`}><i style={{ background: ZONE[k][1] }} />{label}</button>)}
        <span className="grow" />
        <button className="btn ghost" onClick={() => start('site')}>+ Site</button>
        <button className="btn ghost" onClick={() => start('route')}>+ Route</button>
        <button className="btn ghost" onClick={() => setImporting(true)}>Bring in from a file</button>
      </div>
      <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', alignItems: 'start' }}>
        <div style={{ height: '70vh', minHeight: 420, position: 'sticky', top: 64 }}>
          <MapView {...mapData} edit={editShape} onClick={edit ? onMapClick : undefined} fitKey={`${data.sites.length}:${data.zones.length}:${data.routes.length}`} focus={focus} style={{ height: '100%' }} />
        </div>
        <div className="col">
          {edit ? (
            <div className="card col">
              <h2>{edit._id ? `Change ${edit.name || edit.type}` : edit.type === 'zone' ? NEW_TITLE[edit.kind] : `New ${edit.type}`}</h2>
              {edit.type !== 'route' ? (
                <div className="row" style={{ gap: 8 }}>
                  <span className="small muted grow">{edit.lat == null && !poly ? 'Tap the map where it is, or use where you stand.' : 'Drag the middle to move it and the edge to resize it.'}</span>
                  <button type="button" className="btn ghost sm" onClick={async () => { try { const p = await getLocation(); set({ lat: +p.lat.toFixed(6), lon: +p.lon.toFixed(6) }); setFocus({ lat: p.lat, lon: p.lon, key: `me${Date.now()}` }); } catch { setError('Your location is not available. Tap the map instead.'); } }}>Here, where I am</button>
                </div>
              ) : null}
              <div className="banner blue">{edit.type === 'route' ? 'Tap along the road on the map, from the loading gate to the unloading gate, or let the map suggest the road. Drag any point to move it, drag a small dot to bend the line there, double-click a point to remove it.' : poly ? 'Tap the map at each corner of the area. Drag a corner to move it, drag a small dot to add a corner, double-click a corner to remove it.' : edit.lat == null ? 'Tap the map to place it.' : 'Drag the big dot to move it and the small dot on the edge to make it bigger or smaller.'}</div>
              <Field label="Name"><input type="text" value={edit.name} onChange={(e) => set({ name: e.target.value })} /></Field>

              {edit.type === 'site' ? (
                <>
                  <Field label="Used for"><Seg value={edit.kind} onChange={(v) => set({ kind: v })} options={Object.entries(SITE_KIND)} /></Field>
                  <Field label="Boundary radius (metres)" hint="Start and receive only work inside this circle. Make it cover the weighbridge and the gate."><input type="number" className="num" value={edit.radiusM} onChange={(e) => set({ radiusM: e.target.value })} /></Field>
                  <Field label="Address or note"><input type="text" value={edit.address || ''} onChange={(e) => set({ address: e.target.value })} /></Field>
                </>
              ) : null}

              {edit.type === 'zone' ? (
                <>
                  <Field label="Kind of place" hint={KIND_HELP[edit.kind]}>
                    <Seg value={edit.kind} onChange={(v) => set({ kind: v })} options={Object.entries(ZONE).map(([k, v]) => [k, v[0].split(' (')[0]])} />
                  </Field>
                  <Field label="Shape"><Seg value={edit.shape || 'CIRCLE'} onChange={(v) => set({ shape: v, points: v === 'POLY' ? (edit.points?.length >= 3 ? edit.points : []) : edit.points })} options={[['CIRCLE', 'Round'], ['POLY', 'Free shape (draw the outline)']]} /></Field>
                  {poly ? (
                    <div className="row"><span className="small muted grow">{edit.points?.length || 0} corners{(edit.points?.length || 0) < 3 ? ' · at least 3 needed' : ''}</span><button className="btn ghost sm" disabled={!edit.points?.length} onClick={() => set({ points: edit.points.slice(0, -1) })}>Undo last corner</button><button className="btn ghost sm" disabled={!edit.points?.length} onClick={() => set({ points: [] })}>Clear</button></div>
                  ) : <Field label="Radius (metres)"><input type="number" className="num" value={edit.radiusM} onChange={(e) => set({ radiusM: e.target.value })} /></Field>}
                  {edit.kind !== 'NOENTRY' ? (
                    <Field label={edit.kind === 'RED' ? 'Minutes a truck may take to pass through' : edit.kind === 'DEADZONE' ? 'Minutes of silence that are normal here' : 'Minutes a truck may stay'} hint="Leave empty to use the general rule from the Rules screen.">
                      <input type="number" className="num" value={edit.maxMinutes ?? ''} onChange={(e) => set({ maxMinutes: e.target.value })} />
                    </Field>
                  ) : (
                    <div className="field">
                      <span>Hours when trucks are NOT allowed in</span>
                      {(edit.windows || []).map((w, i) => (
                        <div key={i} className="row">
                          <input type="time" value={w.from} onChange={(e) => set({ windows: edit.windows.map((x, j) => (j === i ? { ...x, from: e.target.value } : x)) })} style={{ width: 130 }} />
                          <span>to</span>
                          <input type="time" value={w.to} onChange={(e) => set({ windows: edit.windows.map((x, j) => (j === i ? { ...x, to: e.target.value } : x)) })} style={{ width: 130 }} />
                          <button className="btn ghost sm" onClick={() => set({ windows: edit.windows.filter((_, j) => j !== i) })}>Remove</button>
                        </div>
                      ))}
                      <button className="btn ghost sm" style={{ alignSelf: 'flex-start' }} onClick={() => set({ windows: [...(edit.windows || []), { from: '17:00', to: '21:00' }] })}>+ Add hours</button>
                    </div>
                  )}
                  {edit.kind === 'REST' ? <Field label="What the driver stops for"><Seg value={edit.purpose || 'FOOD'} onChange={(v) => set({ purpose: v })} options={PURPOSE} /></Field> : null}
                  {edit.kind === 'REST' ? (
                    <Field label="Minutes a truck may stay at night" hint="Leave empty to allow the same as by day. Night hours are set under Rules.">
                      <input type="number" className="num" value={edit.nightMaxMinutes ?? ''} onChange={(e) => set({ nightMaxMinutes: e.target.value })} />
                    </Field>
                  ) : null}
                  <Field label="Note"><input type="text" value={edit.note || ''} onChange={(e) => set({ note: e.target.value })} /></Field>
                </>
              ) : null}

              {edit.type === 'route' ? (
                <>
                  <div className="grid g2">
                    <Field label="From"><select value={edit.fromSiteId || ''} onChange={(e) => set({ fromSiteId: e.target.value })}><option value="">Choose…</option>{data.sites.filter((s) => s.kind !== 'UNLOADING').map((s) => <option key={s._id} value={s._id}>{s.name}</option>)}</select></Field>
                    <Field label="To"><select value={edit.toSiteId || ''} onChange={(e) => set({ toSiteId: e.target.value })}><option value="">Choose…</option>{data.sites.filter((s) => s.kind !== 'LOADING').map((s) => <option key={s._id} value={s._id}>{s.name}</option>)}</select></Field>
                  </div>
                  <div className="row">
                    <button className="btn ghost sm" onClick={suggest}>Suggest the road route</button>
                    <button className="btn ghost sm" onClick={() => set({ points: edit.points.slice(0, -1) })} disabled={!edit.points?.length}>Undo last point</button>
                    <button className="btn ghost sm" onClick={() => set({ points: [] })} disabled={!edit.points?.length}>Clear</button>
                  </div>
                  <p className="small muted">{edit.points?.length || 0} points · {edit.points?.length > 1 ? fmtDist(lineLengthM(edit.points)) : 'not drawn yet'}</p>
                  {edit.points?.length > 1 ? (() => {
                    const along = data.zones.filter((z) => ['REST', 'RED', 'NOENTRY', 'CHECKPOST'].includes(z.kind) && nearestOnLine(z, edit.points).d <= (Number(edit.corridorM) || 500) + (z.radiusM || 300));
                    return (
                      <div className="card tight col" style={{ gap: 6 }}>
                        <b className="small">On this route: {along.filter((z) => z.kind === 'REST').length} driver stops, {along.filter((z) => z.kind === 'RED').length} red areas</b>
                        {along.map((z) => <span key={z._id} className="small row" style={{ gap: 6 }}><i className="zdot" style={{ background: ZONE[z.kind][1] }} />{z.name}{z.maxMinutes ? <span className="muted">· {z.maxMinutes} min</span> : null}</span>)}
                        {!along.some((z) => z.kind === 'REST') ? <span className="small muted">No driver stop on this route yet: every halt on the open road is judged against the stop limit. Add the dhabas and fuel pumps drivers use with "+ Driver stop".</span> : null}
                      </div>
                    );
                  })() : null}
                  {note ? <p className="small">{note}</p> : null}
                  <div className="grid g2">
                    <Field label="Allowed distance from the route (metres)"><input type="number" className="num" value={edit.corridorM} onChange={(e) => set({ corridorM: e.target.value })} /></Field>
                    <Field label="Usual trip time (minutes)"><input type="number" className="num" value={edit.expectedMinutes ?? ''} onChange={(e) => set({ expectedMinutes: e.target.value })} /></Field>
                  </div>
                </>
              ) : null}

              <ErrorText>{error}</ErrorText>
              <div className="row">
                <button className="btn grow" disabled={busy || !edit.name?.trim() || (edit.type === 'route' ? (edit.points?.length || 0) < 2 : poly ? (edit.points?.length || 0) < 3 : edit.lat == null)} onClick={save}>Save</button>
                <button className="btn ghost" onClick={() => setEdit(null)}>Cancel</button>
                {edit._id ? <button className="btn ghost" style={{ color: 'var(--red)' }} disabled={busy} onClick={remove}>Remove</button> : null}
              </div>
            </div>
          ) : null}

          <div className="card">
            <h3>Sites ({data.sites.length})</h3>
            {data.sites.map((s) => <div key={s._id} className="row" style={{ marginTop: 8, cursor: 'pointer' }} onClick={() => start('site', s)}><b className="grow">{s.name}</b><Chip kind="blue">{SITE_KIND[s.kind]}</Chip><span className="num small muted">{s.radiusM} m</span></div>)}
            {!data.sites.length ? <p className="muted small" style={{ marginTop: 6 }}>Add your loading points and unloading points first.</p> : null}
          </div>
          {Object.keys(ZONE).filter((k) => data.zones.some((z) => z.kind === k)).map((k) => (
            <div key={k} className="card zone-group">
              <h3 className="row" style={{ gap: 8 }}><i className="zdot" style={{ background: ZONE[k][1] }} />{ZONE[k][0]} ({data.zones.filter((z) => z.kind === k).length})</h3>
              <p className="small muted">{KIND_HELP[k]}</p>
              {data.zones.filter((z) => z.kind === k).map((z) => (
                <div key={z._id} className="row zone-line" onClick={() => start('zone', z)}>
                  <b className="grow">{z.name}</b>
                  {z.purpose ? <Chip kind="green">{PURPOSE.find((p) => p[0] === z.purpose)?.[1]}</Chip> : null}
                  {z.maxMinutes ? <span className="num small muted">{z.maxMinutes} min{z.nightMaxMinutes ? ` · night ${z.nightMaxMinutes}` : ''}</span> : null}
                  {z.windows?.length ? <span className="num small muted">{z.windows.map((w) => `${w.from}-${w.to}`).join(', ')}</span> : null}
                  <span className="num small muted">{z.points?.length >= 3 ? 'free shape' : `${z.radiusM} m`}</span>
                </div>
              ))}
            </div>
          ))}
          {!data.zones.length ? <div className="card"><p className="muted small">Mark the theft-prone red areas, the stops drivers are allowed to make, no-entry points and check-posts on your routes, with the buttons above.</p></div> : null}
          <div className="card">
            <h3>Approved routes ({data.routes.length})</h3>
            {data.routes.map((r) => <div key={r._id} className="row" style={{ marginTop: 8, cursor: 'pointer' }} onClick={() => start('route', r)}><b className="grow">{r.name}</b><span className="num small muted">{r.distanceKm} km · within {r.corridorM} m{r.expectedMinutes ? ` · ${r.expectedMinutes} min` : ''}</span></div>)}
            {!data.routes.length ? <p className="muted small" style={{ marginTop: 6 }}>With a route, a truck that leaves the road is flagged, and jams are judged against it.</p> : null}
          </div>
        </div>
      </div>
      {importing ? <ImportFile onClose={() => setImporting(false)} onDone={() => load().catch(() => {})} /> : null}
    </main>
  );
}
