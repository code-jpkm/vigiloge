// The trip itself: created and started at loading, received, inspected, weighed and completed at unloading.
import { gateCheck, isLive } from '../blacklist.js';
import express from 'express';
import mongoose from 'mongoose';
import { Trip, Device, Vehicle, Driver, Material, Site, Route, Transporter, Stop, Alert, Position, Zone, User, ACTIVE_TRIP, nextSeq, isId } from '../models.js';
import { h, bad, need, siteAllowed } from '../auth.js';
import { audit } from '../audit.js';
import { getSettings } from '../settings.js';
import { readQr } from '../qr.js';
import { str, num, bool, phone, idOrNull, needId, readLoc, checkPlace, latLon, riskOf, riskFor, readPhotos, custodyAdd, plain, FIVE, LOAD_SLOTS } from './util.js';
import { cleanPlate, isValidPlate, formatPlate } from '../../lib/plates.js';
import { distM, fmtDist, nearestOnLine, windowState } from '../../lib/geo.js';
import { buildPass } from '../pass.js';
import { notifyPhone } from '../notify.js';
import { withTrip, raise, invalidatePlaces } from '../engine/rules.js';
import { forgetCache } from '../engine/ingest.js';
import { stopSim } from '../engine/simulator.js';
import { toleranceFor } from '../../lib/bands.js';
import crypto from 'node:crypto';

const SHAPES = ['▲', '●', '■', '✚', '★', '◆'];
const COLORS = ['Red', 'Blue', 'Green', 'Yellow', 'White'];
export const pick = (list) => list[crypto.randomInt(list.length)];
export function newMark() {
  const a = pick(SHAPES);
  let b = pick(SHAPES);
  while (b === a) b = pick(SHAPES);
  return { shapes: `${a}${b}`, num: String(crypto.randomInt(10, 100)), color: pick(COLORS) };
}

const router = express.Router();
const WIDE = ['OWNER', 'ADMIN', 'MANAGER', 'CONTROL', 'AUDITOR'];
const OUTSIDE = ['TRANSPORTER', 'PATROL'];
const kg = (n) => `${Math.round(n).toLocaleString('en-IN')} kg`;

/** A critical flag, or a trip picked for a random audit, needs a second person before it can be closed. */
export const needsApproval = (trip, S) => !!trip.approval?.required || (S.secondApprover && (trip.flags || []).some((f) => !f.void && f.severity === 'CRITICAL'));

/** Why a trip cannot be completed yet. Empty list = the Complete button is live. */
export function blockers(trip, S) {
  const out = [];
  if (trip.status !== 'RECEIVED') {
    out.push('Scan the number plate and the tracker at the destination first.');
    return out;
  }
  const needInspect = trip.flagged || S.alwaysInspect || trip.inspection?.required;
  const lastFlag = Math.max(0, ...(trip.flags || []).filter((f) => !f.void).map((f) => +(f.raisedAt || 0)));
  if (needInspect && !trip.inspection?.done) out.push(trip.flagged ? 'This truck is FLAGGED. Check it deeply and write the inspection remarks.' : 'Write the inspection remarks.');
  else if (needInspect && lastFlag > +trip.inspection.at) out.push('A new flag came up after the inspection. Check again and update the remarks.');
  if (trip.sealNo && !trip.seal?.at) out.push('Read the seal number on the truck and enter it.');
  if ((trip.photos || []).some((p) => p.slot === 'DRIVER' && p.stage === 'LOAD') && !trip.driverMatch?.at) out.push('Look at the driver and say whether he is the man in the loading photo.');
  if ((trip.mark?.num || trip.driverCode) && !trip.sim && !trip.idCheck?.at) out.push(trip.mark?.num ? 'Pick the mark painted on the load and ask the driver for his trip code.' : 'Ask the driver for the trip code on his pass.');
  if (trip.nfc?.load && !trip.nfc?.unload && !trip.sim) out.push('Tap the NFC seal on the truck with the phone.');
  if (!trip.unload?.at) out.push('Enter the weights after unloading.');
  if (needsApproval(trip, S) && !trip.approval?.at) out.push('A second person (supervisor, manager, admin or auditor) must check and approve this trip before it is completed.');
  return out;
}

/** What each role may see of a trip. Loading and unloading staff do not get the live track or the alert details. */
export function view(trip, user, S) {
  const t = trip.toObject ? trip.toObject() : { ...trip };
  delete t.engine;
  t.blockers = blockers(t, S);
  t.hasSeal = !!t.sealNo;
  t.hasMark = !!t.mark?.num;
  t.hasCode = !!t.driverCode;
  t.hasNfc = !!t.nfc?.load;
  t.needsApproval = needsApproval(t, S);
  if (WIDE.includes(user.role)) return t;
  delete t.surprise; // a surprise weighment is known only to the control room
  if (user.role === 'SUPERVISOR') return t;
  for (const k of ['risk', 'recovery', 'hold', 'dispute', 'caseId', 'sightings', 'pos2']) delete t[k];
  if (user.role !== 'LOADER') { delete t.mark; delete t.driverCode; if (t.nfc) t.nfc = { ok: t.nfc.ok, checked: !!t.nfc.unload }; }
  if (user.role === 'RECEIVER') {
    delete t.sealNo;
    if (t.status !== 'RECEIVED') { delete t.deviceCode2; delete t.deviceId2; }
  }
  delete t.lastPos;
  delete t.checks;
  delete t.notes;
  if (user.role === 'LOADER') {
    for (const k of ['flags', 'flagged', 'flagLevel', 'counts', 'inspection', 'unload', 'receive', 'progressPct', 'blockers']) delete t[k];
  }
  return t;
}

function siteFilter(user) {
  if (WIDE.includes(user.role) || !user.siteIds?.length) return null;
  if (user.role === 'LOADER') return { fromSiteId: { $in: user.siteIds } };
  if (user.role === 'RECEIVER') return { toSiteId: { $in: user.siteIds } };
  return { $or: [{ fromSiteId: { $in: user.siteIds } }, { toSiteId: { $in: user.siteIds } }] };
}

async function trackerFromScan(b) {
  let code = null;
  let method = 'SCAN';
  if (b.qr) {
    code = await readQr(b.qr);
    if (!code) throw bad('This QR is not a Vigilode tracker label. Scan the label printed from the Trackers screen.', 422);
  } else if (b.code) {
    code = String(b.code).toUpperCase().trim();
    method = 'TYPED';
  } else throw bad('Scan the QR label on the tracker.');
  const dev = await Device.findOne({ code, active: true });
  if (!dev) throw bad(`Tracker ${code} is not in the system.`, 404);
  return { dev, method };
}

const DOC_NAMES = { insurance: 'Insurance', fitness: 'Fitness certificate', permit: 'Permit', pollution: 'Pollution certificate' };
function expiredDocs(v) {
  const out = [];
  for (const [k, label] of Object.entries(DOC_NAMES)) {
    const d = v?.docs?.[k];
    if (d && +new Date(d) < Date.now()) out.push(`${label} expired on ${new Date(d).toISOString().slice(0, 10)}`);
  }
  return out;
}
const when = (v, label) => {
  if (v == null || v === '') return undefined;
  const d = new Date(v);
  if (Number.isNaN(+d)) throw bad(`${label}: enter a date and time.`);
  return d;
};

