// Small input checks shared by the API routes. Each returns a clean value or throws a 400 with a plain message.
import { bad } from '../auth.js';
import { isId } from '../models.js';
import { distM, fmtDist } from '../../lib/geo.js';

export const str = (v, label, { min = 0, max = 200 } = {}) => {
  const s = String(v ?? '').trim();
  if (s.length < min) throw bad(min === 1 ? `${label} is needed.` : `${label}: write at least ${min} characters.`);
  if (s.length > max) throw bad(`${label} is too long (max ${max} characters).`);
  return s;
};

export const num = (v, label, { min = -Infinity, max = Infinity, optional = false } = {}) => {
  if (v === '' || v == null) {
    if (optional) return undefined;
    throw bad(`${label} is needed.`);
  }
  const n = Number(v);
  if (!Number.isFinite(n)) throw bad(`${label} must be a number.`);
  if (n < min || n > max) throw bad(`${label} must be between ${min} and ${max}.`);
  return n;
};

export const bool = (v) => v === true || v === 'true' || v === 1;
export const idOrNull = (v) => (isId(String(v || '')) ? String(v) : null);
export const needId = (v, label) => {
  if (!isId(String(v || ''))) throw bad(`${label} is needed.`);
  return String(v);
};

export const phone = (v, label, optional = false) => {
  const d = String(v ?? '').replace(/\D/g, '').replace(/^(91|0)(?=\d{10}$)/, '');
  if (!d && optional) return '';
  if (!/^[6-9]\d{9}$/.test(d)) throw bad(`${label}: enter a 10-digit mobile number.`);
  return d;
};

export const latLon = (b, label = 'Location') => ({
  lat: num(b?.lat, `${label} latitude`, { min: -90, max: 90 }),
  lon: num(b?.lon, `${label} longitude`, { min: -180, max: 180 }),
});

export const oneOf = (v, list, label) => {
  if (!list.includes(v)) throw bad(`${label}: choose one of ${list.join(', ')}.`);
  return v;
};

/** The phone's own location, as sent by the browser. Null when it was not shared. */
export const readLoc = (loc) => {
  const lat = Number(loc?.lat), lon = Number(loc?.lon), acc = Number(loc?.acc);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return { lat, lon, acc: Number.isFinite(acc) ? acc : 9999 };
};

/** Place lock: the person must be standing inside the boundary. Throws 422 with a plain reason. */
export function checkPlace(S, loc, target, label) {
  if (!S.strictLocation) return;
  if (!loc) throw bad(`Turn on location on your phone. This step only works at ${label}.`, 422, { code: 'LOCATION' });
  if (loc.acc > S.staffMaxAccuracyM) throw bad(`Your phone's location is too rough right now (within ${Math.round(loc.acc)} m). Stand in the open for a moment and try again.`, 422, { code: 'LOCATION' });
  const d = distM(loc, target);
  if (d > (target.radiusM || 300) + Math.min(loc.acc, 100)) throw bad(`You are ${fmtDist(d)} from ${label}. This step only works inside its boundary.`, 422, { code: 'LOCATION' });
}

// Over the first ten trips every flag and shortage counts; after that it is how often they happen that counts, so a
// truck with a long clean record is not marked risky for two old shortages.
const FEW = 10;

/** A plain risk label from a truck's or driver's history. */
export function riskOf(stats) {
  const trips = stats?.trips || 0;
  const flagged = stats?.flagged || 0;
  const out = stats?.outOfTol || 0;
  if (!trips) return 'NEW';
  const few = trips < FEW;
  if (trips >= 2 && (flagged / trips >= 0.34 || (out >= 2 && (few || out / trips >= 0.25)))) return 'HIGH';
  if ((flagged >= 1 && (few || flagged / trips >= 0.2)) || (out >= 1 && (few || out / trips >= 0.12))) return 'MEDIUM';
  return 'LOW';
}

export const plain = (list) => (list || []).map((x) => (x?.toObject ? x.toObject() : x));

