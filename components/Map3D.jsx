'use client';
// The bird's-eye view: satellite pictures draped over the real ground height (3D), with places standing up
// as coloured columns, routes flowing, trucks and patrols as live tags. Built on MapLibre (no key needed).
//   sites, zones, routes: as from /api/places      trucks: [{ id, lat, lon, plate, kind: ok|stop|flag|crit, label }]
//   patrols: [{ id, lat, lon, name }]                flows: [{ from: {lat, lon}, to: {lat, lon}, n }]
//   trails:  [{ id, color, points: [[lat, lon]] }]   pins: [{ id, lat, lon, kind, title }]
import { truckSvg, TRUCK_COLOR } from '@/lib/truckIcon';
import { useEffect, useRef, useState } from 'react';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useMe } from './api';
import { googleSession, googleTileUrl, googleCopyright, googleRefused, markGoogleRefused } from '@/lib/googleTiles';
// The dark glass look wants a warm charcoal night instead of navy.
const GLASS = () => typeof document !== 'undefined' && document.documentElement.classList.contains('glass');

const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services';
const EMPTY = { type: 'FeatureCollection', features: [] };
const ZCOLOR = { RED: '#ff3b4f', REST: '#21c78a', NOENTRY: '#ff9f1a', CHECKPOST: '#a6b0c3', DEADZONE: '#c9925a', WEIGH: '#26c6da' };
const ZHEIGHT = { RED: 170, REST: 55, NOENTRY: 110, CHECKPOST: 70, DEADZONE: 35, WEIGH: 75 };
const DASH = [[0, 4, 3], [0.5, 4, 2.5], [1, 4, 2], [1.5, 4, 1.5], [2, 4, 1], [2.5, 4, 0.5], [3, 4, 0], [0, 0.5, 3, 3.5], [0, 1, 3, 3], [0, 1.5, 3, 2.5], [0, 2, 3, 2], [0, 2.5, 3, 1.5], [0, 3, 3, 1], [0, 3.5, 3, 0.5]];

export function ring(lat, lon, r, n = 56) {
  const out = [];
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * 2 * Math.PI;
    out.push([lon + (r * Math.sin(a)) / (111320 * Math.cos((lat * Math.PI) / 180)), lat + (r * Math.cos(a)) / 111320]);
  }
  return out;
}
const shapeOf = (z) => (z.points?.length >= 3 ? [...z.points.map((p) => [p[1], p[0]]), [z.points[0][1], z.points[0][0]]] : ring(z.lat, z.lon, z.radiusM || 300));
function arc(a, b, n = 40) {
  const mx = (a.lon + b.lon) / 2, my = (a.lat + b.lat) / 2;
  const dx = b.lon - a.lon, dy = b.lat - a.lat;
  const cx = mx - dy * 0.22, cy = my + dx * 0.22;
  const out = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    out.push([(1 - t) * (1 - t) * a.lon + 2 * (1 - t) * t * cx + t * t * b.lon, (1 - t) * (1 - t) * a.lat + 2 * (1 - t) * t * cy + t * t * b.lat]);
  }
  return out;
}

