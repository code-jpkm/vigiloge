// Checks that need a second person, and the tools around a trip: second approval, corrections by approval,
// driver match, unloading photos, the receiver's stop sheet, trip pass, recovery and payment hold, disputes,
// checkpoint scans, incident cases, the time-limited police link, anonymous tips, shift handover and patrol tracking.
import crypto from 'node:crypto';
import express from 'express';
import { Trip, Alert, Stop, Device, Material, User, Correction, Case, Tip, Share, Handover, WIDE, nextSeq, isId } from '../models.js';
import { h, bad, need, siteAllowed } from '../auth.js';
import { audit } from '../audit.js';
import { getSettings } from '../settings.js';
import { str, num, bool, phone, needId, readLoc, readPhotos, plain } from './util.js';
import { view, needsApproval } from './trips.js';
import { withTrip, raise } from '../engine/rules.js';
import { distM, fmtDist } from '../../lib/geo.js';
import { cleanPlate, isValidPlate, formatPlate } from '../../lib/plates.js';
import { buildPass } from '../pass.js';
import { notifyPhone } from '../notify.js';

const router = express.Router();
const kg = (n) => `${Math.round(n).toLocaleString('en-IN')} kg`;
const OFFICE = ['ADMIN', 'MANAGER'];
const getTrip = async (id) => {
  if (!isId(String(id))) throw bad('Not found.', 404);
  const t = await Trip.findById(id);
  if (!t) throw bad('Not found.', 404);
  return t;
};
/**
 * Completed, and the freight should not be paid yet: a shortage beyond the limit that is not recovered or
 * waived, or a flag the inspection did not clear. A settled recovery closes both; a release by a manager too.
 */
export const onHold = (t) => t.status === 'COMPLETED' && !t.hold?.released && t.recovery?.status !== 'SETTLED' && (
  (t.unload?.withinTolerance === false && (t.unload?.shortKg || 0) > 0 && t.recovery?.status !== 'WAIVED')
  || (t.flagged && ['SUSPECT', 'THEFT'].includes(t.inspection?.verdict)));

// ---- unloading: the stop sheet, the driver, photos from the same angles, the second approver -----------
router.get('/trips/:id/stops', need('RECEIVER', 'SUPERVISOR', 'ADMIN', 'MANAGER', 'CONTROL', 'AUDITOR'), h(async (req, res) => {
  const t = await getTrip(req.params.id);
  if (!siteAllowed(req.user, t.toSiteId)) throw bad('This truck is not booked for your site.', 403);
  if (!['ARRIVED', 'RECEIVED', 'COMPLETED'].includes(t.status)) throw bad('The stop sheet opens when the truck reaches the destination.', 409);
  const stops = await Stop.find({ tripId: t._id }).sort({ startAt: 1 }).select('startAt minutes verdict zoneName reason').lean();
  res.json({ items: stops.filter((s) => s.verdict !== 'SITE' && (s.verdict !== 'SHORT' || s.minutes >= 3)) });
}));

router.post('/trips/:id/driver-match', need('RECEIVER', 'SUPERVISOR', 'ADMIN'), h(async (req, res) => {
  const S = await getSettings();
  if (typeof req.body?.same !== 'boolean') throw bad('Say whether he is the same driver.');
  const trip = await withTrip(needId(req.params.id, 'Trip'), async (t) => {
    if (t.status !== 'RECEIVED') throw bad('Scan the number plate and the tracker first.', 409);
    if (!siteAllowed(req.user, t.toSiteId)) throw bad('This truck is not booked for your site.', 403);
    t.driverMatch = { same: req.body.same, at: new Date(), byName: req.user.name };
    if (!req.body.same) await raise(t, { type: 'DRIVER_CHANGED', key: 'unload', severity: 'CRITICAL', title: 'The driver at unloading is not the man photographed at loading', text: `Loaded with ${t.driverName} (${t.driverPhone}).`, at: Date.now(), refresh: true });
    return t;
  });
  audit(req, 'DRIVER_MATCH', 'Trip', trip._id, `${trip.tripNo}: driver ${req.body.same ? 'is the same man' : 'IS NOT the man who left with the truck'}`);
  res.json({ trip: view(trip, req.user, S) });
}));

router.post('/trips/:id/photos', need('RECEIVER', 'SUPERVISOR', 'ADMIN'), h(async (req, res) => {
  const S = await getSettings();
  const fresh = readPhotos(req.body?.photos, 'UNLOAD');
  const trip = await withTrip(needId(req.params.id, 'Trip'), (t) => {
    if (t.status !== 'RECEIVED') throw bad('Scan the number plate and the tracker first.', 409);
    if (!siteAllowed(req.user, t.toSiteId)) throw bad('This truck is not booked for your site.', 403);
    t.photos = [...plain(t.photos).filter((p) => p.stage !== 'UNLOAD'), ...fresh];
    return t;
  });
  res.json({ trip: view(trip, req.user, S) });
}));