function trackerProblems(dev, S) {
  const out = [];
  if (['FAULTY', 'LOST', 'CHARGING'].includes(dev.status)) out.push(`Tracker ${dev.code} is marked ${dev.status.toLowerCase()}. Use another one.`);
  if (dev.battery != null && dev.battery < S.minStartBatteryPct) out.push(`Tracker ${dev.code} battery is ${dev.battery}%. It needs at least ${S.minStartBatteryPct}% for a trip. Use a charged one.`);
  return out;
}

// ---- things the loading and unloading screens need ---------------------------------------------
router.get('/base', need(), h(async (req, res) => {
  const [sites, materials, transporters, routes] = await Promise.all([
    Site.find({ active: true }).sort({ name: 1 }).lean(),
    Material.find({ active: true }).sort({ name: 1 }).select('name tolerancePct highValue photoSlots').lean(),
    Transporter.find({ active: true }).sort({ name: 1 }).select('name').lean(),
    Route.find({ active: true }).select('name fromSiteId toSiteId distanceKm expectedMinutes').lean(),
  ]);
  res.json({ sites, materials, transporters, routes, mySites: (req.user.siteIds || []).map(String) });
}));

router.get('/vehicle', need('LOADER', 'RECEIVER', 'SUPERVISOR', 'MANAGER', 'ADMIN', 'CONTROL'), h(async (req, res) => {
  const plate = cleanPlate(req.query.plate);
  if (!isValidPlate(plate)) throw bad('That is not a valid vehicle number.');
  const v = await Vehicle.findOne({ plate }).lean();
  const busy = await Trip.findOne({ plate, status: { $in: ACTIVE_TRIP } }).select('tripNo status').lean();
  const last = await Trip.findOne({ plate, status: 'COMPLETED' }).sort({ createdAt: -1 }).select('driverName driverPhone transporterId').lean();
  const tid = v?.transporterId || last?.transporterId;
  const tr = tid ? await Transporter.findById(tid).select('name blacklisted blacklistReason blacklistUntil allowOnceUntil').lean() : null;
  const trBanned = isLive(tr) && !(tr.allowOnceUntil && +new Date(tr.allowOnceUntil) > Date.now());
  res.json({
    transporterBlacklisted: trBanned ? `${tr.name}: ${tr.blacklistReason || 'no reason recorded'}` : '',
    plate, pretty: formatPlate(plate), known: !!v, tareKg: v?.tareKg || null, transporterId: v?.transporterId || last?.transporterId || null,
    blacklisted: isLive(v) && !(v.allowOnceUntil && +new Date(v.allowOnceUntil) > Date.now()), blacklistReason: v?.blacklistReason || '', blacklistUntil: v?.blacklistUntil || null, trips: v?.stats?.trips || 0, flaggedTrips: v?.stats?.flagged || 0, risk: v?.watch ? 'HIGH' : riskOf(v?.stats),
    watch: !!v?.watch, watchReason: v?.watchReason || '', capacityKg: v?.capacityKg || null, expired: expiredDocs(v),
    busy: busy ? { tripNo: busy.tripNo, status: busy.status } : null, lastDriver: last ? { name: last.driverName, phone: last.driverPhone } : null,
  });
}));

// The driver, looked up by mobile number while the loading form is being filled.
router.get('/driver', need('LOADER', 'SUPERVISOR', 'MANAGER', 'ADMIN', 'CONTROL'), h(async (req, res) => {
  const S = await getSettings();
  const ph = phone(req.query.phone, 'Driver mobile');
  const d = await Driver.findOne({ phone: ph }).lean();
  res.json({
    known: !!d, name: d?.name || '', blacklisted: isLive(d) && !(d.allowOnceUntil && +new Date(d.allowOnceUntil) > Date.now()), blacklistReason: d?.blacklistReason || '', watch: !!d?.watch, watchReason: d?.watchReason || '',
    consent: !!d?.consent?.at || !S.requireConsent, briefed: !!d?.briefedAt, language: d?.language || 'hi', photoId: d?.photoId || null, trips: d?.stats?.trips || 0, flaggedTrips: d?.stats?.flagged || 0,
  });
}));

router.post('/tracker', need('LOADER', 'RECEIVER', 'SUPERVISOR', 'MANAGER', 'ADMIN', 'CONTROL'), h(async (req, res) => {
  const S = await getSettings();
  const { dev, method } = await trackerFromScan(req.body || {});
  const busy = dev.currentTripId ? await Trip.findOne({ _id: dev.currentTripId, status: { $in: ACTIVE_TRIP } }).select('tripNo plate status').lean() : null;
  const age = dev.lastSeenAt ? Math.round((Date.now() - +dev.lastSeenAt) / 1000) : null;
  res.json({
    code: dev.code, method, status: dev.status, simulated: dev.simulated, battery: dev.battery ?? null, lastSeenSec: age,
    reporting: dev.simulated || (age != null && age <= S.freshFixSec), lastPos: dev.lastPos?.lat != null ? { lat: dev.lastPos.lat, lon: dev.lastPos.lon } : null,
    busy: busy ? { id: String(busy._id), tripNo: busy.tripNo, plate: busy.plate, status: busy.status } : null, problems: trackerProblems(dev, S),
  });
}));

// ---- lists ------------------------------------------------------------------------------------
router.get('/', need(), h(async (req, res) => {
  const S = await getSettings();
  if (OUTSIDE.includes(req.user.role)) throw bad('Not available for your role.', 403);
  const q = {};
  const and = [];
  const sf = siteFilter(req.user);
  if (sf) and.push(sf);
  const scope = String(req.query.scope || 'active');
  if (scope === 'active') q.status = { $in: ACTIVE_TRIP };
  else if (scope === 'done') q.status = { $in: ['COMPLETED', 'CANCELLED'] };
  else if (scope === 'incoming') q.status = { $in: ['RUNNING', 'ARRIVED', 'RECEIVED'] };
  else if (scope === 'loading') q.status = 'LOADING';
  if (req.query.flagged && WIDE.includes(req.user.role)) q.flagged = true;
  if (req.query.practice === '0') q.sim = { $ne: true };
  const text = cleanPlate(req.query.q);
  if (text) and.push({ $or: [{ plate: new RegExp(text) }, { tripNo: new RegExp(text, 'i') }] });
  if (req.query.site === 'from' && sf) q.fromSiteId = { $in: req.user.siteIds };
  if (req.query.site === 'to' && sf) q.toSiteId = { $in: req.user.siteIds };
  if (and.length) q.$and = and;
  const trips = await Trip.find(q).sort({ createdAt: -1 }).limit(Math.min(300, Number(req.query.limit) || 100)).select('-engine -notes -loadPhotoIds');
  res.json({ items: trips.map((t) => view(t, req.user, S)) });
}));

