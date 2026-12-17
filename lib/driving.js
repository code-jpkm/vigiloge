// How a truck was driven, worked out from its tracker points alone (any tracker that sends speed and
// heading): hard braking, sudden speed-ups, sharp turns at speed and time over the speed limit, turned
// into a score out of 100 (100 = smooth and inside the limit). Loaded trucks brake and speed up gently,
// so the limits are lower than for cars. Points more than 12 seconds apart are too far apart to judge a
// brake or a turn, so only the speed limit is checked across them.

// Over a few seconds a hard brake is a sharp change; averaged over ten seconds the same brake looks
// gentler, so the limits for longer gaps are lower (metres per second, per second).
export const DRIVING_LIMITS = { brakeShort: 2.5, brakeLong: 1.3, speedUpShort: 2.0, speedUpLong: 1.0, shortSec: 4, turnDegPerSec: 6, turnMinDeg: 40, turnMinKmh: 30, gapSec: 12 };

function turnOf(a, b) {
  let d = Math.abs((b - a) % 360);
  if (d > 180) d = 360 - d;
  return d;
}
const R = 6371000;
const rad = (d) => (d * Math.PI) / 180;
function meters(a, b) {
  const dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export const drivingPenalty = ({ brakes = 0, speedUps = 0, turns = 0, overPct = 0 }, per100) => (brakes * 1.5 + speedUps * 1 + turns * 1.2) * per100 + overPct;

/** pts: [{ t, lat, lon, speed (km/h), course (degrees) }] in time order. */
export function drivingOf(pts, { limitKmh = 60 } = {}) {
  const L = DRIVING_LIMITS;
  let brakes = 0, speedUps = 0, turns = 0, overSec = 0, movingSec = 0, km = 0, top = 0;
  const events = [];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    const dt = (+new Date(b.t) - +new Date(a.t)) / 1000;
    if (!(dt > 0) || dt > 180) continue;
    const va = Number(a.speed) || 0, vb = Number(b.speed) || 0;
    const d = a.lat != null && b.lat != null ? meters(a, b) : 0;
    if (d < 5000) km += d / 1000;
    if (vb > 3 || va > 3) movingSec += dt;
    if (vb > limitKmh && va > limitKmh) overSec += dt;
    top = Math.max(top, vb);
    if (dt > L.gapSec) continue;
    const acc = (vb - va) / 3.6 / dt; // metres per second, per second
    const at = { t: b.t, lat: b.lat, lon: b.lon };
    const short = dt <= L.shortSec;
    if (acc <= -(short ? L.brakeShort : L.brakeLong) && va >= 20) { brakes++; events.push({ kind: 'BRAKE', ...at, from: Math.round(va), to: Math.round(vb), secs: Math.round(dt) }); }
    else if (acc >= (short ? L.speedUpShort : L.speedUpLong) && vb >= 15) { speedUps++; events.push({ kind: 'SPEED_UP', ...at, from: Math.round(va), to: Math.round(vb), secs: Math.round(dt) }); }
    if (a.course != null && b.course != null && Math.min(va, vb) >= L.turnMinKmh) {
      const deg = turnOf(Number(a.course), Number(b.course));
      if (deg >= L.turnMinDeg && deg / dt >= L.turnDegPerSec) { turns++; events.push({ kind: 'TURN', ...at, deg: Math.round(deg), speed: Math.round(Math.min(va, vb)), secs: Math.round(dt) }); }
    }
  }
  if (pts.length < 10 || movingSec < 300) return null;
  const per100 = 100 / Math.max(5, km);
  const overPct = movingSec ? (overSec / movingSec) * 100 : 0;
  // Each event counts per 100 km driven, so a long trip is not punished for being long.
  const penalty = drivingPenalty({ brakes, speedUps, turns, overPct }, per100);
  const score = Math.max(0, Math.min(100, Math.round(100 - penalty)));
  return {
    score, grade: score >= 85 ? 'Smooth' : score >= 70 ? 'Fair' : 'Rough',
    brakes, speedUps, turns, overMin: Math.round(overSec / 60), overPct: Math.round(overPct), limitKmh, km: +km.toFixed(1), topKmh: Math.round(top),
    events: events.slice(0, 40),
  };
}

/** Several trips' driving put together, weighted by distance. */
export function drivingTotal(list) {
  const xs = list.filter((x) => x && Number.isFinite(x.score));
  if (!xs.length) return null;
  const w = (x) => Math.max(1, x.km || 1);
  const sw = xs.reduce((s, x) => s + w(x), 0);
  const sum = (k) => xs.reduce((s, x) => s + (x[k] || 0), 0);
  const score = Math.round(xs.reduce((s, x) => s + x.score * w(x), 0) / sw);
  const km = +sum('km').toFixed(1);
  return { trips: xs.length, score, grade: score >= 85 ? 'Smooth' : score >= 70 ? 'Fair' : 'Rough', brakes: sum('brakes'), speedUps: sum('speedUps'), turns: sum('turns'), overMin: sum('overMin'), km, per100: km ? +(((sum('brakes') + sum('speedUps') + sum('turns')) * 100) / km).toFixed(1) : null };
}