router.post('/trips/:id/approve', need('SUPERVISOR', 'MANAGER', 'ADMIN', 'AUDITOR'), h(async (req, res) => {
  const S = await getSettings();
  const remarks = str(req.body?.remarks, 'Your remarks', { min: 10, max: 1000 });
  const trip = await withTrip(needId(req.params.id, 'Trip'), (t) => {
    if (t.status !== 'RECEIVED') throw bad('This trip is not waiting for approval.', 409);
    if (!siteAllowed(req.user, t.toSiteId)) throw bad('This truck is not booked for your site.', 403);
    if (!needsApproval(t, S)) throw bad('This trip does not need a second approval.', 409);
    const me = String(req.user._id);
    if (me === String(t.receive?.by) || me === String(t.createdBy) || me === String(t.inspection?.by)) throw bad('The second check must be done by a different person from the one who loaded, received or inspected this truck.', 403);
    if (t.inspection?.required && !t.inspection?.done) throw bad('The inspection must be written first.', 409);
    const lastFlag = Math.max(0, ...(t.flags || []).filter((f) => !f.void).map((f) => +(f.raisedAt || 0)));
    if (t.inspection?.done && lastFlag > +t.inspection.at) throw bad('A new flag came up after the inspection. The receiver must update the inspection first.', 409);
    if (!t.unload?.at) throw bad('The weights must be entered first.', 409);
    t.approval = { required: true, reason: t.approval?.reason || 'Critical flag', at: new Date(), by: req.user._id, byName: req.user.name, remarks };
    return t;
  });
  audit(req, 'SECOND_APPROVAL', 'Trip', trip._id, `${trip.tripNo}: approved by a second person - ${remarks.slice(0, 120)}`);
  res.json({ trip: view(trip, req.user, S) });
}));

// ---- the driver's trip pass -----------------------------------------------------------------------------
router.get('/trips/:id/pass', need('LOADER', 'SUPERVISOR', 'ADMIN', 'MANAGER', 'CONTROL', 'AUDITOR'), h(async (req, res) => {
  const t = await getTrip(req.params.id);
  if (!siteAllowed(req.user, t.fromSiteId)) throw bad('This trip does not belong to your site.', 403);
  const pass = await buildPass(t, String(req.query.lang || ''));
  res.json({ pass, trip: { tripNo: t.tripNo, plate: t.plate, driverName: t.driverName, driverPhone: t.driverPhone, fromName: t.fromName, toName: t.toName, materialName: t.materialName, startedAt: t.startedAt, etaAt: t.etaAt, sealNo: t.sealNo, passSentAt: t.passSentAt } });
}));
router.post('/trips/:id/pass/send', need('LOADER', 'SUPERVISOR', 'ADMIN', 'MANAGER', 'CONTROL'), h(async (req, res) => {
  const t = await getTrip(req.params.id);
  if (!siteAllowed(req.user, t.fromSiteId)) throw bad('This trip does not belong to your site.', 403);
  if (t.sim) throw bad('Practice trips do not send messages.');
  if (t.sample) throw bad('This is a sample trip made to show the app; its driver is made up, so nothing is sent.');
  const pass = await buildPass(t, String(req.body?.lang || ''));
  const sent = await notifyPhone(t.driverPhone, pass.text);
  if (sent) { t.passSentAt = new Date(); await t.save(); }
  res.json({ sent, note: sent ? 'Sent to the driver.' : 'No WhatsApp or SMS service is connected, so nothing was sent. Print the pass and hand it to the driver.' });
}));

// ---- corrections: any change after an entry is submitted needs a reason and a second person ---------------
const FIELDS = {
  driverName: ['Driver name', 'LOAD', (t) => t.driverName, (v) => str(v, 'Driver name', { min: 2, max: 80 })],
  driverPhone: ['Driver mobile', 'LOAD', (t) => t.driverPhone, (v) => phone(v, 'Driver mobile')],
  tareKg: ['Empty weight at loading (kg)', 'LOAD', (t) => t.weights?.tareKg, (v) => num(v, 'Empty weight', { min: 500, max: 60000 })],
  grossKg: ['Loaded weight at loading (kg)', 'LOAD', (t) => t.weights?.grossKg, (v) => num(v, 'Loaded weight', { min: 1000, max: 120000 })],
  slipNo: ['Loading slip number', 'LOAD', (t) => t.weights?.slipNo, (v) => str(v, 'Slip number', { max: 40 })],
  sealNo: ['Seal number', 'LOAD', (t) => t.sealNo, (v) => str(v, 'Seal number', { max: 40 })],
  challanNo: ['Challan number', 'LOAD', (t) => t.docs?.challanNo, (v) => str(v, 'Challan number', { max: 40 })],
  transitPassNo: ['Transit pass number', 'LOAD', (t) => t.docs?.transitPassNo, (v) => str(v, 'Transit pass number', { max: 40 })],
  ewayNo: ['E-way bill number', 'LOAD', (t) => t.docs?.ewayNo, (v) => { const s = String(v || '').replace(/\s/g, ''); if (s && !/^\d{12}$/.test(s)) throw bad('An e-way bill number has 12 digits.'); return s; }],
  unloadGrossKg: ['Loaded weight at unloading (kg)', 'UNLOAD', (t) => t.unload?.grossKg, (v) => num(v, 'Loaded weight at unloading', { min: 1000, max: 120000 })],
  unloadTareKg: ['Empty weight at unloading (kg)', 'UNLOAD', (t) => t.unload?.tareKg, (v) => num(v, 'Empty weight at unloading', { min: 500, max: 60000 })],
};

