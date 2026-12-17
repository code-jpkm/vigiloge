// The blacklist screen: which trucks, drivers and transporters may not load, why, since when and until when;
// the office's one-time passes; the full history; and who is worth a look but not on the list yet.
import express from 'express';
import { Vehicle, Driver, Transporter, BlacklistLog, Trip, Case } from '../models.js';
import { h, bad, need } from '../auth.js';
import { audit } from '../audit.js';
import { str, num, phone, idOrNull, oneOf } from './util.js';
import { cleanPlate, isValidPlate } from '../../lib/plates.js';
import { ban, unban, allowOnce, expireBans, isLive, labelOf } from '../blacklist.js';

const router = express.Router();
const SEE = need('ADMIN', 'MANAGER', 'AUDITOR', 'CONTROL', 'SUPERVISOR');
const DECIDE = need('ADMIN', 'MANAGER');
const PASS = need('MANAGER'); // and the owner, who may do everything
const DAY = 86400000;

async function find(kind, b, create = false) {
  if (kind === 'VEHICLE') {
    const plate = cleanPlate(b.plate || b.key);
    if (!isValidPlate(plate)) throw bad('Enter a valid vehicle number.');
    const v = await Vehicle.findOne({ plate });
    if (v || !create) return v || (() => { throw bad('That truck is not in the system.'); })();
    return Vehicle.create({ plate, transporterId: idOrNull(b.transporterId) || undefined });
  }
  if (kind === 'DRIVER') {
    const ph = phone(b.phone || b.key, 'Driver mobile number');
    const d = await Driver.findOne({ phone: ph });
    if (d || !create) return d || (() => { throw bad('That driver is not in the system.'); })();
    return Driver.create({ name: str(b.name, 'Driver name', { min: 2, max: 80 }), phone: ph, transporterId: idOrNull(b.transporterId) || undefined });
  }
  const t = idOrNull(b.transporterId || b.key) ? await Transporter.findById(idOrNull(b.transporterId || b.key)) : null;
  if (!t) throw bad('Choose the transporter.');
  return t;
}

// For good, for a number of days, or until a date.
function untilOf(b) {
  if (b.days != null && b.days !== '') return new Date(Date.now() + num(b.days, 'Days', { min: 1, max: 3650 }) * DAY);
  if (!b.until) return null;
  const d = new Date(b.until);
  if (Number.isNaN(+d) || +d < Date.now() + 3600000) throw bad('The end date must be in the future.');
  if (+d > Date.now() + 3650 * DAY) throw bad('Choose an end date within ten years, or leave it empty for good.');
  return d;
}

