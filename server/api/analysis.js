// The numbers behind the ledger, the scorecards and the pattern reports, the daily three-way match,
// the plain-words question box and the daily summary.
import express from 'express';
import { Trip, Alert, Stop, Device, Material, Transporter, Vehicle, Driver, Zone } from '../models.js';
import { h, bad, need } from '../auth.js';
import { audit } from '../audit.js';
import { getSettings } from '../settings.js';
import { distM, windowState, inZone } from '../../lib/geo.js';
import { drivingTotal } from '../../lib/driving.js';
import { cleanPlate, isValidPlate, findPlate } from '../../lib/plates.js';
import { onHold } from './more.js';
import { buildDigest, localMidnight } from '../digest.js';

const router = express.Router();
const DAY = 86400000;
const OFFICE = need('ADMIN', 'MANAGER', 'AUDITOR');
const round = (n, d = 0) => { const k = 10 ** d; return Math.round((n || 0) * k) / k; };
const daysOf = (req, def = 30) => Math.max(1, Math.min(366, Number(req.query.days) || def));
const overKg = (t) => (t.unload?.withinTolerance === false ? Math.max(0, (t.unload.shortKg || 0) - ((t.weights?.netKg || 0) * (t.tolerancePct || 0)) / 100) : 0);
const TRIP_FIELDS = 'tripNo status plate vehicleId transporterName transporterId driverName driverPhone fromName toName materialId materialName weights unload tolerancePct flagged flags inspection recovery hold dispute createdAt startedAt completedAt arrival.at receive createdByName deviceId counts risk metrics.driving';

async function loadTrips(days, extra = {}) {
  return Trip.find({ sim: { $ne: true }, status: { $ne: 'CANCELLED' }, createdAt: { $gte: new Date(Date.now() - days * DAY) }, ...extra }).select(TRIP_FIELDS).limit(30000).lean();
}

// ---- shortage ledger: running shortage by transporter, truck and driver; what is on hold; outliers; tare trend
router.get('/ledger', OFFICE, h(async (req, res) => {
  const S = await getSettings();
  const days = daysOf(req, 90);
  const trips = (await loadTrips(days)).filter((t) => t.status === 'COMPLETED' && t.unload?.at);
  const rate = new Map((await Material.find().select('ratePerTonne').lean()).map((m) => [String(m._id), m.ratePerTonne || 0]));
  const group = (keyOf) => {
    const m = new Map();
    for (const t of trips) {
      const k = keyOf(t);
      if (!k) continue;
      const x = m.get(k) || { name: k, trips: 0, loadedKg: 0, shortKg: 0, overKg: 0, value: 0, overTrips: 0, held: 0 };
      const over = overKg(t);
      x.trips++; x.loadedKg += t.weights?.netKg || 0; x.shortKg += Math.max(0, t.unload.shortKg || 0); x.overKg += over;
      x.value += (over / 1000) * (rate.get(String(t.materialId)) || 0);
      if (over > 0) x.overTrips++;
      if (onHold(t)) x.held++;
      m.set(k, x);
    }
    return [...m.values()].map((x) => ({ ...x, shortKg: Math.round(x.shortKg), overKg: Math.round(x.overKg), value: Math.round(x.value), shortPct: x.loadedKg ? round((x.shortKg / x.loadedKg) * 100, 2) : 0 })).sort((a, b) => b.shortKg - a.shortKg).slice(0, 60);
  };
  // Trips far from the usual shortage on their own route.
  const byRoute = new Map();
  for (const t of trips) { const k = `${t.fromName} → ${t.toName}`; if (!byRoute.has(k)) byRoute.set(k, []); byRoute.get(k).push(t); }
  const outliers = [];
  for (const [route, list] of byRoute) {
    if (list.length < 5) continue;
    const v = list.map((t) => t.unload.shortPct || 0);
    const mean = v.reduce((a, b) => a + b, 0) / v.length;
    const sd = Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / v.length);
    if (sd < 0.02) continue;
    for (const t of list) {
      const z = ((t.unload.shortPct || 0) - mean) / sd;
      if (z >= 2 && t.unload.shortKg > 0) outliers.push({ _id: t._id, tripNo: t.tripNo, plate: t.plate, route, driverName: t.driverName, transporterName: t.transporterName, shortKg: t.unload.shortKg, shortPct: t.unload.shortPct, usualPct: round(mean, 2), times: round(z, 1), completedAt: t.completedAt });
    }
  }
  // Empty-weight history per truck. A truck whose empty weight wanders is hiding something in it.
  const tares = new Map();
  for (const t of trips.slice().sort((a, b) => +new Date(a.createdAt) - +new Date(b.createdAt))) {
    if (!tares.has(t.plate)) tares.set(t.plate, []);
    tares.get(t.plate).push({ at: t.createdAt, load: t.weights?.tareKg, unload: t.unload?.tareKg });
  }
  const tare = [...tares.entries()].filter(([, l]) => l.length >= 3).map(([plate, l]) => {
    const all = l.flatMap((x) => [x.load, x.unload]).filter(Boolean);
    const min = Math.min(...all), max = Math.max(...all);
    return { plate, trips: l.length, minKg: min, maxKg: max, spreadPct: round(((max - min) / min) * 100, 1), series: l.map((x) => x.load) };
  }).filter((x) => x.spreadPct > S.tareMismatchPct).sort((a, b) => b.spreadPct - a.spreadPct).slice(0, 30);
  const holds = trips.filter(onHold).map((t) => ({ _id: t._id, tripNo: t.tripNo, plate: t.plate, transporterName: t.transporterName, shortKg: t.unload.shortKg, shortPct: t.unload.shortPct, overKg: Math.round(overKg(t)), recovery: t.recovery || null, dispute: t.dispute?.status || null, why: t.unload.withinTolerance === false ? 'Shortage beyond the limit' : `Inspection: ${t.inspection?.verdict}`, completedAt: t.completedAt }));
  res.json({ days, transporters: group((t) => t.transporterName || 'No transporter'), vehicles: group((t) => t.plate), drivers: group((t) => (t.driverName ? `${t.driverName} · ${t.driverPhone}` : '')), holds, outliers: outliers.sort((a, b) => b.times - a.times).slice(0, 40), tare });
}));