router.post('/trips/:id/correction', need('LOADER', 'RECEIVER', 'SUPERVISOR', 'CONTROL', 'MANAGER', 'ADMIN'), h(async (req, res) => {
  const t = await getTrip(req.params.id);
  if (t.status === 'CANCELLED') throw bad('This trip was cancelled.', 409);
  const role = req.user.role;
  if (role === 'LOADER' && !siteAllowed(req.user, t.fromSiteId)) throw bad('This trip does not belong to your site.', 403);
  if (role === 'RECEIVER' && !siteAllowed(req.user, t.toSiteId)) throw bad('This trip does not belong to your site.', 403);
  if (role === 'SUPERVISOR' && !siteAllowed(req.user, t.fromSiteId) && !siteAllowed(req.user, t.toSiteId)) throw bad('This trip does not belong to your site.', 403);
  const reason = str(req.body?.reason, 'Reason for the correction', { min: 10, max: 500 });
  const changes = {};
  for (const [k, raw] of Object.entries(req.body?.changes || {})) {
    const def = FIELDS[k];
    if (!def || raw === '' || raw == null) continue;
    const [label, side, read, clean] = def;
    if (role === 'LOADER' && side !== 'LOAD') throw bad('Loading staff can ask to correct loading details only.', 403);
    if (role === 'RECEIVER' && side !== 'UNLOAD') throw bad('Unloading staff can ask to correct unloading details only.', 403);
    if (side === 'UNLOAD' && !t.unload?.at) throw bad('The unloading weights have not been entered yet.', 409);
    const to = clean(raw);
    const from = read(t) ?? '';
    if (String(to) !== String(from)) changes[k] = { label, from, to };
  }
  if (!Object.keys(changes).length) throw bad('Enter the right value for at least one item.');
  if (await Correction.exists({ tripId: t._id, status: 'PENDING' })) throw bad('A correction for this trip is already waiting for approval.', 409);
  const c = await Correction.create({ tripId: t._id, tripNo: t.tripNo, plate: t.plate, askedBy: req.user._id, askedByName: req.user.name, askedAt: new Date(), reason, changes });
  audit(req, 'CORRECTION_ASKED', 'Trip', t._id, `${t.tripNo}: correction asked - ${Object.values(changes).map((x) => `${x.label}: ${x.from} -> ${x.to}`).join('; ')} (${reason.slice(0, 80)})`);
  res.json({ item: c });
}));

router.get('/corrections', need('LOADER', 'RECEIVER', 'SUPERVISOR', 'CONTROL', 'MANAGER', 'ADMIN', 'AUDITOR'), h(async (req, res) => {
  const q = req.query.status === 'all' ? {} : { status: 'PENDING' };
  if (isId(String(req.query.tripId || ''))) q.tripId = req.query.tripId;
  if (!['ADMIN', 'MANAGER', 'AUDITOR', 'OWNER'].includes(req.user.role)) q.askedBy = req.user._id;
  res.json({ items: await Correction.find(q).sort({ askedAt: -1 }).limit(200).lean() });
}));

router.post('/corrections/:id/decide', need(...OFFICE), h(async (req, res) => {
  const c = isId(req.params.id) ? await Correction.findById(req.params.id) : null;
  if (!c) throw bad('Not found.', 404);
  if (c.status !== 'PENDING') throw bad('This correction has already been decided.', 409);
  if (String(c.askedBy) === String(req.user._id)) throw bad('You cannot approve your own correction. Another manager or admin must decide.', 403);
  const ok = bool(req.body?.ok);
  const note = str(req.body?.note, 'Note', { min: ok ? 0 : 5, max: 500 });
  if (ok) {
    await withTrip(c.tripId, async (t) => {
      const ch = c.changes || {};
      const w = t.weights;
      if (ch.driverName) t.driverName = ch.driverName.to;
      if (ch.driverPhone) t.driverPhone = ch.driverPhone.to;
      if (ch.slipNo) w.slipNo = ch.slipNo.to;
      if (ch.sealNo) t.sealNo = ch.sealNo.to;
      for (const k of ['challanNo', 'transitPassNo', 'ewayNo']) if (ch[k]) t.docs = { ...(t.docs?.toObject?.() || t.docs || {}), [k]: ch[k].to };
      if (ch.tareKg) w.tareKg = ch.tareKg.to;
      if (ch.grossKg) w.grossKg = ch.grossKg.to;
      if (w.grossKg <= w.tareKg) throw bad('After this change the loaded weight would not be more than the empty weight.');
      w.netKg = w.grossKg - w.tareKg;
      if (t.unload?.at) {
        const u = t.unload;
        if (ch.unloadGrossKg) u.grossKg = ch.unloadGrossKg.to;
        if (ch.unloadTareKg) u.tareKg = ch.unloadTareKg.to;
        if (u.grossKg <= u.tareKg) throw bad('After this change the unloading weights would not make sense.');
        u.netKg = u.grossKg - u.tareKg;
        u.shortKg = w.netKg - u.netKg;
        u.shortPct = +((u.shortKg / w.netKg) * 100).toFixed(2);
        u.withinTolerance = Math.abs(u.shortPct) <= (t.tolerancePct ?? 0.5);
      }
      t.checks = [...plain(t.checks), { level: 'WARN', text: `Corrected after entry (${Object.values(ch).map((x) => x.label).join(', ')}): asked by ${c.askedByName}, approved by ${req.user.name}.` }];
    });
  }
  Object.assign(c, { status: ok ? 'APPROVED' : 'REJECTED', decidedBy: req.user._id, decidedByName: req.user.name, decidedAt: new Date(), decisionNote: note });
  await c.save();
  audit(req, ok ? 'CORRECTION_APPROVED' : 'CORRECTION_REJECTED', 'Trip', c.tripId, `${c.tripNo}: correction ${ok ? 'approved' : 'rejected'}${note ? ` - ${note.slice(0, 100)}` : ''}`, { changes: c.changes });
  res.json({ item: c });
}));