router.get('/blacklist', SEE, h(async (req, res) => {
  await expireBans();
  const [vehicles, drivers, transporters, log, tlist] = await Promise.all([
    Vehicle.find({ blacklisted: true }).sort({ blacklistedAt: -1 }).lean(),
    Driver.find({ blacklisted: true }).sort({ blacklistedAt: -1 }).lean(),
    Transporter.find({ blacklisted: true }).sort({ blacklistedAt: -1 }).lean(),
    BlacklistLog.find().sort({ at: -1 }).limit(300).lean(),
    Transporter.find().select('name blacklisted').lean(),
  ]);
  const tname = new Map(tlist.map((t) => [String(t._id), t.name]));
  const pick = (x) => ({
    _id: x._id, reason: x.blacklistReason || '', since: x.blacklistedAt || null, by: x.blacklistedBy || '', until: x.blacklistUntil || null, tripNo: x.blacklistTripNo || '',
    allowOnceUntil: x.allowOnceUntil && +new Date(x.allowOnceUntil) > Date.now() ? x.allowOnceUntil : null, allowOnceBy: x.allowOnceBy || '',
  });

  // Worth a look: short far more often than the rest of the fleet over the last 90 days, or a proven case, and not on the list yet.
  const since = new Date(Date.now() - 90 * DAY);
  const trips = await Trip.find({ status: 'COMPLETED', sim: { $ne: true }, completedAt: { $gte: since } }).select('plate driverName driverPhone transporterName flagged unload.withinTolerance unload.shortKg').lean();
  let fleetShort = 0;
  const by = (keyFn, nameFn) => {
    const m = new Map();
    for (const t of trips) {
      const k = keyFn(t);
      if (!k) continue;
      if (!m.has(k)) m.set(k, { key: k, name: nameFn(t), trips: 0, short: 0, flagged: 0, shortKg: 0 });
      const x = m.get(k);
      x.trips++;
      if (t.unload?.withinTolerance === false) x.short++;
      if (t.flagged) x.flagged++;
      x.shortKg += Math.max(0, t.unload?.shortKg || 0);
    }
    // Clearly worse than the fleet: short beyond the limit on at least a quarter of its trips, and at
    // least 1.6 times as often as the fleet as a whole.
    const bar = Math.max(0.25, fleetShort * 1.6);
    return [...m.values()].filter((x) => x.trips >= 4 && x.short >= 3 && x.short / x.trips >= bar).sort((a, b) => b.short / b.trips - a.short / a.trips);
  };
  fleetShort = trips.length ? trips.filter((t) => t.unload?.withinTolerance === false).length / trips.length : 0;
  const onList = new Set([...vehicles.map((v) => v.plate), ...drivers.map((d) => d.phone)]);
  const proven = await Case.find({ outcome: 'THEFT_PROVEN' }).select('plate caseNo tripNo').lean();
  const provenPlates = new Map(proven.map((c) => [c.plate, c.caseNo]));
  const suggest = [
    ...by((t) => t.plate, (t) => t.plate).filter((x) => !onList.has(x.key)).slice(0, 6).map((x) => ({ kind: 'VEHICLE', ...x, caseNo: provenPlates.get(x.key) || '' })),
    ...by((t) => t.driverPhone, (t) => t.driverName).filter((x) => !onList.has(x.key)).slice(0, 4).map((x) => ({ kind: 'DRIVER', ...x })),
  ];
  for (const [plate, caseNo] of provenPlates) if (!onList.has(plate) && !suggest.some((s) => s.key === plate)) suggest.unshift({ kind: 'VEHICLE', key: plate, name: plate, caseNo, trips: 0, short: 0, flagged: 0, shortKg: 0 });

  res.json({
    vehicles: vehicles.map((v) => ({ ...pick(v), plate: v.plate, transporter: tname.get(String(v.transporterId)) || '', stats: v.stats || {} })),
    drivers: drivers.map((d) => ({ ...pick(d), name: d.name, phone: d.phone, transporter: tname.get(String(d.transporterId)) || '', stats: d.stats || {} })),
    transporters: transporters.map((t) => ({ ...pick(t), name: t.name, phone: t.phone || '', contactPerson: t.contactPerson || '' })),
    log, suggest, transporterList: tlist.map((t) => ({ _id: t._id, name: t.name, blacklisted: !!t.blacklisted })),
    canDecide: ['OWNER', 'ADMIN', 'MANAGER'].includes(req.user.role), canPass: ['OWNER', 'MANAGER'].includes(req.user.role),
  });
}));

router.post('/blacklist', DECIDE, h(async (req, res) => {
  const b = req.body || {};
  const kind = oneOf(b.kind, ['VEHICLE', 'DRIVER', 'TRANSPORTER'], 'What to blacklist');
  const reason = str(b.reason, 'Reason', { min: 5, max: 300 });
  const until = untilOf(b);
  const doc = await find(kind, b, true);
  if (isLive(doc)) throw bad('Already on the blacklist.');
  await ban(kind, doc, { reason, until, tripNo: str(b.tripNo, 'Trip number', { max: 40 }), byName: req.user.name });
  audit(req, 'BLACKLIST_ADD', kind, doc._id, `${labelOf(kind, doc)} blacklisted${until ? ` until ${until.toISOString().slice(0, 10)}` : ''}: ${reason}`);
  res.json({ ok: true });
}));

router.post('/blacklist/remove', DECIDE, h(async (req, res) => {
  const b = req.body || {};
  const kind = oneOf(b.kind, ['VEHICLE', 'DRIVER', 'TRANSPORTER'], 'What to take off');
  const reason = str(b.reason, 'Reason', { min: 5, max: 300 });
  const doc = await find(kind, b);
  if (!doc.blacklisted) throw bad('Not on the blacklist.');
  await unban(kind, doc, { reason, byName: req.user.name });
  audit(req, 'BLACKLIST_REMOVE', kind, doc._id, `${labelOf(kind, doc)} taken off the blacklist: ${reason}`);
  res.json({ ok: true });
}));

// The office lets a blacklisted truck, driver or transporter load once, for a few hours, with a reason.
router.post('/blacklist/allow-once', PASS, h(async (req, res) => {
  const b = req.body || {};
  const kind = oneOf(b.kind, ['VEHICLE', 'DRIVER', 'TRANSPORTER'], 'Who may load');
  const reason = str(b.reason, 'Reason', { min: 5, max: 300 });
  const hours = num(b.hours ?? 3, 'Hours', { min: 1, max: 24 });
  const doc = await find(kind, b);
  if (!isLive(doc)) throw bad('Not on the blacklist.');
  await allowOnce(kind, doc, { reason, hours, byName: req.user.name });
  audit(req, 'BLACKLIST_PASS', kind, doc._id, `${labelOf(kind, doc)} may load once in the next ${hours} h: ${reason}`);
  res.json({ ok: true });
}));

export default router;