router.get('/:id', need(), h(async (req, res) => {
  if (!isId(req.params.id)) throw bad('Not found.', 404);
  const S = await getSettings();
  const trip = await Trip.findById(req.params.id);
  if (!trip) throw bad('Not found.', 404);
  if (OUTSIDE.includes(req.user.role)) throw bad('Not available for your role.', 403);
  const mine = { LOADER: siteAllowed(req.user, trip.fromSiteId), RECEIVER: siteAllowed(req.user, trip.toSiteId), SUPERVISOR: siteAllowed(req.user, trip.fromSiteId) || siteAllowed(req.user, trip.toSiteId) }[req.user.role];
  if (mine === false) throw bad('This trip does not belong to your site.', 403);
  const out = { trip: view(trip, req.user, S) };
  if (WIDE.includes(req.user.role) || req.user.role === 'SUPERVISOR') {
    const [stops, alerts, pos, dev] = await Promise.all([
      Stop.find({ tripId: trip._id }).sort({ startAt: 1 }).lean(),
      Alert.find({ tripId: trip._id }).sort({ at: 1 }).lean(),
      trip.startedAt ? Position.find({ tripId: trip._id, t: { $gte: trip.startedAt } }).sort({ t: 1 }).select('lat lon t speed').limit(20000).lean() : [],
      Device.findById(trip.deviceId).select('code battery lastSeenAt status protocol').lean(),
    ]);
    const every = Math.max(1, Math.ceil(pos.length / 1500));
    out.stops = stops;
    out.alerts = alerts;
    out.track = pos.filter((_, i) => i % every === 0 || i === pos.length - 1).map((p) => [p.lat, p.lon, +p.t, p.speed]);
    out.device = dev;
  }
  res.json(out);
}));

