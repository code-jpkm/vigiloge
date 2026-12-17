// Dashboards and reports for each role: the numbers behind the owner, manager and supervisor panels,
// the transporter's own view, patrol tasks, search, and spreadsheet exports.
import express from 'express';
import { Trip, Alert, Stop, Device, Material, Vehicle, Driver, Zone, User, ACTIVE_TRIP, WIDE, isId } from '../models.js';
import { h, bad, need } from '../auth.js';
import { audit } from '../audit.js';
import { getSettings } from '../settings.js';
import { str, readLoc, riskOf } from './util.js';
import { distM, inZone } from '../../lib/geo.js';
import { withTrip, raise } from '../engine/rules.js';
import { cleanPlate } from '../../lib/plates.js';

const router = express.Router();
const DAY = 86400000;
const round = (n, d = 0) => { const k = 10 ** d; return Math.round((n || 0) * k) / k; };
const siteScope = (user) => (WIDE.includes(user.role) || !user.siteIds?.length ? {} : { $or: [{ fromSiteId: { $in: user.siteIds } }, { toSiteId: { $in: user.siteIds } }] });

function bump(map, key, fn) {
  if (!key) return;
  if (!map.has(key)) map.set(key, { name: key, trips: 0, done: 0, flagged: 0, loadedKg: 0, shortKg: 0, outOfTol: 0, justUnder: 0, minutes: 0, typed: 0 });
  fn(map.get(key));
}
const ranked = (map, n = 6) => [...map.values()].map((x) => ({
  ...x, shortPct: x.loadedKg ? round((x.shortKg / x.loadedKg) * 100, 2) : 0, avgMin: x.done ? Math.round(x.minutes / x.done) : 0,
  risk: Math.min(100, Math.round((x.trips ? (x.flagged / x.trips) * 55 : 0) + (x.done ? (x.outOfTol / x.done) * 35 : 0) + (x.done ? (x.justUnder / x.done) * 10 : 0))),
})).sort((a, b) => b.risk - a.risk || b.shortKg - a.shortKg || b.trips - a.trips).slice(0, n);