// ---- everything waiting for a second person, on one screen ----------------------------------------------
router.get('/approvals', need('SUPERVISOR', 'MANAGER', 'ADMIN', 'AUDITOR'), h(async (req, res) => {
  const S = await getSettings();
  const office = ['OWNER', 'ADMIN', 'MANAGER'].includes(req.user.role);
  const received = await Trip.find({ status: 'RECEIVED' }).select('tripNo plate toName toSiteId fromName flags approval inspection unload receive driverName flagLevel materialName weights').sort({ 'receive.at': 1 }).limit(300).lean();
  const trips = received.filter((t) => needsApproval(t, S) && !t.approval?.at && siteAllowed(req.user, t.toSiteId))
    .map((t) => ({ _id: t._id, tripNo: t.tripNo, plate: t.plate, toName: t.toName, fromName: t.fromName, driverName: t.driverName, reason: t.approval?.reason || 'Critical flag', flags: (t.flags || []).filter((f) => !f.void).map((f) => f.text), inspection: t.inspection?.done ? { verdict: t.inspection.verdict, remarks: t.inspection.remarks, byName: t.inspection.byName } : null, unload: t.unload?.at ? { shortKg: t.unload.shortKg, shortPct: t.unload.shortPct, within: t.unload.withinTolerance } : null, receivedBy: t.receive?.byName }));
  const out = { trips, corrections: [], disputes: [], phones: [], tips: 0 };
  if (office || req.user.role === 'AUDITOR') out.corrections = await Correction.find({ status: 'PENDING' }).sort({ askedAt: 1 }).limit(100).lean();
  if (office) {
    out.disputes = (await Trip.find({ 'dispute.status': 'OPEN' }).select('tripNo plate transporterName dispute unload weights tolerancePct recovery').sort({ 'dispute.at': 1 }).limit(100).lean());
  }
  if (['OWNER', 'ADMIN'].includes(req.user.role)) {
    out.phones = (await User.find({ 'deviceAsk.at': { $exists: true } }).select('name username role deviceAsk').lean()).filter((u) => u.deviceAsk?.key).map((u) => ({ _id: u._id, name: u.name, username: u.username, role: u.role, at: u.deviceAsk.at, label: u.deviceAsk.label }));
    out.tips = await Tip.countDocuments({ status: 'NEW' });
  }
  res.json(out);
}));

// ---- shortage money: recovery note, payment hold, and the transporter's right to contest ---------------
router.post('/trips/:id/recovery', need(...OFFICE), h(async (req, res) => {
  const status = ['RAISED', 'SETTLED', 'WAIVED'].includes(req.body?.status) ? req.body.status : null;
  if (!status) throw bad('Choose: raised, settled or waived.');
  const note = str(req.body?.note, 'Note', { min: status === 'WAIVED' ? 10 : 0, max: 500 });
  const t = await getTrip(req.params.id);
  if (t.status !== 'COMPLETED' || !t.recovery?.status) throw bad('This trip has no shortage to recover.', 409);
  const r = t.recovery.toObject ? t.recovery.toObject() : { ...t.recovery };
  if (!r.noteNo) { const ym = new Date().toISOString().slice(2, 7).replace('-', ''); r.noteNo = `DN-${ym}-${String(await nextSeq(`dn:${ym}`)).padStart(3, '0')}`; }
  if (req.body?.amount != null && req.body.amount !== '') r.amount = num(req.body.amount, 'Amount', { min: 0, max: 1e8 });
  t.recovery = { ...r, status, note, at: new Date(), byName: req.user.name };
  await t.save();
  audit(req, 'RECOVERY', 'Trip', t._id, `${t.tripNo}: recovery ${r.noteNo} ${status.toLowerCase()} for Rs ${r.amount}${note ? ` - ${note.slice(0, 100)}` : ''}`);
  res.json({ recovery: t.recovery });
}));

