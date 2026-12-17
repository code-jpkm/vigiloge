// Connections to outside services. Each one is switched on by its own settings in .env and does nothing without
// them. They are written to plain, documented request shapes so any provider can be fitted with a small adapter.
//  SIM location     SIM_LOCATE_URL (+ SIM_LOCATE_KEY): POST { phone } -> { lat, lon, at }       (telecom location, driver consents by SMS)
//  e-way bill       EWAY_API_URL (+ EWAY_API_KEY):    GET ?ewbNo=...  -> { status, validUpto, vehicleNo }
//  RC / licence     VERIFY_API_URL (+ VERIFY_API_KEY): POST { type: RC|DL, number } -> provider's answer
//  FASTag / tolls   POST /api/ingest/toll?key=INGEST_KEY { plate, plaza, lat, lon, at }        (from ULIP or a FASTag partner)
//  weighbridges     POST /api/ingest/weight?key=INGEST_KEY { bridge, kg, stable }              (from tools/weighbridge-agent.mjs)
//  SMS positions    POST /api/ingest/sms?key=INGEST_KEY { from, text }                         (a tracker's SMS, forwarded by an SMS service)
import { env } from './env.js';
import { Trip, Position, Route, Device, ACTIVE_TRIP } from './models.js';
import { distM, fmtDist, nearestOnLine } from '../lib/geo.js';
import { cleanPlate } from '../lib/plates.js';
import { withTrip, raise } from './engine/rules.js';

async function http(url, opts = {}, ms = 10000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    const r = await fetch(url, { ...opts, signal: ctrl.signal });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j?.error || j?.message || `answered ${r.status}`);
    return j;
  } finally { clearTimeout(timer); }
}
const keyHeader = (name) => (env(name) ? { 'x-api-key': env(name), authorization: `Bearer ${env(name)}` } : {});
export const adapterStatus = () => ({
  simLocation: !!env('SIM_LOCATE_URL'), eway: !!env('EWAY_API_URL'), verify: !!env('VERIFY_API_URL'),
});