// ---- loading ----------------------------------------------------------------------------------
router.post('/', need('LOADER', 'SUPERVISOR', 'ADMIN'), h(async (req, res) => {
  const b = req.body || {};
  const S = await getSettings();
  const plate = cleanPlate(b.plate);
  if (!isValidPlate(plate)) throw bad('That is not a valid vehicle number. Scan the number plate again.');
  const plateMethod = ['SCAN', 'SCAN_CORRECTED', 'TYPED'].includes(b.plateMethod) ? b.plateMethod : 'TYPED';
  const platePhoto = isId(String(b.platePhotoId || ''));
  if (plateMethod !== 'SCAN' && !platePhoto && !S.photosOptional) throw bad('Take a photo of the number plate. It is kept with the trip when the number was typed or corrected.');

  // The loading place: a saved one, or (rule "allowCustomStart") any point found by search or pinned on the map.
  // A point within 250 m of a saved loading place is that place; otherwise it is saved as a new loading place
  // together with the trip. Either way the person loading is posted there, so they can start the truck.
  let from = isId(String(b.fromSiteId || '')) ? await Site.findOne({ _id: b.fromSiteId, active: true }).lean() : null;
  let newFrom = null;
  if (!from && b.from && S.allowCustomStart) {
    const p = latLon(b.from, 'Loading place');
    const near = (await Site.find({ active: true, kind: { $in: ['LOADING', 'BOTH'] } }).lean())
      .map((s) => ({ s, d: distM(s, p) }))
      .filter(({ s, d }) => d <= Math.max(250, s.radiusM || 0))
      .sort((a, z) => a.d - z.d)[0]?.s;
    if (near) from = near;
    else {
      newFrom = { _id: new mongoose.Types.ObjectId(), name: str(b.from.name, 'Name of the loading place', { min: 2, max: 80 }), kind: 'LOADING', lat: p.lat, lon: p.lon, radiusM: 300, address: str(b.from.address, 'Address', { max: 200 }) || undefined };
      from = newFrom;
    }
  }
  if (!from || from.kind === 'UNLOADING') throw bad('Choose the loading place.');
  if (!S.allowCustomStart && !siteAllowed(req.user, from._id)) throw bad('You are not posted at this loading place.', 403);

  let to, toName, toSite = null;
  if (isId(String(b.toSiteId || ''))) {
    toSite = await Site.findOne({ _id: b.toSiteId, active: true }).lean();
    if (!toSite || toSite.kind === 'LOADING') throw bad('Choose the destination.');
    if (String(toSite._id) === String(from._id)) throw bad('The destination must be a different place from the loading place.');
    to = { lat: toSite.lat, lon: toSite.lon, radiusM: toSite.radiusM };
    toName = toSite.name;
  } else if (b.to && S.allowCustomDestination) {
    to = { ...latLon(b.to, 'Destination'), radiusM: num(b.to.radiusM ?? 300, 'Destination radius', { min: 100, max: 3000 }) };
    toName = str(b.to.name, 'Destination name', { min: 2, max: 80 });
    if (distM(to, from) < 500) throw bad('The destination is too close to the loading place.');
  } else throw bad('Choose the destination.');

  const material = isId(String(b.materialId || '')) ? await Material.findOne({ _id: b.materialId, active: true }).lean() : null;
  if (!material) throw bad('Choose the material.');
  const tareKg = num(b.tareKg, 'Empty weight (tare)', { min: 500, max: 60000 });
  const grossKg = num(b.grossKg, 'Loaded weight (gross)', { min: 1000, max: 120000 });
  if (grossKg <= tareKg) throw bad('Loaded weight must be more than the empty weight.');
  const driverName = str(b.driverName, 'Driver name', { min: 2, max: 80 });
  const driverPhone = phone(b.driverPhone, 'Driver phone');

  let vehicle = await Vehicle.findOne({ plate });
  if (await Trip.exists({ plate, status: { $in: ACTIVE_TRIP } })) throw bad('This truck already has a trip that is not finished.', 409);
  // Blacklisted truck, driver or transporter: stopped here, unless the office let it load once.
  const banned = await gateCheck({ plate, driverPhone, transporterId: idOrNull(b.transporterId) || (vehicle?.transporterId ? String(vehicle.transporterId) : null), byName: req.user.name });
  if (banned) throw bad(banned, 422);

  const { dev, method: deviceMethod } = await trackerFromScan(b);
  const problems = trackerProblems(dev, S);
  if (problems.length) throw bad(problems[0], 422);
  // An optional second tracker, hidden somewhere else on the truck. The two must then ride together.
  let dev2 = null;
  if (b.qr2 || b.code2) {
    dev2 = (await trackerFromScan({ qr: b.qr2, code: b.code2 })).dev;
    if (String(dev2._id) === String(dev._id)) throw bad('The hidden tracker must be a different tracker from the main one.');
    const p2 = trackerProblems(dev2, S);
    if (p2.length) throw bad(p2[0], 422);
  }

  // Documents
  const docs = {
    challanNo: str(b.challanNo, 'Challan number', { max: 40 }), transitPassNo: str(b.transitPassNo, 'Transit pass number', { max: 40 }), transitValidTill: when(b.transitValidTill, 'Transit pass valid till'),
    ewayNo: String(b.ewayNo || '').replace(/\s/g, ''), ewayValidTill: when(b.ewayValidTill, 'E-way bill valid till'),
  };
  if (S.requireDocs && !docs.challanNo) throw bad('Enter the challan number.');
  if (docs.ewayNo && !/^\d{12}$/.test(docs.ewayNo)) throw bad('An e-way bill number has 12 digits. Check the number.');

  // Driver: blocked, consent, watch-list
  const driver = await Driver.findOne({ phone: driverPhone }).lean();
  const CONSENT = { SIGNED: 'signed the consent form', THUMB: 'gave his thumb print on the consent form', READ_OUT: 'heard the terms read out and agreed' };
  const consentMethod = CONSENT[b.consentMethod] ? b.consentMethod : null;
  if (S.requireConsent && !dev.simulated && !driver?.consent?.at && !consentMethod) throw bad('This driver has not given consent yet. Read him the tracking and recorded-call terms and record how he agreed.', 422, { code: 'CONSENT' });

  // Photos, by named slot
  const photos = readPhotos(b.photos, 'LOAD');
  const has = (slot) => photos.some((p) => p.slot === slot);
  const needSlots = new Set(material.photoSlots || []);
  if (S.requireLoadPhotos) FIVE.forEach((s) => needSlots.add(s));
  if (S.requireMountPhoto) needSlots.add('MOUNT');
  if (S.requireDriverPhoto) needSlots.add('DRIVER');

  const transporterId = idOrNull(b.transporterId) || (vehicle?.transporterId ? String(vehicle.transporterId) : null);
  const transporter = transporterId ? await Transporter.findById(transporterId).select('name').lean() : null;
  let route = isId(String(b.routeId || '')) ? await Route.findOne({ _id: b.routeId, active: true }).lean() : null;
  if (!route && toSite) route = await Route.findOne({ fromSiteId: from._id, toSiteId: toSite._id, active: true }).lean();
  const distanceKm = route?.distanceKm || +((distM(from, to) / 1000) * 1.3).toFixed(1);
  const expectedMinutes = route?.expectedMinutes || Math.max(10, Math.round((distanceKm / S.avgSpeedKmh) * 60));

  // Risk level, from the truck, the driver, the material, the hour and the way
  const line = route?.points?.length > 1 ? route.points : [[from.lat, from.lon], [to.lat, to.lon]];
  const zones = await Zone.find({ active: true, kind: { $in: ['RED', 'WEIGH'] } }).lean();
  const nearLine = (z, reach) => nearestOnLine(z, line).d <= reach + z.radiusM;
  const night = windowState(Date.now(), [{ from: S.nightFrom, to: S.nightTo }], S.tzOffsetMin).active;
  const risk = riskFor({ vehicle, driver, material, night, redZones: zones.filter((z) => z.kind === 'RED' && nearLine(z, route?.corridorM || S.corridorM)).length });
  if (risk.level === 'HIGH' && !dev.simulated) { needSlots.add('TOP'); if (b.sealNo) needSlots.add('SEAL'); }
  if (!dev.simulated && (S.walkaround === 'required' || (S.walkaround === 'high-risk' && risk.level === 'HIGH'))) ['W1', 'W2', 'W3', 'W4', 'W5', 'W6', 'W7', 'W8'].forEach((x) => needSlots.add(x));
  const missing = [...needSlots].filter((s) => !has(s));
  if (missing.length && !dev.simulated && !S.photosOptional) throw bad(`Photo needed: ${missing.map((s) => LOAD_SLOTS[s] || s).join(', ')}.${risk.level === 'HIGH' ? ' This is a high-risk trip.' : ''}`, 422, { code: 'PHOTOS', missing });
  // A share of trips is sent, unannounced, to a check weighbridge on the way.
  let surprise;
  const weigh = zones.filter((z) => z.kind === 'WEIGH' && nearLine(z, 5000));
  if (weigh.length && !dev.simulated && Math.random() * 100 < S.surprisePct) surprise = { zoneId: weigh[0]._id, zoneName: weigh[0].name };

  const checks = [];
  if (vehicle?.capacityKg && grossKg > vehicle.capacityKg) checks.push({ level: 'WARN', text: `Overloaded: gross ${kg(grossKg)} is above this truck's registered ${kg(vehicle.capacityKg)}.` });
  for (const x of expiredDocs(vehicle)) checks.push({ level: 'WARN', text: `Truck papers: ${x}.` });
  const eta = Date.now() + expectedMinutes * 60000;
  if (docs.ewayValidTill && +docs.ewayValidTill < eta) checks.push({ level: 'WARN', text: 'The e-way bill runs out before the truck is expected to arrive.' });
  if (docs.transitValidTill && +docs.transitValidTill < eta) checks.push({ level: 'WARN', text: 'The transit pass runs out before the truck is expected to arrive.' });
  if (vehicle?.watch) checks.push({ level: 'WARN', text: `Truck is on the watch-list${vehicle.watchReason ? `: ${vehicle.watchReason}` : ''}.` });
  if (driver?.watch) checks.push({ level: 'WARN', text: `Driver is on the watch-list${driver.watchReason ? `: ${driver.watchReason}` : ''}.` });
  if (vehicle?.tareKg && Math.abs(tareKg - vehicle.tareKg) / vehicle.tareKg * 100 > S.tareMismatchPct) {
    checks.push({ level: 'WARN', text: `Empty weight ${kg(tareKg)} differs from this truck's usual ${kg(vehicle.tareKg)}.` });
  }
  if (plateMethod !== 'SCAN') checks.push({ level: 'WARN', text: `Number plate was ${plateMethod === 'TYPED' ? 'typed by hand' : 'corrected after scanning'} at loading (${platePhoto ? 'photo kept' : 'no photo of the plate'}).` });
  // Photos optional: the trip goes, and the photos that the rules would have asked for are listed on it.
  if (missing.length && !dev.simulated) checks.push({ level: 'WARN', text: `Photos not taken at loading: ${missing.map((s) => LOAD_SLOTS[s] || s).join(', ')}.${risk.level === 'HIGH' ? ' This is a high-risk trip.' : ''}` });
  if (deviceMethod !== 'SCAN') checks.push({ level: 'WARN', text: 'Tracker code was typed by hand at loading, not scanned.' });

  // Take the tracker first, in one step, so two people cannot link the same one.
  const tripId = new mongoose.Types.ObjectId();
  const taken = await Device.findOneAndUpdate(
    { _id: dev._id, status: { $in: ['FREE', 'RETURNING'] } },
    { $set: { status: 'ON_TRIP', currentTripId: tripId, statusAt: new Date() } },
    { returnDocument: 'after' },
  );
  if (!taken) throw bad(`Tracker ${dev.code} is already linked to another truck.`, 409);
  let taken2 = null;
  if (dev2) {
    taken2 = await Device.findOneAndUpdate({ _id: dev2._id, status: { $in: ['FREE', 'RETURNING'] } }, { $set: { status: 'ON_TRIP', currentTripId: tripId, statusAt: new Date(), shadow: true } }, { returnDocument: 'after' });
    if (!taken2) {
      await Device.updateOne({ _id: dev._id, currentTripId: tripId }, { $set: { status: dev.status }, $unset: { currentTripId: 1 } });
      throw bad(`Tracker ${dev2.code} is already linked to another truck.`, 409);
    }
  }
  try {
    if (!vehicle) vehicle = await Vehicle.create({ plate, transporterId: transporterId || undefined, tareKg });
    if (newFrom) {
      await Site.create({ ...newFrom, addedFrom: 'trip', addedByName: req.user.name });
      invalidatePlaces();
      audit(req, 'CREATE', 'Site', newFrom._id, `Loading place added while loading ${formatPlate(plate)}: ${newFrom.name} (${newFrom.lat.toFixed(5)}, ${newFrom.lon.toFixed(5)})`);
    }
    if (req.user.siteIds?.length && !siteAllowed(req.user, from._id)) {
      await User.updateOne({ _id: req.user._id }, { $addToSet: { siteIds: from._id } });
      req.user.siteIds = [...req.user.siteIds, from._id];
      audit(req, 'UPDATE', 'User', req.user._id, `${req.user.name} is now also posted at ${from.name} (loaded a truck there)`);
    }
    const day = new Date(Date.now() + S.tzOffsetMin * 60000).toISOString().slice(2, 10).replace(/-/g, '');
    const trip = await Trip.create({
      _id: tripId, tripNo: `VGL-${day}-${String(await nextSeq(`trip:${day}`)).padStart(3, '0')}`, status: 'LOADING', sim: !!dev.simulated,
      vehicleId: vehicle._id, plate, plateScan: { method: plateMethod, rawText: str(b.plateRawText, 'Scan text', { max: 80 }), photoId: idOrNull(b.platePhotoId) || undefined },
      transporterId: transporterId || undefined, transporterName: transporter?.name || '', driverName, driverPhone,
      deviceId: dev._id, deviceCode: dev.code, deviceScan: { method: deviceMethod }, materialId: material._id, materialName: material.name, tolerancePct: material.tolerancePct ?? S.defaultTolerancePct,
      fromSiteId: from._id, fromName: from.name, from: { lat: from.lat, lon: from.lon, radiusM: from.radiusM }, toSiteId: toSite?._id, toName, to,
      routeId: route?._id, routeName: route?.name, weights: { tareKg, grossKg, netKg: grossKg - tareKg, slipNo: str(b.slipNo, 'Weighbridge slip number', { max: 40 }) },
      sealNo: str(b.sealNo, 'Seal number', { max: 40 }), tarpaulin: bool(b.tarpaulin), loadPhotoIds: (Array.isArray(b.loadPhotoIds) ? b.loadPhotoIds : []).filter((x) => isId(String(x))).slice(0, 8),
      createdBy: req.user._id, createdByName: req.user.name, distanceKm, expectedMinutes, checks, engine: {},
      docs, photos, risk, rule: material.stopLimitMin ? { stopLimitMin: material.stopLimitMin } : undefined, surprise,
      deviceId2: dev2?._id, deviceCode2: dev2?.code, loadMoisturePct: num(b.moisturePct, 'Moisture %', { min: 0, max: 60, optional: true }),
      mark: S.markLoads ? newMark() : undefined, driverCode: S.driverCodes ? String(crypto.randomInt(1000, 10000)) : undefined,
      bridge: { load: str(b.bridge, 'Weighbridge', { max: 60 }), loadOperator: str(b.bridgeOperator, 'Weighbridge operator', { max: 60 }) },
      nfc: b.nfcSeal ? { load: str(b.nfcSeal, 'NFC seal', { max: 40 }).toUpperCase() } : undefined,
    });
    const dset = { name: driverName };
    if (['en', 'hi', 'bn'].includes(b.driverLanguage)) dset.language = b.driverLanguage;
    if (consentMethod && !driver?.consent?.at) dset.consent = { at: new Date(), method: consentMethod, byName: req.user.name };
    const face = photos.find((p) => p.slot === 'DRIVER');
    if (face) dset.photoId = face.id;
    if (bool(b.briefed) && !driver?.briefedAt) dset.briefedAt = new Date();
    await Driver.findOneAndUpdate({ phone: driverPhone }, transporterId ? { $set: dset, $setOnInsert: { transporterId } } : { $set: dset }, { upsert: true });
    if (dset.consent) audit(req, 'CONSENT', 'Driver', driverPhone, `Driver ${driverName} (${driverPhone}) ${CONSENT[consentMethod]}: tracking and recorded calls`);
    await custodyAdd(Device, dev._id, { action: 'FITTED', byName: req.user.name, place: from.name, tripNo: trip.tripNo, note: `on ${formatPlate(plate)}` });
    if (dev2) await custodyAdd(Device, dev2._id, { action: 'FITTED_HIDDEN', byName: req.user.name, place: from.name, tripNo: trip.tripNo, note: `hidden on ${formatPlate(plate)}` });
    forgetCache();
    audit(req, 'TRIP_CREATED', 'Trip', trip._id, `${trip.tripNo}: ${formatPlate(plate)} linked to tracker ${dev.code}, ${kg(grossKg - tareKg)} ${material.name} for ${toName}`);
    res.json({ trip: view(trip, req.user, S) });
  } catch (e) {
    await Device.updateOne({ _id: dev._id, currentTripId: tripId }, { $set: { status: dev.status }, $unset: { currentTripId: 1 } });
    if (dev2) await Device.updateOne({ _id: dev2._id, currentTripId: tripId }, { $set: { status: dev2.status, shadow: false }, $unset: { currentTripId: 1 } });
    throw e;
  }
}));