router.post('/trips/:id/hold', need(...OFFICE), h(async (req, res) => {
  const reason = str(req.body?.reason, 'Reason', { min: 10, max: 400 });
  const t = await getTrip(req.params.id);
  if (!onHold(t)) throw bad('This trip is not on hold.', 409);
  t.hold = { released: true, at: new Date(), byName: req.user.name, reason };
  await t.save();
  audit(req, 'HOLD_RELEASED', 'Trip', t._id, `${t.tripNo}: payment hold released - ${reason.slice(0, 120)}`);
  res.json({ hold: t.hold });
}));

router.post('/portal/dispute', need('TRANSPORTER'), h(async (req, res) => {
  const text = str(req.body?.text, 'Your case', { min: 20, max: 1500 });
  const t = await Trip.findOne({ tripNo: String(req.body?.tripNo || ''), transporterId: req.user.transporterId, status: 'COMPLETED' });
  if (!t) throw bad('Trip not found.', 404);
  if (t.unload?.withinTolerance !== false) throw bad('This trip has no shortage beyond the limit to contest.', 409);
  if (t.dispute?.at) throw bad('This shortage has already been contested.', 409);
  t.dispute = { at: new Date(), byName: req.user.name, text, status: 'OPEN' };
  await t.save();
  audit(req, 'DISPUTE', 'Trip', t._id, `${t.tripNo}: ${t.transporterName} contests the shortage - ${text.slice(0, 120)}`);
  res.json({ ok: true });
}));

// What both sides may see of a contested trip: weights, seal, inspection and photos. No stops, zones or alert reasons.
router.get('/portal/trip/:tripNo', need('TRANSPORTER', ...OFFICE), h(async (req, res) => {
  const q = { tripNo: String(req.params.tripNo) };
  if (req.user.role === 'TRANSPORTER') q.transporterId = req.user.transporterId;
  const t = await Trip.findOne(q).lean();
  if (!t) throw bad('Not found.', 404);
  res.json({ trip: {
    tripNo: t.tripNo, plate: t.plate, status: t.status, driverName: t.driverName, fromName: t.fromName, toName: t.toName, materialName: t.materialName, startedAt: t.startedAt, completedAt: t.completedAt, transporterName: t.transporterName,
    weights: t.weights, unload: t.unload ? { grossKg: t.unload.grossKg, tareKg: t.unload.tareKg, netKg: t.unload.netKg, shortKg: t.unload.shortKg, shortPct: t.unload.shortPct, withinTolerance: t.unload.withinTolerance, slipNo: t.unload.slipNo } : null,
    tolerancePct: t.tolerancePct, seal: t.sealNo ? { fitted: t.sealNo, seen: t.seal?.seen, ok: t.seal?.ok } : null, inspection: t.inspection?.done ? { verdict: t.inspection.verdict, remarks: t.inspection.remarks, byName: t.inspection.byName, at: t.inspection.at } : null,
    photos: (t.photos || []).filter((p) => !['DRIVER'].includes(p.slot)), flagged: !!t.flagged, recovery: t.recovery || null, dispute: t.dispute || null, hold: onHold(t), docs: t.docs || null, quality: t.quality || null,
  } });
}));

router.post('/trips/:id/dispute', need(...OFFICE), h(async (req, res) => {
  const accept = bool(req.body?.accept);
  const reply = str(req.body?.reply, 'Your reply', { min: 10, max: 1000 });
  const t = await getTrip(req.params.id);
  if (t.dispute?.status !== 'OPEN') throw bad('There is no open dispute on this trip.', 409);
  t.dispute = { ...(t.dispute.toObject ? t.dispute.toObject() : t.dispute), status: accept ? 'ACCEPTED' : 'REJECTED', reply, decidedBy: req.user.name, decidedAt: new Date() };
  if (accept && t.recovery?.status) t.recovery = { ...(t.recovery.toObject ? t.recovery.toObject() : t.recovery), status: 'WAIVED', note: `Dispute accepted: ${reply.slice(0, 200)}`, at: new Date(), byName: req.user.name };
  await t.save();
  audit(req, 'DISPUTE_DECIDED', 'Trip', t._id, `${t.tripNo}: dispute ${accept ? 'accepted, recovery waived' : 'rejected'} - ${reply.slice(0, 120)}`);
  res.json({ dispute: t.dispute });
}));

