// The full report of one vehicle, one transporter (all its trucks), one driver, one route or one site, over
// any period: who and what it is, the numbers against the whole fleet, the trend week by week, what stands
// out, where it stopped, every trip, every weighment, every stop, every alert, cases and recoveries, photos,
// and the trucks and drivers inside it. As JSON for the screen (printable as PDF) and as an Excel workbook.
import express from 'express';
import mongoose from 'mongoose';
import ExcelJS from 'exceljs';
import { Trip, Alert, Stop, Site, Zone, Route, Vehicle, Driver, Transporter, Case, isId } from '../models.js';
import { h, bad, need } from '../auth.js';
import { audit } from '../audit.js';
import { getSettings } from '../settings.js';
import { num, str } from './util.js';
import { formatPlate, cleanPlate } from '../../lib/plates.js';
import { distM, inZone } from '../../lib/geo.js';
import { isLive } from '../blacklist.js';
import { drivingTotal } from '../../lib/driving.js';

const router = express.Router();
const OFFICE = need('OWNER', 'ADMIN', 'MANAGER', 'AUDITOR', 'CONTROL', 'SUPERVISOR');
const DAY = 86400000;
const ALERT_WORDS = {
  STOP: 'Unexplained or long stop', DEVIATION: 'Left the route', SIGNAL_LOST: 'Tracker went silent', TAMPER: 'Tracker tampered or removed', LOW_BATTERY: 'Tracker battery low',
  SPEEDING: 'Speeding', NIGHT: 'Night movement', SHORTAGE: 'Came in short', SEAL: 'Seal problem', PHONE_APART: 'Driver phone away from the truck', CHECKPOINT_SKIPPED: 'Check-post skipped',
  CHECKPOINT_LATE: 'Late at a check-post', HW_FUEL_DRAIN: 'Fuel drained', TOLL_APART: 'Toll crossing away from the tracker', FACE_MISMATCH: 'Driver face did not match', MISMATCH: 'Trackers apart',
  SEAL_MISMATCH: 'Seal did not match', SHORT_STOPS: 'Many short stops', OVERSTAY: 'Stayed too long', HW_CAMERA: 'Dashcam', HW_BODY_UP: 'Tipper body raised', HW_LOCK_OPEN: 'Lock opened',
  HW_SEAL_OPEN: 'Electronic seal broken', HW_WEIGHT_DROP: 'Load weight fell', ENGINE_CUT: 'Engine cut-off asked', TRACKER_REMOVED: 'Tracker removed', TRACKER_TAMPER: 'Tracker tampered',
  NOENTRY: 'Moving in no-entry hours', PATROL_REPORT: 'Patrol report', BREAKDOWN: 'Breakdown',
};
const wordOf = (type) => ALERT_WORDS[type] || `${type.charAt(0)}${type.slice(1).replace(/_/g, ' ').toLowerCase()}`;
const VERDICT_WORDS = { UNEXPLAINED: 'Unexplained', RED: 'In a red area', OVERSTAY: 'Overstayed', REST: 'Driver stop', JAM: 'Traffic jam', NOENTRY: 'No-entry hours', CHECKPOST: 'Check-post', ALLOWED: 'Allowed by control room', SHORT: 'Short halt', SITE: 'At a site' };

const period = (q) => {
  const to = q.to ? new Date(q.to) : new Date();
  const from = q.from ? new Date(q.from) : new Date(+to - num(q.days ?? 30, 'Days', { min: 1, max: 730 }) * DAY);
  if (!Number.isFinite(+from) || !Number.isFinite(+to) || +from >= +to) throw bad('Pick a valid period.');
  return { from, to };
};
const round = (v, d = 0) => (v == null || !Number.isFinite(+v) ? null : +(+v).toFixed(d));
const pct = (a, b) => (b ? round((a / b) * 100, 1) : null);
const mean = (list) => { const v = list.filter((x) => Number.isFinite(x)); return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null; };

