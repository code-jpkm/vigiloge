// The two things that work without signing in: the time-limited live link for one truck, and the
// anonymous tip form. Both give out as little as possible and are limited per address.
import express from 'express';
import { Share, Trip, Position, Tip } from '../models.js';
import { h, bad, clientIp } from '../auth.js';
import { newCaptcha, checkCaptcha, captchaOff } from '../captcha.js';
import { getSettings } from '../settings.js';
import { cleanPlate, isValidPlate } from '../../lib/plates.js';

const router = express.Router();
const seen = new Map();
/** At most `max` calls per address in `windowMs`. */
export function limited(req, name, max, windowMs) {
  const key = `${name}:${clientIp(req)}`;
  const now = Date.now();
  const x = seen.get(key);
  if (!x || now - x.at > windowMs) { seen.set(key, { at: now, n: 1 }); return false; }
  x.n++;
  if (seen.size > 20000) for (const [k, v] of seen) if (now - v.at > windowMs) seen.delete(k);
  return x.n > max;
}

router.get('/watch/:token', h(async (req, res) => {
  if (limited(req, 'watch', 240, 10 * 60000)) throw bad('Too many requests. Wait a few minutes.', 429);
  const token = String(req.params.token || '');
  const s = /^[A-Za-z0-9_-]{20,40}$/.test(token) ? await Share.findOne({ token, kind: { $nin: ['POD', 'PASS', 'SNAP', 'DRIVE'] } }) : null;
  if (!s || s.stopped) throw bad('This link does not work.', 404);
  if (+s.expiresAt < Date.now()) throw bad('This link has expired.', 410);
  const S = await getSettings();
  const t = await Trip.findById(s.tripId).select('tripNo plate status fromName toName to lastPos startedAt etaAt driverName deviceId').lean();
  if (!t) throw bad('This link does not work.', 404);
  const live = ['RUNNING', 'ARRIVED'].includes(t.status);
  // Only the last hour of the path, and only while the truck is on the way.
  const pos = live ? await Position.find({ tripId: t._id, deviceId: t.deviceId, t: { $gte: new Date(Date.now() - 3600000) } }).sort({ t: 1 }).select('lat lon t').limit(400).lean() : [];
  Share.updateOne({ _id: s._id }, { $inc: { hits: 1 } }).catch(() => {});
  res.json({
    companyName: S.companyName, tripNo: t.tripNo, plate: t.plate, status: t.status, fromName: t.fromName, toName: t.toName, to: t.to, driverName: t.driverName,
    lastPos: live ? t.lastPos : null, path: pos.map((p) => [p.lat, p.lon]), expiresAt: s.expiresAt, tileUrl: process.env.MAP_TILE_URL || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', now: Date.now(),
  });
}));

// Proof of delivery for the customer: what arrived, when, how much, and that it was checked. No path, no people's phones.
router.get('/pod/:token', h(async (req, res) => {
  if (limited(req, 'pod', 120, 10 * 60000)) throw bad('Too many requests. Wait a few minutes.', 429);
  const token = String(req.params.token || '');
  const s = /^[A-Za-z0-9_-]{20,40}$/.test(token) ? await Share.findOne({ token, kind: 'POD' }) : null;
  if (!s || s.stopped) throw bad('This link does not work.', 404);
  if (+s.expiresAt < Date.now()) throw bad('This link has expired.', 410);
  const S = await getSettings();
  const t = await Trip.findById(s.tripId).select('tripNo plate status fromName toName materialName weights.netKg weights.slipNo sealNo seal startedAt arrival receive.at receive.byName unload completedAt inspection.done inspection.verdict idCheck').lean();
  if (!t || t.status !== 'COMPLETED') throw bad('This link does not work.', 404);
  Share.updateOne({ _id: s._id }, { $inc: { hits: 1 } }).catch(() => {});
  res.json({
    companyName: S.companyName, tripNo: t.tripNo, plate: t.plate, fromName: t.fromName, toName: t.toName, materialName: t.materialName,
    sentKg: t.weights?.netKg, slipNo: t.weights?.slipNo, receivedKg: t.unload?.netKg, shortKg: t.unload?.shortKg, shortPct: t.unload?.shortPct, withinTolerance: t.unload?.withinTolerance,
    leftAt: t.startedAt, arrivedAt: t.arrival?.at || t.receive?.at, completedAt: t.completedAt, receivedBy: t.receive?.byName,
    sealChecked: t.sealNo ? !!t.seal?.ok : null, inspected: !!t.inspection?.done, markChecked: t.idCheck?.markOk == null ? null : !!(t.idCheck.markOk && t.idCheck.markIntact),
    expiresAt: s.expiresAt, now: Date.now(),
  });
}));

router.get('/captcha', (req, res) => res.json(captchaOff() ? { off: true } : newCaptcha()));

router.post('/tip', h(async (req, res) => {
  if (limited(req, 'tip', 5, 60 * 60000)) throw bad('Too many reports from this connection. Try again in an hour.', 429);
  const b = req.body || {};
  if (!checkCaptcha(b.captcha, b.captchaToken)) throw bad('The numbers in the picture did not match. Try the new picture.', 400, { captcha: true });
  const text = String(b.text || '').trim();
  if (text.length < 20) throw bad('Write what you saw, in at least a few words (20 characters).');
  if (text.length > 3000) throw bad('That is too long. Keep it under 3000 characters.');
  const plate = cleanPlate(b.plate);
  const tip = { at: new Date(), text, plate: isValidPlate(plate) ? plate : String(b.plate || '').slice(0, 20), place: String(b.place || '').trim().slice(0, 120), contact: String(b.contact || '').trim().slice(0, 80) };
  // If the truck named has a trip around now, link it, so the report lands beside the evidence.
  if (isValidPlate(plate)) {
    const t = await Trip.findOne({ plate, createdAt: { $gte: new Date(Date.now() - 3 * 86400000) } }).sort({ createdAt: -1 }).select('tripNo').lean();
    if (t) { tip.tripId = t._id; tip.tripNo = t.tripNo; }
  }
  await Tip.create(tip);
  // Nothing about the sender is stored: no address, no device, no session.
  res.json({ ok: true });
}));

export default router;