// ---- checkpoint scans: your own staff at fixed points on the way add a human witness -----------------------
router.post('/checkpoint', need('PATROL', 'SUPERVISOR', 'CONTROL', 'MANAGER', 'ADMIN'), h(async (req, res) => {
  const S = await getSettings();
  const b = req.body || {};
  const plate = cleanPlate(b.plate);
  if (!isValidPlate(plate)) throw bad('Scan the number plate of the truck.');
  const loc = readLoc(b.loc);
  if (!loc) throw bad('Turn on location on your phone. A checkpoint scan needs to know where you are standing.', 422, { code: 'LOCATION' });
  const found = await Trip.findOne({ plate, status: { $in: ['RUNNING', 'ARRIVED'] }, sim: { $ne: true } }).select('_id').lean();
  if (!found) {
    audit(req, 'CHECKPOINT_NO_TRIP', 'Vehicle', plate, `${formatPlate(plate)} seen by ${req.user.name} with no running trip (${loc.lat.toFixed(4)}, ${loc.lon.toFixed(4)})`);
    throw bad(`${formatPlate(plate)} has no running trip. If it is carrying your material, stop it and call the control room: it left without being recorded.`, 404, { code: 'NO_TRIP' });
  }
  const grossKg = num(b.grossKg, 'Weight on the check weighbridge', { min: 1000, max: 120000, optional: true });
  const out = { warnings: [] };
  const trip = await withTrip(found._id, async (t) => {
    const now = Date.now();
    const fresh = t.lastPos?.t && now - +t.lastPos.t <= 10 * 60000;
    const gap = fresh ? Math.round(distM(t.lastPos, loc)) : null;
    const s = { at: new Date(now), byName: req.user.name, lat: loc.lat, lon: loc.lon, place: str(b.place, 'Place', { max: 80 }), note: str(b.note, 'Note', { max: 400 }), photoId: isId(String(b.photoId || '')) ? b.photoId : undefined, sealOk: b.sealOk == null ? undefined : bool(b.sealOk), tarpaulinOk: b.tarpaulinOk == null ? undefined : bool(b.tarpaulinOk), grossKg, trackerDistM: gap ?? undefined };
    t.sightings = [...plain(t.sightings), s].slice(-50);
    const at = { lat: loc.lat, lon: loc.lon, at: now };
    if (gap != null && gap > 1500 + loc.acc) {
      out.warnings.push(`The tracker is reporting from ${fmtDist(gap)} away. It is not on this truck.`);
      await raise(t, { type: 'TRACKER_NOT_WITH_TRUCK', key: `cp${Math.floor(now / 600000)}`, severity: 'CRITICAL', title: `Truck seen by ${req.user.name}, but its tracker is ${fmtDist(gap)} away`, text: 'The tracker has been taken off this truck and is travelling separately.', ...at, call: true });
    }
    if (s.sealOk === false) { out.warnings.push('Broken seal reported.'); await raise(t, { type: 'SEAL_MISMATCH', key: 'road', severity: 'CRITICAL', title: `Seal seen broken or missing on the road by ${req.user.name}`, text: s.note, ...at }); }
    if (s.tarpaulinOk === false) { out.warnings.push('Open tarpaulin reported.'); await raise(t, { type: 'COVER_OPEN', key: 'road', severity: 'ALERT', title: `Tarpaulin seen open or re-tied on the road by ${req.user.name}`, text: s.note, ...at }); }
    if (grossKg != null) {
      const short = t.weights.grossKg - grossKg;
      const pct = +((short / t.weights.netKg) * 100).toFixed(2);
      const tol = t.tolerancePct ?? S.defaultTolerancePct;
      if (t.surprise?.zoneId) t.surprise.doneAt = new Date(now);
      out.midway = { shortKg: short, shortPct: pct, within: Math.abs(pct) <= tol };
      if (pct > tol) { out.warnings.push(`Short by ${kg(short)} already.`); await raise(t, { type: 'MIDWAY_SHORT', key: 'weigh', severity: 'CRITICAL', title: `Short by ${kg(short)} (${pct}%) at a check weighbridge on the way`, text: `Loaded gross ${kg(t.weights.grossKg)}, weighed ${kg(grossKg)} on the road.`, ...at, call: true }); }
    }
    return t;
  });
  audit(req, 'CHECKPOINT', 'Trip', trip._id, `${trip.tripNo}: ${formatPlate(plate)} seen by ${req.user.name}${grossKg != null ? `, weighed ${kg(grossKg)}` : ''}${out.warnings.length ? ` - ${out.warnings.join(' ')}` : ''}`);
  res.json({ tripNo: trip.tripNo, plate, toName: trip.toName, materialName: trip.materialName, driverName: trip.driverName, flagged: !!trip.flagged, ...out });
}));

router.get('/checkpoint/recent', need('PATROL', 'SUPERVISOR', 'CONTROL', 'MANAGER', 'ADMIN'), h(async (req, res) => {
  const trips = await Trip.find({ 'sightings.byName': req.user.name }).sort({ updatedAt: -1 }).limit(30).select('tripNo plate sightings').lean();
  const rows = trips.flatMap((t) => (t.sightings || []).filter((s) => s.byName === req.user.name).map((s) => ({ tripNo: t.tripNo, plate: t.plate, at: s.at, place: s.place, grossKg: s.grossKg })));
  res.json({ items: rows.sort((a, b) => +new Date(b.at) - +new Date(a.at)).slice(0, 20) });
}));