// ---- scorecards: drivers, transporters, trucks and trackers ---------------------------------------------------
router.get('/scorecards', OFFICE, h(async (req, res) => {
  const S = await getSettings();
  const days = daysOf(req, 90);
  const trips = await loadTrips(days);
  const ids = trips.map((t) => t._id);
  const [stops, alerts, drivers, vehicles, devices] = await Promise.all([
    Stop.find({ tripId: { $in: ids }, verdict: { $in: ['UNEXPLAINED', 'OVERSTAY', 'RED'] } }).select('tripId').limit(50000).lean(),
    Alert.find({ tripId: { $in: ids } }).select('tripId deviceId type call.status call.answered').limit(100000).lean(),
    Driver.find().select('name phone watch blacklisted consent language').lean(), Vehicle.find().select('plate watch blacklisted capacityKg').lean(),
    Device.find({ active: true, simulated: { $ne: true } }).select('code status battery lastSeenAt lastCheckin').lean(),
  ]);
  const badStops = new Map();
  for (const s of stops) badStops.set(String(s.tripId), (badStops.get(String(s.tripId)) || 0) + 1);
  const calls = new Map();
  for (const a of alerts) if (a.call?.status && a.call.status !== 'MANUAL') { const c = calls.get(String(a.tripId)) || { n: 0, yes: 0 }; c.n++; if (a.call.answered) c.yes++; calls.set(String(a.tripId), c); }
  const card = (keyOf, nameOf) => {
    const m = new Map();
    for (const t of trips) {
      const k = keyOf(t);
      if (!k) continue;
      const x = m.get(k) || { key: k, name: nameOf(t), trips: 0, done: 0, clean: 0, flagged: 0, stops: 0, shortKg: 0, loadedKg: 0, over: 0, calls: 0, answered: 0, drives: [] };
      x.trips++;
      if (t.metrics?.driving) x.drives.push(t.metrics.driving);
      if (t.flagged) x.flagged++;
      x.stops += badStops.get(String(t._id)) || 0;
      const c = calls.get(String(t._id));
      if (c) { x.calls += c.n; x.answered += c.yes; }
      if (t.status === 'COMPLETED' && t.unload?.at) {
        x.done++; x.loadedKg += t.weights?.netKg || 0; x.shortKg += Math.max(0, t.unload.shortKg || 0);
        if (t.unload.withinTolerance === false) x.over++;
        if (!t.flagged && t.unload.withinTolerance !== false) x.clean++;
      }
      m.set(k, x);
    }
    return [...m.values()].map((x) => {
      const cleanRate = x.done ? x.clean / x.done : 1;
      const overRate = x.done ? x.over / x.done : 0;
      const answer = x.calls ? x.answered / x.calls : 1;
      const stopRate = x.trips ? Math.min(1, x.stops / x.trips) : 0;
      const { drives, ...rest } = x;
      return { ...rest, driving: drivingTotal(drives), shortKg: Math.round(x.shortKg), shortPct: x.loadedKg ? round((x.shortKg / x.loadedKg) * 100, 2) : 0, score: Math.round(100 * (0.45 * cleanRate + 0.25 * (1 - overRate) + 0.15 * (1 - stopRate) + 0.15 * answer)), points: Math.max(0, x.clean * S.rewardClean - x.flagged * S.rewardClean) };
    }).sort((a, b) => a.score - b.score || b.trips - a.trips);
  };
  const dInfo = new Map(drivers.map((d) => [d.phone, d]));
  const vInfo = new Map(vehicles.map((v) => [v.plate, v]));
  const byDev = new Map();
  for (const t of trips) { const k = String(t.deviceId); const x = byDev.get(k) || { trips: 0, silent: 0, batteryWarnings: 0, faults: 0 }; x.trips++; byDev.set(k, x); }
  for (const a of alerts) {
    const x = byDev.get(String(a.deviceId));
    if (!x) continue;
    if (a.type === 'SIGNAL_LOST') x.silent++;
    else if (['LOW_BATTERY', 'BATTERY_DRAIN'].includes(a.type)) x.batteryWarnings++;
    else if (['TRACKER_REMOVED', 'TRACKER_TAMPER', 'TRACKER_OFF', 'GPS_JUMP'].includes(a.type)) x.faults++;
  }
  res.json({
    days, rewardClean: S.rewardClean,
    drivers: card((t) => t.driverPhone, (t) => t.driverName).map((x) => ({ ...x, phone: x.key, watch: !!dInfo.get(x.key)?.watch, blocked: !!dInfo.get(x.key)?.blacklisted, consent: !!dInfo.get(x.key)?.consent?.at })),
    transporters: card((t) => t.transporterName || 'No transporter', (t) => t.transporterName || 'No transporter'),
    vehicles: card((t) => t.plate, (t) => t.plate).map((x) => ({ ...x, watch: !!vInfo.get(x.key)?.watch, blocked: !!vInfo.get(x.key)?.blacklisted })),
    trackers: devices.map((d) => {
      const x = byDev.get(String(d._id)) || { trips: 0, silent: 0, batteryWarnings: 0, faults: 0 };
      const per = x.trips || 1;
      return { code: d.code, status: d.status, battery: d.battery ?? null, lastSeenAt: d.lastSeenAt, ...x, lastCheckin: d.lastCheckin || null, score: Math.max(0, Math.round(100 - (x.silent / per) * 40 - (x.batteryWarnings / per) * 25 - (x.faults / per) * 35 - (['FAULTY', 'LOST'].includes(d.status) ? 50 : 0))) };
    }).sort((a, b) => a.score - b.score),
  });
}));