router.post('/:id/start', need('LOADER', 'SUPERVISOR', 'ADMIN'), h(async (req, res) => {
  const S = await getSettings();
  const loc = readLoc(req.body?.loc);
  const trip = await withTrip(needId(req.params.id, 'Trip'), async (t) => {
    if (t.status !== 'LOADING') throw bad(t.status === 'CANCELLED' ? 'This trip was cancelled.' : 'This trip has already started.', 409);
    if (!siteAllowed(req.user, t.fromSiteId)) throw bad('You are not posted at this loading place.', 403);
    const dev = await Device.findById(t.deviceId).lean();
    if (!t.sim) {
      checkPlace(S, loc, t.from, t.fromName);
      if (S.strictTracker) {
        const age = dev?.lastSeenAt ? (Date.now() - +dev.lastSeenAt) / 1000 : Infinity;
        if (age > S.freshFixSec) throw bad(`Tracker ${t.deviceCode} has not reported for ${age === Infinity ? 'a long time' : `${Math.round(age / 60)} min`}. Check it is switched on and fixed on the truck, wait for it to report, then start.`, 422, { code: 'TRACKER' });
        if (dev?.lastPos?.lat == null || Date.now() - +dev.lastPos.t > S.freshFixSec * 2000) throw bad(`Tracker ${t.deviceCode} is switched on but has no GPS position yet. Keep it under open sky for a few minutes.`, 422, { code: 'TRACKER' });
        const d = distM(dev.lastPos, t.from);
        if (d > (t.from.radiusM || 300) + 500) throw bad(`Tracker ${t.deviceCode} is reporting from ${fmtDist(d)} away. It must be on this truck at the loading place.`, 422, { code: 'TRACKER' });
        // The tracker must be where the person pressing Start is standing: beside the truck.
        const apart = loc ? distM(dev.lastPos, loc) : 0;
        if (loc && apart > S.samePlaceM + Math.min(loc.acc, 100)) throw bad(`Tracker ${t.deviceCode} is ${fmtDist(apart)} away from your phone. Stand beside the truck it is fixed on, then start.`, 422, { code: 'TRACKER' });
      }
      if (dev?.battery != null && dev.battery < S.minStartBatteryPct) throw bad(`Tracker battery is ${dev.battery}%. Use a charged tracker.`, 422, { code: 'TRACKER' });
    }
    if (S.requireSelfie && !S.photosOptional && !t.sim) {
      if (!isId(String(req.body?.selfieId || ''))) throw bad('Take a photo of yourself before starting the journey.', 422, { code: 'SELFIE' });
      t.selfies = { ...(t.selfies?.toObject?.() || t.selfies || {}), start: req.body.selfieId };
    }
    t.status = 'RUNNING';
    t.startedAt = new Date();
    t.startedBy = req.user._id;
    if (loc) t.startLoc = loc;
    t.etaAt = new Date(Date.now() + t.expectedMinutes * 60000);
    t.engine = {};
    return t;
  });
  audit(req, 'TRIP_STARTED', 'Trip', trip._id, `${trip.tripNo}: ${formatPlate(trip.plate)} left ${trip.fromName} for ${trip.toName}`);
  // The driver's trip pass goes to his phone when a message service is connected. Never holds up the start.
  if (!trip.sim && !trip.sample) buildPass(trip).then((p) => notifyPhone(trip.driverPhone, p.text)).then((sent) => (sent ? Trip.updateOne({ _id: trip._id }, { $set: { passSentAt: new Date() } }) : null)).catch(() => {});
  res.json({ trip: view(trip, req.user, S) });
}));

