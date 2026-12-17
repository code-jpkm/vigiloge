// Distance and path maths shared by the server and the screens. Points are { lat, lon };
// lines are arrays of [lat, lon].
const R = 6371000;
const rad = (d) => (d * Math.PI) / 180;

export function distM(a, b) {
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

const P = (pt) => ({ lat: pt[0], lon: pt[1] });

/** Distance from p to the segment a-b, and how far along the segment (0..1) the nearest point is. */
export function segDist(p, a, b) {
  const k = Math.cos(rad(p.lat));
  const ax = (a.lon - p.lon) * k, ay = a.lat - p.lat;
  const bx = (b.lon - p.lon) * k, by = b.lat - p.lat;
  const dx = bx - ax, dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2));
  const x = ax + t * dx, y = ay + t * dy;
  return { d: Math.sqrt(x * x + y * y) * rad(1) * R, t };
}

export function lineLengthM(pts) {
  let s = 0;
  for (let i = 1; i < pts.length; i++) s += distM(P(pts[i - 1]), P(pts[i]));
  return s;
}

/** Nearest place on a line: distance to it, the segment index, and metres along the line. */
export function nearestOnLine(p, pts) {
  let best = { d: Infinity, i: 0, alongM: 0 };
  let run = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = P(pts[i - 1]), b = P(pts[i]);
    const seg = distM(a, b);
    const r = segDist(p, a, b);
    if (r.d < best.d) best = { d: r.d, i: i - 1, alongM: run + seg * r.t };
    run += seg;
  }
  if (pts.length === 1) best = { d: distM(p, P(pts[0])), i: 0, alongM: 0 };
  return best;
}

/** The point a given number of metres along a line. */
export function pointAlong(pts, meters) {
  if (!pts.length) return null;
  let left = Math.max(0, meters);
  for (let i = 1; i < pts.length; i++) {
    const a = P(pts[i - 1]), b = P(pts[i]);
    const seg = distM(a, b);
    if (left <= seg && seg > 0) {
      const t = left / seg;
      return { lat: a.lat + (b.lat - a.lat) * t, lon: a.lon + (b.lon - a.lon) * t };
    }
    left -= seg;
  }
  return P(pts[pts.length - 1]);
}

export function bearing(a, b) {
  const y = Math.sin(rad(b.lon - a.lon)) * Math.cos(rad(b.lat));
  const x = Math.cos(rad(a.lat)) * Math.sin(rad(b.lat)) - Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(rad(b.lon - a.lon));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

/** A point some metres away from p in a compass direction. */
export function offset(p, meters, bearingDeg) {
  const br = rad(bearingDeg);
  const dLat = (meters * Math.cos(br)) / R;
  const dLon = (meters * Math.sin(br)) / (R * Math.cos(rad(p.lat)));
  return { lat: p.lat + (dLat * 180) / Math.PI, lon: p.lon + (dLon * 180) / Math.PI };
}

/** Thins a line while keeping its shape within tolM metres (Douglas-Peucker). */
export function simplify(pts, tolM = 30) {
  if (pts.length < 3) return pts.slice();
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop();
    let max = 0, idx = -1;
    for (let i = s + 1; i < e; i++) {
      const d = segDist(P(pts[i]), P(pts[s]), P(pts[e])).d;
      if (d > max) { max = d; idx = i; }
    }
    if (idx > 0 && max > tolM) { keep[idx] = 1; stack.push([s, idx], [idx, e]); }
  }
  return pts.filter((_, i) => keep[i]);
}

/** Decodes Google's encoded polyline text into [lat, lon] pairs. */
export function decodePolyline(str) {
  const out = [];
  let i = 0, lat = 0, lon = 0;
  while (i < str.length) {
    for (const which of [0, 1]) {
      let shift = 0, result = 0, b;
      do { b = str.charCodeAt(i++) - 63; result |= (b & 0x1f) << shift; shift += 5; } while (b >= 0x20 && i < str.length + 1);
      const delta = result & 1 ? ~(result >> 1) : result >> 1;
      if (which === 0) lat += delta; else lon += delta;
    }
    out.push([lat / 1e5, lon / 1e5]);
  }
  return out;
}

export const fmtDist = (m) => (m >= 1000 ? `${(m / 1000).toFixed(m >= 10000 ? 0 : 1)} km` : `${Math.round(m)} m`);

/** Minutes since local midnight for a time, given the zone offset in minutes. */
export function minuteOfDay(ms, tzOffsetMin) {
  const d = new Date(ms + tzOffsetMin * 60000);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}

const hm = (s) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(s || ''));
  return m ? Math.min(1439, +m[1] * 60 + +m[2]) : null;
};

/**
 * Is a time inside any of the daily windows [{ from: 'HH:MM', to: 'HH:MM' }]? Windows may cross midnight.
 * Returns { active, endsInMin } when inside, or { active: false, sinceEndMin } with minutes since the
 * most recent window ended.
 */
export function windowState(ms, windows, tzOffsetMin) {
  const now = minuteOfDay(ms, tzOffsetMin);
  let sinceEnd = Infinity;
  for (const w of windows || []) {
    const f = hm(w.from), t = hm(w.to);
    if (f == null || t == null) continue;
    const inside = f <= t ? now >= f && now < t : now >= f || now < t;
    if (inside) return { active: true, endsInMin: (t - now + 1440) % 1440, endLabel: w.to };
    sinceEnd = Math.min(sinceEnd, (now - t + 1440) % 1440);
  }
  return { active: false, sinceEndMin: sinceEnd };
}

/** True when the point is inside the polygon [[lat, lon], ...] (ray casting; fine at the size of a zone). */
export function inPolygon(p, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [yi, xi] = pts[i];
    const [yj, xj] = pts[j];
    if ((yi > p.lat) !== (yj > p.lat) && p.lon < ((xj - xi) * (p.lat - yi)) / (yj - yi || 1e-12) + xi) inside = !inside;
  }
  return inside;
}

/** Inside a zone: a free-shape zone uses its outline, a round one its radius. `margin` widens a round zone only. */
export const inZone = (p, z, margin = 0) => (z.points?.length >= 3 ? inPolygon(p, z.points) : distM(p, z) <= (z.radiusM || 300) + margin);

/** Centre and the radius of the smallest circle around it that holds every corner, for a free-shape zone. */
export function polygonCircle(pts) {
  const lat = pts.reduce((s, q) => s + q[0], 0) / pts.length;
  const lon = pts.reduce((s, q) => s + q[1], 0) / pts.length;
  const radiusM = Math.max(50, Math.round(Math.max(...pts.map((q) => distM({ lat, lon }, { lat: q[0], lon: q[1] })))));
  return { lat: +lat.toFixed(6), lon: +lon.toFixed(6), radiusM };
}
