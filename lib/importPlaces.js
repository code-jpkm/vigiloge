// Reads a map file into plain zone and route rows for /api/admin/import-places.
// KML (Google My Maps, Google Earth), GeoJSON, or CSV with columns name,kind,lat,lon,radius,minutes.
// A point becomes a zone; a line becomes a route; a polygon becomes a zone around its centre.
const KINDS = ['RED', 'REST', 'NOENTRY', 'CHECKPOST', 'DEADZONE', 'WEIGH'];
const WORDS = [['RED', /red|theft|danger|chor|risk/i], ['REST', /rest|dhaba|parking|fuel|pump|halt/i], ['NOENTRY', /no.?entry/i], ['CHECKPOST', /check|police|toll|naka/i], ['DEADZONE', /no.?network|dead|signal/i], ['WEIGH', /weigh|kanta|kaanta/i]];

/** Picks a zone kind from a folder, style or name, falling back to the kind chosen on the screen. */
export function guessKind(text, fallback) {
  const t = String(text || '');
  const exact = KINDS.find((k) => t.toUpperCase().trim() === k);
  if (exact) return exact;
  const hit = WORDS.find(([, re]) => re.test(t));
  return hit ? hit[0] : fallback;
}

const centre = (pts) => ({ lat: pts.reduce((s, p) => s + p[0], 0) / pts.length, lon: pts.reduce((s, p) => s + p[1], 0) / pts.length });
const metres = (a, b) => {
  const R = 6371000, r = Math.PI / 180;
  const x = (b.lon - a.lon) * r * Math.cos(((a.lat + b.lat) / 2) * r), y = (b.lat - a.lat) * r;
  return Math.sqrt(x * x + y * y) * R;
};
const ring = (pts) => { const c = centre(pts); return { ...c, radiusM: Math.max(50, Math.round(Math.max(...pts.map((p) => metres(c, { lat: p[0], lon: p[1] }))))) }; };

function fromGeoJson(j, fallback, radiusM) {
  const zones = [], routes = [];
  const feats = j.type === 'FeatureCollection' ? j.features : j.type === 'Feature' ? [j] : [{ type: 'Feature', geometry: j, properties: {} }];
  for (const f of feats || []) {
    const g = f.geometry || {};
    const p = f.properties || {};
    const name = String(p.name || p.Name || p.title || '').slice(0, 80) || 'Imported place';
    const kind = guessKind(p.kind || p.type || p.category || name, fallback);
    if (g.type === 'Point') zones.push({ name, kind, lat: g.coordinates[1], lon: g.coordinates[0], radiusM: Number(p.radius || p.radiusM) || radiusM, maxMinutes: Number(p.minutes || p.maxMinutes) || undefined });
    else if (g.type === 'LineString') routes.push({ name, points: g.coordinates.map((c) => [c[1], c[0]]), corridorM: 500 });
    else if (g.type === 'MultiLineString') routes.push({ name, points: g.coordinates.flat().map((c) => [c[1], c[0]]), corridorM: 500 });
    else if (g.type === 'Polygon') zones.push({ name, kind, ...ring(g.coordinates[0].map((c) => [c[1], c[0]])) });
  }
  return { zones, routes };
}

function fromKml(text, fallback, radiusM) {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.querySelector('parsererror')) throw new Error('This KML file could not be read.');
  const zones = [], routes = [];
  const coords = (el) => String(el?.textContent || '').trim().split(/\s+/).map((c) => c.split(',').map(Number)).filter((c) => c.length >= 2 && Number.isFinite(c[0]) && Number.isFinite(c[1])).map((c) => [c[1], c[0]]);
  for (const pm of doc.getElementsByTagName('Placemark')) {
    const name = (pm.getElementsByTagName('name')[0]?.textContent || 'Imported place').trim().slice(0, 80);
    const folder = pm.parentElement?.getElementsByTagName('name')[0]?.textContent || '';
    const style = pm.getElementsByTagName('styleUrl')[0]?.textContent || '';
    const kind = guessKind(`${name} ${folder} ${style}`, fallback);
    const point = pm.getElementsByTagName('Point')[0];
    const line = pm.getElementsByTagName('LineString')[0];
    const poly = pm.getElementsByTagName('Polygon')[0];
    if (point) { const c = coords(point.getElementsByTagName('coordinates')[0])[0]; if (c) zones.push({ name, kind, lat: c[0], lon: c[1], radiusM }); }
    else if (line) { const pts = coords(line.getElementsByTagName('coordinates')[0]); if (pts.length > 1) routes.push({ name, points: pts, corridorM: 500 }); }
    else if (poly) { const pts = coords(poly.getElementsByTagName('coordinates')[0]); if (pts.length > 2) zones.push({ name, kind, ...ring(pts) }); }
  }
  return { zones, routes };
}

function fromCsv(text, fallback, radiusM) {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!lines.length) return { zones: [], routes: [] };
  const split = (l) => l.split(/[,;\t]/).map((x) => x.trim().replace(/^"|"$/g, ''));
  const head = split(lines[0]).map((h) => h.toLowerCase());
  const has = head.includes('lat') || head.includes('latitude');
  const col = (names) => head.findIndex((h) => names.includes(h));
  const ix = has ? { name: col(['name', 'place']), kind: col(['kind', 'type']), lat: col(['lat', 'latitude']), lon: col(['lon', 'lng', 'long', 'longitude']), r: col(['radius', 'radiusm', 'radius_m']), m: col(['minutes', 'maxminutes', 'max_minutes']) } : { name: 0, kind: 1, lat: 2, lon: 3, r: 4, m: 5 };
  const zones = [];
  for (const l of lines.slice(has ? 1 : 0)) {
    const c = split(l);
    const lat = Number(c[ix.lat]), lon = Number(c[ix.lon]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const name = (c[ix.name] || 'Imported place').slice(0, 80);
    zones.push({ name, kind: guessKind(ix.kind >= 0 ? c[ix.kind] : name, fallback), lat, lon, radiusM: Number(c[ix.r]) || radiusM, maxMinutes: Number(c[ix.m]) || undefined });
  }
  return { zones, routes: [] };
}

export function readPlacesFile(name, text, fallback = 'RED', radiusM = 300) {
  const n = String(name).toLowerCase();
  if (n.endsWith('.kml') || /^\s*<\?xml|<kml/i.test(text)) return fromKml(text, fallback, radiusM);
  if (n.endsWith('.geojson') || n.endsWith('.json') || /^\s*[{[]/.test(text)) return fromGeoJson(JSON.parse(text), fallback, radiusM);
  return fromCsv(text, fallback, radiusM);
}