router.post('/:id/cancel', need('LOADER', 'SUPERVISOR', 'MANAGER', 'ADMIN'), h(async (req, res) => {
  const S = await getSettings();
  const reason = str(req.body?.reason, 'Reason', { min: 5, max: 300 });
  const trip = await withTrip(needId(req.params.id, 'Trip'), async (t) => {
    if (!ACTIVE_TRIP.includes(t.status)) throw bad('This trip is already closed.', 409);
    const started = t.status !== 'LOADING';
    // Once a truck has left, only an admin or the owner can cancel. Loading staff can never end a running trip.
    if (started && !['OWNER', 'ADMIN', 'MANAGER'].includes(req.user.role)) throw bad('A trip that has started cannot be cancelled from here. Ask an admin.', 403);
    if (!started && !siteAllowed(req.user, t.fromSiteId)) throw bad('You are not posted at this loading place.', 403);
    t.status = 'CANCELLED';
    t.cancelled = { at: new Date(), by: req.user.name, reason };
    await Device.updateMany({ _id: { $in: [t.deviceId, t.deviceId2].filter(Boolean) }, currentTripId: t._id }, { $set: { status: started ? 'RETURNING' : 'FREE', statusAt: new Date(), shadow: false }, $unset: { currentTripId: 1 } });
    await Stop.updateMany({ tripId: t._id, open: true }, { $set: { open: false, endAt: new Date() } });
    return t;
  });
  stopSim(trip._id);
  forgetCache();
  audit(req, 'TRIP_CANCELLED', 'Trip', trip._id, `${trip.tripNo} cancelled: ${reason}`);
  res.json({ trip: view(trip, req.user, S) });
}));

router.post('/:id/note', need('CONTROL', 'MANAGER', 'ADMIN'), h(async (req, res) => {
  const S = await getSettings();
  const text = str(req.body?.text, 'Note', { min: 2, max: 500 });
  const trip = await withTrip(needId(req.params.id, 'Trip'), (t) => {
    t.notes = [...(t.notes || []).map((n) => (n.toObject ? n.toObject() : n)), { at: new Date(), by: req.user.name, text }];
    return t;
  });
  if (!trip) throw bad('Not found.', 404);
  audit(req, 'TRIP_NOTE', 'Trip', trip._id, `${trip.tripNo}: note added`);
  res.json({ trip: view(trip, req.user, S) });
}));

// ---- unloading --------------------------------------------------------------------------------
router.post('/find', need('RECEIVER', 'SUPERVISOR', 'MANAGER', 'ADMIN', 'CONTROL'), h(async (req, res) => {
  const S = await getSettings();
  const b = req.body || {};
  let q;
  if (b.plate) {
    const plate = cleanPlate(b.plate);
    if (!isValidPlate(plate)) throw bad('That is not a valid vehicle number. Scan the number plate again.');
    q = { plate };
  } else {
    const { dev } = await trackerFromScan(b);
    q = { deviceId: dev._id };
  }
  const trip = await Trip.findOne({ ...q, status: { $in: ['RUNNING', 'ARRIVED', 'RECEIVED'] } }).sort({ createdAt: -1 });
  if (!trip) {
    const other = await Trip.findOne(q).sort({ createdAt: -1 }).select('status tripNo').lean();
    throw bad(other?.status === 'LOADING' ? `Trip ${other.tripNo} for this truck has not been started at loading yet.` : 'No running trip was found for this truck. Check the number, or call the control room.', 404);
  }
  if (!siteAllowed(req.user, trip.toSiteId)) throw bad(`This truck is booked for ${trip.toName}, not your site. Do not unload it. Call the control room.`, 403);
  res.json({ trip: view(trip, req.user, S) });
}));