// ---- patterns: heat map, alert funnel, month by month, operators, staff habits, pairs, and the risk outlook
router.get('/insights', OFFICE, h(async (req, res) => {
  const S = await getSettings();
  const days = daysOf(req, 90);
  const trips = await loadTrips(days);
  const byId = new Map(trips.map((t) => [String(t._id), t]));
  const ids = trips.map((t) => t._id);
  const [stops, alerts, red] = await Promise.all([
    Stop.find({ tripId: { $in: ids }, verdict: { $in: ['UNEXPLAINED', 'OVERSTAY', 'RED'] } }).select('tripId lat lon minutes startAt verdict').limit(50000).lean(),
    Alert.find({ tripId: { $in: ids }, severity: { $in: ['ALERT', 'CRITICAL'] } }).select('tripId type severity status at createdAt acceptedAt acceptedBy closedAt closedBy outcome call.status patrol.status patrol.responseMin').limit(100000).lean(),
    Zone.find({ active: true, kind: 'RED' }).select('lat lon radiusM points name').lean(),
  ]);
  const tz = S.tzOffsetMin * 60000;

  // heat: where unexplained stops, and the shortage of the trips that made them, pile up
  const perTrip = new Map();
  for (const s of stops) perTrip.set(String(s.tripId), (perTrip.get(String(s.tripId)) || 0) + 1);
  const cells = new Map();
  const hours = Array.from({ length: 24 }, (_, h2) => ({ hour: h2, stops: 0, minutes: 0 }));
  for (const s of stops) {
    if (s.lat == null) continue;
    const t = byId.get(String(s.tripId));
    const key = `${Math.round(s.lat / 0.004)}:${Math.round(s.lon / 0.004)}`;
    const c = cells.get(key) || { n: 0, lat: 0, lon: 0, minutes: 0, shortKg: 0, trips: new Set() };
    c.n++; c.lat += s.lat; c.lon += s.lon; c.minutes += s.minutes || 0; c.trips.add(String(s.tripId));
    if (t?.unload?.withinTolerance === false) c.shortKg += Math.max(0, t.unload.shortKg || 0) / (perTrip.get(String(s.tripId)) || 1);
    cells.set(key, c);
    const hr = new Date(+new Date(s.startAt) + tz).getUTCHours();
    hours[hr].stops++; hours[hr].minutes += s.minutes || 0;
  }
  const heat = [...cells.values()].map((c) => {
    const p = { lat: round(c.lat / c.n, 5), lon: round(c.lon / c.n, 5) };
    return { ...p, n: c.n, trips: c.trips.size, minutes: Math.round(c.minutes), shortKg: Math.round(c.shortKg), inRed: red.find((z) => inZone(p, z))?.name || null };
  }).sort((a, b) => b.n - a.n || b.shortKg - a.shortKg).slice(0, 80);

  // funnel
  const mins = (a, b) => Math.max(0, (+new Date(b) - +new Date(a)) / 60000);
  const acc = alerts.filter((a) => a.acceptedAt);
  const closed = alerts.filter((a) => a.status === 'CLOSED' && a.closedBy !== 'System');
  const funnel = {
    raised: alerts.length, accepted: acc.length, acted: alerts.filter((a) => (a.call?.status && a.call.status !== 'MANUAL') || a.patrol?.status).length, closed: closed.length,
    proven: closed.filter((a) => a.outcome === 'THEFT').length, suspicious: closed.filter((a) => a.outcome === 'SUSPICIOUS').length, falseAlarm: closed.filter((a) => a.outcome === 'FALSE_ALARM').length,
    acceptMin: acc.length ? round(acc.reduce((s, a) => s + mins(a.createdAt, a.acceptedAt), 0) / acc.length, 1) : 0,
    closeMin: closed.length ? round(closed.reduce((s, a) => s + mins(a.createdAt, a.closedAt), 0) / closed.length, 0) : 0,
    patrolMin: (() => { const p = alerts.filter((a) => a.patrol?.responseMin != null); return p.length ? round(p.reduce((s, a) => s + a.patrol.responseMin, 0) / p.length, 0) : 0; })(),
  };

  // operators: time to accept and to close, per person
  const ops = new Map();
  const op = (name) => { if (!ops.has(name)) ops.set(name, { name, accepted: 0, acceptMin: 0, closed: 0, closeMin: 0, falseAlarm: 0, theft: 0 }); return ops.get(name); };
  for (const a of acc) if (a.acceptedBy) { const o = op(a.acceptedBy); o.accepted++; o.acceptMin += mins(a.createdAt, a.acceptedAt); }
  for (const a of closed) if (a.closedBy) { const o = op(a.closedBy); o.closed++; o.closeMin += mins(a.createdAt, a.closedAt); if (a.outcome === 'FALSE_ALARM') o.falseAlarm++; if (a.outcome === 'THEFT') o.theft++; }
  const operators = [...ops.values()].map((o) => ({ ...o, acceptMin: o.accepted ? round(o.acceptMin / o.accepted, 1) : 0, closeMin: o.closed ? Math.round(o.closeMin / o.closed) : 0 })).sort((a, b) => b.accepted - a.accepted);

  // month by month (always the last 12 months, whatever period is chosen)
  const year = await Trip.find({ sim: { $ne: true }, status: 'COMPLETED', completedAt: { $gte: new Date(Date.now() - 365 * DAY) } }).select('weights.netKg unload.shortKg unload.withinTolerance flagged completedAt').limit(60000).lean();
  const mm = new Map();
  for (const t of year) {
    const k = new Date(+new Date(t.completedAt) + tz).toISOString().slice(0, 7);
    const x = mm.get(k) || { month: k, trips: 0, loadedKg: 0, shortKg: 0, flagged: 0, over: 0 };
    x.trips++; x.loadedKg += t.weights?.netKg || 0; x.shortKg += Math.max(0, t.unload?.shortKg || 0); if (t.flagged) x.flagged++; if (t.unload?.withinTolerance === false) x.over++;
    mm.set(k, x);
  }
  const months = [...mm.values()].sort((a, b) => a.month.localeCompare(b.month)).map((x) => ({ ...x, loadedT: round(x.loadedKg / 1000, 1), shortKg: Math.round(x.shortKg), shortPct: x.loadedKg ? round((x.shortKg / x.loadedKg) * 100, 2) : 0 }));

  // staff habits at unloading: who clears flagged trucks, how fast, and with the same words every time
  const rec = new Map();
  for (const t of trips) {
    const name = t.inspection?.byName;
    if (!name || !t.inspection?.done) continue;
    const x = rec.get(name) || { name, inspected: 0, flagged: 0, cleared: 0, minutes: 0, timed: 0, remarks: new Map() };
    x.inspected++;
    if (t.flagged) { x.flagged++; if (t.inspection.verdict === 'CLEAR') x.cleared++; }
    if (t.receive?.at && t.inspection.at) { const m = mins(t.receive.at, t.inspection.at); if (m < 600) { x.minutes += m; x.timed++; } }
    const key = String(t.inspection.remarks || '').toLowerCase().replace(/\s+/g, ' ').trim();
    if (key) x.remarks.set(key, (x.remarks.get(key) || 0) + 1);
    rec.set(name, x);
  }
  const inspectors = [...rec.values()].map((x) => {
    const top = [...x.remarks.entries()].sort((a, b) => b[1] - a[1])[0];
    return { name: x.name, inspected: x.inspected, flagged: x.flagged, cleared: x.cleared, clearedPct: x.flagged ? Math.round((x.cleared / x.flagged) * 100) : 0, avgMin: x.timed ? round(x.minutes / x.timed, 1) : null, repeated: top && top[1] >= 3 ? { n: top[1], text: top[0].slice(0, 80) } : null };
  }).sort((a, b) => b.cleared - a.cleared);

  // pairs that meet more often than chance would give
  const pairs = [];
  const pairUp = (kind, staffOf) => {
    const staff = new Map(), drv = new Map(), both = new Map();
    let total = 0;
    for (const t of trips) {
      const s = staffOf(t), d = t.driverPhone;
      if (!s || !d) continue;
      total++;
      staff.set(s, (staff.get(s) || 0) + 1); drv.set(d, (drv.get(d) || 0) + 1);
      const k = `${s}|${d}`;
      const x = both.get(k) || { staff: s, driver: t.driverName, phone: d, n: 0, flagged: 0, shortKg: 0 };
      x.n++; if (t.flagged) x.flagged++; x.shortKg += Math.max(0, t.unload?.shortKg || 0);
      both.set(k, x);
    }
    if (staff.size < 2) return;
    for (const x of both.values()) {
      const expected = (staff.get(x.staff) * drv.get(x.phone)) / total;
      if (x.n >= 4 && x.n / expected >= 1.8) pairs.push({ kind, ...x, shortKg: Math.round(x.shortKg), expected: round(expected, 1), times: round(x.n / expected, 1) });
    }
  };
  pairUp('Loaded by', (t) => t.createdByName);
  pairUp('Received by', (t) => t.receive?.byName);

  // outlook: when, where and who, judged only from what has already happened
  const tripsPerHour = Array(24).fill(0);
  for (const t of trips) if (t.startedAt) tripsPerHour[new Date(+new Date(t.startedAt) + tz).getUTCHours()]++;
  const riskyHours = hours.filter((x) => x.stops >= 2).sort((a, b) => b.stops - a.stops).slice(0, 4).map((x) => ({ ...x, minutes: Math.round(x.minutes) }));
  const combo = new Map();
  for (const t of trips) {
    const k = `${t.transporterName || 'No transporter'} on ${t.fromName} → ${t.toName}`;
    const x = combo.get(k) || { name: k, trips: 0, flagged: 0, over: 0 };
    x.trips++; if (t.flagged) x.flagged++; if (t.unload?.withinTolerance === false) x.over++;
    combo.set(k, x);
  }
  const riskyCombos = [...combo.values()].filter((x) => x.trips >= 3 && x.flagged + x.over > 0).map((x) => ({ ...x, rate: Math.round(((x.flagged + x.over) / (2 * x.trips)) * 100) })).sort((a, b) => b.rate - a.rate).slice(0, 5);
  res.json({
    days, heat, funnel, operators, months, baselineShortPct: S.baselineShortPct, inspectors, pairs: pairs.sort((a, b) => b.times - a.times).slice(0, 20), hours,
    outlook: { hours: riskyHours, places: heat.filter((x) => !x.inRed && x.n >= 2).slice(0, 5), combos: riskyCombos, basis: trips.length },
  });
}));

