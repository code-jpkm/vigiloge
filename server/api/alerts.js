// Control room: the live picture and the alert inbox.
import express from 'express';
import { Trip, Alert, Stop, Device, Site, Zone, Route, User, SEVERITY, isId } from '../models.js';
import { h, bad, need } from '../auth.js';
import { audit } from '../audit.js';
import { str } from './util.js';
import { startCall } from '../voice.js';
import { withTrip } from '../engine/rules.js';
import { judgeClaim, REASONS } from '../claims.js';
import { distM } from '../../lib/geo.js';

const router = express.Router();
const ROOM = need('CONTROL', 'ADMIN', 'MANAGER', 'AUDITOR');
const ACT = need('CONTROL', 'ADMIN', 'MANAGER');

// Sites, zones and routes for drawing the map.
router.get('/places', ROOM, h(async (req, res) => {
  const [sites, zones, routes] = await Promise.all([
    Site.find({ active: true }).lean(), Zone.find({ active: true }).lean(), Route.find({ active: true }).lean(),
  ]);
  res.json({ sites, zones, routes });
}));

// The small "on the road now" card in the sidebar: counts only, cheap enough to ask every half minute.
router.get('/live/summary', ROOM, h(async (req, res) => {
  const trips = await Trip.find({ status: { $in: ['LOADING', 'RUNNING', 'ARRIVED', 'RECEIVED'] }, sim: { $ne: true } }).select('status flagged weights.netKg').lean();
  const road = trips.filter((t) => t.status === 'RUNNING');
  res.json({
    onRoad: road.length, loading: trips.filter((t) => t.status === 'LOADING').length, atGate: trips.filter((t) => ['ARRIVED', 'RECEIVED'].includes(t.status)).length,
    flagged: trips.filter((t) => t.flagged && t.status !== 'LOADING').length, tonnes: +(road.reduce((s, t) => s + (t.weights?.netKg || 0), 0) / 1000).toFixed(1),
  });
}));

// One call the control room screen repeats every few seconds.
router.get('/live', ROOM, h(async (req, res) => {
  const practice = req.query.practice === '1';
  const q = { status: { $in: ['LOADING', 'RUNNING', 'ARRIVED', 'RECEIVED'] } };
  if (!practice) q.sim = { $ne: true };
  const trips = await Trip.find(q).select('allowances tripNo status sim sample plate driverName driverPhone transporterName materialName fromName toName from to fromSiteId toSiteId flagged flagLevel flags counts lastPos progressPct startedAt etaAt eta liveRisk deviceId deviceCode deviceCode2 risk.level engine.anchor engine.lastRt weights.netKg').sort({ startedAt: -1 }).limit(500).lean();
  const devs = await Device.find({ _id: { $in: trips.map((t) => t.deviceId) } }).select('battery lastSeenAt').lean();
  const dv = new Map(devs.map((d) => [String(d._id), d]));
  const openStops = await Stop.find({ tripId: { $in: trips.map((t) => t._id) }, open: true }).select('tripId startAt verdict zoneName minutes reason').lean();
  const st = new Map(openStops.map((s) => [String(s.tripId), s]));
  const aq = { status: { $in: ['OPEN', 'ACCEPTED'] }, severity: { $in: ['WATCH', 'ALERT', 'CRITICAL'] } };
  if (!practice) aq.sim = { $ne: true };
  const alerts = await Alert.find(aq).sort({ at: -1 }).limit(200).lean();
  alerts.sort((a, b) => SEVERITY[b.severity] - SEVERITY[a.severity] || +b.at - +a.at);
  // Patrol phones that reported where they are in the last 15 minutes.
  const patrols = (await User.find({ role: 'PATROL', active: true, 'lastPos.at': { $gte: new Date(Date.now() - 15 * 60000) } }).select('name phone lastPos').lean()).map((u) => ({ _id: u._id, name: u.name, phone: u.phone, ...u.lastPos }));
  res.json({
    now: Date.now(), patrols,
    trips: trips.map((t) => {
      const d = dv.get(String(t.deviceId));
      const { engine, ...rest } = t;
      return { ...rest, standingSince: engine?.anchor?.t || null, stop: st.get(String(t._id)) || null, battery: d?.battery ?? null, lastSeenAt: t.sim ? (engine?.lastRt ? new Date(engine.lastRt) : null) : d?.lastSeenAt || null };
    }),
    alerts,
  });
}));

router.get('/alerts', ROOM, h(async (req, res) => {
  const q = {};
  if (req.query.status === 'open') q.status = { $in: ['OPEN', 'ACCEPTED'] };
  if (req.query.status === 'closed') q.status = 'CLOSED';
  if (req.query.practice !== '1') q.sim = { $ne: true };
  if (req.query.min === 'ALERT') q.severity = { $in: ['ALERT', 'CRITICAL'] };
  res.json({ items: await Alert.find(q).sort({ at: -1 }).limit(Math.min(500, Number(req.query.limit) || 200)).lean() });
}));

router.post('/alerts/:id/accept', ACT, h(async (req, res) => {
  const a = await Alert.findById(req.params.id);
  if (!a) throw bad('Not found.', 404);
  if (a.status === 'OPEN') {
    a.status = 'ACCEPTED';
    a.acceptedBy = req.user.name;
    a.acceptedAt = new Date();
    await a.save();
    audit(req, 'ALERT_ACCEPTED', 'Alert', a._id, `${a.tripNo} ${a.plate}: ${a.title}`);
  }
  res.json({ item: a });
}));