// ---- incident cases: a serious event kept as one file -----------------------------------------------------
const ROOM = need('CONTROL', 'MANAGER', 'ADMIN', 'AUDITOR');
const ACT = need('CONTROL', 'MANAGER', 'ADMIN');
router.get('/cases', ROOM, h(async (req, res) => {
  const q = req.query.status === 'open' ? { status: 'OPEN' } : {};
  res.json({ items: await Case.find(q).sort({ openedAt: -1 }).limit(300).lean() });
}));
router.post('/cases', ACT, h(async (req, res) => {
  const t = await getTrip(req.body?.tripId);
  if (t.caseId) throw bad('This trip already has a case.', 409, { caseId: String(t.caseId) });
  const alerts = await Alert.find({ tripId: t._id, severity: { $in: ['ALERT', 'CRITICAL'] } }).select('_id').lean();
  const ym = new Date().toISOString().slice(2, 7).replace('-', '');
  const c = await Case.create({ caseNo: `CASE-${ym}-${String(await nextSeq(`case:${ym}`)).padStart(3, '0')}`, tripId: t._id, tripNo: t.tripNo, plate: t.plate, title: str(req.body?.title, 'What happened', { min: 5, max: 160 }), openedBy: req.user._id, openedByName: req.user.name, openedAt: new Date(), alertIds: alerts.map((a) => a._id), notes: [] });
  t.caseId = c._id;
  await t.save();
  audit(req, 'CASE_OPENED', 'Case', c._id, `${c.caseNo} opened for ${t.tripNo} ${formatPlate(t.plate)}: ${c.title}`);
  res.json({ item: c });
}));
router.get('/cases/:id', ROOM, h(async (req, res) => {
  const c = isId(req.params.id) ? await Case.findById(req.params.id).lean() : null;
  if (!c) throw bad('Not found.', 404);
  const S = await getSettings();
  const trip = await Trip.findById(c.tripId);
  const [stops, alerts, mat] = await Promise.all([
    Stop.find({ tripId: c.tripId }).sort({ startAt: 1 }).lean(), Alert.find({ tripId: c.tripId }).sort({ at: 1 }).lean(),
    trip?.materialId ? Material.findById(trip.materialId).select('ratePerTonne').lean() : null,
  ]);
  res.json({ case: c, trip: trip ? view(trip, req.user, S) : null, stops, alerts, ratePerTonne: mat?.ratePerTonne || 0, companyName: S.companyName });
}));
router.post('/cases/:id/note', ACT, h(async (req, res) => {
  const c = isId(req.params.id) ? await Case.findById(req.params.id) : null;
  if (!c) throw bad('Not found.', 404);
  c.notes = [...plain(c.notes), { at: new Date(), by: req.user.name, text: str(req.body?.text, 'Note', { min: 3, max: 1500 }) }];
  await c.save();
  res.json({ item: c });
}));
router.post('/cases/:id/close', need(...OFFICE), h(async (req, res) => {
  const c = isId(req.params.id) ? await Case.findById(req.params.id) : null;
  if (!c) throw bad('Not found.', 404);
  const outcome = ['THEFT_PROVEN', 'THEFT_LIKELY', 'NO_THEFT', 'UNCLEAR'].includes(req.body?.outcome) ? req.body.outcome : null;
  if (!outcome) throw bad('Choose how the case ended.');
  const note = str(req.body?.note, 'Closing note', { min: 10, max: 1500 });
  Object.assign(c, { status: 'CLOSED', outcome, lossKg: num(req.body?.lossKg, 'Material lost (kg)', { min: 0, max: 200000, optional: true }), lossRs: num(req.body?.lossRs, 'Value lost', { min: 0, max: 1e9, optional: true }), firNo: str(req.body?.firNo, 'Police complaint number', { max: 60 }), closedAt: new Date(), closedByName: req.user.name });
  c.notes = [...plain(c.notes), { at: new Date(), by: req.user.name, text: `Closed: ${note}` }];
  await c.save();
  audit(req, 'CASE_CLOSED', 'Case', c._id, `${c.caseNo} closed as ${outcome}${c.lossKg ? `, ${kg(c.lossKg)} lost` : ''} - ${note.slice(0, 100)}`);
  res.json({ item: c });
}));

// ---- a time-limited link that shows one truck live, for the police or a customer -------------------------
router.post('/trips/:id/share', ACT, h(async (req, res) => {
  const t = await getTrip(req.params.id);
  if (!['RUNNING', 'ARRIVED'].includes(t.status)) throw bad('Only a truck that is on the way can be shared.', 409);
  const hours = num(req.body?.hours ?? 6, 'Hours', { min: 1, max: 72 });
  const s = await Share.create({ token: crypto.randomBytes(18).toString('base64url'), tripId: t._id, tripNo: t.tripNo, plate: t.plate, expiresAt: new Date(Date.now() + hours * 3600000), createdByName: req.user.name, note: str(req.body?.note, 'Who it is for', { min: 3, max: 120 }) });
  audit(req, 'LIVE_LINK', 'Trip', t._id, `${t.tripNo}: live link made for "${s.note}", valid ${hours} h`);
  res.json({ item: s });
}));
router.get('/trips/:id/shares', ROOM, h(async (req, res) => {
  res.json({ items: isId(req.params.id) ? await Share.find({ tripId: req.params.id }).sort({ createdAt: -1 }).limit(20).lean() : [] });
}));
router.post('/shares/:id/stop', ACT, h(async (req, res) => {
  const s = isId(req.params.id) ? await Share.findById(req.params.id) : null;
  if (!s) throw bad('Not found.', 404);
  s.stopped = true;
  await s.save();
  audit(req, 'LIVE_LINK_STOPPED', 'Trip', s.tripId, `${s.tripNo}: live link for "${s.note}" switched off`);
  res.json({ ok: true });
}));