function style(satUrl, demUrl) {
  const dem = demUrl && demUrl !== 'off';
  const geo = { type: 'geojson', data: EMPTY };
  return {
    version: 8,
    sources: {
      sat: { type: 'raster', tiles: [satUrl || `${ESRI}/World_Imagery/MapServer/tile/{z}/{y}/{x}`], tileSize: 256, maxzoom: 18, attribution: 'Imagery © Esri, Maxar, Earthstar Geographics' },
      roads: { type: 'raster', tiles: [`${ESRI}/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}`], tileSize: 256, maxzoom: 18 },
      labels: { type: 'raster', tiles: [`${ESRI}/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}`], tileSize: 256, maxzoom: 18 },
      osm: { type: 'raster', tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'], tileSize: 256, maxzoom: 19, attribution: '© OpenStreetMap contributors' },
      ...(dem ? { dem: { type: 'raster-dem', tiles: [demUrl], encoding: 'terrarium', tileSize: 256, maxzoom: 14, attribution: 'Terrain: Mapzen / AWS Open Data' } } : {}),
      zones: geo, sites: geo, routes: geo, flows: geo, trails: geo,
    },
    layers: [
      { id: 'bg', type: 'background', paint: { 'background-color': GLASS() ? '#1d1e1a' : '#0b1030' } },
      { id: 'osm', type: 'raster', source: 'osm', layout: { visibility: 'none' } },
      { id: 'sat', type: 'raster', source: 'sat', paint: { 'raster-contrast': 0.08, 'raster-saturation': -0.08 } },
      { id: 'roads', type: 'raster', source: 'roads', paint: { 'raster-opacity': 0.75 } },
      { id: 'labels', type: 'raster', source: 'labels' },
      { id: 'zones-floor', type: 'fill', source: 'zones', paint: { 'fill-color': ['get', 'color'], 'fill-opacity': 0.2 } },
      { id: 'zones-edge', type: 'line', source: 'zones', paint: { 'line-color': ['get', 'color'], 'line-width': 2 } },
      { id: 'routes-glow', type: 'line', source: 'routes', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': GLASS() ? '#ff7a45' : '#7c8cff', 'line-width': 12, 'line-opacity': 0.28, 'line-blur': 5 } },
      { id: 'routes', type: 'line', source: 'routes', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': GLASS() ? '#ffc2a3' : '#b9c3ff', 'line-width': 3.5 } },
      { id: 'routes-flow', type: 'line', source: 'routes', paint: { 'line-color': '#ffffff', 'line-width': 3.5, 'line-dasharray': DASH[0] } },
      { id: 'flows', type: 'line', source: 'flows', layout: { 'line-cap': 'round' }, paint: { 'line-color': '#ffd24a', 'line-width': ['interpolate', ['linear'], ['get', 'n'], 1, 2.5, 12, 9], 'line-opacity': 0.9 } },
      { id: 'trails', type: 'line', source: 'trails', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': 3.5, 'line-opacity': 0.9 } },
      { id: 'sites-3d', type: 'fill-extrusion', source: 'sites', paint: { 'fill-extrusion-color': GLASS() ? '#ec5a2e' : '#5b6cff', 'fill-extrusion-height': ['get', 'h'], 'fill-extrusion-opacity': 0.45 } },
      { id: 'zones-3d', type: 'fill-extrusion', source: 'zones', paint: { 'fill-extrusion-color': ['get', 'color'], 'fill-extrusion-height': ['get', 'h'], 'fill-extrusion-opacity': 0.42 } },
    ],
    ...(dem ? { terrain: { source: 'dem', exaggeration: 1.5 } } : {}),
    sky: GLASS() ? { 'sky-color': '#1d1e1a', 'horizon-color': '#6b5340', 'fog-color': '#1d1e1a', 'sky-horizon-blend': 0.6, 'horizon-fog-blend': 0.5, 'fog-ground-blend': 0.75 } : { 'sky-color': '#0b1030', 'horizon-color': '#3b4a9e', 'fog-color': '#0b1030', 'sky-horizon-blend': 0.6, 'horizon-fog-blend': 0.5, 'fog-ground-blend': 0.75 },
  };
}

export default function Map3D({ sites = [], zones = [], routes = [], trucks = [], patrols = [], flows = [], trails = [], pins = [], onPick, focus, threeD = true, base = 'hybrid', tour = false, orbit = false, fitKey, onTourEnd }) {
  const el = useRef(null);
  const map = useRef(null);
  const lib = useRef(null);
  const ready = useRef(false);
  const marks = useRef(new Map());
  const pickRef = useRef(onPick);
  const props = useRef({});
  const [problem, setProblem] = useState('');
  const [tilesBad, setTilesBad] = useState(false);
  const me = useMe();
  const demOff = useRef(false);
  pickRef.current = onPick;
  props.current = { sites, zones, routes, trucks, patrols, flows, trails, pins };
  const view = useRef({ base, threeD });
  view.current = { base, threeD };
  const gkey = me?.config?.googleMapsKey || '';
  const gkeyRef = useRef(gkey);
  gkeyRef.current = gkey;
  const gOn = useRef('');
  const gTimer = useRef(null);
  const [gWords, setGWords] = useState('');
  const [gShown, setGShown] = useState(false);
  const gCtl = useRef(null);

  // Google's copyright words for what is on screen (Google's rules), shown in the corner.
  const googleWords = () => {
    clearTimeout(gTimer.current);
    gTimer.current = setTimeout(async () => {
      const m = map.current;
      const session = gOn.current;
      if (!m || !session) return;
      const b = m.getBounds();
      try { setGWords(await googleCopyright(gkeyRef.current, session, { north: b.getNorth(), south: b.getSouth(), east: b.getEast(), west: b.getWest() }, m.getZoom() + 1)); } catch { /* keep */ }
    }, 600);
  };

  // With a Google key: Google satellite with road and place names (or the Google road map), drawn under
  // the places and trucks. If Google refuses, back to the free satellite pictures.
  const applyGoogle = (b) => {
    const m = map.current;
    const key = gkeyRef.current;
    // Map = Google road map; Satellite + names = Google satellite with names; Satellite = the bare photo.
    const kind = b === 'streets' ? 'roadmap' : b === 'satellite' ? 'satplain' : 'satellite';
    const vis = (id, on) => { try { if (m.getLayer(id)) m.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none'); } catch { /* not ready */ } };
    googleSession(key, kind).then((sess) => {
      if (!map.current || view.current.base !== b) return;
      const id = `g-${kind}`;
      if (!m.getSource(id)) {
        m.addSource(id, { type: 'raster', tiles: [googleTileUrl(key, sess.session)], tileSize: 256, maxzoom: kind === 'roadmap' ? 20 : 19 });
        m.addLayer({ id, type: 'raster', source: id }, 'zones-floor');
      }
      for (const l of ['osm', 'sat', 'roads', 'labels']) vis(l, false);
      for (const k of ['roadmap', 'satellite', 'satplain']) vis(`g-${k}`, k === kind);
      gOn.current = sess.session;
      setGShown(true);
      googleWords();
    }).catch(() => { markGoogleRefused(); gOn.current = ''; setGShown(false); setGWords(''); applyBase(); });
  };

  const applyBase = () => {
    const m = map.current;
    if (!m || !ready.current) return;
    const b = view.current.base;
    if (gkeyRef.current && !googleRefused()) { applyGoogle(b); return; }
    const vis = (id, on) => { try { if (m.getLayer(id)) m.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none'); } catch { /* not ready */ } };
    for (const k of ['roadmap', 'satellite', 'satplain']) vis(`g-${k}`, false);
    gOn.current = '';
    setGShown(false);
    vis('osm', b === 'streets');
    vis('sat', b !== 'streets');
    vis('roads', b === 'hybrid');
    vis('labels', b === 'hybrid');
  };
  const applyDepth = (animate = true) => {
    const m = map.current;
    if (!m || !ready.current) return;
    const on = view.current.threeD;
    try { m.setTerrain(on && !demOff.current && m.getSource('dem') ? { source: 'dem', exaggeration: 1.5 } : null); } catch { /* not ready */ }
    for (const id of ['zones-3d', 'sites-3d']) { try { m.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none'); } catch { /* not ready */ } }
    if (animate) m.easeTo({ pitch: on ? 58 : 0, bearing: on ? m.getBearing() || -18 : 0, duration: 900 });
  };

  // ---- data onto the map ----
  const drawData = () => {
    const m = map.current;
    if (!m || !ready.current) return;
    const p = props.current;
    const F = (geometry, properties = {}) => ({ type: 'Feature', geometry, properties });
    m.getSource('zones')?.setData({ type: 'FeatureCollection', features: p.zones.map((z) => F({ type: 'Polygon', coordinates: [shapeOf(z)] }, { color: ZCOLOR[z.kind] || '#8899ff', h: ZHEIGHT[z.kind] || 60, name: z.name })) });
    m.getSource('sites')?.setData({ type: 'FeatureCollection', features: p.sites.map((s) => F({ type: 'Polygon', coordinates: [ring(s.lat, s.lon, s.radiusM || 300)] }, { h: 90, name: s.name })) });
    m.getSource('routes')?.setData({ type: 'FeatureCollection', features: p.routes.filter((r) => r.points?.length > 1).map((r) => F({ type: 'LineString', coordinates: r.points.map((q) => [q[1], q[0]]) })) });
    m.getSource('flows')?.setData({ type: 'FeatureCollection', features: p.flows.filter((f) => f.from?.lat != null && f.to?.lat != null).map((f) => F({ type: 'LineString', coordinates: arc(f.from, f.to) }, { n: f.n })) });
    m.getSource('trails')?.setData({ type: 'FeatureCollection', features: p.trails.filter((t) => t.points?.length > 1).map((t) => F({ type: 'LineString', coordinates: t.points.map((q) => [q[1], q[0]]) }, { color: t.color || '#ffffff' })) });
  };

  // ---- trucks, patrols, place names: HTML tags that are moved, not rebuilt ----
  const drawTags = () => {
    const m = map.current;
    const ml = lib.current;
    if (!m || !ml) return;
    const p = props.current;
    const want = new Map();
    for (const t of p.trucks) if (t.lat != null) want.set(`t:${t.id}`, { ...t, type: 'truck' });
    for (const x of p.patrols) if (x.lat != null) want.set(`p:${x.id}`, { ...x, type: 'patrol' });
    for (const s of p.sites) want.set(`s:${s._id}`, { id: s._id, lat: s.lat, lon: s.lon, type: 'site', label: s.name, sub: s.sub });
    for (const f of p.flows) if (f.from?.lat != null && f.to?.lat != null) want.set(`f:${f.key}`, { id: f.key, lat: (f.from.lat + f.to.lat) / 2 + (f.to.lon - f.from.lon) * 0.11, lon: (f.from.lon + f.to.lon) / 2 - (f.to.lat - f.from.lat) * 0.11, type: 'flow', label: String(f.n) });
    for (const x of p.pins) want.set(`a:${x.id}`, { ...x, type: 'pin' });
    for (const [k, mk] of marks.current) if (!want.has(k)) { mk.marker.remove(); marks.current.delete(k); }
    for (const [k, d] of want) {
      const html = d.type === 'truck' ? `<div class="tk ${d.kind || 'ok'}${d.sel ? ' sel' : ''}"><i class="tk-ico" style="transform:rotate(${Math.round((d.course || 0) - (m.getBearing ? m.getBearing() : 0))}deg)">${truckSvg(d.sel ? TRUCK_COLOR.sel : TRUCK_COLOR[d.kind] || TRUCK_COLOR.ok, 34)}</i><b>${d.plate}</b>${d.label ? `<small>${d.label}</small>` : ''}</div>`
        : d.type === 'patrol' ? `<div class="pt"><i>P</i><b>${d.name}</b></div>`
        : d.type === 'flow' ? `<div class="fl">${d.label} <small>on the way</small></div>`
        : d.type === 'pin' ? `<div class="pin ${d.kind || ''}" title="${(d.title || '').replace(/"/g, '&quot;')}"></div>`
        : `<div class="st"><b>${d.label}</b>${d.sub ? `<small>${d.sub}</small>` : ''}</div>`;
      const have = marks.current.get(k);
      if (have) {
        if (have.html !== html) { have.el.innerHTML = html; have.html = html; }
        have.marker.setLngLat([d.lon, d.lat]);
        continue;
      }
      const node = document.createElement('div');
      node.className = `m3-${d.type}`;
      node.innerHTML = html;
      if (d.type === 'truck' || d.type === 'pin') node.addEventListener('click', (e) => { e.stopPropagation(); pickRef.current?.(d.type === 'truck' ? d.id : d.tripId, d); });
      const marker = new ml.Marker({ element: node, anchor: d.type === 'truck' || d.type === 'patrol' ? 'bottom' : 'center' }).setLngLat([d.lon, d.lat]).addTo(m);
      marks.current.set(k, { marker, el: node, html });
    }
  };

  // ---- set up once ----
  useEffect(() => {
    let dead = false;
    let dashTimer = null;
    (async () => {
      let ml;
      try {
        ml = (await import('maplibre-gl')).default;
      } catch {
        setProblem('The 3D map could not be loaded.');
        return;
      }
      if (dead || !el.current) return;
      lib.current = ml;
      let m;
      try {
        m = new ml.Map({ container: el.current, style: style(me?.config?.satelliteUrl, me?.config?.terrainUrl ?? 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'), center: [87.2, 23.58], zoom: 9.5, pitch: threeD ? 58 : 0, bearing: threeD ? -18 : 0, maxPitch: 80, attributionControl: false, fadeDuration: 150 });
      } catch {
        setProblem('This browser cannot draw the 3D view (WebGL is switched off or not supported). The other maps still work.');
        return;
      }
      map.current = m;
      m.addControl(new ml.NavigationControl({ visualizePitch: true }), 'bottom-right');
      m.addControl(new ml.ScaleControl({ unit: 'metric' }), 'bottom-left');
      // Google's credit sits with the scale bar, above the page's own buttons.
      m.addControl({ onAdd: () => { const d = document.createElement('div'); d.className = 'maplibregl-ctrl g3d-attr'; d.style.display = 'none'; gCtl.current = d; return d; }, onRemove: () => { gCtl.current?.remove(); gCtl.current = null; } }, 'bottom-left');
      m.addControl(new ml.AttributionControl({ compact: true }), 'bottom-left');
      setTimeout(() => el.current?.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show'), 50);
      if (fitWanted.current != null) fitNow();
      let bad = 0, good = 0;
      let demBad = 0, demGood = 0;
      m.on('sourcedata', (e) => { if (e.sourceId === 'dem' && e.isSourceLoaded) demGood++; });
      // Hills are a nice extra: if their pictures cannot be fetched, carry on flat instead of failing again and again.
      m.on('error', (e) => { if (e?.sourceId === 'dem' && !demGood && ++demBad >= 3 && !demOff.current) { demOff.current = true; try { m.setTerrain(null); } catch { /* ignore */ } } });
      let gBad = 0, gGood = 0;
      m.on('sourcedata', (e) => { if (/^g-/.test(e.sourceId || '') && e.isSourceLoaded) gGood++; });
      m.on('error', (e) => { if (/^g-/.test(e?.sourceId || '') && !gGood && ++gBad >= 6 && !googleRefused()) { markGoogleRefused(); applyBase(); } });
      m.on('moveend', () => { if (gOn.current) googleWords(); });
      m.on('error', (e) => { if (e?.sourceId === 'sat' || e?.sourceId === 'osm' || /tile|fetch|Failed/i.test(String(e?.error?.message || ''))) { bad++; if (bad > 8 && !good) setTilesBad(true); } });
      m.on('sourcedata', (e) => { if (e.sourceId === 'sat' && e.isSourceLoaded) { good++; setTilesBad(false); } });
      // The style is ready as soon as its sources exist; tiles may still be loading (or failing, offline).
      const onStyle = () => {
        if (ready.current || !m.getSource('zones')) return;
        ready.current = true;
        applyBase();
        applyDepth(false);
        drawData();
      };
      m.on('styledata', onStyle);
      // Trucks keep pointing the way they drive when the map is turned.
      m.on('rotate', () => drawTags());
      m.on('load', onStyle);
      drawTags();
      {
        let i = 0;
        dashTimer = setInterval(() => {
          if (document.hidden || !map.current) return;
          i = (i + 1) % DASH.length;
          try { m.setPaintProperty('routes-flow', 'line-dasharray', DASH[i]); } catch { /* style not ready */ }
        }, 90);
      }
    })();
    return () => {
      dead = true;
      clearInterval(dashTimer);
      clearTimeout(gTimer.current);
      for (const mk of marks.current.values()) mk.marker.remove();
      marks.current.clear();
      map.current?.remove();
      map.current = null;
      ready.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(drawData, [zones, sites, routes, flows, trails]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(drawTags, [trucks, patrols, sites, flows, pins]);

  useEffect(() => {
    const d = gCtl.current;
    if (!d) return;
    d.style.display = gShown ? '' : 'none';
    d.textContent = `Google Maps${gWords ? ` · ${gWords}` : ''}`;
  }, [gShown, gWords]);

  // ---- picture: satellite with names, satellite only, or street map ----
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(applyBase, [base, gkey]);

  // ---- 3D on or off ----
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => applyDepth(true), [threeD]);

  // ---- frame everything when asked (as soon as the map exists; pictures need not have loaded) ----
  const fitWanted = useRef(null);
  const fitNow = () => {
    const m = map.current;
    if (!m) return;
    fitWanted.current = null;
    const { sites, trucks, zones } = props.current;
    {
      const pts = [...sites.map((s) => [s.lon, s.lat]), ...trucks.filter((t) => t.lat != null).map((t) => [t.lon, t.lat]), ...zones.map((z) => [z.lon, z.lat])];
      if (!pts.length) return;
      const lons = pts.map((q) => q[0]), lats = pts.map((q) => q[1]);
      const wide = el.current?.clientWidth > 900;
      m.fitBounds([[Math.min(...lons), Math.min(...lats)], [Math.max(...lons), Math.max(...lats)]], { padding: { top: 150, bottom: 110, left: 70, right: wide ? 400 : 40 }, maxZoom: 14, duration: 1400, bearing: m.getBearing(), pitch: view.current.threeD ? 58 : 0 });
    }
  };
  useEffect(() => {
    if (fitKey == null) return;
    fitWanted.current = fitKey;
    if (map.current) fitNow();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitKey]);

  // ---- fly to one truck or place ----
  useEffect(() => {
    const m = map.current;
    if (!m || focus?.lat == null) return;
    m.flyTo({ center: [focus.lon, focus.lat], zoom: focus.zoom || 15, pitch: threeD ? 64 : 0, bearing: threeD ? (m.getBearing() + 35) % 360 : 0, speed: 0.9, curve: 1.5, essential: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus?.key]);

  // ---- tour: visit each truck in turn, flagged ones first ----
  useEffect(() => {
    const m = map.current;
    if (!m || !tour) return undefined;
    let stop = false;
    let timer = null;
    let i = 0;
    const stopTour = () => { stop = true; clearTimeout(timer); onTourEnd?.(); };
    const step = () => {
      if (stop) return;
      const list = [...props.current.trucks].filter((t) => t.lat != null).sort((a, b) => (b.kind === 'crit') - (a.kind === 'crit') || (b.kind === 'flag') - (a.kind === 'flag'));
      const stops = list.length ? list : props.current.sites;
      if (!stops.length) return;
      const t = stops[i % stops.length];
      i++;
      m.flyTo({ center: [t.lon, t.lat], zoom: 14.6, pitch: threeD ? 66 : 0, bearing: threeD ? (i * 47) % 360 : 0, speed: 0.55, curve: 1.6, essential: true });
      timer = setTimeout(step, 9000);
    };
    step();
    const user = () => stopTour();
    m.getCanvas().addEventListener('pointerdown', user);
    m.getCanvas().addEventListener('wheel', user, { passive: true });
    return () => {
      stop = true;
      clearTimeout(timer);
      m.getCanvas()?.removeEventListener('pointerdown', user);
      m.getCanvas()?.removeEventListener('wheel', user);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tour, threeD]);

  // ---- orbit: turn slowly around the middle of the screen ----
  useEffect(() => {
    const m = map.current;
    if (!m || !orbit) return undefined;
    let raf = 0;
    let last = performance.now();
    const spin = (now) => {
      const dt = now - last;
      last = now;
      if (!m.isMoving() || m.isRotating()) m.setBearing((m.getBearing() + dt * 0.006) % 360);
      raf = requestAnimationFrame(spin);
    };
    raf = requestAnimationFrame(spin);
    return () => cancelAnimationFrame(raf);
  }, [orbit]);

  return (
    <div className="map3d">
      <div ref={el} className="map3d-canvas" />
      {problem ? <div className="map3d-problem">{problem}</div> : null}
      {tilesBad && !problem ? <div className="map-note">The satellite picture is not loading. Check the internet connection. Trucks and places are still shown in the right positions.</div> : null}
    </div>
  );
}
