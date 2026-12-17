// Events from add-on hardware, turned into flags on the trip they belong to.
//   BODY_UP      tipper body raised (sensor)              outside a loading/unloading place: critical
//   LOCK_OPEN    tailgate or tarpaulin e-lock opened      outside a place: critical
//   SEAL_OPEN    electronic seal broken                   anywhere before unloading: critical
//   WEIGHT       on-board weight in kg (value)            a fall from the weight at the start: critical
//   GATE         gate camera saw the plate (text: place)  at a place that is not this trip's: alert
//   CAMERA       AI dashcam event (text: what it saw)     alert, or critical for "driver changed" / "camera covered"
//                Any event may also carry url (a video clip) or snapshot (a picture link): it is shown on the alert.
import { Trip, Device, Site, ACTIVE_TRIP } from '../models.js';
import { getSettings } from '../settings.js';
import { cleanPlate } from '../../lib/plates.js';
import { inZone, distM } from '../../lib/geo.js';
import { withTrip, raise } from './rules.js';

const TYPES = ['BODY_UP', 'LOCK_OPEN', 'SEAL_OPEN', 'WEIGHT', 'GATE', 'CAMERA', 'REST_CAM', 'FUEL'];

async function findTrip(b) {
  const imei = String(b.imei || b.deviceId || '').replace(/\D/g, '');
  if (imei) {
    const d = await Device.findOne({ $or: [{ imei }, { altId: imei }] }).select('currentTripId').lean();
    if (d?.currentTripId) return Trip.findOne({ _id: d.currentTripId, status: { $in: ACTIVE_TRIP } }).select('_id').lean();
  }
  const plate = cleanPlate(b.plate);
  if (plate) return Trip.findOne({ plate, status: { $in: ACTIVE_TRIP } }).sort({ createdAt: -1 }).select('_id').lean();
  return null;
}