// ---- everything about one trip that the trip sheet shows beside the trip itself -----------------------------
router.get('/trips/:id/extras', need('SUPERVISOR', 'CONTROL', 'MANAGER', 'ADMIN', 'AUDITOR'), h(async (req, res) => {
  const t = await getTrip(req.params.id);
  if (!siteAllowed(req.user, t.fromSiteId) && !siteAllowed(req.user, t.toSiteId)) throw bad('This trip does not belong to your site.', 403);
  const [corrections, c, shares, mat, dev2] = await Promise.all([
    Correction.find({ tripId: t._id }).sort({ askedAt: -1 }).lean(), t.caseId ? Case.findById(t.caseId).select('caseNo status title outcome').lean() : null,
    WIDE.includes(req.user.role) ? Share.find({ tripId: t._id, stopped: { $ne: true }, expiresAt: { $gt: new Date() } }).lean() : [],
    t.materialId ? Material.findById(t.materialId).select('ratePerTonne').lean() : null,
    t.deviceId2 ? Device.findById(t.deviceId2).select('code battery lastSeenAt').lean() : null,
  ]);
  res.json({ corrections, case: c, shares, ratePerTonne: mat?.ratePerTonne || 0, hold: onHold(t), device2: dev2 });
}));

// ---- anonymous tips (the form itself is public: see public.js) ---------------------------------------------
router.get('/tips', need('ADMIN'), h(async (req, res) => res.json({ items: await Tip.find().sort({ at: -1 }).limit(200).lean() })));
router.post('/tips/:id', need('ADMIN'), h(async (req, res) => {
  const t = isId(req.params.id) ? await Tip.findById(req.params.id) : null;
  if (!t) throw bad('Not found.', 404);
  if (['SEEN', 'CLOSED'].includes(req.body?.status)) t.status = req.body.status;
  if (req.body?.note != null) t.note = str(req.body.note, 'Note', { max: 500 });
  if (req.body?.tripNo) {
    const trip = await Trip.findOne({ tripNo: String(req.body.tripNo).trim().toUpperCase() }).select('tripNo').lean();
    if (!trip) throw bad('No trip with that number.');
    t.tripId = trip._id; t.tripNo = trip.tripNo;
  }
  await t.save();
  audit(req, 'TIP', 'Tip', t._id, `Anonymous tip marked ${t.status.toLowerCase()}${t.tripNo ? `, linked to ${t.tripNo}` : ''}`);
  res.json({ item: t });
}));

// ---- shift handover: what the next control-room shift must know ---------------------------------------------
router.get('/handover', ROOM, h(async (req, res) => {
  const [items, openAlerts, flagged] = await Promise.all([
    Handover.find().sort({ at: -1 }).limit(6).lean(),
    Alert.find({ status: { $in: ['OPEN', 'ACCEPTED'] }, severity: { $in: ['ALERT', 'CRITICAL'] }, sim: { $ne: true } }).select('plate title severity status').sort({ at: -1 }).limit(50).lean(),
    Trip.find({ status: { $in: ['RUNNING', 'ARRIVED'] }, flagged: true, sim: { $ne: true } }).select('plate tripNo toName').limit(50).lean(),
  ]);
  res.json({ items, now: { openAlerts, flagged } });
}));
router.post('/handover', ACT, h(async (req, res) => {
  const text = str(req.body?.text, 'Handover note', { min: 10, max: 2000 });
  const [openAlerts, flagged] = await Promise.all([
    Alert.countDocuments({ status: { $in: ['OPEN', 'ACCEPTED'] }, severity: { $in: ['ALERT', 'CRITICAL'] }, sim: { $ne: true } }),
    Trip.find({ status: { $in: ['RUNNING', 'ARRIVED'] }, flagged: true, sim: { $ne: true } }).select('plate').limit(50).lean(),
  ]);
  const item = await Handover.create({ at: new Date(), by: req.user._id, byName: req.user.name, text, openAlerts, flaggedTrips: flagged.length, watch: flagged.map((t) => t.plate), readBy: [] });
  audit(req, 'HANDOVER', 'Handover', item._id, `Shift handed over by ${req.user.name}: ${openAlerts} open alerts, ${flagged.length} flagged trucks on the road`);
  res.json({ item });
}));
router.post('/handover/:id/read', ACT, h(async (req, res) => {
  const x = isId(req.params.id) ? await Handover.findById(req.params.id) : null;
  if (!x) throw bad('Not found.', 404);
  if (!x.readBy.some((r) => r.name === req.user.name)) { x.readBy = [...plain(x.readBy), { name: req.user.name, at: new Date() }]; await x.save(); }
  res.json({ item: x });
}));

// ---- patrol phones report where they are while on duty, so the nearest one can be sent ---------------------
router.post('/patrol/ping', need('PATROL'), h(async (req, res) => {
  const loc = readLoc(req.body?.loc);
  if (!loc) throw bad('Location is needed.');
  await User.updateOne({ _id: req.user._id }, { $set: { lastPos: { lat: loc.lat, lon: loc.lon, at: new Date() } } });
  res.json({ ok: true });
}));

export default router;
