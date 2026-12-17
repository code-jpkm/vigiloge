// Hidden patterns as cards in plain words, and the one-tap actions on them: put a card aside (it comes back
// if it is still true after the chosen time), bring it back, and put a truck or a driver on the watch list.
import express from 'express';
import { PatternAck, Vehicle, Driver } from '../models.js';
import { h, bad, need } from '../auth.js';
import { audit } from '../audit.js';
import { num, str, oneOf } from './util.js';
import { cleanPlate, isValidPlate, formatPlate } from '../../lib/plates.js';
import { cachedPatterns, forgetPatterns } from '../patterns.js';

const router = express.Router();
const SEE = need('OWNER', 'ADMIN', 'MANAGER', 'CONTROL', 'AUDITOR');
const DECIDE = need('OWNER', 'ADMIN', 'MANAGER', 'AUDITOR');
const readKey = (b) => str(b?.key, 'Which finding', { min: 3, max: 300 });

router.get('/insight/patterns', SEE, h(async (req, res) => {
  const days = num(req.query.days ?? 90, 'Days', { min: 14, max: 365 });
  const data = await cachedPatterns(days, req.query.fresh === '1');
  res.json({ ...data, canDecide: ['OWNER', 'ADMIN', 'MANAGER', 'AUDITOR'].includes(req.user.role), canBlacklist: ['OWNER', 'ADMIN', 'MANAGER'].includes(req.user.role) });
}));

router.post('/insight/patterns/dismiss', DECIDE, h(async (req, res) => {
  const key = readKey(req.body);
  const note = str(req.body?.note, 'Why it is not a problem', { min: 3, max: 300 });
  const days = num(req.body?.days ?? 60, 'For how many days', { min: 7, max: 365 });
  const until = new Date(Date.now() + days * 86400000);
  await PatternAck.updateOne({ key }, { $set: { key, note, byName: req.user.name, at: new Date(), until } }, { upsert: true });
  forgetPatterns();
  audit(req, 'PATTERN_DISMISS', 'Pattern', null, `Put aside for ${days} days: ${key} - ${note}`);
  res.json({ ok: true, until });
}));

router.post('/insight/patterns/restore', DECIDE, h(async (req, res) => {
  const key = readKey(req.body);
  await PatternAck.deleteOne({ key });
  forgetPatterns();
  audit(req, 'PATTERN_RESTORE', 'Pattern', null, `Brought back: ${key}`);
  res.json({ ok: true });
}));

router.post('/insight/patterns/watch', need('OWNER', 'ADMIN', 'MANAGER'), h(async (req, res) => {
  const kind = oneOf(req.body?.kind, ['vehicle', 'driver'], 'What to watch');
  const reason = str(req.body?.reason, 'Reason for watching', { min: 5, max: 200 });
  if (kind === 'vehicle') {
    const plate = cleanPlate(req.body?.key || '');
    if (!isValidPlate(plate)) throw bad('That vehicle number does not look right.');
    const r = await Vehicle.updateOne({ plate }, { $set: { watch: true, watchReason: reason } });
    if (!r.matchedCount) throw bad('That truck has no record yet.', 404);
    audit(req, 'WATCH', 'Vehicle', null, `${formatPlate(plate)} put on the watch list from Hidden patterns: ${reason}`);
  } else {
    const phone = String(req.body?.key || '').replace(/\D/g, '').slice(-10);
    if (phone.length !== 10) throw bad('That mobile number does not look right.');
    const r = await Driver.updateOne({ phone }, { $set: { watch: true, watchReason: reason } });
    if (!r.matchedCount) throw bad('That driver has no record yet.', 404);
    audit(req, 'WATCH', 'Driver', null, `Driver ${phone} put on the watch list from Hidden patterns: ${reason}`);
  }
  forgetPatterns();
  res.json({ ok: true });
}));

export default router;
