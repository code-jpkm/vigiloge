// Things the screens need that are about the person or the view, not the trip itself:
// saved layouts, phone alerts, and the day's movements for the bird's-eye replay.
import express from 'express';
import { User, Trip, Position, Alert, Site, Zone, Route, Device } from '../models.js';
import { channelStatus } from '../notify.js';
import { h, bad, need } from '../auth.js';
import { getSettings } from '../settings.js';
import { pushKeys, pushTo } from '../push.js';

const router = express.Router();
const WIDE = need('OWNER', 'ADMIN', 'MANAGER', 'CONTROL', 'AUDITOR');

// ---- saved layout and choices: { home: { order, hidden }, ... } ---------------------------------------------
router.get('/me/prefs', need(), h(async (req, res) => {
  const u = await User.findById(req.user._id).select('prefs').lean();
  res.json({ prefs: u?.prefs || {} });
}));
router.put('/me/prefs', need(), h(async (req, res) => {
  const b = req.body || {};
  const key = String(b.key || '');
  if (!/^[a-z][a-zA-Z0-9]{1,30}$/.test(key)) throw bad('Unknown setting.');
  const text = JSON.stringify(b.value ?? null);
  if (text.length > 20000) throw bad('That is too much to save.');
  await User.updateOne({ _id: req.user._id }, { $set: { [`prefs.${key}`]: JSON.parse(text) } });
  res.json({ ok: true });
}));

// ---- phone and computer alerts --------------------------------------------------------------------------------
router.get('/push/key', need(), h(async (req, res) => res.json({ key: (await pushKeys()).publicKey })));
router.post('/push/subscribe', need(), h(async (req, res) => {
  const s = req.body?.subscription || req.body || {};
  const endpoint = String(s.endpoint || '');
  if (!/^https:\/\/[^\s]{10,800}$/.test(endpoint) || !s.keys?.p256dh || !s.keys?.auth) throw bad('This browser did not give a usable alert address.');
  const u = await User.findById(req.user._id).select('push');
  const list = (u.push || []).map((x) => (x.toObject ? x.toObject() : x)).filter((x) => x.endpoint !== endpoint);
  list.push({ endpoint, keys: { p256dh: String(s.keys.p256dh).slice(0, 200), auth: String(s.keys.auth).slice(0, 100) }, at: new Date(), ua: String(req.headers['user-agent'] || '').slice(0, 160) });
  u.push = list.slice(-10);
  await u.save();
  res.json({ ok: true, devices: u.push.length });
}));
router.post('/push/unsubscribe', need(), h(async (req, res) => {
  await User.updateOne({ _id: req.user._id }, { $pull: { push: { endpoint: String(req.body?.endpoint || '') } } });
  res.json({ ok: true });
}));
// The Vigilode Android app: its push address (an Expo push token) for this person, kept for up to five phones.
router.post('/push/app', need(), h(async (req, res) => {
  const token = String(req.body?.token || '');
  if (!/^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]{10,80}\]$/.test(token)) throw bad('This phone did not give a usable alert address.');
  const u = await User.findById(req.user._id).select('appTokens');
  const list = (u.appTokens || []).map((x) => (x.toObject ? x.toObject() : x)).filter((x) => x.token !== token);
  list.push({ token, at: new Date(), device: String(req.body?.device || '').slice(0, 80) });
  u.appTokens = list.slice(-5);
  await u.save();
  // One phone, one person: if someone else signed in on this phone before, they stop getting its alerts.
  await User.updateMany({ _id: { $ne: req.user._id }, 'appTokens.token': token }, { $pull: { appTokens: { token } } });
  res.json({ ok: true, phones: u.appTokens.length });
}));
router.post('/push/app/remove', need(), h(async (req, res) => {
  await User.updateOne({ _id: req.user._id }, { $pull: { appTokens: { token: String(req.body?.token || '') } } });
  res.json({ ok: true });
}));
router.post('/push/test', need(), h(async (req, res) => {
  const u = await User.findById(req.user._id).select('push appTokens').lean();
  if (!u.push?.length && !u.appTokens?.length) throw bad('Alerts are not switched on for this phone or computer yet.');
  const sent = await pushTo([u], { title: 'Vigilode', body: 'Alerts are working on this device.', tag: 'test', url: '/home' });
  res.json({ sent });
}));