async function subjectOf(kind, id, trips) {
  if (kind === 'vehicle') {
    const plate = cleanPlate(id);
    const v = await Vehicle.findOne({ plate }).lean();
    const t = v?.transporterId ? await Transporter.findById(v.transporterId).select('name').lean() : null;
    return {
      title: `Vehicle ${formatPlate(plate)}`, plate, rows: [
        ['Vehicle number', formatPlate(plate)], ['Transporter', t?.name || trips[0]?.transporterName || '—'], ['Type', v?.type || '—'],
        ['Usual empty weight', v?.tareKg ? `${v.tareKg.toLocaleString('en-IN')} kg` : '—'], ['Carrying capacity', v?.capacityKg ? `${v.capacityKg.toLocaleString('en-IN')} kg` : '—'],
        ['Insurance valid till', v?.docs?.insurance ? new Date(v.docs.insurance).toLocaleDateString('en-IN') : '—'], ['Fitness valid till', v?.docs?.fitness ? new Date(v.docs.fitness).toLocaleDateString('en-IN') : '—'],
        ['Permit valid till', v?.docs?.permit ? new Date(v.docs.permit).toLocaleDateString('en-IN') : '—'], ['Pollution valid till', v?.docs?.pollution ? new Date(v.docs.pollution).toLocaleDateString('en-IN') : '—'],
        ['Trips in all time', String(v?.stats?.trips ?? '—')], ['Flagged trips in all time', String(v?.stats?.flagged ?? '—')],
      ],
      flags: [isLive(v) ? `BLACKLISTED: ${v.blacklistReason}` : '', v?.watch ? `On the watch list: ${v.watchReason || ''}` : ''].filter(Boolean),
    };
  }
  if (kind === 'driver') {
    const phone = id.replace(/\D/g, '').slice(-10);
    const d = await Driver.findOne({ phone }).lean();
    const t = d?.transporterId ? await Transporter.findById(d.transporterId).select('name').lean() : null;
    return {
      title: `Driver ${d?.name || trips[0]?.driverName || ''} (${phone})`, rows: [
        ['Name', d?.name || trips[0]?.driverName || '—'], ['Mobile', phone], ['Licence', d?.licenseNo || '—'], ['Transporter', t?.name || trips[0]?.transporterName || '—'],
        ['Consent to tracking', d?.consent?.at ? `Given ${new Date(d.consent.at).toLocaleDateString('en-IN')} (${d.consent.method || ''})` : 'Not recorded'],
        ['Rules briefing heard', d?.briefedAt ? new Date(d.briefedAt).toLocaleDateString('en-IN') : 'Not yet'], ['Language', { hi: 'Hindi', bn: 'Bengali', en: 'English' }[d?.language] || '—'],
      ],
      flags: [isLive(d) ? `BLACKLISTED: ${d.blacklistReason}` : '', d?.watch ? `On the watch list: ${d.watchReason || ''}` : ''].filter(Boolean),
    };
  }
  if (kind === 'transporter') {
    const t = isId(id) ? await Transporter.findById(id).lean() : await Transporter.findOne({ name: id }).lean();
    const vehicles = t ? await Vehicle.countDocuments({ transporterId: t._id }) : 0;
    const drivers = t ? await Driver.countDocuments({ transporterId: t._id }) : 0;
    return {
      title: `Transporter ${t?.name || trips[0]?.transporterName || id}`, rows: [
        ['Transporter', t?.name || trips[0]?.transporterName || id], ['Contact person', t?.contactPerson || '—'], ['Phone', t?.phone || '—'],
        ['Trucks on record', String(vehicles)], ['Drivers on record', String(drivers)], ['Notes', t?.notes || '—'],
      ],
      flags: [isLive(t) ? `BLACKLISTED: ${t.blacklistReason}` : ''].filter(Boolean),
    };
  }
  if (kind === 'site') {
    const s = await Site.findById(id).lean();
    return { title: `Site ${s?.name || ''}`, rows: [['Site', s?.name || '—'], ['Used for', { LOADING: 'Loading', UNLOADING: 'Unloading', BOTH: 'Loading and unloading' }[s?.kind] || '—'], ['Boundary', s ? `${s.radiusM} m around ${s.lat.toFixed(4)}, ${s.lon.toFixed(4)}` : '—']], flags: [] };
  }
  const [a, b] = id.split('>');
  const r = await Route.findOne({ fromSiteId: a, toSiteId: b }).lean();
  return { title: `Route ${trips[0]?.fromName || ''} → ${trips[0]?.toName || ''}`, rows: [['From', trips[0]?.fromName || '—'], ['To', trips[0]?.toName || '—'], ['Approved route', r ? `${r.name}, ${r.distanceKm} km, usual ${r.expectedMinutes || '—'} min` : 'Not drawn']], flags: [] };
}

function tripQuery(kind, id, from, to, user) {
  const q = { sim: { $ne: true }, createdAt: { $gte: from, $lte: to } };
  if (kind === 'vehicle') q.plate = cleanPlate(id);
  if (kind === 'transporter') { if (isId(id)) q.transporterId = new mongoose.Types.ObjectId(id); else q.transporterName = id; }
  if (kind === 'driver') q.driverPhone = id.replace(/\D/g, '').slice(-10);
  if (kind === 'route') { const [a, b] = id.split('>'); if (!isId(a) || !isId(b)) throw bad('Route must be from-site>to-site.'); q.fromSiteId = new mongoose.Types.ObjectId(a); q.toSiteId = new mongoose.Types.ObjectId(b); }
  if (kind === 'site') { if (!isId(id)) throw bad('Pick a site.'); q.$or = [{ fromSiteId: new mongoose.Types.ObjectId(id) }, { toSiteId: new mongoose.Types.ObjectId(id) }]; }
  if (user.role === 'SUPERVISOR' && user.siteIds?.length) q.$and = [{ $or: [{ fromSiteId: { $in: user.siteIds } }, { toSiteId: { $in: user.siteIds } }] }];
  return q;
}