export async function hardwareEvent(b) {
  const type = String(b.type || '').toUpperCase();
  if (!TYPES.includes(type)) throw new Error(`Unknown event type. Use one of: ${TYPES.join(', ')}.`);
  const found = await findTrip(b);
  if (!found) return { ok: false, error: 'No truck on a trip matches this tracker or number plate.' };
  const S = await getSettings();
  const at = Number(b.at) || Date.now();
  const value = Number.isFinite(Number(b.value)) ? Number(b.value) : null;
  const text = String(b.text || '').slice(0, 160);
  // A clip or a snapshot from the camera, if the device sends one (only web links are kept).
  const link = (v) => { const u = String(v || '').trim(); return /^https?:\/\/[^\s"'<>]{4,500}$/i.test(u) ? u : null; };
  const clip = link(b.url || b.videoUrl || b.clip);
  const snap = link(b.snapshot || b.photoUrl || b.image);
  const media = clip ? { kind: 'video', url: clip, at: new Date(at), source: type === 'CAMERA' ? 'Dashcam' : type } : snap ? { kind: 'photo', url: snap, at: new Date(at), source: type === 'CAMERA' ? 'Dashcam' : type } : null;
  let raised = null;
  await withTrip(found._id, async (t) => {
    const p = Number.isFinite(+b.lat) && Number.isFinite(+b.lon) && (+b.lat || +b.lon) ? { lat: +b.lat, lon: +b.lon } : t.lastPos?.lat != null ? { lat: t.lastPos.lat, lon: t.lastPos.lon } : null;
    const atSite = p && ((t.from && inZone(p, t.from, 50)) || (t.to && inZone(p, t.to, 50)));
    t.hw = [...(t.hw || []).map((x) => (x.toObject ? x.toObject() : x)), { at: new Date(at), type, value, text, lat: p?.lat, lon: p?.lon, url: media?.url }].slice(-200);
    const where = p ? { lat: p.lat, lon: p.lon } : {};
    const onRoad = ['RUNNING', 'ARRIVED'].includes(t.status) && !atSite;
    if (type === 'BODY_UP' && onRoad) raised = { type: 'HW_BODY_UP', severity: 'CRITICAL', title: 'Tipper body raised on the way', text: 'The body sensor says the load was being tipped outside the loading and unloading places.' };
    if (type === 'LOCK_OPEN' && onRoad) raised = { type: 'HW_LOCK_OPEN', severity: 'CRITICAL', title: 'Tailgate or tarpaulin lock opened on the way', text: text || 'The e-lock reported it was opened outside the loading and unloading places.' };
    if (type === 'SEAL_OPEN' && ['RUNNING', 'ARRIVED'].includes(t.status)) raised = { type: 'HW_SEAL_OPEN', severity: 'CRITICAL', title: 'Electronic seal broken before unloading', text: text || 'The seal reported that it was opened.' };
    if (type === 'WEIGHT' && value != null) {
      const e = t.engine || {};
      if (!e.hwWeight && ['RUNNING', 'LOADING'].includes(t.status)) { t.engine = { ...e, hwWeight: value }; t.markModified('engine'); }
      const startKg = e.hwWeight || t.weights?.grossKg;
      const drop = startKg ? startKg - value : 0;
      const limitKg = Math.max(300, ((t.tolerancePct ?? S.defaultTolerancePct) / 100) * (t.weights?.netKg || 0) * 2);
      if (onRoad && drop > limitKg) raised = { type: 'HW_WEIGHT_DROP', key: String(Math.floor(drop / 500)), severity: 'CRITICAL', title: `Load weight fell by ${Math.round(drop).toLocaleString('en-IN')} kg on the way`, text: `On-board weighing reads ${Math.round(value).toLocaleString('en-IN')} kg against ${Math.round(startKg).toLocaleString('en-IN')} kg at the start.` };
    }
    if (type === 'GATE') {
      const sites = await Site.find({ active: true }).select('name lat lon radiusM points').lean();
      const seenAt = p ? sites.find((s) => inZone(p, s, 100)) : sites.find((s) => s.name.toLowerCase() === text.toLowerCase());
      const ours = seenAt && [String(t.fromSiteId), String(t.toSiteId)].includes(String(seenAt._id));
      if (seenAt && !ours) raised = { type: 'HW_WRONG_GATE', key: String(seenAt._id), severity: 'ALERT', title: `Truck seen by the gate camera at ${seenAt.name}`, text: `This trip runs from ${t.fromName} to ${t.toName}. Another site's gate is not on its way.` };
    }
    if (type === 'CAMERA') {
      const serious = /driver.?chang|cover|block|obstruct|tamper|unload/i.test(text);
      raised = { type: 'HW_CAMERA', key: text.toLowerCase().slice(0, 30), severity: serious ? 'CRITICAL' : 'ALERT', title: `Dashcam: ${text || 'event'}`, text: 'Seen by the truck camera.' };
    }
    if (type === 'FUEL' && value != null) {
      // Diesel drained from the tank while standing outside a fuel pump: often sold along with the load.
      const e = t.engine || {};
      const drop = e.fuelL != null ? e.fuelL - value : 0;
      t.engine = { ...e, fuelL: value };
      t.markModified('engine');
      if (drop >= S.fuelDropL && !atSite) raised = { type: 'HW_FUEL_DRAIN', key: String(Math.floor(at / 1800000)), severity: 'ALERT', title: `Fuel fell by ${Math.round(drop)} litres`, text: 'The fuel sensor shows diesel taken out of the tank on the way.' };
    }
    if (type === 'REST_CAM' && p) {
      // A camera at a rest place read this plate. The truck's tracker should be there too.
      const tp = t.lastPos?.lat != null && Math.abs(at - +new Date(t.lastPos.t)) < 15 * 60000 ? t.lastPos : null;
      const apart = tp ? distM(p, tp) : null;
      if (apart != null && apart > 2000) raised = { type: 'HW_REST_CAM', key: `${Math.round(p.lat * 100)}:${Math.round(p.lon * 100)}`, severity: 'CRITICAL', title: `Camera at ${text || 'a rest place'} saw this truck, but its tracker is ${Math.round(apart / 100) / 10} km away`, text: 'The tracker is not on this truck any more, or another truck carries its number plate.' };
    }
    if (raised) await raise(t, { key: raised.key || type, ...raised, ...where, at, media });
  });
  return { ok: true, tripId: String(found._id), flagged: raised ? raised.severity : null };
}
