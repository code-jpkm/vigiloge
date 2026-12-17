// Engine cut-off from the control room: ask (one person, with a reason), agree (a different senior person),
// and give the engine back. The rules that keep it safe live in engine/engineCut.js.
import express from 'express';
import { Trip, EngineCommand, isId } from '../models.js';
import { h, bad, need } from '../auth.js';
import { audit } from '../audit.js';
import { str } from './util.js';
import { engineState, askCut, agree, refuse, giveBack, ENGINE_WORDS } from '../engine/engineCut.js';

const router = express.Router();
const ASK = ['OWNER', 'ADMIN', 'MANAGER', 'CONTROL'];
const AGREE = ['OWNER', 'ADMIN', 'MANAGER'];
const tripOf = async (id) => { if (!isId(id)) throw bad('Not found.', 404); const t = await Trip.findById(id).lean(); if (!t) throw bad('Not found.', 404); return t; };

router.get('/trips/:id/engine', need(...ASK, 'AUDITOR'), h(async (req, res) => {
  const t = await tripOf(req.params.id);
  res.json({ ...(await engineState(t)), canAsk: ASK.includes(req.user.role), canAgree: AGREE.includes(req.user.role), me: String(req.user._id) });
}));

router.post('/trips/:id/engine/cut', need(...ASK), h(async (req, res) => {
  const t = await tripOf(req.params.id);
  const reason = str(req.body?.reason, 'Why the engine must be cut', { min: 10, max: 300 });
  const r = await askCut(t, req.user, reason);
  if (r.error) throw bad(r.error, 422);
  audit(req, 'ENGINE_CUT_ASKED', 'Trip', t._id, `${t.plate} ${t.tripNo}: engine cut-off asked for - ${reason}`);
  res.json({ command: r.command });
}));

router.post('/engine/:cid/agree', need(...AGREE), h(async (req, res) => {
  const c = isId(req.params.cid) ? await EngineCommand.findById(req.params.cid) : null;
  if (!c) throw bad('Not found.', 404);
  const r = await agree(c, req.user);
  if (r.error) throw bad(r.error, 422);
  audit(req, 'ENGINE_CUT_AGREED', 'Trip', c.tripId, `${c.plate} ${c.tripNo}: engine cut-off agreed (asked by ${c.requestedByName}). ${ENGINE_WORDS[r.command.status]}`);
  res.json({ command: r.command });
}));

router.post('/engine/:cid/refuse', need(...ASK), h(async (req, res) => {
  const c = isId(req.params.cid) ? await EngineCommand.findById(req.params.cid) : null;
  if (!c) throw bad('Not found.', 404);
  if (String(c.requestedBy) !== String(req.user._id) && !AGREE.includes(req.user.role)) throw bad('Only a manager can turn this down.', 403);
  const note = str(req.body?.note, 'Why not', { min: 3, max: 300 });
  const r = await refuse(c, req.user, note);
  if (r.error) throw bad(r.error, 422);
  audit(req, 'ENGINE_CUT_REFUSED', 'Trip', c.tripId, `${c.plate} ${c.tripNo}: engine cut-off ${r.command.status === 'CANCELLED' ? 'cancelled' : 'turned down'} - ${note}`);
  res.json({ command: r.command });
}));

router.post('/trips/:id/engine/restore', need(...ASK), h(async (req, res) => {
  const t = await tripOf(req.params.id);
  const reason = str(req.body?.reason, 'Why the engine is given back', { min: 3, max: 300 });
  const r = await giveBack(t, req.user, reason);
  audit(req, 'ENGINE_RESTORE', 'Trip', t._id, `${t.plate} ${t.tripNo}: engine given back - ${reason}${r.error ? ` (not sent: ${r.error})` : ''}`);
  if (r.error) throw bad(r.error, 422);
  res.json({ command: r.command });
}));

// What is waiting for a second person, for the control room.
router.get('/engine/waiting', need(...ASK), h(async (req, res) => {
  const items = await EngineCommand.find({ status: { $in: ['WAITING_APPROVAL', 'WAITING_STOP'] } }).sort({ requestedAt: -1 }).limit(20).lean();
  res.json({ items: items.map((c) => ({ ...c, words: ENGINE_WORDS[c.status], mine: String(c.requestedBy) === String(req.user._id) })), canAgree: AGREE.includes(req.user.role) });
}));

export default router;
