// Stops the control room allows: the driver calls (breakdown, food, police, a jam the map does not know),
// the control room allows the stop for so many minutes at the truck's spot, and the rules treat it as
// approved. The open stop alert is closed as explained. Standing on after the time is up is flagged.
import express from 'express';
import { Trip, Alert, Stop } from '../models.js';
import { h, bad, need } from '../auth.js';
import { audit } from '../audit.js';
import { str, num, needId } from './util.js';

const router = express.Router();
const ROOM = need('ADMIN', 'MANAGER', 'CONTROL', 'SUPERVISOR');
const REASONS = { BREAKDOWN: 'Breakdown', FOOD: 'Food or rest', FUEL: 'Fuel', POLICE: 'Police or check-post', JAM: 'Traffic jam', TOILET: 'Toilet', OTHER: 'Other' };

router.post('/trips/:id/allow-stop', ROOM, h(async (req, res) => {
  const b = req.body || {};
  const trip = await Trip.findById(needId(req.params.id)).select('tripNo plate status lastPos allowances engine').lean();
  if (!trip) throw bad('Trip not found.', 404);
  if (!['RUNNING', 'ARRIVED'].includes(trip.status)) throw bad('Only a truck on the road can be allowed a stop.');
  const minutes = num(b.minutes, 'Minutes', { min: 5, max: 360 });
  const why = REASONS[b.reason] || 'Other';
  const note = str(b.note, 'Note', { max: 200 });
  const reason = note ? `${why}: ${note}` : why;
  // Where: where the truck stands now (or the spot the control room picked on the map).
  const at = b.lat != null && b.lon != null ? { lat: num(b.lat, 'Position', { min: -90, max: 90 }), lon: num(b.lon, 'Position', { min: -180, max: 180 }) } : trip.lastPos?.lat != null ? { lat: trip.lastPos.lat, lon: trip.lastPos.lon } : null;
  if (!at) throw bad('The truck has not sent a position yet.');
  const now = new Date();
  const allowance = { at: now, until: new Date(+now + minutes * 60000), lat: at.lat, lon: at.lon, radiusM: num(b.radiusM ?? 400, 'Radius', { min: 100, max: 3000 }), minutes, reason, byName: req.user.name };
  await Trip.updateOne({ _id: trip._id }, { $push: { allowances: { $each: [allowance], $slice: -20 } } });
  // The stop alert already open for this truck is explained by the allowance.
  const open = await Alert.find({ tripId: trip._id, status: { $ne: 'CLOSED' }, type: { $in: ['STOP', 'UNEXPLAINED_STOP', 'OVERSTAY'] } }).select('_id stopId').lean();
  for (const a of open) {
    await Alert.updateOne({ _id: a._id }, { $set: { status: 'CLOSED', closedBy: req.user.name, closedAt: now, outcome: 'EXPLAINED', closeNote: `Stop allowed for ${minutes} min: ${reason}` } });
    if (a.stopId) await Stop.updateOne({ _id: a.stopId }, { $set: { verdict: 'ALLOWED', reason: `Allowed by ${req.user.name}: ${reason}` } });
  }
  audit(req, 'STOP_ALLOWED', 'Trip', trip._id, `${trip.tripNo} ${trip.plate}: stop allowed for ${minutes} min (${reason})`);
  res.json({ ok: true, allowance, closedAlerts: open.length });
}));

router.post('/trips/:id/allow-stop/end', ROOM, h(async (req, res) => {
  const trip = await Trip.findById(needId(req.params.id)).select('tripNo plate allowances').lean();
  if (!trip) throw bad('Trip not found.', 404);
  const now = new Date();
  const list = (trip.allowances || []).map((x) => (+new Date(x.until) > +now ? { ...x, until: now } : x));
  await Trip.updateOne({ _id: trip._id }, { $set: { allowances: list } });
  audit(req, 'STOP_ALLOWANCE_ENDED', 'Trip', trip._id, `${trip.tripNo} ${trip.plate}: allowed stop ended early`);
  res.json({ ok: true });
}));

export default router;