const transitOf = (t) => (t.metrics?.transitMin ?? (t.startedAt && (t.arrival?.at || t.receive?.at) ? Math.round((+new Date(t.arrival?.at || t.receive?.at) - +new Date(t.startedAt)) / 60000) : null));
const kmOf = (t) => t.metrics?.gpsKm ?? (t.counts?.km > 0 ? +(+t.counts.km).toFixed(1) : null);
function kpisOf(trips, alerts, stops, rate) {
  const done = trips.filter((t) => t.status === 'COMPLETED');
  const loadedKg = trips.reduce((s, t) => s + (t.weights?.netKg || 0), 0);
  const receivedKg = done.reduce((s, t) => s + (t.unload?.netKg || 0), 0);
  const doneLoaded = done.reduce((s, t) => s + (t.weights?.netKg || 0), 0);
  const shortKg = done.reduce((s, t) => s + Math.max(0, t.unload?.shortKg || 0), 0);
  const unexplained = stops.filter((s) => ['UNEXPLAINED', 'RED', 'OVERSTAY'].includes(s.verdict));
  const night = (d) => { const h = (new Date(d).getUTCHours() + 5.5) % 24; return h >= 22 || h < 5; };
  return {
    trips: trips.length, completed: done.length, onRoad: trips.filter((t) => ['LOADING', 'RUNNING', 'ARRIVED', 'RECEIVED'].includes(t.status)).length,
    tonnesLoaded: round(loadedKg / 1000, 1), tonnesReceived: round(receivedKg / 1000, 1), shortKg: Math.round(shortKg), shortPct: doneLoaded ? round((shortKg / doneLoaded) * 100, 2) : null,
    lossRs: rate ? Math.round((shortKg / 1000) * rate) : null, overLimit: done.filter((t) => t.unload?.withinTolerance === false).length,
    overLimitPct: pct(done.filter((t) => t.unload?.withinTolerance === false).length, done.length), flagged: trips.filter((t) => t.flagged).length, flaggedPct: pct(trips.filter((t) => t.flagged).length, trips.length),
    alerts: alerts.filter((a) => a.severity !== 'INFO').length, critical: alerts.filter((a) => a.severity === 'CRITICAL').length,
    unexplainedStops: unexplained.length, unexplainedMin: Math.round(unexplained.reduce((s, x) => s + (x.minutes || 0), 0)), stopsPerTrip: trips.length ? round(unexplained.length / trips.length, 2) : null,
    gpsKm: Math.round(trips.reduce((s, t) => s + (kmOf(t) || 0), 0)), avgTransitMin: round(mean(done.map(transitOf))), maxSpeed: Math.max(0, ...trips.map((t) => t.metrics?.maxSpeed || 0)) || null,
    nightTrips: trips.filter((t) => t.startedAt && night(t.startedAt)).length, sopPct: round(mean(done.map((t) => t.metrics?.sopPct))),
    clean: done.filter((t) => t.review?.verdict === 'CLEAN').length, review: done.filter((t) => t.review?.verdict === 'REVIEW').length, suspicious: done.filter((t) => t.review?.verdict === 'SUSPICIOUS').length,
    recoveredRs: Math.round(trips.reduce((s, t) => s + (t.recovery?.status === 'SETTLED' ? t.recovery.amount || 0 : 0), 0)),
    debitRs: Math.round(trips.reduce((s, t) => s + (t.recovery?.amount && t.recovery.status !== 'WAIVED' ? t.recovery.amount : 0), 0)),
    driving: drivingTotal(trips.map((t) => t.metrics?.driving)),
  };
}

// Places where this one's trucks stood without a reason, clustered to about 300 m.
function hotSpots(stops, zones) {
  const cells = new Map();
  for (const s of stops) {
    if (!['UNEXPLAINED', 'OVERSTAY', 'RED'].includes(s.verdict) || s.lat == null) continue;
    const k = `${Math.round(s.lat / 0.003)}:${Math.round(s.lon / 0.003)}`;
    const c = cells.get(k) || { lat: 0, lon: 0, n: 0, minutes: 0, trips: new Set() };
    c.lat += s.lat; c.lon += s.lon; c.n++; c.minutes += s.minutes || 0; c.trips.add(String(s.tripId));
    cells.set(k, c);
  }
  return [...cells.values()].filter((c) => c.n >= 2).map((c) => {
    const p = { lat: +(c.lat / c.n).toFixed(5), lon: +(c.lon / c.n).toFixed(5) };
    const z = zones.find((x) => inZone(p, x, 150));
    return { ...p, stops: c.n, trips: c.trips.size, minutes: Math.round(c.minutes), red: z?.kind === 'RED', zone: z ? { name: z.name, kind: z.kind } : null };
  }).sort((a, b) => b.stops - a.stops).slice(0, 8);
}