/** Adds one line to a tracker's custody log (who held it, where, for which trip). Keeps the last 200. */
export async function custodyAdd(Device, deviceId, entry) {
  const d = await Device.findById(deviceId);
  if (!d) return;
  d.custody = [...plain(d.custody), { at: new Date(), ...entry }].slice(-200);
  await d.save();
}

export const LOAD_SLOTS = { W1: '360° 1 front', W2: '360° 2 front-right', W3: '360° 3 right', W4: '360° 4 back-right', W5: '360° 5 back', W6: '360° 6 back-left', W7: '360° 7 left', W8: '360° 8 front-left', FRONT: 'Front', BACK: 'Back', LEFT: 'Left side', RIGHT: 'Right side', TOP: 'Top of the load', MARK: 'Marking on the load top', MOUNT: 'Tracker fixed on the truck', SEAL: 'Seal', SLIP: 'Weighbridge slip', DRIVER: 'Driver' };
export const FIVE = ['FRONT', 'BACK', 'LEFT', 'RIGHT', 'TOP'];

/** Clean list of { slot, id } photos from a form. One photo per slot. */
export function readPhotos(list, stage) {
  const seen = new Set();
  const out = [];
  for (const p of Array.isArray(list) ? list : []) {
    const slot = String(p?.slot || '');
    if (!LOAD_SLOTS[slot] || seen.has(slot) || !isId(String(p?.id || ''))) continue;
    seen.add(slot);
    out.push({ slot, id: String(p.id), stage, at: new Date() });
  }
  return out;
}

/**
 * The risk level of a trip before it starts, with the reasons in plain words.
 * HIGH adds compulsory checks at loading and makes inspection compulsory at unloading.
 */
export function riskFor({ vehicle, driver, material, night, redZones = 0, hotspots = 0 }) {
  let score = 0;
  const reasons = [];
  const add = (n, why) => { score += n; reasons.push(why); };
  const vs = vehicle?.stats || {};
  const ds = driver?.stats || {};
  if (vehicle?.watch) add(3, `Truck is on the watch-list${vehicle.watchReason ? `: ${vehicle.watchReason}` : ''}`);
  if (driver?.watch) add(3, `Driver is on the watch-list${driver.watchReason ? `: ${driver.watchReason}` : ''}`);
  const often = (k, n, rate) => k >= 1 && (n < FEW || k / n >= rate);
  if (vs.trips >= 2 && vs.flagged / vs.trips >= 0.34) add(2, `Truck was flagged on ${vs.flagged} of its ${vs.trips} trips`);
  else if (often(vs.flagged, vs.trips, 0.2)) add(1, `Truck has been flagged before (${vs.flagged} of ${vs.trips} trips)`);
  if (vs.outOfTol >= 2 && (vs.trips < FEW || vs.outOfTol / vs.trips >= 0.25)) add(2, `Truck was short beyond the limit on ${vs.outOfTol} of its ${vs.trips} trips`);
  else if (often(vs.outOfTol, vs.trips, 0.12)) add(1, vs.outOfTol === 1 ? 'Truck was short beyond the limit once' : `Truck was short beyond the limit on ${vs.outOfTol} of its ${vs.trips} trips`);
  if (ds.trips >= 2 && ds.flagged / ds.trips >= 0.34) add(2, `Driver was flagged on ${ds.flagged} of his ${ds.trips} trips`);
  else if (often(ds.flagged, ds.trips, 0.2)) add(1, `Driver has been flagged before (${ds.flagged} of ${ds.trips} trips)`);
  if (!vs.trips) add(1, 'First trip for this truck');
  if (!ds.trips) add(1, 'First trip for this driver');
  if (material?.highValue) add(1, `${material.name} is marked high-value`);
  if (night) add(1, 'The trip starts at night');
  if (redZones) add(1, `The way passes ${redZones} red zone${redZones > 1 ? 's' : ''}`);
  if (hotspots) add(1, 'The way passes places where trucks have stopped without reason before');
  return { level: score >= 4 ? 'HIGH' : score >= 2 ? 'MEDIUM' : 'LOW', reasons };
}