router.post('/:id/receive', need('RECEIVER', 'SUPERVISOR', 'ADMIN'), h(async (req, res) => {
  const S = await getSettings();
  const b = req.body || {};
  const loc = readLoc(b.loc);
  const plate = cleanPlate(b.plate);
  const plateMethod = ['SCAN', 'SCAN_CORRECTED', 'TYPED'].includes(b.plateMethod) ? b.plateMethod : 'TYPED';
  if (!isValidPlate(plate)) throw bad('Scan the number plate of the truck.');
  if (plateMethod !== 'SCAN' && !isId(String(b.platePhotoId || '')) && !S.photosOptional) throw bad('Take a photo of the number plate. It is kept with the trip when the number was typed or corrected.');
  const { dev, method: deviceMethod } = await trackerFromScan(b);
  let mismatch = null;
  const trip = await withTrip(needId(req.params.id, 'Trip'), async (t) => {
    if (t.status === 'RECEIVED') throw bad('This truck has already been received.', 409);
    if (!['RUNNING', 'ARRIVED'].includes(t.status)) throw bad('This trip is not on the way.', 409);
    if (!siteAllowed(req.user, t.toSiteId)) throw bad(`This truck is booked for ${t.toName}, not your site.`, 403);
    if (!t.sim) checkPlace(S, loc, t.to, t.toName);
    const now = Date.now();
    if (plate !== t.plate) {
      mismatch = `The number plate ${formatPlate(plate)} does not match this trip (${formatPlate(t.plate)}). Do not unload. The control room has been alerted.`;
      await raise(t, { type: 'PLATE_MISMATCH', key: plate, severity: 'CRITICAL', title: `Plate scanned at unloading is ${formatPlate(plate)}, trip says ${formatPlate(t.plate)}`, text: 'Possible truck swap.', lat: loc?.lat, lon: loc?.lon, at: now });
      return t;
    }
    if (String(dev._id) !== String(t.deviceId)) {
      mismatch = `Tracker ${dev.code} does not belong to this trip (it left with ${t.deviceCode}). Do not unload. The control room has been alerted.`;
      await raise(t, { type: 'TRACKER_MISMATCH', key: dev.code, severity: 'CRITICAL', title: `Tracker at unloading is ${dev.code}, trip left with ${t.deviceCode}`, text: 'Possible tracker swap.', lat: loc?.lat, lon: loc?.lon, at: now });
      return t;
    }
    // The tracker must have arrived with the truck: it should be reporting from the destination too.
    let withTruck = true;
    if (!t.sim) {
      const fresh = dev.lastPos?.t && now - +dev.lastPos.t <= 30 * 60000;
      withTruck = !!fresh && distM(dev.lastPos, t.to) <= (t.to.radiusM || 300) + 500;
      if (!withTruck) {
        await raise(t, { type: 'TRACKER_NOT_WITH_TRUCK', key: 'receive', severity: 'ALERT', title: 'Tracker was scanned at unloading but its GPS is not at the destination', text: fresh ? `Its last position is ${fmtDist(distM(dev.lastPos, t.to))} away.` : 'It has not sent a position in the last 30 minutes.', lat: loc?.lat, lon: loc?.lon, at: now });
      }
    }
    if (plateMethod !== 'SCAN' || deviceMethod !== 'SCAN') {
      t.checks = [...(t.checks || []).map((c) => (c.toObject ? c.toObject() : c)), { level: 'WARN', text: `At unloading: ${plateMethod !== 'SCAN' ? 'number plate typed or corrected' : ''}${plateMethod !== 'SCAN' && deviceMethod !== 'SCAN' ? ', ' : ''}${deviceMethod !== 'SCAN' ? 'tracker code typed' : ''}.` }];
    }
    t.status = 'RECEIVED';
    if (!t.arrival?.at) t.arrival = { at: new Date(now), by: 'STAFF' };
    t.receive = { at: new Date(now), by: req.user._id, byName: req.user.name, plateMethod, platePhotoId: idOrNull(b.platePhotoId) || undefined, deviceMethod, loc: loc || undefined, trackerWithTruck: withTruck };
    t.inspection.required = !!(t.flagged || S.alwaysInspect || t.risk?.level === 'HIGH');
    // A share of flagged trips is picked for the same second check that critical ones always get.
    if (t.flagged && !t.sim && S.auditPct > 0 && Math.random() * 100 < S.auditPct) t.approval = { required: true, reason: 'Picked at random for a second check' };
    const late = [];
    if (t.docs?.ewayValidTill && now > +t.docs.ewayValidTill) late.push('the e-way bill had run out');
    if (t.docs?.transitValidTill && now > +t.docs.transitValidTill) late.push('the transit pass had run out');
    if (late.length) t.checks = [...plain(t.checks), { level: 'WARN', text: `When the truck was received, ${late.join(' and ')}.` }];
    t.engine.anchor = null;
    await Stop.updateMany({ tripId: t._id, open: true }, { $set: { open: false, endAt: new Date(now) } });
    return t;
  });
  if (mismatch) {
    audit(req, 'RECEIVE_MISMATCH', 'Trip', trip._id, `${trip.tripNo}: ${mismatch}`);
    throw bad(mismatch, 422, { code: 'MISMATCH' });
  }
  stopSim(trip._id);
  audit(req, 'TRIP_RECEIVED', 'Trip', trip._id, `${trip.tripNo}: ${formatPlate(trip.plate)} received at ${trip.toName}${trip.flagged ? ' (FLAGGED)' : ''}`);
  res.json({ trip: view(trip, req.user, S) });
}));

router.post('/:id/inspection', need('RECEIVER', 'SUPERVISOR', 'ADMIN'), h(async (req, res) => {
  const S = await getSettings();
  const b = req.body || {};
  const trip = await withTrip(needId(req.params.id, 'Trip'), async (t) => {
    if (t.status !== 'RECEIVED') throw bad('Scan the number plate and the tracker first.', 409);
    if (!siteAllowed(req.user, t.toSiteId)) throw bad('This truck is not booked for your site.', 403);
    const remarks = str(b.remarks, 'Inspection remarks', { min: t.flagged ? 20 : 3, max: 2000 });
    const photoIds = (Array.isArray(b.photoIds) ? b.photoIds : []).filter((x) => isId(String(x))).slice(0, 12);
    if (t.flagged && S.requireInspectionPhoto && !S.photosOptional && !photoIds.length) throw bad('Take at least one photo of the load for a flagged truck.');
    const verdict = ['CLEAR', 'SUSPECT', 'THEFT'].includes(b.verdict) ? b.verdict : null;
    if (t.flagged && !verdict) throw bad('Choose what you found: nothing wrong, something suspicious, or theft confirmed.');
    t.inspection = {
      required: true, done: true, at: new Date(), by: req.user._id, byName: req.user.name, remarks, verdict: verdict || 'CLEAR',
      sealOk: bool(b.sealOk), tarpaulinOk: bool(b.tarpaulinOk), trackerOk: bool(b.trackerOk), loadLevelOk: bool(b.loadLevelOk), photoIds,
    };
    return t;
  });
  audit(req, 'INSPECTION', 'Trip', trip._id, `${trip.tripNo}: inspection ${trip.inspection.verdict} - ${trip.inspection.remarks.slice(0, 120)}`);
  res.json({ trip: view(trip, req.user, S) });
}));