async function summary(user, days) {
  const S = await getSettings();
  const now = Date.now();
  const since = new Date(now - days * DAY);
  const scope = siteScope(user);
  const real = { sim: { $ne: true } };
  const [active, recent, devices, materials, zones] = await Promise.all([
    Trip.find({ ...real, ...scope, status: { $in: ACTIVE_TRIP } }).select('tripNo status flagged flagLevel plate toName fromName startedAt etaAt transporterName driverName driverPhone counts progressPct flags materialName sample').sort({ startedAt: -1 }).limit(1000).lean(),
    Trip.find({ ...real, ...scope, createdAt: { $gte: since }, status: { $ne: 'CANCELLED' } }).select('status flagged plate transporterName driverName driverPhone fromName toName materialId materialName weights.netKg unload startedAt completedAt arrival.at createdAt createdByName receive.byName plateScan.method deviceScan.method tolerancePct').limit(20000).lean(),
    Device.find({ active: true, simulated: { $ne: true } }).select('code status battery lastSeenAt statusAt').lean(),
    Material.find().select('ratePerTonne').lean(),
    Zone.find({ active: true, kind: 'RED' }).select('lat lon radiusM points').lean(),
  ]);
  const rate = new Map(materials.map((m) => [String(m._id), m.ratePerTonne || 0]));
  const tripIds = recent.map((t) => t._id);
  const scoped = Object.keys(scope).length > 0;
  const alerts = await Alert.find({ sim: { $ne: true }, createdAt: { $gte: since }, ...(scoped ? { tripId: { $in: tripIds } } : {}) }).select('type severity status createdAt acceptedAt call.status call.answered').limit(20000).lean();

  // --- now
  const count = (st) => active.filter((t) => t.status === st).length;
  const nowBox = { loading: count('LOADING'), onTheWay: count('RUNNING'), atGate: count('ARRIVED'), unloading: count('RECEIVED'), flagged: active.filter((t) => t.flagged).length };
  const attention = active.filter((t) => t.flagged).sort((a, b) => (b.flagLevel === 'CRITICAL') - (a.flagLevel === 'CRITICAL')).slice(0, 6)
    .map((t) => ({ _id: t._id, tripNo: t.tripNo, plate: t.plate, status: t.status, flagLevel: t.flagLevel, toName: t.toName, driverName: t.driverName, driverPhone: t.driverPhone, sample: !!t.sample, reason: (t.flags || []).filter((f) => !f.void).slice(-1)[0]?.text || '' }));

  // --- the period
  const done = recent.filter((t) => t.status === 'COMPLETED' && t.unload?.at);
  let loadedKg = 0, doneLoadedKg = 0, receivedKg = 0, shortKg = 0, shortValue = 0, outOfTol = 0, minutes = 0, timed = 0;
  const byT = new Map(), byV = new Map(), byD = new Map(), byR = new Map(), loaders = new Map(), receivers = new Map();
  const tz = S.tzOffsetMin * 60000;
  const dayKey = (d) => new Date(+new Date(d) + tz).toISOString().slice(0, 10);
  const span = Math.min(days, 30);
  const series = new Map();
  for (let i = span - 1; i >= 0; i--) series.set(dayKey(now - i * DAY), { d: dayKey(now - i * DAY).slice(5), trips: 0, flagged: 0, shortKg: 0, tonnes: 0 });
  for (const t of recent) {
    const net = t.weights?.netKg || 0;
    loadedKg += net;
    const u = t.status === 'COMPLETED' ? t.unload : null;
    const short = u ? Math.max(0, u.shortKg || 0) : 0;
    const tol = t.tolerancePct ?? S.defaultTolerancePct;
    const just = u && u.withinTolerance && u.shortPct >= tol * 0.6;
    const mins = u && t.arrival?.at && t.startedAt ? (+new Date(t.arrival.at) - +new Date(t.startedAt)) / 60000 : 0;
    if (u) {
      doneLoadedKg += net; receivedKg += u.netKg || 0; shortKg += short; shortValue += (short / 1000) * (rate.get(String(t.materialId)) || 0);
      if (u.withinTolerance === false) outOfTol++;
      if (mins > 0 && mins < 3 * 1440) { minutes += mins; timed++; }
    }
    const add = (x) => { x.trips++; if (t.flagged) x.flagged++; if (u) { x.done++; x.loadedKg += net; x.shortKg += short; if (u.withinTolerance === false) x.outOfTol++; if (just) x.justUnder++; if (mins > 0) x.minutes += mins; } };
    bump(byT, t.transporterName || 'No transporter', add);
    bump(byV, t.plate, add);
    bump(byD, t.driverName ? `${t.driverName} · ${t.driverPhone}` : '', add);
    bump(byR, `${t.fromName} → ${t.toName}`, add);
    bump(loaders, t.createdByName, (x) => { add(x); if (t.plateScan?.method && t.plateScan.method !== 'SCAN') x.typed++; if (t.deviceScan?.method && t.deviceScan.method !== 'SCAN') x.typed++; });
    if (u) bump(receivers, t.receive?.byName, add);
    const s = series.get(dayKey(t.createdAt));
    if (s) { s.trips++; if (t.flagged) s.flagged++; s.shortKg += short; s.tonnes = round(s.tonnes + net / 1000, 1); }
  }
  const flaggedTrips = recent.filter((t) => t.flagged).length;
  const period = {
    days, trips: recent.length, completed: done.length, flaggedTrips, cleanPct: recent.length ? round(((recent.length - flaggedTrips) / recent.length) * 100, 1) : 100,
    loadedT: round(loadedKg / 1000, 1), receivedT: round(receivedKg / 1000, 1), shortKg: Math.round(shortKg), shortPct: doneLoadedKg ? round((shortKg / doneLoadedKg) * 100, 2) : 0,
    shortValue: Math.round(shortValue), outOfTol, avgTripMin: timed ? Math.round(minutes / timed) : 0,
  };

  // --- alerts
  const loud = alerts.filter((a) => a.severity !== 'INFO');
  const byType = new Map();
  for (const a of loud) byType.set(a.type, (byType.get(a.type) || 0) + 1);
  const accepted = loud.filter((a) => a.acceptedAt && a.severity !== 'WATCH');
  const acceptMin = accepted.length ? round(accepted.reduce((s, a) => s + Math.max(0, +new Date(a.acceptedAt) - +new Date(a.createdAt)), 0) / accepted.length / 60000, 1) : 0;
  const calls = loud.filter((a) => a.call?.status);
  const alertBox = {
    total: loud.length, critical: loud.filter((a) => a.severity === 'CRITICAL').length, alert: loud.filter((a) => a.severity === 'ALERT').length, watch: loud.filter((a) => a.severity === 'WATCH').length,
    open: loud.filter((a) => a.status === 'OPEN' && a.severity !== 'WATCH').length, acceptMin, calls: calls.length, answered: calls.filter((a) => a.call.answered).length,
    byType: [...byType.entries()].map(([type, n]) => ({ type, n })).sort((a, b) => b.n - a.n).slice(0, 8),
  };

  // --- trackers
  const trackers = { total: devices.length, free: 0, onTrip: 0, returning: 0, charging: 0, faulty: 0, lowBattery: [], silent: [], overdue: [] };
  for (const d of devices) {
    const k = { FREE: 'free', ON_TRIP: 'onTrip', RETURNING: 'returning', CHARGING: 'charging', FAULTY: 'faulty', LOST: 'faulty' }[d.status];
    if (k) trackers[k]++;
    if (d.battery != null && d.battery <= S.lowBatteryPct) trackers.lowBattery.push(d.code);
    if (d.status === 'ON_TRIP' && d.lastSeenAt && now - +new Date(d.lastSeenAt) > S.signalLostMin * 60000) trackers.silent.push(d.code);
    if (d.status === 'RETURNING' && d.statusAt && now - +new Date(d.statusAt) > 3 * DAY) trackers.overdue.push(d.code);
  }

  // --- places where trucks keep stopping without a reason
  const stops = await Stop.find({ verdict: { $in: ['UNEXPLAINED', 'OVERSTAY'] }, startAt: { $gte: since }, ...(scoped ? { tripId: { $in: tripIds } } : {}) }).select('lat lon minutes tripId').limit(5000).lean();
  const realIds = new Set(tripIds.map(String));
  const cells = new Map();
  for (const s of stops) {
    if (!realIds.has(String(s.tripId)) || s.lat == null) continue;
    const key = `${Math.round(s.lat / 0.004)}:${Math.round(s.lon / 0.004)}`;
    const c = cells.get(key) || { n: 0, lat: 0, lon: 0, minutes: 0 };
    c.n++; c.lat += s.lat; c.lon += s.lon; c.minutes += s.minutes || 0;
    cells.set(key, c);
  }
  const hotspots = [...cells.values()].filter((c) => c.n >= 2).map((c) => ({ n: c.n, lat: round(c.lat / c.n, 5), lon: round(c.lon / c.n, 5), minutes: Math.round(c.minutes) }))
    .filter((c) => !zones.some((z) => inZone(c, z))).sort((a, b) => b.n - a.n).slice(0, 8);

  return {
    now: nowBox, attention, period, series: [...series.values()], alerts: alertBox, trackers, hotspots,
    transporters: ranked(byT), vehicles: ranked(byV), drivers: ranked(byD), routes: ranked(byR, 8),
    loaders: ranked(loaders, 8).map((x) => ({ name: x.name, trips: x.trips, flagged: x.flagged, typed: x.typed })),
    receivers: ranked(receivers, 8).map((x) => ({ name: x.name, trips: x.done, shortKg: Math.round(x.shortKg), outOfTol: x.outOfTol, justUnder: x.justUnder })),
  };
}