// ---- daily three-way match: weighbridge register, trips started, trips received ---------------------------------
router.post('/match', OFFICE, h(async (req, res) => {
  const S = await getSettings();
  const day = String(req.body?.day || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw bad('Choose the day.');
  const rows = (Array.isArray(req.body?.rows) ? req.body.rows : []).slice(0, 3000).map((r) => ({ plate: cleanPlate(r?.plate) || findPlate(String(r?.plate || ''))?.plate || '', raw: String(r?.plate || '').slice(0, 30), netKg: Number(r?.netKg) || 0 })).filter((r) => r.raw);
  if (!rows.length) throw bad('Paste the weighbridge register: one truck on each line, vehicle number then net weight.');
  const start = +new Date(`${day}T00:00:00Z`) - S.tzOffsetMin * 60000;
  const trips = await Trip.find({ sim: { $ne: true }, createdAt: { $gte: new Date(start), $lt: new Date(start + DAY) } }).select('tripNo plate status weights.netKg unload.netKg unload.at startedAt etaAt toName fromName createdByName cancelled.reason').sort({ createdAt: 1 }).lean();
  const live = trips.filter((t) => t.status !== 'CANCELLED');
  const pool = new Map();
  for (const t of live) { if (!pool.has(t.plate)) pool.set(t.plate, []); pool.get(t.plate).push(t); }
  const registerOnly = [], weightDiff = [], unreadable = [];
  let matched = 0;
  for (const r of rows) {
    if (!isValidPlate(r.plate)) { unreadable.push(r.raw); continue; }
    const list = pool.get(r.plate) || [];
    // Take the trip whose weight is closest, so two trips by one truck on one day pair up properly.
    list.sort((a, b) => Math.abs((a.weights?.netKg || 0) - r.netKg) - Math.abs((b.weights?.netKg || 0) - r.netKg));
    const t = list.shift();
    if (!t) { registerOnly.push({ plate: r.plate, netKg: r.netKg }); continue; }
    matched++;
    const diff = (t.weights?.netKg || 0) - r.netKg;
    if (r.netKg && Math.abs(diff) > Math.max(50, r.netKg * 0.002)) weightDiff.push({ _id: t._id, tripNo: t.tripNo, plate: t.plate, registerKg: r.netKg, tripKg: t.weights?.netKg, diffKg: diff, by: t.createdByName });
  }
  const tripsOnly = [...pool.values()].flat().map((t) => ({ _id: t._id, tripNo: t.tripNo, plate: t.plate, netKg: t.weights?.netKg, by: t.createdByName }));
  const now = Date.now();
  const notReceived = live.filter((t) => t.startedAt && !t.unload?.at && now > +new Date(t.etaAt || t.startedAt) + 6 * 3600000).map((t) => ({ _id: t._id, tripNo: t.tripNo, plate: t.plate, toName: t.toName, status: t.status, startedAt: t.startedAt }));
  const cancelled = trips.filter((t) => t.status === 'CANCELLED').map((t) => ({ _id: t._id, tripNo: t.tripNo, plate: t.plate, reason: t.cancelled?.reason || '' }));
  const sum = (l, f) => Math.round(l.reduce((s, x) => s + (f(x) || 0), 0));
  audit(req, 'DAILY_MATCH', 'Report', day, `Three-way match for ${day}: ${rows.length} register lines, ${live.length} trips, ${registerOnly.length} trucks weighed with no trip, ${tripsOnly.length} trips not in the register`);
  res.json({
    day, registerLines: rows.length, trips: live.length, matched, registerOnly, tripsOnly, weightDiff, notReceived, cancelled, unreadable,
    totals: { registerKg: sum(rows, (r) => r.netKg), startedKg: sum(live, (t) => t.weights?.netKg), receivedKg: sum(live.filter((t) => t.unload?.at), (t) => t.unload.netKg), received: live.filter((t) => t.unload?.at).length },
  });
}));

// ---- ask in plain words ----------------------------------------------------------------------------------------
router.get('/ask', need('ADMIN', 'MANAGER', 'AUDITOR', 'CONTROL'), h(async (req, res) => {
  const S = await getSettings();
  const raw = String(req.query.q || '').trim().slice(0, 200);
  const q = ` ${raw.toLowerCase()} `;
  if (raw.length < 4) throw bad('Type a question, for example: trucks stopped over 10 minutes outside rest places today.');
  const now = Date.now();
  const mid = localMidnight(now, S.tzOffsetMin);
  let from = mid, to = now, when = 'today';
  const nDays = q.match(/last (\d+) days?/);
  if (/yesterday/.test(q)) { from = mid - DAY; to = mid; when = 'yesterday'; }
  else if (nDays) { from = now - Math.min(366, +nDays[1]) * DAY; when = `in the last ${Math.min(366, +nDays[1])} days`; }
  else if (/this week|last week|7 days|week/.test(q)) { from = now - 7 * DAY; when = 'in the last 7 days'; }
  else if (/this month|last month|30 days|month/.test(q)) { from = now - 30 * DAY; when = 'in the last 30 days'; }
  else if (/this year|year/.test(q)) { from = now - 365 * DAY; when = 'in the last 12 months'; }
  const range = { $gte: new Date(from), $lt: new Date(to) };
  const numAfter = (re) => { const m = q.match(re); return m ? Number(m[1]) : null; };
  const minutes = numAfter(/(?:over|more than|above|longer than|at least|>)\s*(\d+)\s*(?:min|minute)/);
  const kgOver = numAfter(/(?:over|more than|above|at least|>)\s*(\d+)\s*kg/);
  // Only something written like a vehicle number counts as one (letters, digits, letters, four digits).
  const pm = raw.toUpperCase().match(/\b([A-Z]{2})[\s-]?(\d{1,2})[\s-]?([A-Z]{1,3})[\s-]?(\d{4})\b/);
  const plate = pm && isValidPlate(cleanPlate(pm[0])) ? cleanPlate(pm[0]) : null;
  const tp = (await Transporter.find().select('name').lean()).find((t) => t.name && q.includes(t.name.toLowerCase()));
  const night = /night/.test(q);
  const isNight = (d) => windowState(+new Date(d), [{ from: S.nightFrom, to: S.nightTo }], S.tzOffsetMin).active;
  const tripFilter = { sim: { $ne: true } };
  if (plate) tripFilter.plate = plate;
  if (tp) tripFilter.transporterId = tp._id;
  const said = [];
  let columns, rows;

  if (/\bstop|stopp|halt|stand/.test(q)) {
    const sq = { startAt: range };
    const outside = /outside|unexplained|without reason|no reason|not at rest|suspicious/.test(q);
    if (/red zone/.test(q)) { sq.verdict = 'RED'; said.push('inside a red zone'); } else if (/jam/.test(q)) { sq.verdict = 'JAM'; said.push('in a traffic jam'); } else if (/rest place|dhaba/.test(q) && !outside) { sq.verdict = { $in: ['REST', 'OVERSTAY'] }; said.push('at a rest place'); } else if (outside) { sq.verdict = { $in: ['UNEXPLAINED', 'OVERSTAY', 'RED'] }; said.push('outside approved places'); }
    if (minutes != null) { sq.minutes = { $gte: minutes }; said.push(`of ${minutes} minutes or more`); }
    let stops = await Stop.find(sq).sort({ startAt: -1 }).limit(3000).lean();
    const trips = await Trip.find({ ...tripFilter, _id: { $in: [...new Set(stops.map((s) => String(s.tripId)))] } }).select('tripNo plate driverName transporterName').lean();
    const tById = new Map(trips.map((t) => [String(t._id), t]));
    stops = stops.filter((s) => tById.has(String(s.tripId)) && s.verdict !== 'SITE' && (!night || isNight(s.startAt)));
    columns = ['Truck', 'Trip', 'Driver', 'Started', 'Minutes', 'Kind', 'Where'];
    rows = stops.slice(0, 200).map((s) => { const t = tById.get(String(s.tripId)); return { _id: t._id, cells: [t.plate, t.tripNo, t.driverName, s.startAt, Math.round(s.minutes || 0), s.verdict, s.zoneName || (s.lat != null ? `${s.lat.toFixed(4)}, ${s.lon.toFixed(4)}` : '')] }; });
    said.unshift('Stops');
  } else if (/\balert|alarm|call/.test(q)) {
    const aq = { at: range, sim: { $ne: true } };
    if (/critical/.test(q)) { aq.severity = 'CRITICAL'; said.push('critical'); } else aq.severity = { $in: ['ALERT', 'CRITICAL'] };
    if (/not accepted|unaccepted|waiting|open/.test(q)) { aq.status = 'OPEN'; said.push('nobody has accepted'); }
    if (/not answer|no answer|did not pick|unanswered/.test(q)) { aq['call.answered'] = false; said.push('where the driver did not answer'); }
    if (plate) aq.plate = plate;
    const list = await Alert.find(aq).sort({ at: -1 }).limit(300).lean();
    columns = ['Truck', 'Trip', 'When', 'Level', 'What', 'State'];
    rows = list.filter((a) => !night || isNight(a.at)).slice(0, 200).map((a) => ({ _id: a.tripId, cells: [a.plate, a.tripNo, a.at, a.severity, a.title, a.status] }));
    said.unshift('Alerts');
  } else {
    const tq = { ...tripFilter, createdAt: range };
    if (/flag/.test(q)) { tq.flagged = true; said.push('flagged'); }
    if (/short|shortage|missing|loss/.test(q)) {
      if (kgOver != null) { tq['unload.shortKg'] = { $gte: kgOver }; said.push(`short by ${kgOver} kg or more`); } else if (/beyond|outside|over the limit|over limit|tolerance/.test(q)) { tq['unload.withinTolerance'] = false; said.push('short beyond the allowed limit'); } else { tq['unload.shortKg'] = { $gt: 0 }; said.push('with any shortage'); }
    }
    if (/hold/.test(q)) said.push('on payment hold');
    if (/not received|not completed|still running|on the way|overdue|late/.test(q)) { tq.status = { $in: ['RUNNING', 'ARRIVED'] }; said.push('not yet received'); }
    if (/cancel/.test(q)) { tq.status = 'CANCELLED'; said.push('cancelled'); }
    if (/typed|by hand/.test(q)) { tq['plateScan.method'] = { $ne: 'SCAN' }; said.push('where the number plate was typed or corrected by hand'); }
    let list = await Trip.find(tq).sort({ createdAt: -1 }).limit(500).select('tripNo plate driverName transporterName fromName toName status flagged unload weights startedAt createdAt recovery hold inspection').lean();
    if (/hold/.test(q)) list = list.filter(onHold);
    if (night) list = list.filter((t) => t.startedAt && isNight(t.startedAt));
    columns = ['Truck', 'Trip', 'Driver', 'Transporter', 'Route', 'State', 'Short kg', 'Flagged'];
    rows = list.slice(0, 200).map((t) => ({ _id: t._id, cells: [t.plate, t.tripNo, t.driverName, t.transporterName, `${t.fromName} → ${t.toName}`, t.status, t.unload?.shortKg ?? '', t.flagged ? 'yes' : ''] }));
    said.unshift('Trips');
  }
  if (plate) said.push(`for ${plate}`);
  if (tp) said.push(`of ${tp.name}`);
  if (night) said.push('at night');
  res.json({ understood: `${said.join(' ')} ${when}`.replace(/\s+/g, ' '), columns, rows, count: rows.length });
}));

// ---- the daily summary, to read on screen whether or not it is also sent out -----------------------------------
router.get('/digest', need('ADMIN', 'MANAGER', 'AUDITOR'), h(async (req, res) => {
  const S = await getSettings();
  const mid = localMidnight(Date.now(), S.tzOffsetMin);
  const back = Math.max(0, Math.min(30, Number(req.query.back) || 0));
  res.json(back === 0 ? await buildDigest(mid, Date.now(), 'Today so far') : await buildDigest(mid - back * DAY, mid - (back - 1) * DAY, back === 1 ? 'Yesterday' : `${back} days ago`));
}));

export default router;