export async function buildReport({ kind, id, from, to, user }) {
  const S = await getSettings();
  const trips = await Trip.find(tripQuery(kind, id, from, to, user)).sort({ createdAt: -1 }).limit(3000).lean();
  const ids = trips.map((t) => t._id);
  const [alerts, stops, cases, zones, fleetTrips] = await Promise.all([
    Alert.find({ tripId: { $in: ids } }).sort({ at: -1 }).lean(),
    Stop.find({ tripId: { $in: ids }, verdict: { $nin: ['SITE'] } }).sort({ startAt: -1 }).lean(),
    Case.find({ tripId: { $in: ids } }).lean(),
    Zone.find({ kind: { $in: ['RED', 'REST', 'CHECKPOST', 'WEIGH', 'DEADZONE', 'NOENTRY'] }, active: true }).select('name kind lat lon radiusM points').lean(),
    Trip.find({ sim: { $ne: true }, createdAt: { $gte: from, $lte: to } }).select('status flagged weights.netKg unload metrics.transitMin metrics.sopPct metrics.driving startedAt arrival.at receive.at').lean(),
  ]);
  const coal = (await mongoose.model('Material').find().select('name ratePerTonne').lean());
  const rateOf = new Map(coal.map((m) => [String(m._id), m.ratePerTonne || 0]));
  const rate = trips.length ? mean(trips.map((t) => rateOf.get(String(t.materialId)) || 0)) : 0;
  const subject = await subjectOf(kind, id, trips);
  const kpi = kpisOf(trips, alerts, stops, rate);
  const fleetStops = await Stop.countDocuments({ verdict: { $in: ['UNEXPLAINED', 'RED', 'OVERSTAY'] }, startAt: { $gte: from, $lte: to } });
  const fleetK = kpisOf(fleetTrips, [], [], rate);
  const fleet = { shortPct: fleetK.shortPct, overLimitPct: fleetK.overLimitPct, flaggedPct: fleetK.flaggedPct, avgTransitMin: fleetK.avgTransitMin, sopPct: fleetK.sopPct, stopsPerTrip: fleetTrips.length ? round(fleetStops / fleetTrips.length, 2) : null, driving: fleetK.driving?.score ?? null };

  // Week by week (day by day for a month or less).
  const daily = +to - +from <= 31 * DAY;
  const bucket = (d) => { const x = new Date(+new Date(d) + 330 * 60000); if (daily) return x.toISOString().slice(0, 10); const day = (x.getUTCDay() + 6) % 7; return new Date(+x - day * DAY).toISOString().slice(0, 10); };
  const series = new Map();
  for (const t of trips) {
    const k = bucket(t.createdAt);
    const b = series.get(k) || { key: k, trips: 0, loadedKg: 0, shortKg: 0, flagged: 0, overLimit: 0 };
    b.trips++; b.loadedKg += t.status === 'COMPLETED' ? t.weights?.netKg || 0 : 0; b.shortKg += Math.max(0, t.unload?.shortKg || 0);
    if (t.flagged) b.flagged++; if (t.unload?.withinTolerance === false) b.overLimit++;
    series.set(k, b);
  }
  const trend = [...series.values()].sort((a, b) => (a.key < b.key ? -1 : 1)).map((b) => ({ ...b, shortPct: b.loadedKg ? round((b.shortKg / b.loadedKg) * 100, 2) : 0, shortKg: Math.round(b.shortKg) }));

  const byType = new Map();
  for (const a of alerts) if (a.severity !== 'INFO') byType.set(a.type, (byType.get(a.type) || 0) + 1);
  const alertsByType = [...byType].map(([type, n]) => ({ type, name: wordOf(type), n })).sort((a, b) => b.n - a.n);
  const byVerdict = new Map();
  for (const s of stops) { const x = byVerdict.get(s.verdict) || { verdict: s.verdict, name: VERDICT_WORDS[s.verdict] || s.verdict, n: 0, minutes: 0 }; x.n++; x.minutes += s.minutes || 0; byVerdict.set(s.verdict, x); }
  const stopsByVerdict = [...byVerdict.values()].filter((x) => x.verdict !== 'SHORT').map((x) => ({ ...x, minutes: Math.round(x.minutes) })).sort((a, b) => b.n - a.n);
  const stopHours = Array(24).fill(0);
  for (const s of stops) if (['UNEXPLAINED', 'RED', 'OVERSTAY'].includes(s.verdict) && s.startAt) stopHours[Math.floor(((new Date(s.startAt).getUTCHours() * 60 + new Date(s.startAt).getUTCMinutes() + (S.tzOffsetMin ?? 330)) / 60) % 24)]++;
  const redZones = zones.filter((z) => z.kind === 'RED');
  const spots = hotSpots(stops, zones);

  // Trucks and drivers inside this report.
  const roll = (keyOf, nameOf) => {
    const m = new Map();
    for (const t of trips) {
      const k = keyOf(t);
      if (!k) continue;
      const x = m.get(k) || { key: k, name: nameOf(t), trips: 0, loadedKg: 0, shortKg: 0, overLimit: 0, flagged: 0, suspicious: 0, gpsKm: 0, alerts: 0, drives: [] };
      x.trips++;
      if (t.metrics?.driving) x.drives.push(t.metrics.driving); x.loadedKg += t.status === 'COMPLETED' ? t.weights?.netKg || 0 : 0; x.shortKg += Math.max(0, t.unload?.shortKg || 0); x.gpsKm += kmOf(t) || 0;
      if (t.unload?.withinTolerance === false) x.overLimit++; if (t.flagged) x.flagged++; if (t.review?.verdict === 'SUSPICIOUS') x.suspicious++;
      m.set(k, x);
    }
    const alertTrips = new Map();
    for (const a of alerts) if (a.severity !== 'INFO') alertTrips.set(String(a.tripId), (alertTrips.get(String(a.tripId)) || 0) + 1);
    for (const t of trips) { const x = m.get(keyOf(t)); if (x) x.alerts += alertTrips.get(String(t._id)) || 0; }
    return [...m.values()].map(({ drives, ...x }) => ({ ...x, driving: drivingTotal(drives)?.score ?? null, tonnes: round(x.loadedKg / 1000, 1), shortKg: Math.round(x.shortKg), shortPct: x.loadedKg ? round((x.shortKg / x.loadedKg) * 100, 2) : null, gpsKm: Math.round(x.gpsKm) })).sort((a, b) => (b.shortPct || 0) - (a.shortPct || 0));
  };
  const vehicles = kind !== 'vehicle' ? roll((t) => t.plate, (t) => t.plate) : [];
  const drivers = kind !== 'driver' ? roll((t) => t.driverPhone, (t) => t.driverName) : [];

  // What stands out, in plain words.
  const say = [];
  const times = (a, b) => (a != null && b ? round(a / b, 1) : null);
  if (kpi.shortPct != null && fleet.shortPct) {
    const x = times(kpi.shortPct, fleet.shortPct);
    if (x >= 1.5) say.push({ tone: 'red', text: `Comes in short ${x}× as much as the whole fleet: ${kpi.shortPct}% of the load against ${fleet.shortPct}%.` });
    else if (x <= 0.7) say.push({ tone: 'green', text: `Comes in short less than the fleet: ${kpi.shortPct}% of the load against ${fleet.shortPct}%.` });
  }
  if (kpi.overLimit) say.push({ tone: kpi.overLimitPct > (fleet.overLimitPct || 0) * 1.5 ? 'red' : 'amber', text: `${kpi.overLimit} of ${kpi.completed} finished trips were short beyond the allowed limit (${kpi.overLimitPct}%; fleet ${fleet.overLimitPct ?? 0}%).` });
  if (kpi.lossRs) say.push({ tone: 'amber', text: `Material lost on the way is worth about ₹${kpi.lossRs.toLocaleString('en-IN')} at your material price.` });
  if (kpi.unexplainedStops) say.push({ tone: kpi.stopsPerTrip > (fleet.stopsPerTrip || 0) * 1.5 ? 'red' : 'amber', text: `${kpi.unexplainedStops} unexplained stops, ${kpi.unexplainedMin} minutes in all (${kpi.stopsPerTrip} a trip; fleet ${fleet.stopsPerTrip ?? 0}).` });
  const nightStops = stopHours.slice(22).concat(stopHours.slice(0, 5)).reduce((s, x) => s + x, 0);
  if (nightStops >= 2 && nightStops >= kpi.unexplainedStops * 0.4) say.push({ tone: 'red', text: `${nightStops} of the unexplained stops were at night (10 pm to 5 am).` });
  for (const s of spots.filter((x) => !x.zone).slice(0, 2)) say.push({ tone: 'red', text: `Stood ${s.stops} times (${s.trips} trips, ${s.minutes} min) at the same spot ${s.lat}, ${s.lon}, which is not marked as a red area.`, spot: s });
  for (const s of spots.filter((x) => x.zone?.kind === 'REST').slice(0, 1)) say.push({ tone: 'amber', text: `Overstayed or stood without a reason ${s.stops} times at the driver stop "${s.zone.name}" (${s.minutes} min in all).` });
  if (kpi.suspicious) say.push({ tone: 'red', text: `The AI found ${kpi.suspicious} trip${kpi.suspicious > 1 ? 's' : ''} suspicious and ${kpi.review} worth a second look.` });
  if (kpi.sopPct != null && fleet.sopPct != null && kpi.sopPct < fleet.sopPct - 10) say.push({ tone: 'amber', text: `Gate procedure was followed ${kpi.sopPct}% of the time against ${fleet.sopPct}% for the fleet.` });
  if (kpi.driving && fleet.driving && kpi.driving.score < fleet.driving - 8) say.push({ tone: 'amber', text: `Driving score ${kpi.driving.score} out of 100 against ${fleet.driving} for the fleet: ${kpi.driving.brakes} hard brakes, ${kpi.driving.speedUps} sudden speed-ups, ${kpi.driving.turns} sharp turns and ${kpi.driving.overMin} minutes over the speed limit.` });
  if (kpi.avgTransitMin && fleet.avgTransitMin && kpi.avgTransitMin > fleet.avgTransitMin * 1.25) say.push({ tone: 'amber', text: `Trips take ${kpi.avgTransitMin} minutes on average against ${fleet.avgTransitMin} for the fleet.` });
  if (!say.length && trips.length) say.push({ tone: 'green', text: 'Nothing unusual in this period.' });
  for (const f of subject.flags) say.unshift({ tone: 'red', text: f });

  const alertBy = new Map();
  for (const a of alerts) { const k = String(a.tripId); if (!alertBy.has(k)) alertBy.set(k, []); alertBy.get(k).push(a); }
  const tripRows = trips.map((t) => {
    const al = (alertBy.get(String(t._id)) || []).filter((a) => a.severity !== 'INFO');
    return {
      _id: t._id, tripNo: t.tripNo, status: t.status, plate: t.plate, driverName: t.driverName, driverPhone: t.driverPhone, transporterName: t.transporterName, from: t.fromName, to: t.toName, material: t.materialName,
      createdAt: t.createdAt, startedAt: t.startedAt, arrivedAt: t.arrival?.at || t.receive?.at || null, completedAt: t.completedAt, plannedKm: t.distanceKm, gpsKm: kmOf(t), transitMin: transitOf(t),
      loadedKg: t.weights?.netKg ?? null, receivedKg: t.unload?.netKg ?? null, shortKg: t.unload?.shortKg ?? null, shortPct: t.unload?.shortPct ?? null, within: t.unload?.at ? t.unload.withinTolerance !== false : null,
      stops: t.metrics?.stops ?? t.counts?.stops ?? 0, unexplainedMin: t.metrics?.unexplainedMin ?? null, maxSpeed: t.metrics?.maxSpeed ?? null, alerts: al.length, critical: al.filter((a) => a.severity === 'CRITICAL').length,
      flagged: !!t.flagged, driving: t.metrics?.driving?.score ?? null, verdict: t.review?.verdict || null, why: (t.review?.reasons || []).slice(0, 3).join('; '), sopPct: t.metrics?.sopPct ?? null, sealNo: t.sealNo || '', sealOk: t.seal?.ok ?? null,
      recovery: t.recovery?.amount ? { amount: t.recovery.amount, status: t.recovery.status, noteNo: t.recovery.noteNo } : null,
      photos: (t.photos || []).filter((p) => p.id).slice(0, 12).map((p) => ({ id: p.id, stage: p.stage, slot: p.slot })),
    };
  });
  const weighments = trips.filter((t) => t.weights?.netKg).map((t) => ({
    tripNo: t.tripNo, plate: t.plate, loadAt: t.startedAt || t.createdAt, loadGross: t.weights?.grossKg ?? null, loadTare: t.weights?.tareKg ?? null, loadNet: t.weights?.netKg ?? null, loadSlip: t.weights?.slipNo || '',
    loadBridge: [t.bridge?.load, t.bridge?.loadOperator].filter(Boolean).join(' · '), unloadAt: t.unload?.at || null, unloadGross: t.unload?.grossKg ?? null, unloadTare: t.unload?.tareKg ?? null, unloadNet: t.unload?.netKg ?? null,
    unloadSlip: t.unload?.slipNo || '', unloadBridge: [t.bridge?.unload, t.bridge?.unloadOperator].filter(Boolean).join(' · '), shortKg: t.unload?.shortKg ?? null, shortPct: t.unload?.shortPct ?? null, within: t.unload?.at ? t.unload.withinTolerance !== false : null,
  }));
  const tripNoOf = new Map(trips.map((t) => [String(t._id), { tripNo: t.tripNo, plate: t.plate }]));
  const stopRows = stops.filter((s) => s.verdict !== 'SHORT').slice(0, 600).map((s) => ({ ...tripNoOf.get(String(s.tripId)), at: s.startAt, minutes: round(s.minutes, 0), verdict: s.verdict, verdictName: VERDICT_WORDS[s.verdict] || s.verdict, place: s.zoneName || '', reason: s.reason || '', lat: s.lat, lon: s.lon }));
  const alertRows = alerts.filter((a) => a.severity !== 'INFO').slice(0, 600).map((a) => ({ tripNo: a.tripNo, plate: a.plate, at: a.at || a.createdAt, type: a.type, typeName: wordOf(a.type), severity: a.severity, title: a.title, status: a.status, outcome: a.outcome || '', handledBy: a.closedBy || a.acceptedBy || '', note: a.closeNote || '' }));
  const caseRows = cases.map((c) => ({ caseNo: c.caseNo, tripNo: c.tripNo, plate: c.plate, title: c.title, status: c.status, outcome: c.outcome || '', lossKg: c.lossKg || null, lossRs: c.lossRs || null, firNo: c.firNo || '', openedAt: c.openedAt, closedAt: c.closedAt || null, _id: c._id }));
  const routeIds = [...new Set(trips.map((t) => String(t.routeId || '')).filter(Boolean))];
  const routes = routeIds.length ? await Route.find({ _id: { $in: routeIds } }).select('name points').lean() : [];
  const siteIds = [...new Set(trips.flatMap((t) => [String(t.fromSiteId || ''), String(t.toSiteId || '')]).filter(Boolean))];
  const sites = siteIds.length ? await Site.find({ _id: { $in: siteIds } }).select('name lat lon radiusM').lean() : [];
  const photos = tripRows.flatMap((r) => r.photos.map((p) => ({ ...p, tripNo: r.tripNo, plate: r.plate, at: r.startedAt || r.createdAt }))).slice(0, 36);
  return {
    kind, id, title: subject.title, companyName: S.companyName || '', from, to, generatedAt: new Date(), by: user.name, subject: subject.rows, flags: subject.flags,
    kpi, fleet, trend, daily, alertsByType, stopsByVerdict, stopHours, spots, say, vehicles, drivers, trips: tripRows, weighments, stops: stopRows, alerts: alertRows, cases: caseRows, photos,
    map: { routes, sites, redZones, stops: stopRows.filter((s) => ['UNEXPLAINED', 'RED', 'OVERSTAY'].includes(s.verdict) && s.lat != null).slice(0, 300) },
  };
}