router.get('/dash', need('ADMIN', 'MANAGER', 'CONTROL', 'AUDITOR', 'SUPERVISOR'), h(async (req, res) => {
  const days = Math.max(1, Math.min(365, Number(req.query.days) || 30));
  res.json(await summary(req.user, days));
}));

// ---- search across trips, trucks and drivers (the search box in the top bar) -----------------------
router.get('/search', need('ADMIN', 'MANAGER', 'CONTROL', 'AUDITOR', 'SUPERVISOR'), h(async (req, res) => {
  const raw = String(req.query.q || '').trim().slice(0, 40);
  if (raw.length < 2) return res.json({ trips: [], vehicles: [], drivers: [] });
  const safe = raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const plate = cleanPlate(raw);
  const scope = siteScope(req.user);
  const or = [{ tripNo: new RegExp(safe, 'i') }, { driverName: new RegExp(safe, 'i') }];
  if (plate) or.push({ plate: new RegExp(plate) });
  const trips = await Trip.find({ $and: [scope, { $or: or }] }).sort({ createdAt: -1 }).limit(8).select('tripNo plate status flagged toName driverName').lean();
  const wide = WIDE.includes(req.user.role);
  const vehicles = wide && plate ? await Vehicle.find({ plate: new RegExp(plate) }).limit(5).select('plate blacklisted stats').lean() : [];
  const drivers = wide ? await Driver.find({ $or: [{ name: new RegExp(safe, 'i') }, { phone: new RegExp(safe) }] }).limit(5).select('name phone blacklisted stats').lean() : [];
  res.json({ trips, vehicles: vehicles.map((v) => ({ ...v, risk: riskOf(v.stats) })), drivers: drivers.map((d) => ({ ...d, risk: riskOf(d.stats) })) });
}));