// The seal fitted at loading must be the seal that arrives.
router.post('/:id/seal', need('RECEIVER', 'SUPERVISOR', 'ADMIN'), h(async (req, res) => {
  const S = await getSettings();
  const seen = str(req.body?.sealSeen, 'Seal number on the truck', { min: 1, max: 40 }).toUpperCase().replace(/[^A-Z0-9]/g, '');
  const broken = bool(req.body?.broken);
  const trip = await withTrip(needId(req.params.id, 'Trip'), async (t) => {
    if (t.status !== 'RECEIVED') throw bad('Scan the number plate and the tracker first.', 409);
    if (!siteAllowed(req.user, t.toSiteId)) throw bad('This truck is not booked for your site.', 403);
    const want = String(t.sealNo || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const ok = !broken && !!want && seen === want;
    t.seal = { seen: broken ? `${seen} (broken or missing)` : seen, ok, at: new Date(), byName: req.user.name };
    if (want && !ok) {
      await raise(t, { type: 'SEAL_MISMATCH', key: 'seal', severity: 'CRITICAL', title: broken ? `Seal ${t.sealNo} arrived broken or missing` : `Seal on the truck is ${seen}, but ${t.sealNo} was fitted at loading`, text: 'The load may have been opened on the way.', at: Date.now(), refresh: true });
    }
    return t;
  });
  audit(req, 'SEAL_CHECK', 'Trip', trip._id, `${trip.tripNo}: seal ${trip.seal.ok ? 'matches' : 'DOES NOT MATCH'} (${trip.seal.seen})`);
  res.json({ trip: view(trip, req.user, S) });
}));

router.post('/:id/unload', need('RECEIVER', 'SUPERVISOR', 'ADMIN'), h(async (req, res) => {
  const S = await getSettings();
  const b = req.body || {};
  const grossKg = num(b.grossKg, 'Loaded weight (gross) at unloading', { min: 1000, max: 120000 });
  const tareKg = num(b.tareKg, 'Empty weight (tare) after unloading', { min: 500, max: 60000 });
  if (grossKg <= tareKg) throw bad('Loaded weight must be more than the empty weight.');
  const trip = await withTrip(needId(req.params.id, 'Trip'), async (t) => {
    if (t.status !== 'RECEIVED') throw bad('Scan the number plate and the tracker first.', 409);
    if (!siteAllowed(req.user, t.toSiteId)) throw bad('This truck is not booked for your site.', 403);
    const netKg = grossKg - tareKg;
    const shortKg = t.weights.netKg - netKg;
    const shortPct = +((shortKg / t.weights.netKg) * 100).toFixed(2);
    const tol = toleranceFor({ materialPct: t.tolerancePct, km: t.distanceKm, at: Date.now(), S });
    if (tol !== t.tolerancePct) t.tolerancePct = tol;
    const within = Math.abs(shortPct) <= tol;
    t.bridge = { ...(t.bridge?.toObject?.() || t.bridge || {}), unload: str(b.bridge, 'Weighbridge', { max: 60 }), unloadOperator: str(b.bridgeOperator, 'Weighbridge operator', { max: 60 }) };
    t.unload = { at: new Date(), by: req.user._id, byName: req.user.name, grossKg, tareKg, netKg, slipNo: str(b.slipNo, 'Weighbridge slip number', { max: 40 }), shortKg, shortPct, withinTolerance: within };
    const now = Date.now();
    const moist = num(b.moisturePct, 'Moisture %', { min: 0, max: 60, optional: true });
    t.quality = { grade: str(b.grade, 'Grade', { max: 30 }), moisturePct: moist, sampleNo: str(b.sampleNo, 'Sample number', { max: 40 }), note: str(b.qualityNote, 'Quality note', { max: 300 }) };
    if (moist != null && t.loadMoisturePct != null && moist - t.loadMoisturePct >= 3) {
      await raise(t, { type: 'MOISTURE_UP', key: 'unload', severity: 'ALERT', title: `Moisture rose from ${t.loadMoisturePct}% at loading to ${moist}% at unloading`, text: 'Water may have been added to cover missing weight.', at: now, refresh: true });
    }
    if (shortPct > tol) {
      await raise(t, { type: 'SHORTAGE', key: 'unload', severity: 'ALERT', title: `Short by ${kg(shortKg)} (${shortPct}%) - allowed ${tol}%`, text: `Loaded ${kg(t.weights.netKg)}, received ${kg(netKg)}.`, at: now, refresh: true });
    } else if (shortPct < -tol) {
      await raise(t, { type: 'WEIGHT_EXCESS', key: 'unload', severity: 'ALERT', title: `Received ${kg(-shortKg)} MORE than was loaded (${-shortPct}%)`, text: 'One of the two weighbridge readings is wrong. Check both slips.', at: now, refresh: true });
    }
    const tareDiff = Math.abs(tareKg - t.weights.tareKg) / t.weights.tareKg * 100;
    if (tareDiff > S.tareMismatchPct) {
      await raise(t, { type: 'TARE_MISMATCH', key: 'unload', severity: 'WATCH', title: `Empty weight differs: ${kg(t.weights.tareKg)} at loading, ${kg(tareKg)} at unloading`, text: 'A changed empty weight can hide a shortage.', at: now, refresh: true });
    }
    return t;
  });
  audit(req, 'UNLOAD_WEIGHTS', 'Trip', trip._id, `${trip.tripNo}: received ${kg(trip.unload.netKg)} (short ${kg(trip.unload.shortKg)}, ${trip.unload.shortPct}%)`);
  res.json({ trip: view(trip, req.user, S) });
}));

router.post('/:id/complete', need('RECEIVER', 'SUPERVISOR', 'ADMIN'), h(async (req, res) => {
  const S = await getSettings();
  const trip = await withTrip(needId(req.params.id, 'Trip'), async (t) => {
    if (t.status === 'COMPLETED') throw bad('This trip is already completed.', 409);
    if (!siteAllowed(req.user, t.toSiteId)) throw bad('This truck is not booked for your site.', 403);
    const why = blockers(t, S);
    if (why.length) throw bad(why[0], 409, { blockers: why });
    if (S.requireSelfie && !S.photosOptional && !t.sim) {
      if (!isId(String(req.body?.selfieId || ''))) throw bad('Take a photo of yourself before completing the trip.', 422, { code: 'SELFIE' });
      t.selfies = { ...(t.selfies?.toObject?.() || t.selfies || {}), end: req.body.selfieId };
    }
    t.status = 'COMPLETED';
    t.completedAt = new Date();
    t.completedBy = req.user._id;
    // Tracker check-in: scanned back into stock at the destination, with its battery and condition noted.
    const tk = req.body?.tracker || {};
    const state = ['OK', 'DAMAGED', 'MISSING'].includes(tk.state) ? tk.state : 'OK';
    const devNow = await Device.findById(t.deviceId).select('battery').lean();
    t.checkin = { at: new Date(), byName: req.user.name, battery: devNow?.battery, state, note: str(tk.note, 'Tracker note', { max: 200 }) };
    if (state !== 'OK' && !t.checkin.note) throw bad('Write what is wrong with the tracker.');
    const status = { OK: 'RETURNING', DAMAGED: 'FAULTY', MISSING: 'LOST' }[state];
    await Device.updateOne({ _id: t.deviceId, currentTripId: t._id }, { $set: { status, statusAt: new Date(), lastCheckin: t.checkin, ...(t.toSiteId ? { siteId: t.toSiteId } : {}) }, $unset: { currentTripId: 1 } });
    await custodyAdd(Device, t.deviceId, { action: state === 'OK' ? 'TAKEN_OFF' : state, byName: req.user.name, place: t.toName, tripNo: t.tripNo, note: [devNow?.battery != null ? `battery ${devNow.battery}%` : '', t.checkin.note].filter(Boolean).join(' · ') });
    if (t.deviceId2) {
      await Device.updateOne({ _id: t.deviceId2, currentTripId: t._id }, { $set: { status: 'RETURNING', statusAt: new Date(), shadow: false, ...(t.toSiteId ? { siteId: t.toSiteId } : {}) }, $unset: { currentTripId: 1 } });
      await custodyAdd(Device, t.deviceId2, { action: 'TAKEN_OFF', byName: req.user.name, place: t.toName, tripNo: t.tripNo, note: 'hidden tracker' });
    }
    // A shortage beyond the allowed limit starts a recovery note for accounts, as a draft.
    if (t.unload.withinTolerance === false && t.unload.shortKg > 0) {
      const overKg = Math.max(0, t.unload.shortKg - (t.weights.netKg * (t.tolerancePct || 0)) / 100);
      const mat = t.materialId ? await Material.findById(t.materialId).select('ratePerTonne').lean() : null;
      t.recovery = { status: 'DRAFT', kg: Math.round(overKg), amount: Math.round((overKg / 1000) * (mat?.ratePerTonne || 0)), at: new Date(), byName: 'System' };
    }
    const inc = { 'stats.trips': 1 };
    if (t.flagged) inc['stats.flagged'] = 1;
    if (t.unload.shortKg > 0) inc['stats.shortKg'] = Math.round(t.unload.shortKg);
    if (t.unload.withinTolerance === false) inc['stats.outOfTol'] = 1;
    if (t.vehicleId) await Vehicle.updateOne({ _id: t.vehicleId }, { $inc: inc });
    await Driver.updateOne({ phone: t.driverPhone }, { $inc: { 'stats.trips': 1, ...(t.flagged ? { 'stats.flagged': 1 } : {}) } });
    return t;
  });
  forgetCache();
  audit(req, 'TRIP_COMPLETED', 'Trip', trip._id, `${trip.tripNo} completed${trip.flagged ? ' (was flagged, inspected)' : ''}`);
  res.json({ trip: view(trip, req.user, S) });
}));

export default router;