// ---- SIM location: the driver's phone (any phone, even a keypad one) located by the telecom network --------------
const lastAsk = new Map();
export async function pollSimLocations(now, S) {
  if (!env('SIM_LOCATE_URL') || !S.simTracking) return;
  const trips = await Trip.find({ status: 'RUNNING', sim: { $ne: true } }).select('_id driverPhone lastPos').lean();
  for (const t of trips) {
    if (!t.driverPhone || now - (lastAsk.get(String(t._id)) || 0) < S.simEveryMin * 60000) continue;
    lastAsk.set(String(t._id), now);
    try {
      const r = await http(env('SIM_LOCATE_URL'), { method: 'POST', headers: { 'content-type': 'application/json', ...keyHeader('SIM_LOCATE_KEY') }, body: JSON.stringify({ phone: t.driverPhone }) });
      const lat = Number(r.lat ?? r.latitude), lon = Number(r.lon ?? r.lng ?? r.longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
      await withTrip(t._id, async (trip) => {
        const tp = trip.lastPos?.lat != null && now - +new Date(trip.lastPos.t) < 30 * 60000 ? trip.lastPos : null;
        const apart = tp ? Math.round(distM({ lat, lon }, tp)) : null;
        trip.phonePos = { ...(trip.phonePos || {}), sim: { at: new Date(r.at || now), lat, lon, apartM: apart ?? undefined } };
        trip.markModified('phonePos');
        // Network location is rough (a few hundred metres to a few km), so only a big gap counts.
        if (apart != null && apart > S.simApartKm * 1000) await raise(trip, { type: 'PHONE_APART', key: `sim:${Math.floor(now / 3600000)}`, severity: 'ALERT', title: `Driver's phone is about ${fmtDist(apart)} from the tracker (network location)`, text: 'The tracker may be off this truck, or the driver is not with it. Call him and check.', lat, lon, at: now });
        return trip;
      });
    } catch (e) {
      console.error('[sim-location]', e.message);
    }
  }
}

// ---- e-way bill -----------------------------------------------------------------------------------------------------
export async function checkEwayBill(trip) {
  if (!env('EWAY_API_URL')) throw new Error('E-way bill checking needs EWAY_API_URL in .env (your GST service provider).');
  const no = String(trip.docs?.ewayNo || '').replace(/\D/g, '');
  if (!/^\d{12}$/.test(no)) throw new Error('This trip has no 12-digit e-way bill number.');
  const sep = env('EWAY_API_URL').includes('?') ? '&' : '?';
  const r = await http(`${env('EWAY_API_URL')}${sep}ewbNo=${no}`, { headers: keyHeader('EWAY_API_KEY') });
  const d = r.data || r;
  const vehicle = cleanPlate(d.vehicleNo || d.VehicleNo || d.vehicle_number || (d.VehiclListDetails || d.vehicleListDetails || [])[0]?.vehicleNo || '');
  const validUpto = d.validUpto || d.ValidUpto || d.valid_upto || null;
  const status = String(d.status || d.Status || d.ewbStatus || '').toUpperCase();
  const out = {
    no, status, vehicle, validUpto, checkedAt: new Date(),
    active: !/CNL|CANCEL|REJECT/.test(status),
    vehicleMatches: vehicle ? vehicle === trip.plate : null,
    validNow: validUpto ? +new Date(String(validUpto).replace(/^(\d{2})\/(\d{2})\/(\d{4})/, '$3-$2-$1')) >= Date.now() : null,
  };
  return out;
}

// ---- RC and driving licence ------------------------------------------------------------------------------------------
export async function verifyRecord(type, number) {
  if (!env('VERIFY_API_URL')) throw new Error('Checking with government records needs VERIFY_API_URL in .env (a verification provider).');
  const r = await http(env('VERIFY_API_URL'), { method: 'POST', headers: { 'content-type': 'application/json', ...keyHeader('VERIFY_API_KEY') }, body: JSON.stringify({ type, number }) }, 20000);
  const d = r.data || r.result || r;
  const pick = (...k) => { for (const x of k) if (d[x] != null && d[x] !== '') return d[x]; return null; };
  return {
    type, number, raw: d,
    valid: pick('valid', 'is_valid', 'status') != null ? !/INVALID|BLACK|SUSPEND|EXPIRED|false/i.test(String(pick('valid', 'is_valid', 'status'))) : null,
    owner: pick('owner_name', 'ownerName', 'owner', 'name'),
    blacklisted: /true|yes|black/i.test(String(pick('blacklist_status', 'blacklisted', 'is_blacklisted') || '')),
    fitnessUpto: pick('fit_up_to', 'fitnessUpto', 'fitness_upto'), insuranceUpto: pick('insurance_upto', 'insuranceUpto'),
    permitUpto: pick('permit_valid_upto', 'permitUpto'), licenceUpto: pick('doe', 'validity_non_transport', 'validity_transport', 'validUpto'),
    checkedAt: new Date(),
  };
}

// ---- FASTag and toll crossings --------------------------------------------------------------------------------------
/** A toll crossing for a plate: compare it with where the tracker was then, and with the approved route. */
export async function tollCrossing({ plate, plaza, lat, lon, at, source = 'toll' }) {
  const p = cleanPlate(plate);
  const t0 = Number(at) || Date.now();
  if (!p || !Number.isFinite(lat) || !Number.isFinite(lon)) throw new Error('plate, lat and lon are needed');
  const trip = await Trip.findOne({ plate: p, startedAt: { $lte: new Date(t0 + 10 * 60000) }, $or: [{ status: { $in: ACTIVE_TRIP } }, { completedAt: { $gte: new Date(t0) } }] }).sort({ startedAt: -1 }).select('_id routeId').lean();
  if (!trip) return { ok: false, error: 'No trip of this truck at that time.' };
  const near = await Position.find({ tripId: trip._id, t: { $gte: new Date(t0 - 10 * 60000), $lte: new Date(t0 + 10 * 60000) } }).select('lat lon t').limit(200).lean();
  const closest = near.sort((a, b) => Math.abs(+a.t - t0) - Math.abs(+b.t - t0))[0];
  const apart = closest ? Math.round(distM(closest, { lat, lon })) : null;
  const route = trip.routeId ? await Route.findById(trip.routeId).select('points name').lean() : null;
  const offRoute = route?.points?.length > 1 ? nearestOnLine({ lat, lon }, route.points).d : null;
  let flag = null;
  await withTrip(trip._id, async (t) => {
    t.tolls = [...(t.tolls || []).map((x) => (x.toObject ? x.toObject() : x)), { at: new Date(t0), plaza: String(plaza || '').slice(0, 80), lat, lon, apartM: apart ?? undefined, source }].slice(-50);
    if (apart != null && apart > 5000) {
      flag = 'CRITICAL';
      await raise(t, { type: 'TOLL_APART', key: `${plaza}:${Math.floor(t0 / 600000)}`, severity: 'CRITICAL', title: `Toll plaza "${plaza}" saw this truck, but its tracker was ${fmtDist(apart)} away`, text: 'The tracker is not on this truck (it may be on another vehicle or left behind), or the toll record is for another truck with this number.', lat, lon, at: t0 });
    } else if (!closest && ['RUNNING', 'ARRIVED'].includes(t.status)) {
      flag = 'ALERT';
      await raise(t, { type: 'TOLL_SILENT', key: `${plaza}`, severity: 'ALERT', title: `Toll plaza "${plaza}" saw this truck while its tracker was silent`, text: 'The truck is moving but the tracker is not reporting: it may be switched off, covered or jammed.', lat, lon, at: t0 });
    }
    if (offRoute != null && offRoute > 3000) {
      flag = flag || 'ALERT';
      await raise(t, { type: 'TOLL_OFF_ROUTE', key: `${plaza}`, severity: 'ALERT', title: `Crossed toll plaza "${plaza}", which is not on the approved route`, text: `It is ${fmtDist(offRoute)} from "${route.name}".`, lat, lon, at: t0 });
    }
    return t;
  });
  return { ok: true, tripId: String(trip._id), apartM: apart, flagged: flag };
}

// ---- e-lock permission -------------------------------------------------------------------------------------------------------
export async function lockPermit({ imei, plate, lat, lon }) {
  const digits = String(imei || '').replace(/\D/g, '');
  let trip = null;
  if (digits) {
    const d = await Device.findOne({ $or: [{ imei: digits }, { altId: digits }] }).select('currentTripId').lean();
    if (d?.currentTripId) trip = await Trip.findById(d.currentTripId).select('status from to toName fromName plate').lean();
  }
  if (!trip && plate) trip = await Trip.findOne({ plate: cleanPlate(plate), status: { $in: ACTIVE_TRIP } }).sort({ createdAt: -1 }).select('status from to toName fromName plate').lean();
  if (!trip) return { allow: false, reason: 'No trip for this lock.' };
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return { allow: false, reason: 'Position needed.' };
  const p = { lat, lon };
  const inside = (z) => z?.lat != null && distM(p, z) <= (z.radiusM || 300) + 50;
  if (trip.status === 'LOADING' && inside(trip.from)) return { allow: true, reason: `At ${trip.fromName}` };
  if (['ARRIVED', 'RECEIVED'].includes(trip.status) && inside(trip.to)) return { allow: true, reason: `At ${trip.toName}` };
  if (trip.status === 'RUNNING' && inside(trip.to)) return { allow: true, reason: `At ${trip.toName}` };
  await withTrip(trip._id, async (t) => { await raise(t, { type: 'LOCK_REFUSED', key: String(Math.floor(Date.now() / 900000)), severity: 'ALERT', title: 'Someone tried to open the e-lock outside the loading and unloading places', text: 'Vigilode refused to open it.', lat, lon, at: Date.now() }); return t; }).catch(() => {});
  return { allow: false, reason: `Opens only at ${trip.toName}.` };
}

// ---- weighbridge readings straight from the machine ---------------------------------------------------------------------
const readings = new Map();
export function weighbridgeReading({ bridge, kg, stable }) {
  const name = String(bridge || '').trim().slice(0, 60);
  const w = Math.round(Number(kg));
  if (!name || !Number.isFinite(w) || w < 0 || w > 150000) throw new Error('bridge and kg are needed');
  readings.set(name.toUpperCase(), { bridge: name, kg: w, stable: stable !== false, at: Date.now() });
  return { ok: true };
}
export const liveReadings = () => [...readings.values()].filter((r) => Date.now() - r.at < 120000).sort((a, b) => a.bridge.localeCompare(b.bridge));

// ---- positions sent by SMS when the tracker has no data connection --------------------------------------------------------
/** Reads a position out of a tracker's SMS. Returns { lat, lon, speed } or null. Exported for the tests. */
export function readSmsPosition(text) {
  const s = String(text || '');
  let m = s.match(/[?&](?:q|query|ll)=(-?\d{1,2}\.\d+),\s*(-?\d{1,3}\.\d+)/i)
    || s.match(/lat(?:itude)?\s*[:=]?\s*([NS]?)\s*(-?\d{1,2}\.\d+)[^\d-NSEW]{1,12}lo?ng?(?:itude)?\s*[:=]?\s*([EW]?)\s*(-?\d{1,3}\.\d+)/i);
  if (!m) return null;
  let lat, lon;
  if (m.length === 3) { lat = +m[1]; lon = +m[2]; } else { lat = +m[2] * (m[1].toUpperCase() === 'S' ? -1 : 1); lon = +m[4] * (m[3].toUpperCase() === 'W' ? -1 : 1); }
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180 || (!lat && !lon)) return null;
  const sp = s.match(/speed\s*[:=]?\s*(\d+(?:\.\d+)?)/i);
  const imei = s.match(/\b(\d{15})\b/);
  return { lat, lon, speed: sp ? +sp[1] : 0, imei: imei ? imei[1] : null };
}
export async function smsPosition({ from, text }) {
  const p = readSmsPosition(text);
  if (!p) return { ok: false, error: 'No position in this message.' };
  const sim = String(from || '').replace(/\D/g, '').slice(-10);
  const dev = p.imei ? await Device.findOne({ imei: p.imei }).select('imei').lean() : sim ? await Device.findOne({ simNumber: { $regex: `${sim}$` } }).select('imei').lean() : null;
  if (!dev?.imei) return { ok: false, error: 'No tracker has this SIM number or IMEI.' };
  const { ingest } = await import('./engine/ingest.js');
  await ingest({ key: dev.imei, protocol: 'sms', kind: 'position', absoluteTime: true, time: Date.now(), lat: p.lat, lon: p.lon, speed: p.speed, valid: true });
  return { ok: true };
}