// ---- bird's-eye replay: every truck's path on one day ---------------------------------------------------------
router.get('/birdseye/replay', WIDE, h(async (req, res) => {
  const S = await getSettings();
  const tz = S.tzOffsetMin * 60000;
  const day = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.day || '')) ? String(req.query.day) : new Date(Date.now() + tz).toISOString().slice(0, 10);
  const from = Date.parse(`${day}T00:00:00Z`) - tz;
  const to = from + 86400000;
  const trips = await Trip.find({
    startedAt: { $lt: new Date(to) },
    $or: [{ completedAt: { $gte: new Date(from) } }, { status: { $in: ['RUNNING', 'ARRIVED', 'RECEIVED'] } }, { 'cancelled.at': { $gte: new Date(from) } }],
  }).select('tripNo plate flagged flagLevel fromName toName status sim deviceId').limit(400).lean();
  const byId = new Map(trips.map((t) => [String(t._id), t]));
  const pos = trips.length ? await Position.find({ tripId: { $in: trips.map((t) => t._id) }, t: { $gte: new Date(from), $lt: new Date(to) } }).select('tripId deviceId lat lon t speed').sort({ t: 1 }).limit(250000).lean() : [];
  const paths = new Map();
  for (const p of pos) {
    const trip = byId.get(String(p.tripId));
    if (!trip || p.lat == null || (trip.deviceId && String(p.deviceId) !== String(trip.deviceId))) continue;
    const list = paths.get(String(p.tripId)) || [];
    const t = +new Date(p.t);
    // One point every 30 seconds is plenty for a picture of the day.
    if (!list.length || t - list[list.length - 1][0] >= 30000) list.push([t, +p.lat.toFixed(5), +p.lon.toFixed(5), Math.round(p.speed || 0)]);
    paths.set(String(p.tripId), list);
  }
  const alerts = await Alert.find({ at: { $gte: new Date(from), $lt: new Date(to) }, severity: { $in: ['ALERT', 'CRITICAL'] }, lat: { $ne: null } }).select('at lat lon title severity plate tripId').limit(3000).lean();
  res.json({
    day, from, to,
    trips: [...paths.entries()].filter(([, l]) => l.length >= 2).map(([id, pts]) => { const t = byId.get(id); return { id, tripNo: t.tripNo, plate: t.plate, flagged: !!t.flagged, level: t.flagLevel || null, fromName: t.fromName, toName: t.toName, sim: !!t.sim, pts }; }),
    alerts: alerts.map((a) => ({ t: +new Date(a.at), lat: a.lat, lon: a.lon, title: a.title, severity: a.severity, plate: a.plate, tripId: a.tripId })),
  });
}));

// ---- getting started: what a new system still needs ---------------------------------------------------------
router.get('/setup', need('ADMIN'), h(async (req, res) => {
  const S = await getSettings();
  const [sites, zones, routes, trackers, heard, loaders, receivers, control, practice, real, me] = await Promise.all([
    Site.find({ active: true }).select('kind').lean(), Zone.find({ active: true }).select('kind').lean(), Route.countDocuments({ active: true }),
    Device.countDocuments({ simulated: { $ne: true } }), Device.countDocuments({ simulated: { $ne: true }, lastSeenAt: { $ne: null } }),
    User.countDocuments({ role: 'LOADER', active: true }), User.countDocuments({ role: 'RECEIVER', active: true }), User.countDocuments({ role: 'CONTROL', active: true }),
    Trip.countDocuments({ sim: true }), Trip.countDocuments({ sim: { $ne: true }, status: 'COMPLETED' }), User.findById(req.user._id).select('push').lean(),
  ]);
  const ch = channelStatus();
  const steps = [
    { key: 'name', title: 'Put your company name on the screens and papers', hint: 'Rules → General', href: '/admin/settings', done: !!S.companyName },
    { key: 'sites', title: 'Add your loading and unloading places', hint: 'Draw each yard on the map; trips can only start and end inside them', href: '/admin/places', done: sites.some((x) => x.kind !== 'UNLOADING') && sites.some((x) => x.kind !== 'LOADING') },
    { key: 'zones', title: 'Mark red zones and the rest places drivers may use', hint: 'Places → + Zone, or bring them in from a Google My Maps file', href: '/admin/places', done: zones.some((x) => x.kind === 'RED') && zones.some((x) => x.kind === 'REST') },
    { key: 'routes', title: 'Draw the approved route between them', hint: 'Places → + Route → Suggest the road route', href: '/admin/places', done: routes > 0 },
    { key: 'trackers', title: 'Add your trackers and print their QR labels', hint: 'Trackers → + Add tracker, then Print all QR labels', href: '/admin/trackers', done: trackers > 0 },
    { key: 'heard', title: 'Point one tracker at Vigilode and see it report', hint: 'Trackers → How to connect an A50L', href: '/admin/trackers', done: heard > 0 },
    { key: 'people', title: 'Add your people: loading, unloading and control room', hint: 'Lists and people → People', href: '/admin/masters', done: loaders > 0 && receivers > 0 && control > 0 },
    { key: 'practice', title: 'Run a practice trip to see the alerts work', hint: 'Practice → start one with a pretend tracker', href: '/admin/practice', done: practice > 0 },
    { key: 'alerts', title: 'Switch on alerts on your phone', hint: 'Account menu → Alerts on this device; WhatsApp or SMS under .env', href: '/home?alerts=1', done: !!me?.push?.length || ch.whatsappKeys || ch.sms },
    { key: 'first', title: 'Complete the first real trip', hint: 'Loading → New truck, then Unloading at the other end', href: '/load', done: real > 0 },
  ];
  res.json({ steps });
}));

export default router;