router.post('/alerts/:id/close', ACT, h(async (req, res) => {
  const a = await Alert.findById(req.params.id);
  if (!a) throw bad('Not found.', 404);
  const outcome = ['FALSE_ALARM', 'EXPLAINED', 'SUSPICIOUS', 'THEFT'].includes(req.body?.outcome) ? req.body.outcome : null;
  if (!outcome) throw bad('Choose what it turned out to be.');
  const note = str(req.body?.note, 'Note', { min: 5, max: 1000 });
  Object.assign(a, { status: 'CLOSED', closedBy: req.user.name, closedAt: new Date(), outcome, closeNote: note });
  if (!a.acceptedAt) { a.acceptedBy = req.user.name; a.acceptedAt = new Date(); }
  await a.save();
  // Closing an alert does not lift the flag: a flagged truck is still inspected at unloading.
  audit(req, 'ALERT_CLOSED', 'Alert', a._id, `${a.tripNo} ${a.plate}: ${a.title} -> ${outcome}: ${note.slice(0, 120)}`);
  res.json({ item: a });
}));

router.post('/alerts/:id/call', ACT, h(async (req, res) => {
  const a = await Alert.findById(req.params.id);
  if (!a?.tripId) throw bad('Not found.', 404);
  if (['QUEUED', 'RINGING', 'IN_PROGRESS'].includes(a.call?.status)) throw bad('A call is already in progress.', 409);
  const trip = await Trip.findById(a.tripId);
  const call = await startCall(a, trip);
  audit(req, 'CALL_STARTED', 'Alert', a._id, `${a.tripNo}: call to driver (${call.provider}, ${call.status})`);
  res.json({ item: a });
}));

// What the driver said, written down by the control room after a phone call.
router.post('/alerts/:id/call-log', ACT, h(async (req, res) => {
  const a = await Alert.findById(req.params.id);
  if (!a) throw bad('Not found.', 404);
  const note = str(req.body?.note, 'What the driver said', { min: 3, max: 2000 });
  const answered = req.body?.answered !== false;
  a.call = { ...(a.call?.toObject?.() || {}), provider: a.call?.provider || 'none', status: answered ? 'COMPLETED' : 'NO_ANSWER', answered, endedAt: new Date(), summary: `${req.user.name}: ${note}`, ladderAt: a.call?.ladderAt || new Date() };
  await a.save();
  // Sort his reason (or take the one the operator picked) and compare it with what the map shows.
  if (answered) await judgeClaim(a._id, { reason: REASONS.includes(req.body?.reason) ? req.body.reason : undefined, text: note });
  audit(req, 'CALL_LOGGED', 'Alert', a._id, `${a.tripNo}: ${answered ? 'driver said' : 'driver did not answer'} - ${note.slice(0, 120)}`);
  if (!answered && a.tripId) {
    await withTrip(a.tripId, (t) => { t.checks = [...(t.checks || []).map((c) => (c.toObject ? c.toObject() : c)), { level: 'WARN', text: 'Driver did not answer the control room call.' }]; });
  }
  res.json({ item: await Alert.findById(a._id) });
}));

// Send a patrol to look at a flagged truck on the road.
router.get('/patrol/users', ACT, h(async (req, res) => {
  const users = await User.find({ role: 'PATROL', active: true }).select('name phone lastPos').sort({ name: 1 }).lean();
  // With an alert given, the nearest patrol whose phone has reported recently comes first.
  const a = isId(String(req.query.alertId || '')) ? await Alert.findById(req.query.alertId).select('lat lon tripId').lean() : null;
  const trip = a?.tripId ? await Trip.findById(a.tripId).select('lastPos').lean() : null;
  const at = trip?.lastPos?.lat != null ? trip.lastPos : a?.lat != null ? a : null;
  const items = users.map((u) => {
    const fresh = u.lastPos?.at && Date.now() - +u.lastPos.at <= 20 * 60000;
    return { _id: u._id, name: u.name, phone: u.phone, seenAt: u.lastPos?.at || null, distM: at && fresh ? Math.round(distM(u.lastPos, at)) : null };
  }).sort((x, y) => (x.distM ?? 1e12) - (y.distM ?? 1e12));
  res.json({ items });
}));

router.post('/alerts/:id/patrol', ACT, h(async (req, res) => {
  const a = await Alert.findById(req.params.id);
  if (!a) throw bad('Not found.', 404);
  const u = isId(String(req.body?.userId || '')) ? await User.findOne({ _id: req.body.userId, role: 'PATROL', active: true }).lean() : null;
  if (!u) throw bad('Choose a patrol person.');
  a.patrol = { userId: u._id, name: u.name, by: req.user.name, assignedAt: new Date(), status: 'SENT' };
  if (a.status === 'OPEN') { a.status = 'ACCEPTED'; a.acceptedBy = req.user.name; a.acceptedAt = new Date(); }
  await a.save();
  audit(req, 'PATROL_SENT', 'Alert', a._id, `${a.tripNo} ${a.plate}: patrol ${u.name} sent`);
  res.json({ item: a });
}));

export default router;
