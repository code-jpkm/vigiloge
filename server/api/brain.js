// The AI brain's screens: live risk of every truck with its arrival time, the decisions log, the system check,
// and the owner's inspection of finished trips.
import express from 'express';
import { Trip, BrainLog, Alert } from '../models.js';
import { h, bad, need } from '../auth.js';
import { health, ownerView, metricsOf, reviewOf, learn } from '../brain.js';
import { needId, num } from './util.js';
import { aiReady, askData } from '../ai.js';

const router = express.Router();
const WIDE = need('OWNER', 'ADMIN', 'MANAGER', 'CONTROL', 'AUDITOR');

router.get('/brain/live', WIDE, h(async (req, res) => {
  const trips = await Trip.find({ status: { $in: ['LOADING', 'RUNNING', 'ARRIVED', 'RECEIVED'] }, sim: { $ne: true } })
    .select('tripNo plate status driverName transporterName fromName toName liveRisk eta brain lastPos flagged startedAt').lean();
  trips.sort((a, b) => (b.liveRisk?.score || 0) - (a.liveRisk?.score || 0));
  res.json({ items: trips, health });
}));

router.get('/brain/log', WIDE, h(async (req, res) => {
  const q = {};
  if (req.query.trip) q.tripId = needId(req.query.trip, 'Trip');
  if (req.query.kind) q.kind = String(req.query.kind).toUpperCase();
  res.json({ items: await BrainLog.find(q).sort({ at: -1 }).limit(Math.min(500, Number(req.query.limit) || 150)).lean() });
}));

router.get('/brain/health', WIDE, h(async (req, res) => res.json(health)));

router.get('/brain/owner', need('OWNER', 'ADMIN', 'MANAGER', 'AUDITOR'), h(async (req, res) => {
  const days = num(req.query.days ?? 1, 'Days', { min: 1, max: 90 });
  const out = await ownerView(days);
  if (req.query.narrate === '1' && aiReady() && out.needYou.length) {
    out.narrative = await askData('Write the owner a short morning briefing (5 to 8 sentences) about these trips: what needs his attention first, patterns across transporters, and the money at risk. Plain words.', out).catch(() => null);
  }
  res.json(out);
}));

router.post('/brain/review/:id', WIDE, h(async (req, res) => {
  const t = await Trip.findById(needId(req.params.id, 'Trip')).lean();
  if (!t) throw bad('Not found.', 404);
  if (t.status !== 'COMPLETED') throw bad('Only a finished trip can be inspected.', 409);
  const m = await metricsOf(t);
  const rv = reviewOf(t, m, await learn(), await Alert.find({ tripId: t._id }).select('severity outcome').lean());
  await Trip.updateOne({ _id: t._id }, { $set: { metrics: m, review: rv } });
  res.json({ metrics: m, review: rv });
}));

export default router;
