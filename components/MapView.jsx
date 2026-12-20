'use client';
// A thin wrapper around Leaflet. You describe what to draw with plain arrays and it keeps the map in step.
//   markers: [{ id, lat, lon, color, text, label, pulse, size, onClick, draggable, onDragEnd(lat, lon) }]
//   circles: [{ lat, lon, radius, color, label, dashed, fill }]
//   lines:   [{ points: [[lat, lon]], color, weight, dashed, opacity }]
//   polygons:[{ points: [[lat, lon]], color, label, fill }]
//   edit:    { circle: { lat, lon, radius, color }, onCircle(lat, lon, radius) }      drag the centre or the edge
//            { line: [[lat, lon]], onLine(points) }                                   drag, add (drag a mid-dot) or remove (double-click) points
//            { polygon: [[lat, lon]], onPolygon(points) }                             the same for a free-shape area
// The buttons on the map switch between street map, satellite and hybrid, go full screen and find you.
import { truckMarkerHtml } from '@/lib/truckIcon';
import { useEffect, useRef, useState } from 'react';
import { Layers, Maximize2, Minimize2, LocateFixed } from 'lucide-react';
import 'leaflet/dist/leaflet.css';
import { useMe } from './api';

const INDIA = [22.9, 87.5];
const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services';
const BASES = {
  streets: { label: 'Map' },
  satellite: { label: 'Satellite' },
  hybrid: { label: 'Hybrid' },
};
// Google map pictures through the official Map Tiles API: one session per map style (Google keeps it two
// weeks; it is kept for this browser tab), tiles from tile.googleapis.com, and the copyright line Google
// gives for what is on screen. Used when the server hands out a browser key (GOOGLE_MAPS_BROWSER_KEY);
// if Google refuses, the map quietly goes back to OpenStreetMap and Esri.
const GTILE = 'https://tile.googleapis.com';
const GKIND = { streets: { mapType: 'roadmap' }, satellite: { mapType: 'satellite' }, hybrid: { mapType: 'satellite', layerTypes: ['layerRoadmap'] } };
const GDARK = [
  { elementType: 'geometry', stylers: [{ color: '#1f2630' }] },
  { elementType: 'labels.text.stroke', stylers: [{ color: '#1f2630' }] },
  { elementType: 'labels.text.fill', stylers: [{ color: '#9aa4b2' }] },
  { featureType: 'administrative', elementType: 'geometry.stroke', stylers: [{ color: '#4a5566' }] },
  { featureType: 'poi', elementType: 'geometry', stylers: [{ color: '#252e3a' }] },
  { featureType: 'poi.park', elementType: 'geometry', stylers: [{ color: '#1d3027' }] },
  { featureType: 'road', elementType: 'geometry', stylers: [{ color: '#343e4c' }] },
  { featureType: 'road', elementType: 'geometry.stroke', stylers: [{ color: '#202833' }] },
  { featureType: 'road.highway', elementType: 'geometry', stylers: [{ color: '#6b5a3e' }] },
  { featureType: 'road.highway', elementType: 'labels.text.fill', stylers: [{ color: '#e0c58f' }] },
  { featureType: 'transit', elementType: 'geometry', stylers: [{ color: '#2b3442' }] },
  { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#14202e' }] },
  { featureType: 'water', elementType: 'labels.text.fill', stylers: [{ color: '#516277' }] },
];
const gMemo = {};
let gBroken = false;
async function googleSession(key, kind, dark) {
  const id = `vgl_gs_${kind}${dark ? '_dark' : ''}_${key.slice(-8)}`;
  const now = Date.now() / 1000;
  let hit = gMemo[id];
  if (!hit) { try { hit = JSON.parse(window.sessionStorage.getItem(id) || 'null'); } catch { hit = null; } }
  if (hit?.session && Number(hit.expiry) - 3600 > now) return (gMemo[id] = hit);
  const make = async (extra) => {
    const res = await fetch(`${GTILE}/v1/createSession?key=${encodeURIComponent(key)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...GKIND[kind], language: 'en-US', region: 'IN', ...extra }) });
    if (!res.ok) throw new Error(`Google map session ${res.status}`);
    return res.json();
  };
  let s;
  try { s = await make(dark ? { styles: GDARK } : {}); } catch (e) { if (!dark) throw e; s = await make({}); }
  if (!s?.session) throw new Error('Google map session missing');
  hit = { session: s.session, expiry: Number(s.expiry) || now + 86400 };
  gMemo[id] = hit;
  try { window.sessionStorage.setItem(id, JSON.stringify(hit)); } catch { /* storage off */ }
  return hit;
}
const escapeHtml = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const handle = (Lf, color, size = 16, cls = '') => Lf.divIcon({ className: '', iconSize: [size, size], iconAnchor: [size / 2, size / 2], html: `<div class="edit-handle ${cls}" style="width:${size}px;height:${size}px;border-color:${color}"></div>` });
const eastOf = (lat, lon, m) => [lat, lon + m / (111320 * Math.cos((lat * Math.PI) / 180))];

export default function MapView({ markers = [], circles = [], lines = [], polygons = [], edit = null, onClick, fitKey, focus, center, zoom = 10, style, className = '', tools = true }) {
  const box = useRef(null);
  const el = useRef(null);
  const map = useRef(null);
  const group = useRef(null);
  const editGroup = useRef(null);
  const base = useRef({});
  const L = useRef(null);
  const clickRef = useRef(onClick);
  const editRef = useRef(edit);
  const lastFit = useRef(null);
  const note = useRef(null);
  const baseSeq = useRef(0);
  const layerRef = useRef('streets');
  const gAttr = useRef({ text: '', session: '', timer: null, on: false });
  const me = useMe();
  const gkey = me?.config?.googleMapsKey || '';
  const [layer, setLayer] = useState('streets');
  const [full, setFull] = useState(false);
  const [menu, setMenu] = useState(false);
  clickRef.current = onClick;
  editRef.current = edit;
  const urls = {
    streets: me?.config?.tileUrl || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    satellite: me?.config?.satelliteUrl || `${ESRI}/World_Imagery/MapServer/tile/{z}/{y}/{x}`,
  };

  const draw = () => {
    const Lf = L.current;
    if (!Lf || !map.current) return;
    group.current.clearLayers();
    const bounds = [];
    for (const ln of lines) {
      if (!ln.points || ln.points.length < 2) continue;
      Lf.polyline(ln.points, { color: ln.color || '#1d5fa6', weight: ln.weight || 4, opacity: ln.opacity ?? 0.85, dashArray: ln.dashed ? '8 8' : null, interactive: false }).addTo(group.current);
      if (ln.fit !== false) bounds.push(...ln.points);
    }
    for (const pg of polygons) {
      if (!pg.points || pg.points.length < 3) continue;
      const layer2 = Lf.polygon(pg.points, { color: pg.color || '#1d5fa6', weight: 2, dashArray: pg.dashed ? '6 6' : null, fillOpacity: pg.fill ?? 0.14, interactive: !!(pg.label || pg.onClick) }).addTo(group.current);
      if (pg.label) layer2.bindTooltip(pg.label, { direction: 'top', className: 'mk-label', permanent: !!pg.showLabel });
      if (pg.onClick) layer2.on('click', (e) => { Lf.DomEvent.stopPropagation(e); pg.onClick(pg); });
      if (pg.fit !== false) bounds.push(...pg.points);
    }
    for (const c of circles) {
      if (c.lat == null) continue;
      const layer2 = Lf.circle([c.lat, c.lon], { radius: c.radius || 300, color: c.color || '#1d5fa6', weight: 2, dashArray: c.dashed ? '6 6' : null, fillOpacity: c.fill ?? 0.12, interactive: !!(c.label || c.onClick) }).addTo(group.current);
      if (c.label) layer2.bindTooltip(c.label, { direction: 'top', className: 'mk-label', permanent: !!c.showLabel });
      if (c.onClick) layer2.on('click', (e) => { Lf.DomEvent.stopPropagation(e); c.onClick(c); });
      if (c.fit !== false) bounds.push([c.lat, c.lon]);
    }
    for (const m of markers) {
      if (m.lat == null) continue;
      const size = m.size || 26;
      const truckH = m.truck ? Math.max(28, Math.round(size * 1.25)) : 0;
      const icon = m.truck
        ? Lf.divIcon({ className: '', iconSize: [Math.max(truckH, 86), truckH + (m.tag ? 20 : 0)], iconAnchor: [Math.max(truckH, 86) / 2, truckH / 2], html: truckMarkerHtml({ color: m.color, course: m.course, tag: m.tag, pulse: m.pulse, height: truckH }) })
        : Lf.divIcon({
          className: '',
          iconSize: [size, size],
          iconAnchor: [size / 2, size / 2],
          html: `<div class="mk${m.pulse ? ' pulse' : ''}${m.draggable ? ' drag' : ''}" style="width:${size}px;height:${size}px;background:${m.color || '#15181b'}">${m.text || ''}</div>`,
        });
      const layer2 = Lf.marker([m.lat, m.lon], { icon, zIndexOffset: m.z || 0, keyboard: false, draggable: !!m.draggable }).addTo(group.current);
      if (m.label) layer2.bindTooltip(m.label, { direction: 'top', offset: [0, m.truck ? -truckH / 2 : -size / 2], className: 'mk-label', permanent: !!m.showLabel });
      if (m.onClick) layer2.on('click', (e) => { Lf.DomEvent.stopPropagation(e); m.onClick(m); });
      if (m.draggable && m.onDragEnd) layer2.on('dragend', () => { const p = layer2.getLatLng(); m.onDragEnd(p.lat, p.lng, m); });
      if (m.fit !== false) bounds.push([m.lat, m.lon]);
    }
    if (fitKey !== undefined && lastFit.current !== fitKey && bounds.length) {
      lastFit.current = fitKey;
      if (bounds.length === 1) map.current.setView(bounds[0], 14, { animate: false });
      else map.current.fitBounds(bounds, { padding: [70, 70], maxZoom: 15, animate: false });
    }
  };

  // Handles for changing a shape by dragging. Nothing is redrawn while a handle is held,
  // so the drag is smooth; the page is told the new shape when the handle is let go.
  const drawEdit = () => {
    const Lf = L.current;
    const ed = editRef.current;
    if (!Lf || !map.current) return;
    editGroup.current.clearLayers();
    if (!ed) return;
    if (ed.circle?.lat != null) {
      const c = ed.circle;
      const color = c.color || '#4b5cf0';
      let ctr = [c.lat, c.lon];
      let r = c.radius || 300;
      const ring = Lf.circle(ctr, { radius: r, color, weight: 2.5, dashArray: '7 6', fillOpacity: 0.16, interactive: false }).addTo(editGroup.current);
      const mid = Lf.marker(ctr, { icon: handle(Lf, color, 22, 'centre'), draggable: true, zIndexOffset: 1000 }).addTo(editGroup.current);
      const edge = Lf.marker(eastOf(ctr[0], ctr[1], r), { icon: handle(Lf, color, 16, 'edge'), draggable: true, zIndexOffset: 1001 }).addTo(editGroup.current);
      mid.bindTooltip('Drag to move', { direction: 'top', offset: [0, -12], className: 'mk-label' });
      edge.bindTooltip('Drag to resize', { direction: 'right', offset: [10, 0], className: 'mk-label' });
      mid.on('drag', () => { const p = mid.getLatLng(); ctr = [p.lat, p.lng]; ring.setLatLng(p); edge.setLatLng(eastOf(p.lat, p.lng, r)); });
      edge.on('drag', () => { r = Math.max(50, Math.round(map.current.distance(mid.getLatLng(), edge.getLatLng()))); ring.setRadius(r); edge.setTooltipContent(`${r} m`); });
      const done = () => ed.onCircle?.(+ctr[0].toFixed(6), +ctr[1].toFixed(6), r);
      mid.on('dragend', done);
      edge.on('dragend', done);
    }
    const path = ed.line || ed.polygon;
    if (path) {
      const closed = !!ed.polygon;
      const color = closed ? '#c4311d' : '#4b5cf0';
      let pts = path.map((p) => [p[0], p[1]]);
      const shape = closed ? Lf.polygon(pts, { color, weight: 3, fillOpacity: 0.15, dashArray: '7 6', interactive: false }) : Lf.polyline(pts, { color, weight: 4, dashArray: '7 6', interactive: false });
      shape.addTo(editGroup.current);
      const send = () => (closed ? ed.onPolygon : ed.onLine)?.(pts.map((p) => [+p[0].toFixed(6), +p[1].toFixed(6)]));
      pts.forEach((p, i) => {
        const v = Lf.marker(p, { icon: handle(Lf, color, 15), draggable: true, zIndexOffset: 1000 }).addTo(editGroup.current);
        v.on('drag', () => { const q = v.getLatLng(); pts[i] = [q.lat, q.lng]; shape.setLatLngs(pts); });
        v.on('dragend', send);
        v.on('dblclick', (e) => { Lf.DomEvent.stopPropagation(e); if (pts.length > (closed ? 3 : 2)) { pts = pts.filter((_, k) => k !== i); send(); } });
      });
      // A small dot half-way along each side: drag it to bend the line there.
      const n = closed ? pts.length : pts.length - 1;
      for (let i = 0; i < n; i++) {
        const a = pts[i], b = pts[(i + 1) % pts.length];
        const m = Lf.marker([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], { icon: handle(Lf, color, 11, 'mid'), draggable: true }).addTo(editGroup.current);
        m.on('dragstart', () => { pts.splice(i + 1, 0, [m.getLatLng().lat, m.getLatLng().lng]); });
        m.on('drag', () => { const q = m.getLatLng(); pts[i + 1] = [q.lat, q.lng]; shape.setLatLngs(pts); });
        m.on('dragend', send);
      }
    }
  };

  // The map library loads after the first render, so always call the newest draw().
  const drawRef = useRef(draw);
  drawRef.current = draw;
  const googleCopyrightRef = useRef(null);
  const editDrawRef = useRef(drawEdit);
  editDrawRef.current = drawEdit;

  // The Google copyright line follows what is on screen (Google's rules); the logo rule is met with the
  // words "Google Maps", which Google allows where space is short.
  const setGoogleText = (text) => {
    const ctl = map.current?.attributionControl;
    if (!ctl) return;
    if (gAttr.current.text) ctl.removeAttribution(gAttr.current.text);
    gAttr.current.text = text;
    if (text) ctl.addAttribution(text);
  };
  const googleCopyright = () => {
    clearTimeout(gAttr.current.timer);
    gAttr.current.timer = setTimeout(async () => {
      const m = map.current;
      const session = gAttr.current.session;
      if (!m || !session || !gAttr.current.on) return;
      const b = m.getBounds();
      const c = (v, lim) => Math.max(-lim + 1e-6, Math.min(lim - 1e-6, v)).toFixed(6);
      const q = new URLSearchParams({ session, key: gkey, zoom: String(Math.round(m.getZoom())), north: c(b.getNorth(), 90), south: c(b.getSouth(), 90), east: c(b.getEast(), 180), west: c(b.getWest(), 180) });
      try {
        const j = await fetch(`${GTILE}/tile/v1/viewport?${q}`).then((r) => r.json());
        if (gAttr.current.on && gAttr.current.session === session) setGoogleText(`Google Maps${j?.copyright ? ` &middot; ${escapeHtml(j.copyright)}` : ''}`);
      } catch { /* keep the words already shown */ }
    }, 600);
  };

  const setBase = (name) => {
    const Lf = L.current;
    if (!Lf || !map.current) return;
    const seq = ++baseSeq.current;
    layerRef.current = name;
    box.current?.classList.toggle('sat', name !== 'streets');
    const clear = () => { for (const t of Object.values(base.current)) map.current?.removeLayer(t); base.current = {}; };
    const make = (url, attribution, extra = {}) => {
      const t = Lf.tileLayer(url, { maxZoom: 19, maxNativeZoom: 19, attribution, referrerPolicy: 'strict-origin-when-cross-origin', ...extra });
      // If the map picture cannot be fetched (no internet, or the map service refuses), say so instead of a blank map.
      let bad = 0, good = 0;
      t.on('tileload', () => { good++; if (note.current) note.current.style.display = 'none'; });
      t.on('tileerror', () => { bad++; if (bad >= 6 && !good && note.current) note.current.style.display = 'block'; });
      return t;
    };
    if (gkey && !gBroken && GKIND[name]) {
      const dark = name === 'streets' && document.documentElement.classList.contains('glass');
      googleSession(gkey, name, dark).then((sess) => {
        if (seq !== baseSeq.current || !map.current) return;
        clear();
        const t = make(`${GTILE}/v1/2dtiles/{z}/{x}/{y}?session=${encodeURIComponent(sess.session)}&key=${encodeURIComponent(gkey)}`, '', { maxZoom: 20, maxNativeZoom: name === 'streets' ? 20 : 19 });
        // A key that Google refuses for tiles (wrong website on the key, API switched off): back to the free maps.
        let good = 0, bad = 0;
        t.on('tileload', () => { good++; });
        t.on('tileerror', () => { bad++; if (bad >= 6 && !good) { gBroken = true; if (seq === baseSeq.current) setBase(layerRef.current); } });
        base.current = { 0: t };
        t.addTo(map.current).bringToBack();
        gAttr.current.on = true;
        gAttr.current.session = sess.session;
        setGoogleText('Google Maps');
        googleCopyright();
      }).catch(() => { gBroken = true; if (seq === baseSeq.current) setBase(name); });
      return;
    }
    clear();
    gAttr.current.on = false;
    setGoogleText('');
    const sat = 'Imagery &copy; Esri, Maxar, Earthstar Geographics';
    const list = name === 'streets' ? [make(urls.streets, '&copy; OpenStreetMap contributors', { className: 'tiles-street' })]
      : name === 'satellite' ? [make(urls.satellite, sat, { maxNativeZoom: 18 })]
      : [make(urls.satellite, sat, { maxNativeZoom: 18 }), make(`${ESRI}/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}`, '', { maxNativeZoom: 18, opacity: 0.9 }), make(`${ESRI}/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}`, '', { maxNativeZoom: 18 })];
    base.current = Object.fromEntries(list.map((t, i) => [i, t]));
    list.forEach((t) => t.addTo(map.current).bringToBack());
  };
  const setBaseRef = useRef(setBase);
  setBaseRef.current = setBase;
  googleCopyrightRef.current = googleCopyright;
  // The Google key arrives with the signed-in settings, which may come after the map was made.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (map.current) setBase(layerRef.current); }, [gkey]);

  useEffect(() => {
    let dead = false;
    (async () => {
      const mod = await import('leaflet');
      if (dead || !el.current || map.current) return;
      const Lf = mod.default || mod;
      L.current = Lf;
      map.current = Lf.map(el.current, { center: center || INDIA, zoom, zoomControl: true, attributionControl: true });
      let saved = 'streets';
      try { saved = window.localStorage.getItem('vgl_layer') || 'streets'; } catch { /* storage off */ }
      if (!BASES[saved]) saved = 'streets';
      setLayer(saved);
      setBase(saved);
      group.current = Lf.layerGroup().addTo(map.current);
      editGroup.current = Lf.layerGroup().addTo(map.current);
      map.current.on('click', (e) => clickRef.current?.(e.latlng.lat, e.latlng.lng));
      map.current.on('moveend', () => { if (gAttr.current.on) googleCopyrightRef.current(); });
      drawRef.current();
      editDrawRef.current();
      setTimeout(() => { if (!map.current) return; map.current.invalidateSize({ animate: false }); drawRef.current(); }, 250);
    })();
    const onFs = () => { setFull(!!document.fullscreenElement); setTimeout(() => map.current?.invalidateSize(), 200); };
    document.addEventListener('fullscreenchange', onFs);
    // Dark glass on or off: the Google street map has its own dark style, so it is fetched again.
    let wasDark = document.documentElement.classList.contains('glass');
    const theme = new MutationObserver(() => {
      const dark = document.documentElement.classList.contains('glass');
      if (dark === wasDark) return;
      wasDark = dark;
      if (gAttr.current.on && layerRef.current === 'streets') setBaseRef.current('streets');
    });
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => {
      dead = true;
      theme.disconnect();
      clearTimeout(gAttr.current.timer);
      document.removeEventListener('fullscreenchange', onFs);
      // Stop any moving animation first: removing a map mid-zoom leaves Leaflet calling into a dead map.
      const m = map.current;
      map.current = null;
      if (m) { try { m.stop(); m.off(); m.remove(); } catch { /* already gone */ } }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(draw, [JSON.stringify([markers.map((m) => [m.id, m.lat, m.lon, m.color, m.text, m.pulse, m.label, m.draggable, m.truck, m.course, m.tag, m.size]), circles.map((c) => [c.lat, c.lon, c.radius, c.color, c.label, c.fill, c.dashed]), polygons.map((p) => [p.points, p.color, p.label]), lines.map((l) => [l.points?.length, l.color, l.points?.[0], l.points?.[l.points.length - 1]]), fitKey])]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(drawEdit, [JSON.stringify([edit?.circle, edit?.line, edit?.polygon])]);

  useEffect(() => {
    if (focus?.lat != null && map.current) map.current.setView([focus.lat, focus.lon], Math.max(map.current.getZoom(), focus.zoom || 14));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus?.key]);

  const pick = (name) => {
    setLayer(name);
    setMenu(false);
    setBase(name);
    try { window.localStorage.setItem('vgl_layer', name); } catch { /* storage off */ }
  };
  const fullscreen = () => {
    const p = document.fullscreenElement ? document.exitFullscreen?.() : box.current?.requestFullscreen?.();
    p?.catch?.(() => {});
  };
  const locate = () => navigator.geolocation?.getCurrentPosition((p) => {
    const Lf = L.current;
    if (!Lf || !map.current) return;
    const at = [p.coords.latitude, p.coords.longitude];
    Lf.circleMarker(at, { radius: 8, color: '#fff', weight: 3, fillColor: '#4b5cf0', fillOpacity: 1 }).addTo(editGroup.current).bindTooltip('You are here', { className: 'mk-label' });
    map.current.setView(at, Math.max(map.current.getZoom(), 15));
  }, () => {}, { enableHighAccuracy: true, timeout: 10000 });

  return (
    <div ref={box} className={`mapbox${full ? ' full' : ''}`} style={{ position: 'relative', width: '100%', height: '100%', ...style }}>
      <div ref={el} className={`map ${className}`} style={{ cursor: onClick ? 'crosshair' : undefined }} />
      {tools ? (
        <div className="map-tools">
          <div className="map-layers">
            <button type="button" title="Map style" aria-label="Map style" onClick={() => setMenu((v) => !v)} className={menu ? 'on' : ''}><Layers size={16} /><span>{BASES[layer].label}</span></button>
            {menu ? <div className="map-menu">{Object.entries(BASES).map(([k, v]) => <button key={k} type="button" className={layer === k ? 'on' : ''} onClick={() => pick(k)} data-testid={`layer-${k}`}><i className={`sw ${k}`} />{v.label}</button>)}</div> : null}
          </div>
          <button type="button" title={full ? 'Leave full screen' : 'Full screen'} aria-label="Full screen" onClick={fullscreen}>{full ? <Minimize2 size={16} /> : <Maximize2 size={16} />}</button>
          <button type="button" title="Show where I am" aria-label="Show where I am" onClick={locate}><LocateFixed size={16} /></button>
        </div>
      ) : null}
      <div ref={note} className="map-note" style={{ display: 'none' }}>The map picture is not loading. Check the internet connection. Trucks, places and routes are still shown in the right positions.</div>
    </div>
  );
}
