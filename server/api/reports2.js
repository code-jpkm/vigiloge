// Detailed reports and the stock of material.
//  - one vehicle, one transporter (all its vehicles), one driver, one route or one site, over any period: every
//    trip with km driven, time taken, stops, weights, alerts, the AI verdict and its photos; as JSON or a CSV file
//  - the proof report of one trip: everything that happened, in order, with the evidence
//  - inventory: material received per site, sent, in transit, issued, and what is left
import express from 'express';
import mongoose from 'mongoose';
import { Trip, Alert, Stop, Position, Photo, Site, Material, StockMove, AuditLog, Device, isId } from '../models.js';
import { h, bad, need, siteAllowed } from '../auth.js';
import { audit } from '../audit.js';
import { getSettings } from '../settings.js';
import { view } from './trips.js';
import { num, str, needId } from './util.js';
import { formatPlate, cleanPlate } from '../../lib/plates.js';

const router = express.Router();
const OFFICE = need('OWNER', 'ADMIN', 'MANAGER', 'AUDITOR', 'CONTROL', 'SUPERVISOR');
const DAY = 86400000;
const csvCell = (v) => { const s = v == null ? '' : v instanceof Date ? v.toISOString() : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const period = (q) => {
  const to = q.to ? new Date(q.to) : new Date();
  const from = q.from ? new Date(q.from) : new Date(+to - num(q.days ?? 30, 'Days', { min: 1, max: 730 }) * DAY);
  if (!Number.isFinite(+from) || !Number.isFinite(+to) || +from >= +to) throw bad('Pick a valid period.');
  return { from, to };
};

function rowOf(t, alertsBy) {
  const m = t.metrics || {};
  const al = alertsBy.get(String(t._id)) || [];
  const pick = (stage, slots) => (t.photos || []).filter((p) => p.stage === stage && (!slots || slots.includes(p.slot))).map((p) => ({ id: p.id, slot: p.slot }));
  return {
    _id: t._id, tripNo: t.tripNo, plate: t.plate, driverName: t.driverName, driverPhone: t.driverPhone, transporterName: t.transporterName,
    from: t.fromName, to: t.toName, material: t.materialName, status: t.status, createdAt: t.createdAt, startedAt: t.startedAt, arrivedAt: t.arrival?.at || t.receive?.at, completedAt: t.completedAt,
    plannedKm: t.distanceKm, gpsKm: m.gpsKm ?? (t.counts?.km > 0 ? +(+t.counts.km).toFixed(1) : null), transitMin: m.transitMin ?? (t.startedAt && (t.arrival?.at || t.receive?.at) ? Math.round((+new Date(t.arrival?.at || t.receive?.at) - +new Date(t.startedAt)) / 60000) : null),
    stops: m.stops ?? t.counts?.stops ?? 0, stopMin: m.stopMin ?? null, unexplainedMin: m.unexplainedMin ?? null, maxSpeed: m.maxSpeed ?? null,
    loadedKg: t.weights?.netKg ?? null, receivedKg: t.unload?.netKg ?? null, shortKg: t.unload?.shortKg ?? null, shortPct: t.unload?.shortPct ?? null, within: t.unload?.at ? t.unload.withinTolerance !== false : null,
    critical: al.filter((a) => a.severity === 'CRITICAL').length, alerts: al.filter((a) => a.severity === 'ALERT').length, flagged: !!t.flagged,
    verdict: t.review?.verdict || null, aiSummary: t.review?.summary || '', sopPct: m.sopPct ?? null,
    photos: { load: pick('LOAD', ['FRONT', 'BACK', 'LEFT', 'RIGHT', 'TOP', 'MARK', 'W1', 'W2', 'W3', 'W4', 'W5', 'W6', 'W7', 'W8']), unload: pick('UNLOAD'), driver: pick('LOAD', ['DRIVER'])[0]?.id || null, slip: pick('LOAD', ['SLIP'])[0]?.id || null },
  };
}

router.get('/reports/entity', OFFICE, h(async (req, res) => {
  const kind = ['vehicle', 'transporter', 'driver', 'route', 'site'].includes(req.query.kind) ? req.query.kind : null;
  if (!kind) throw bad('Report kind must be vehicle, transporter, driver, route or site.');
  const id = str(req.query.id, 'Which one', { min: 1, max: 120 });
  const { from, to } = period(req.query);
  const q = { sim: { $ne: true }, createdAt: { $gte: from, $lte: to } };
  let title = id;
  if (kind === 'vehicle') { q.plate = cleanPlate(id); title = `Vehicle ${formatPlate(q.plate)}`; }
  if (kind === 'transporter') { if (isId(id)) q.transporterId = new mongoose.Types.ObjectId(id); else q.transporterName = id; }
  if (kind === 'driver') { q.driverPhone = id.replace(/\D/g, '').slice(-10); }
  if (kind === 'route') { const [a, b] = id.split('>'); if (!isId(a) || !isId(b)) throw bad('Route must be from-site>to-site.'); q.fromSiteId = new mongoose.Types.ObjectId(a); q.toSiteId = new mongoose.Types.ObjectId(b); }
  if (kind === 'site') { if (!isId(id)) throw bad('Pick a site.'); q.$or = [{ fromSiteId: new mongoose.Types.ObjectId(id) }, { toSiteId: new mongoose.Types.ObjectId(id) }]; }
  if (req.user.role === 'SUPERVISOR' && req.user.siteIds?.length) q.$and = [{ $or: [{ fromSiteId: { $in: req.user.siteIds } }, { toSiteId: { $in: req.user.siteIds } }] }];
  const trips = await Trip.find(q).sort({ createdAt: -1 }).limit(3000).lean();
  const alerts = await Alert.find({ tripId: { $in: trips.map((t) => t._id) }, severity: { $in: ['ALERT', 'CRITICAL'] } }).select('tripId severity').lean();
  const by = new Map();
  for (const a of alerts) { const k = String(a.tripId); if (!by.has(k)) by.set(k, []); by.get(k).push(a); }
  const rows = trips.map((t) => rowOf(t, by));
  if (kind === 'transporter' && trips[0]) title = `Transporter ${trips[0].transporterName}`;
  if (kind === 'driver' && trips[0]) title = `Driver ${trips[0].driverName} (${trips[0].driverPhone})`;
  if (kind === 'route' && trips[0]) title = `Route ${trips[0].fromName} → ${trips[0].toName}`;
  if (kind === 'site') title = `Site ${(await Site.findById(id).select('name').lean())?.name || ''}`;
  const done = rows.filter((r) => r.status === 'COMPLETED');
  const sum = (k, list = done) => list.reduce((s, r) => s + (Number(r[k]) || 0), 0);
  const avg = (k) => { const v = done.map((r) => r[k]).filter((x) => Number.isFinite(x)); return v.length ? Math.round(v.reduce((s, x) => s + x, 0) / v.length) : null; };
  const summary = {
    trips: rows.length, completed: done.length, onRoad: rows.filter((r) => ['RUNNING', 'ARRIVED', 'RECEIVED', 'LOADING'].includes(r.status)).length,
    gpsKm: Math.round(sum('gpsKm')), gpsTrips: rows.filter((r) => r.gpsKm != null).length, plannedKm: Math.round(sum('plannedKm')), tonnesSent: +(sum('loadedKg', rows) / 1000).toFixed(1), tonnesReceived: +(sum('receivedKg') / 1000).toFixed(1),
    shortKg: Math.round(done.reduce((s, r) => s + Math.max(0, r.shortKg || 0), 0)), overLimit: done.filter((r) => r.within === false).length,
    flagged: rows.filter((r) => r.flagged).length, critical: sum('critical', rows), suspicious: rows.filter((r) => r.verdict === 'SUSPICIOUS').length, review: rows.filter((r) => r.verdict === 'REVIEW').length,
    avgTransitMin: avg('transitMin'), avgSopPct: avg('sopPct'), unexplainedMin: Math.round(sum('unexplainedMin')),
  };
  let vehicles = null;
  if (kind === 'transporter' || kind === 'site' || kind === 'route') {
    const m = new Map();
    for (const r of rows) {
      const x = m.get(r.plate) || { plate: r.plate, trips: 0, gpsKm: 0, tonnes: 0, shortKg: 0, overLimit: 0, flagged: 0, suspicious: 0 };
      x.trips++; x.gpsKm += r.gpsKm || 0; x.tonnes += (r.receivedKg || r.loadedKg || 0) / 1000; x.shortKg += Math.max(0, r.shortKg || 0);
      if (r.within === false) x.overLimit++; if (r.flagged) x.flagged++; if (r.verdict === 'SUSPICIOUS') x.suspicious++;
      m.set(r.plate, x);
    }
    vehicles = [...m.values()].map((x) => ({ ...x, gpsKm: Math.round(x.gpsKm), tonnes: +x.tonnes.toFixed(1), shortKg: Math.round(x.shortKg) })).sort((a, b) => b.shortKg - a.shortKg);
  }
  audit(req, 'REPORT', 'Report', null, `${title}: ${req.query.format === 'csv' ? 'downloaded' : 'opened'} (${rows.length} trips)`);
  if (req.query.format === 'csv') {
    const head = ['Trip', 'Vehicle', 'Driver', 'Driver phone', 'Transporter', 'From', 'To', 'Material', 'Status', 'Loaded at', 'Started', 'Arrived', 'Completed', 'Planned km', 'GPS km', 'Time taken (min)', 'Stops', 'Stop min', 'Unexplained stop min', 'Top speed', 'Loaded kg', 'Received kg', 'Short kg', 'Short %', 'Within limit', 'Critical alerts', 'Alerts', 'Flagged', 'AI verdict', 'AI note', 'Procedure %'];
    const lines = rows.map((r) => [r.tripNo, r.plate, r.driverName, r.driverPhone, r.transporterName, r.from, r.to, r.material, r.status, r.createdAt, r.startedAt, r.arrivedAt, r.completedAt, r.plannedKm, r.gpsKm, r.transitMin, r.stops, r.stopMin, r.unexplainedMin, r.maxSpeed, r.loadedKg, r.receivedKg, r.shortKg, r.shortPct, r.within == null ? '' : r.within ? 'yes' : 'NO', r.critical, r.alerts, r.flagged ? 'yes' : '', r.verdict, r.aiSummary, r.sopPct].map(csvCell).join(','));
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="vigilode-${kind}-report-${new Date().toISOString().slice(0, 10)}.csv"`);
    return res.send(`﻿${[`${csvCell(title)},${csvCell(`${from.toISOString().slice(0, 10)} to ${to.toISOString().slice(0, 10)}`)}`, head.join(','), ...lines].join('\n')}`);
  }
  res.json({ kind, id, title, from, to, summary, vehicles, trips: rows });
}));

// ---- turnaround: how long each stage takes, per way, and the trips far outside it --------------------------------------
const med = (a) => { const s = a.filter(Number.isFinite).sort((x, y) => x - y); return s.length ? Math.round(s[Math.floor(s.length / 2)]) : null; };
const p90 = (a) => { const s = a.filter(Number.isFinite).sort((x, y) => x - y); return s.length ? Math.round(s[Math.min(s.length - 1, Math.floor(s.length * 0.9))]) : null; };
router.get('/reports/tat', OFFICE, h(async (req, res) => {
  const { from, to } = period(req.query);
  const trips = await Trip.find({ status: 'COMPLETED', sim: { $ne: true }, completedAt: { $gte: from, $lte: to } }).select('tripNo plate fromName toName fromSiteId toSiteId metrics transporterName distanceKm unload.netKg').lean();
  const ways = new Map();
  for (const t of trips) {
    const k = `${t.fromSiteId}>${t.toSiteId}`;
    const w = ways.get(k) || { key: k, name: `${t.fromName} → ${t.toName}`, trips: [], plannedKm: t.distanceKm };
    w.trips.push(t);
    ways.set(k, w);
  }
  const out = [...ways.values()].map((w) => {
    const m = (f) => w.trips.map((t) => t.metrics?.[f]);
    const transit = m('transitMin');
    const limit = p90(transit);
    return {
      key: w.key, name: w.name, trips: w.trips.length, plannedKm: w.plannedKm, gpsKm: med(m('gpsKm')),
      loading: med(m('loadingMin')), transit: med(transit), transitP90: limit, unloading: med(m('unloadingMin')), stops: med(m('stopMin')),
      outliers: w.trips.filter((t) => limit && t.metrics?.transitMin > limit * 1.2).sort((a, b) => b.metrics.transitMin - a.metrics.transitMin).slice(0, 5).map((t) => ({ _id: t._id, tripNo: t.tripNo, plate: t.plate, transporterName: t.transporterName, transitMin: t.metrics.transitMin })),
    };
  }).sort((a, b) => b.trips - a.trips);
  res.json({ from, to, ways: out });
}));

// ---- freight check: km and tonnes as the GPS and the weighbridge saw them, per transporter -----------------------------------
router.get('/reports/freight', need('OWNER', 'ADMIN', 'MANAGER', 'AUDITOR'), h(async (req, res) => {
  const { from, to } = period(req.query);
  const trips = await Trip.find({ status: 'COMPLETED', sim: { $ne: true }, completedAt: { $gte: from, $lte: to } }).select('transporterName distanceKm metrics.gpsKm counts.km unload.netKg unload.shortKg unload.withinTolerance recovery').lean();
  const m = new Map();
  for (const t of trips) {
    const x = m.get(t.transporterName || '-') || { name: t.transporterName || '-', trips: 0, plannedKm: 0, gpsKm: 0, tonnes: 0, shortKg: 0, overLimit: 0, recoveryRs: 0, noGps: 0 };
    x.trips++; x.plannedKm += t.distanceKm || 0; const km = t.metrics?.gpsKm || t.counts?.km; if (km > 0) x.gpsKm += +km; else x.noGps++;
    x.tonnes += (t.unload?.netKg || 0) / 1000; x.shortKg += Math.max(0, t.unload?.shortKg || 0); if (t.unload?.withinTolerance === false) x.overLimit++;
    if (t.recovery?.amount > 0 && t.recovery.status !== 'WAIVED') x.recoveryRs += t.recovery.amount;
    m.set(x.name, x);
  }
  res.json({ from, to, items: [...m.values()].map((x) => ({ ...x, plannedKm: Math.round(x.plannedKm), gpsKm: Math.round(x.gpsKm), tonnes: +x.tonnes.toFixed(1), shortKg: Math.round(x.shortKg), recoveryRs: Math.round(x.recoveryRs), extraKmPct: x.plannedKm ? Math.round(((x.gpsKm - x.plannedKm) / x.plannedKm) * 100) : null })).sort((a, b) => b.tonnes - a.tonnes) });
}));

// ---- the proof report of one trip ---------------------------------------------------------------------------------------
router.get('/reports/trip/:id/proof', OFFICE, h(async (req, res) => {
  const S = await getSettings();
  const t = await Trip.findById(needId(req.params.id, 'Trip'));
  if (!t) throw bad('Not found.', 404);
  if (!siteAllowed(req.user, t.fromSiteId) && !siteAllowed(req.user, t.toSiteId)) throw bad('This trip does not belong to your sites.', 403);
  const [pts, stops, alerts, photos, log, dev] = await Promise.all([
    Position.find({ tripId: t._id }).select('lat lon t speed').sort({ t: 1 }).limit(20000).lean(),
    Stop.find({ tripId: t._id }).sort({ startAt: 1 }).lean(),
    Alert.find({ tripId: t._id }).sort({ at: 1 }).select('at type severity title text status outcome closedBy closeNote acceptedBy call.status call.reason call.transcript call.recordingUrl patrol lat lon').lean(),
    Photo.find({ _id: { $in: (t.photos || []).map((p) => p.id).concat((t.snaps || []).map((s) => s.photoId)) } }).select('kind slot createdAt sha256 lat lon live size').lean(),
    AuditLog.find({ entityId: String(t._id) }).sort({ seq: 1 }).limit(400).select('seq at userName role action summary hash').lean(),
    t.deviceId ? Device.findById(t.deviceId).select('code imei custody').lean() : null,
  ]);
  const step = Math.max(1, Math.ceil(pts.length / 1500));
  audit(req, 'PROOF_REPORT', 'Trip', t._id, `${t.tripNo}: proof report opened`);
  res.json({
    companyName: S.companyName, trip: view(t.toObject(), req.user, S), track: pts.filter((_, i) => i % step === 0 || i === pts.length - 1).map((p) => [p.lat, p.lon, +new Date(p.t), Math.round(p.speed || 0)]),
    stops, alerts, photos, log, tracker: dev ? { code: dev.code, imei: dev.imei, custody: (dev.custody || []).slice(-12) } : null, generatedAt: new Date(), by: req.user.name,
  });
}));

// ---- inventory ------------------------------------------------------------------------------------------------------------
const STOCK = need('OWNER', 'ADMIN', 'MANAGER', 'AUDITOR', 'SUPERVISOR', 'RECEIVER');
router.get('/inventory', STOCK, h(async (req, res) => {
  const sites = await Site.find({ active: true }).select('name kind').lean();
  const mine = req.user.siteIds?.length && !['OWNER', 'ADMIN', 'MANAGER', 'AUDITOR'].includes(req.user.role) ? new Set(req.user.siteIds.map(String)) : null;
  const siteList = sites.filter((s) => !mine || mine.has(String(s._id)));
  const ids = siteList.map((s) => s._id);
  const [received, sent, transit, moves, mats] = await Promise.all([
    Trip.aggregate([{ $match: { status: 'COMPLETED', sim: { $ne: true }, toSiteId: { $in: ids } } }, { $group: { _id: { s: '$toSiteId', m: '$materialId' }, kg: { $sum: '$unload.netKg' }, n: { $sum: 1 }, short: { $sum: '$unload.shortKg' }, last: { $max: '$completedAt' } } }]),
    Trip.aggregate([{ $match: { status: { $in: ['RUNNING', 'ARRIVED', 'RECEIVED', 'COMPLETED'] }, sim: { $ne: true }, fromSiteId: { $in: ids } } }, { $group: { _id: { s: '$fromSiteId', m: '$materialId' }, kg: { $sum: '$weights.netKg' }, n: { $sum: 1 } } }]),
    Trip.aggregate([{ $match: { status: { $in: ['RUNNING', 'ARRIVED', 'RECEIVED'] }, sim: { $ne: true }, toSiteId: { $in: ids } } }, { $group: { _id: { s: '$toSiteId', m: '$materialId' }, kg: { $sum: '$weights.netKg' }, n: { $sum: 1 } } }]),
    StockMove.aggregate([{ $match: { siteId: { $in: ids } } }, { $group: { _id: { s: '$siteId', m: '$materialId', k: '$kind' }, kg: { $sum: '$qtyKg' } } }]),
    Material.find().select('name').lean(),
  ]);
  const mname = new Map(mats.map((m) => [String(m._id), m.name]));
  const cells = new Map();
  const cell = (s, m) => { const k = `${s}|${m}`; if (!cells.has(k)) cells.set(k, { siteId: String(s), materialId: String(m), material: mname.get(String(m)) || 'Material', opening: 0, receivedKg: 0, receivedTrips: 0, shortKg: 0, sentKg: 0, sentTrips: 0, issuedKg: 0, adjustKg: 0, transitKg: 0, transitTrucks: 0, lastReceipt: null }); return cells.get(k); };
  for (const r of received) { const c = cell(r._id.s, r._id.m); c.receivedKg += r.kg || 0; c.receivedTrips += r.n; c.shortKg += Math.max(0, r.short || 0); c.lastReceipt = r.last; }
  for (const r of sent) { const c = cell(r._id.s, r._id.m); c.sentKg += r.kg || 0; c.sentTrips += r.n; }
  for (const r of transit) { const c = cell(r._id.s, r._id.m); c.transitKg += r.kg || 0; c.transitTrucks += r.n; }
  for (const r of moves) { const c = cell(r._id.s, r._id.m); if (r._id.k === 'OPENING') c.opening += r.kg; if (r._id.k === 'ISSUED') c.issuedKg += r.kg; if (r._id.k === 'ADJUST') c.adjustKg += r.kg; }
  const out = siteList.map((s) => {
    const rows = [...cells.values()].filter((c) => c.siteId === String(s._id)).map((c) => ({ ...c, balanceKg: Math.round(c.opening + c.receivedKg - c.sentKg - c.issuedKg + c.adjustKg) }));
    return { siteId: s._id, name: s.name, kind: s.kind, materials: rows.sort((a, b) => b.balanceKg - a.balanceKg) };
  });
  // Receipts per day for the last 30 days, all sites.
  const since = new Date(Date.now() - 30 * DAY);
  const daily = await Trip.aggregate([{ $match: { status: 'COMPLETED', sim: { $ne: true }, toSiteId: { $in: ids }, completedAt: { $gte: since } } }, { $project: { d: { $dateToString: { format: '%Y-%m-%d', date: '$completedAt', timezone: '+05:30' } }, kg: '$unload.netKg' } }, { $group: { _id: '$d', kg: { $sum: '$kg' }, n: { $sum: 1 } } }, { $sort: { _id: 1 } }]).catch(() => []);
  res.json({ sites: out, daily, materials: mats });
}));

router.post('/inventory/move', need('OWNER', 'ADMIN', 'MANAGER', 'SUPERVISOR'), h(async (req, res) => {
  const b = req.body || {};
  const kind = ['OPENING', 'ISSUED', 'ADJUST'].includes(b.kind) ? b.kind : null;
  if (!kind) throw bad('Choose opening stock, issued / used, or a correction.');
  const site = await Site.findById(needId(b.siteId, 'Site')).select('name').lean();
  const mat = await Material.findById(needId(b.materialId, 'Material')).select('name').lean();
  if (!site || !mat) throw bad('Pick the site and the material.');
  if (!siteAllowed(req.user, site._id)) throw bad('This site is not yours.', 403);
  const tonnes = num(b.tonnes, 'Tonnes', { min: kind === 'ADJUST' ? -100000 : 0.001, max: 1000000 });
  const m = await StockMove.create({ at: b.at ? new Date(b.at) : new Date(), siteId: site._id, siteName: site.name, materialId: mat._id, materialName: mat.name, kind, qtyKg: Math.round(tonnes * 1000), note: str(b.note, 'Note', { max: 200 }), byName: req.user.name });
  audit(req, 'STOCK_ENTRY', 'Site', site._id, `${site.name}: ${kind.toLowerCase()} ${tonnes} t of ${mat.name}${m.note ? ` (${m.note})` : ''}`);
  res.json({ item: m });
}));

router.get('/inventory/ledger.csv', STOCK, h(async (req, res) => {
  const siteId = needId(req.query.siteId, 'Site');
  if (!siteAllowed(req.user, siteId)) throw bad('This site is not yours.', 403);
  const { from, to } = period(req.query);
  const [ins, outs, moves] = await Promise.all([
    Trip.find({ status: 'COMPLETED', sim: { $ne: true }, toSiteId: siteId, completedAt: { $gte: from, $lte: to } }).select('tripNo plate materialName unload.netKg unload.shortKg completedAt transporterName').lean(),
    Trip.find({ status: { $in: ['RUNNING', 'ARRIVED', 'RECEIVED', 'COMPLETED'] }, sim: { $ne: true }, fromSiteId: siteId, startedAt: { $gte: from, $lte: to } }).select('tripNo plate materialName weights.netKg startedAt toName').lean(),
    StockMove.find({ siteId, at: { $gte: from, $lte: to } }).lean(),
  ]);
  const rows = [
    ...ins.map((t) => [t.completedAt, 'Received', t.materialName, (t.unload?.netKg || 0) / 1000, `${t.tripNo} ${t.plate} ${t.transporterName || ''} short ${t.unload?.shortKg || 0} kg`]),
    ...outs.map((t) => [t.startedAt, 'Sent', t.materialName, -(t.weights?.netKg || 0) / 1000, `${t.tripNo} ${t.plate} to ${t.toName}`]),
    ...moves.map((m) => [m.at, m.kind === 'OPENING' ? 'Opening stock' : m.kind === 'ISSUED' ? 'Issued / used' : 'Correction', m.materialName, (m.kind === 'ISSUED' ? -1 : 1) * m.qtyKg / 1000, `${m.note || ''} (${m.byName})`]),
  ].sort((a, b) => +new Date(a[0]) - +new Date(b[0]));
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="vigilode-stock-ledger-${new Date().toISOString().slice(0, 10)}.csv"`);
  res.send(`﻿${[['When', 'What', 'Material', 'Tonnes (+in / -out)', 'Details'].join(','), ...rows.map((r) => r.map(csvCell).join(','))].join('\n')}`);
}));

export default router;