// ---- spreadsheet export ---------------------------------------------------------------------------
const csvCell = (v) => {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@]/.test(s)) s = `'${s}`; // stop spreadsheet formulas hidden in typed text
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
router.get('/reports/trips.csv', need('ADMIN', 'MANAGER', 'AUDITOR'), h(async (req, res) => {
  const S = await getSettings();
  const days = Math.max(1, Math.min(366, Number(req.query.days) || 30));
  const trips = await Trip.find({ sim: { $ne: true }, createdAt: { $gte: new Date(Date.now() - days * DAY) } }).sort({ createdAt: -1 }).limit(20000).select('-engine -loadPhotoIds').lean();
  const when = (d) => (d ? new Date(+new Date(d) + S.tzOffsetMin * 60000).toISOString().slice(0, 16).replace('T', ' ') : '');
  const head = ['Trip', 'Status', 'Vehicle', 'Transporter', 'Driver', 'Driver phone', 'Material', 'From', 'To', 'Started', 'Arrived', 'Completed', 'Loaded tare kg', 'Loaded gross kg', 'Loaded net kg',
    'Unloaded gross kg', 'Unloaded tare kg', 'Unloaded net kg', 'Short kg', 'Short %', 'Allowed %', 'Within tolerance', 'Flagged', 'Flags', 'Stops', 'Short halts', 'Standing min', 'Km', 'Plate entry', 'Tracker', 'Seal fitted', 'Seal seen', 'Seal ok', 'Inspection', 'Inspection remarks', 'Loaded by', 'Received by'];
  const rows = trips.map((t) => [t.tripNo, t.status, t.plate, t.transporterName, t.driverName, t.driverPhone, t.materialName, t.fromName, t.toName, when(t.startedAt), when(t.arrival?.at), when(t.completedAt),
    t.weights?.tareKg, t.weights?.grossKg, t.weights?.netKg, t.unload?.grossKg, t.unload?.tareKg, t.unload?.netKg, t.unload?.shortKg, t.unload?.shortPct, t.tolerancePct, t.unload?.at ? (t.unload.withinTolerance ? 'yes' : 'NO') : '',
    t.flagged ? 'YES' : 'no', (t.flags || []).filter((f) => !f.void).map((f) => f.text).join(' | '), t.counts?.stops, t.counts?.microStops, t.counts?.stoppedMin, t.counts?.km, t.plateScan?.method, t.deviceCode,
    t.sealNo, t.seal?.seen, t.seal?.at ? (t.seal.ok ? 'yes' : 'NO') : '', t.inspection?.verdict, t.inspection?.remarks, t.createdByName, t.receive?.byName]);
  audit(req, 'EXPORT', 'Report', 'trips', `Trip register exported (${days} days, ${rows.length} trips)`);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="vigilode-trips-${days}d.csv"`);
  res.end(`﻿${[head, ...rows].map((r) => r.map(csvCell).join(',')).join('\n')}\n`);
}));

// ---- the transporter's own view ---------------------------------------------------------------------
router.get('/portal', need('TRANSPORTER', 'ADMIN', 'MANAGER'), h(async (req, res) => {
  if (req.user.role === 'TRANSPORTER' && !req.user.transporterId) throw bad('Your account is not linked to a transporter yet. Ask the admin.', 403);
  const tid = req.user.role === 'TRANSPORTER' ? req.user.transporterId : (isId(String(req.query.transporterId || '')) ? req.query.transporterId : null);
  if (!tid) throw bad('Choose a transporter.');
  const since = new Date(Date.now() - 60 * DAY);
  const [active, done, materials] = await Promise.all([
    Trip.find({ transporterId: tid, sim: { $ne: true }, status: { $in: ACTIVE_TRIP } }).select('tripNo plate status driverName driverPhone fromName toName materialName weights.netKg startedAt etaAt progressPct').sort({ startedAt: -1 }).lean(),
    Trip.find({ transporterId: tid, sim: { $ne: true }, status: 'COMPLETED', completedAt: { $gte: since } }).select('tripNo plate driverName fromName toName materialId materialName weights.netKg unload.netKg unload.shortKg unload.shortPct unload.withinTolerance tolerancePct flagged completedAt startedAt recovery dispute').sort({ completedAt: -1 }).limit(500).lean(),
    Material.find().select('ratePerTonne').lean(),
  ]);
  const rate = new Map(materials.map((m) => [String(m._id), m.ratePerTonne || 0]));
  let shortKg = 0, recovery = 0, loaded = 0, flagged = 0;
  const rows = done.map((t) => {
    const short = Math.max(0, t.unload?.shortKg || 0);
    // Only the part beyond the allowed tolerance is recoverable.
    const over = t.unload?.withinTolerance === false ? Math.max(0, short - (t.weights.netKg * (t.tolerancePct || 0)) / 100) : 0;
    const amount = Math.round((over / 1000) * (rate.get(String(t.materialId)) || 0));
    shortKg += short; recovery += amount; loaded += t.weights?.netKg || 0; if (t.flagged) flagged++;
    return { tripNo: t.tripNo, plate: t.plate, driverName: t.driverName, fromName: t.fromName, toName: t.toName, materialName: t.materialName, netKg: t.weights?.netKg, receivedKg: t.unload?.netKg, shortKg: t.unload?.shortKg, shortPct: t.unload?.shortPct, within: t.unload?.withinTolerance, flagged: !!t.flagged, completedAt: t.completedAt, recovery: ['WAIVED'].includes(t.recovery?.status) ? 0 : amount, recoveryStatus: t.recovery?.status || null, noteNo: t.recovery?.noteNo || null, dispute: t.dispute?.status || null, disputeReply: t.dispute?.reply || '' };
  });
  // Their own score: clean trips (not flagged, inside the limit) weigh most, then staying inside the limit.
  const clean = rows.filter((r) => !r.flagged && r.within !== false).length;
  const over = rows.filter((r) => r.within === false).length;
  const score = rows.length ? Math.round(100 * (0.6 * (clean / rows.length) + 0.4 * (1 - over / rows.length))) : null;
  recovery = rows.reduce((s2, r) => s2 + (r.recovery || 0), 0);
  res.json({ active, done: rows, totals: { trips: rows.length, loadedT: round(loaded / 1000, 1), shortKg: Math.round(shortKg), shortPct: loaded ? round((shortKg / loaded) * 100, 2) : 0, recovery, flagged, clean, score } });
}));

// ---- patrol: go and look at a flagged truck -----------------------------------------------------------
router.get('/patrol/tasks', need('PATROL', 'ADMIN', 'MANAGER', 'CONTROL'), h(async (req, res) => {
  const mine = req.user.role === 'PATROL' ? { 'patrol.userId': req.user._id } : { 'patrol.userId': { $exists: true } };
  const alerts = await Alert.find({ ...mine }).sort({ 'patrol.assignedAt': -1 }).limit(40).lean();
  const trips = await Trip.find({ _id: { $in: alerts.map((a) => a.tripId) } }).select('driverName driverPhone toName fromName materialName lastPos status').lean();
  const byId = new Map(trips.map((t) => [String(t._id), t]));
  res.json({ items: alerts.map((a) => {
    const t = byId.get(String(a.tripId)) || {};
    return { _id: a._id, title: a.title, text: a.text, severity: a.severity, plate: a.plate, tripNo: a.tripNo, lat: a.lat, lon: a.lon, at: a.at, patrol: a.patrol, driverName: t.driverName, driverPhone: t.driverPhone, toName: t.toName, materialName: t.materialName, lastPos: t.lastPos, tripStatus: t.status };
  }) });
}));

const FOUND = { OK: 'Truck found, nothing wrong', SUSPICIOUS: 'Truck found, something suspicious', THEFT_SEEN: 'Material being taken off the truck', NOT_FOUND: 'Truck not at the place' };
router.post('/patrol/:id/report', need('PATROL'), h(async (req, res) => {
  const a = await Alert.findById(req.params.id);
  if (!a?.patrol?.userId) throw bad('Not found.', 404);
  if (req.user.role === 'PATROL' && String(a.patrol.userId) !== String(req.user._id)) throw bad('This task was given to someone else.', 403);
  const found = FOUND[req.body?.found] ? req.body.found : null;
  if (!found) throw bad('Choose what you found.');
  const remarks = str(req.body?.remarks, 'What you saw', { min: found === 'OK' ? 3 : 15, max: 1500 });
  const photoIds = (Array.isArray(req.body?.photoIds) ? req.body.photoIds : []).filter((x) => isId(String(x))).slice(0, 8);
  if (found !== 'NOT_FOUND' && !photoIds.length) throw bad('Take at least one photo of the truck.');
  const loc = readLoc(req.body?.loc);
  a.patrol.status = 'DONE';
  a.patrol.found = found;
  a.patrol.remarks = remarks;
  a.patrol.photoIds = photoIds;
  a.patrol.reportedAt = new Date();
  a.patrol.responseMin = a.patrol.assignedAt ? Math.round((Date.now() - +a.patrol.assignedAt) / 60000) : undefined;
  // Proof of arrival: how far the patrol's phone is from where the truck was.
  const truck = a.tripId ? (await Trip.findById(a.tripId).select('lastPos').lean())?.lastPos : null;
  const spot = truck?.lat != null ? truck : a.lat != null ? a : null;
  if (loc && spot) a.patrol.distM = Math.round(distM(loc, spot));
  if (found !== 'NOT_FOUND' && !loc) throw bad('Turn on location on your phone. The report must show you were at the truck.', 422, { code: 'LOCATION' });
  await a.save();
  if (found !== 'OK' && a.tripId) {
    await withTrip(a.tripId, (t) => raise(t, { type: 'PATROL_REPORT', key: String(a._id), severity: 'CRITICAL', title: `Patrol ${req.user.name}: ${FOUND[found]}`, text: remarks.slice(0, 300), lat: loc?.lat ?? a.lat, lon: loc?.lon ?? a.lon, at: Date.now() }));
  }
  audit(req, 'PATROL_REPORT', 'Alert', a._id, `${a.tripNo} ${a.plate}: ${FOUND[found]} - ${remarks.slice(0, 120)}`);
  res.json({ item: a });
}));

// People a supervisor or manager may need to phone.
router.get('/people', need('ADMIN', 'MANAGER', 'CONTROL', 'SUPERVISOR'), h(async (req, res) => {
  const users = await User.find({ active: true, role: { $in: ['CONTROL', 'SUPERVISOR', 'PATROL', 'LOADER', 'RECEIVER', 'MANAGER'] } }).select('name role phone siteIds').sort({ role: 1, name: 1 }).lean();
  res.json({ items: users });
}));

export default router;