const readKind = (q) => {
  const kind = ['vehicle', 'transporter', 'driver', 'route', 'site'].includes(q.kind) ? q.kind : null;
  if (!kind) throw bad('Report kind must be vehicle, transporter, driver, route or site.');
  return { kind, id: str(q.id, 'Which one', { min: 1, max: 120 }) };
};

router.get('/reports/full', OFFICE, h(async (req, res) => {
  const { kind, id } = readKind(req.query);
  const { from, to } = period(req.query);
  const r = await buildReport({ kind, id, from, to, user: req.user });
  audit(req, 'REPORT', 'Report', null, `${r.title}: full report opened (${r.trips.length} trips)`);
  res.json(r);
}));

// ---- the Excel workbook ----
const HEAD = { font: { bold: true, color: { argb: 'FFFFFFFF' } }, fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF2B2C26' } }, alignment: { vertical: 'middle', wrapText: true } };
function sheet(wb, name, columns, rows) {
  const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = columns.map(([header, key, width, fmt]) => ({ header, key, width: width || 14, style: fmt ? { numFmt: fmt } : {} }));
  const head = ws.getRow(1);
  head.height = 30;
  head.eachCell((c) => { Object.assign(c, { font: HEAD.font, fill: HEAD.fill, alignment: HEAD.alignment }); });
  for (const r of rows) ws.addRow(r);
  if (rows.length) ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columns.length } };
  return ws;
}
const d = (v) => (v ? new Date(v) : null);
const DT = 'dd-mmm-yyyy hh:mm';

router.get('/reports/full.xlsx', OFFICE, h(async (req, res) => {
  const { kind, id } = readKind(req.query);
  const { from, to } = period(req.query);
  const r = await buildReport({ kind, id, from, to, user: req.user });
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Vigilode';
  wb.created = new Date();

  // Summary: the title, who or what, the numbers against the fleet, and what stands out.
  const ws = wb.addWorksheet('Summary', { views: [{ showGridLines: false }] });
  ws.columns = [{ width: 34 }, { width: 22 }, { width: 22 }, { width: 50 }];
  ws.addRow([`${r.companyName ? `${r.companyName} · ` : ''}${r.title}`]).font = { bold: true, size: 16 };
  ws.addRow([`Period ${from.toLocaleDateString('en-IN')} to ${to.toLocaleDateString('en-IN')} · made ${new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} by ${req.user.name}`]).font = { color: { argb: 'FF666666' } };
  ws.addRow([]);
  for (const [k, v] of r.subject) { const row = ws.addRow([k, v]); row.getCell(1).font = { color: { argb: 'FF666666' } }; }
  for (const f of r.flags) ws.addRow([f]).font = { bold: true, color: { argb: 'FFC4311D' } };
  ws.addRow([]);
  const kh = ws.addRow(['Figure', 'This report', 'Whole fleet', '']);
  kh.eachCell((c) => { Object.assign(c, { font: HEAD.font, fill: HEAD.fill }); });
  const K = r.kpi, F = r.fleet;
  for (const [label, a, b] of [
    ['Trips', K.trips, ''], ['Finished trips', K.completed, ''], ['Tonnes loaded', K.tonnesLoaded, ''], ['Tonnes received', K.tonnesReceived, ''], ['Material short (kg)', K.shortKg, ''],
    ['Short, % of the load', K.shortPct, F.shortPct], ['Value lost (₹)', K.lossRs, ''], ['Trips short beyond the limit', K.overLimit, ''], ['Beyond the limit, % of trips', K.overLimitPct, F.overLimitPct],
    ['Flagged trips', K.flagged, ''], ['Flagged, % of trips', K.flaggedPct, F.flaggedPct], ['Alerts', K.alerts, ''], ['Critical alerts', K.critical, ''],
    ['Unexplained stops', K.unexplainedStops, ''], ['Unexplained stops a trip', K.stopsPerTrip, F.stopsPerTrip], ['Unexplained stop minutes', K.unexplainedMin, ''],
    ['Km driven (tracker)', K.gpsKm, ''], ['Average time on the road (min)', K.avgTransitMin, F.avgTransitMin], ['Top speed (km/h)', K.maxSpeed, ''], ['Trips started at night', K.nightTrips, ''],
    ['Gate procedure followed (%)', K.sopPct, F.sopPct], ['Driving score (out of 100)', K.driving?.score ?? '—', F.driving ?? ''], ['Hard brakes / speed-ups / sharp turns', K.driving ? `${K.driving.brakes} / ${K.driving.speedUps} / ${K.driving.turns}` : '—', ''], ['AI: clean / look at / suspicious', `${K.clean} / ${K.review} / ${K.suspicious}`, ''], ['Debit notes raised (₹)', K.debitRs, ''], ['Recovered (₹)', K.recoveredRs, ''],
  ]) ws.addRow([label, a ?? '—', b ?? '']);
  ws.addRow([]);
  ws.addRow(['What stands out']).font = { bold: true, size: 13 };
  for (const s of r.say) { const row = ws.addRow([s.text]); row.getCell(1).font = { color: { argb: s.tone === 'red' ? 'FFC4311D' : s.tone === 'green' ? 'FF1C7A4C' : 'FF8A5A00' } }; ws.mergeCells(row.number, 1, row.number, 4); row.getCell(1).alignment = { wrapText: true }; }

  sheet(wb, 'Trips', [['Trip', 'tripNo', 16], ['Status', 'status', 11], ['Vehicle', 'plate', 13], ['Driver', 'driverName', 18], ['Driver phone', 'driverPhone', 13], ['Transporter', 'transporterName', 20], ['From', 'from', 22], ['To', 'to', 22], ['Material', 'material', 10],
    ['Loaded at', 'createdAt', 17, DT], ['Started', 'startedAt', 17, DT], ['Arrived', 'arrivedAt', 17, DT], ['Completed', 'completedAt', 17, DT], ['Planned km', 'plannedKm', 10], ['Km driven', 'gpsKm', 10], ['Time on road (min)', 'transitMin', 11],
    ['Stops', 'stops', 8], ['Unexplained stop min', 'unexplainedMin', 11], ['Top speed', 'maxSpeed', 9], ['Loaded kg', 'loadedKg', 11, '#,##0'], ['Received kg', 'receivedKg', 11, '#,##0'], ['Short kg', 'shortKg', 10, '#,##0'], ['Short %', 'shortPct', 9, '0.00'],
    ['Within limit', 'within', 9], ['Alerts', 'alerts', 8], ['Critical', 'critical', 8], ['Flagged', 'flagged', 8], ['Driving score', 'driving', 9], ['AI verdict', 'verdict', 11], ['AI reasons', 'why', 50], ['Procedure %', 'sopPct', 10], ['Seal', 'sealNo', 12]],
  r.trips.map((t) => ({ ...t, createdAt: d(t.createdAt), startedAt: d(t.startedAt), arrivedAt: d(t.arrivedAt), completedAt: d(t.completedAt), within: t.within == null ? '' : t.within ? 'Yes' : 'NO', flagged: t.flagged ? 'Yes' : '' })));
  sheet(wb, 'Weighments', [['Trip', 'tripNo', 16], ['Vehicle', 'plate', 13], ['Loaded at', 'loadAt', 17, DT], ['Gross at loading', 'loadGross', 12, '#,##0'], ['Tare at loading', 'loadTare', 12, '#,##0'], ['Net at loading', 'loadNet', 12, '#,##0'], ['Slip', 'loadSlip', 10], ['Weighbridge (loading)', 'loadBridge', 22],
    ['Unloaded at', 'unloadAt', 17, DT], ['Gross at unloading', 'unloadGross', 12, '#,##0'], ['Tare at unloading', 'unloadTare', 12, '#,##0'], ['Net at unloading', 'unloadNet', 12, '#,##0'], ['Slip', 'unloadSlip', 10], ['Weighbridge (unloading)', 'unloadBridge', 22],
    ['Short kg', 'shortKg', 10, '#,##0'], ['Short %', 'shortPct', 9, '0.00'], ['Within limit', 'within', 9]],
  r.weighments.map((w) => ({ ...w, loadAt: d(w.loadAt), unloadAt: d(w.unloadAt), within: w.within == null ? '' : w.within ? 'Yes' : 'NO' })));
  sheet(wb, 'Stops', [['Trip', 'tripNo', 16], ['Vehicle', 'plate', 13], ['Started', 'at', 17, DT], ['Minutes', 'minutes', 9], ['What it was', 'verdictName', 22], ['Place', 'place', 24], ['Reason', 'reason', 46], ['Latitude', 'lat', 11], ['Longitude', 'lon', 11]], r.stops.map((s) => ({ ...s, at: d(s.at) })));
  sheet(wb, 'Alerts', [['Trip', 'tripNo', 16], ['Vehicle', 'plate', 13], ['When', 'at', 17, DT], ['Kind', 'typeName', 26], ['Level', 'severity', 10], ['What happened', 'title', 50], ['Status', 'status', 10], ['Turned out', 'outcome', 14], ['Handled by', 'handledBy', 18], ['Note', 'note', 40]], r.alerts.map((a) => ({ ...a, at: d(a.at) })));
  if (r.vehicles.length) sheet(wb, 'Vehicles', [['Vehicle', 'name', 14], ['Trips', 'trips', 8], ['Tonnes', 'tonnes', 10, '#,##0.0'], ['Km driven', 'gpsKm', 10], ['Short kg', 'shortKg', 10, '#,##0'], ['Short %', 'shortPct', 9, '0.00'], ['Beyond limit', 'overLimit', 10], ['Flagged', 'flagged', 9], ['Suspicious (AI)', 'suspicious', 12], ['Alerts', 'alerts', 8], ['Driving score', 'driving', 10]], r.vehicles);
  if (r.drivers.length) sheet(wb, 'Drivers', [['Driver', 'name', 20], ['Mobile', 'key', 13], ['Trips', 'trips', 8], ['Tonnes', 'tonnes', 10, '#,##0.0'], ['Short kg', 'shortKg', 10, '#,##0'], ['Short %', 'shortPct', 9, '0.00'], ['Beyond limit', 'overLimit', 10], ['Flagged', 'flagged', 9], ['Suspicious (AI)', 'suspicious', 12], ['Alerts', 'alerts', 8], ['Driving score', 'driving', 10]], r.drivers);
  sheet(wb, 'Week by week', [[r.daily ? 'Day' : 'Week from', 'key', 14], ['Trips', 'trips', 8], ['Short kg', 'shortKg', 10, '#,##0'], ['Short %', 'shortPct', 9, '0.00'], ['Beyond limit', 'overLimit', 10], ['Flagged', 'flagged', 9]], r.trend);
  if (r.spots.length) sheet(wb, 'Where it stood', [['Latitude', 'lat', 11], ['Longitude', 'lon', 11], ['Stops', 'stops', 8], ['Trips', 'trips', 8], ['Minutes', 'minutes', 9], ['Marked place', 'place', 30]], r.spots.map((s) => ({ ...s, place: s.zone ? `${s.zone.name} (${{ RED: 'red area', REST: 'driver stop', CHECKPOST: 'check-post', WEIGH: 'weighbridge', DEADZONE: 'no network', NOENTRY: 'no-entry' }[s.zone.kind] || s.zone.kind})` : 'NOT MARKED' })));
  if (r.cases.length) sheet(wb, 'Cases', [['Case', 'caseNo', 14], ['Trip', 'tripNo', 16], ['Vehicle', 'plate', 13], ['What', 'title', 40], ['Status', 'status', 10], ['Result', 'outcome', 16], ['Loss kg', 'lossKg', 10], ['Loss ₹', 'lossRs', 10], ['Police ref', 'firNo', 14], ['Opened', 'openedAt', 17, DT], ['Closed', 'closedAt', 17, DT]], r.cases.map((c) => ({ ...c, openedAt: d(c.openedAt), closedAt: d(c.closedAt) })));

  audit(req, 'REPORT', 'Report', null, `${r.title}: Excel workbook downloaded (${r.trips.length} trips)`);
  const name = `vigilode-${kind}-${r.title.replace(/[^A-Za-z0-9]+/g, '-').toLowerCase().slice(0, 40)}-${new Date().toISOString().slice(0, 10)}.xlsx`.replace(/-+/g, '-');
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
  await wb.xlsx.write(res);
  res.end();
}));

export default router;
