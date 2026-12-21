// Admin screens: master lists, places, trackers, users, rules, activity log and practice mode.
import crypto from 'node:crypto';
import express from 'express';
import mongoose from 'mongoose';
import { User, Transporter, Vehicle, Driver, Material, Site, Zone, Route, Device, Trip, Position, AuditLog, PacketLog, Outbox, ROLES, ACTIVE_TRIP, nextSeq, isId } from '../models.js';
import { h, bad, need, hashPassword } from '../auth.js';
import { audit, verifyChain } from '../audit.js';
import { getSettings, updateSettings, RULES } from '../settings.js';
import { qrPayload, qrSvg, imeiOk } from '../qr.js';
import { str, num, bool, idOrNull, phone, oneOf, custodyAdd, LOAD_SLOTS } from './util.js';
import { polygonCircle } from '../../lib/geo.js';
import { cleanPlate, isValidPlate } from '../../lib/plates.js';
import { lineLengthM, simplify, distM } from '../../lib/geo.js';
import { invalidatePlaces } from '../engine/rules.js';
import { unknownTrackers, recentPackets, forgetCache, forgetUnknown, gpsSeen } from '../engine/ingest.js';
import { cellFixStatus } from '../engine/cellfix.js';
import { gatewayStatus, trackerConnected } from '../gateway/index.js';
import { SCENARIOS, simList, startSim, stopSim } from '../engine/simulator.js';
import { callStatus } from '../voice.js';
import { channelStatus, e164, sendWhatsApp, sendSms } from '../notify.js';
import { trafficStatus } from '../traffic.js';
import { watchdogState } from '../engine/watchdog.js';
import { env } from '../env.js';

const router = express.Router();
const ADMIN = need('ADMIN');
const VIEW = need('ADMIN', 'AUDITOR', 'CONTROL', 'MANAGER');

const day = (v, label) => {
  if (v == null || v === '') return undefined;
  const d = new Date(v);
  if (Number.isNaN(+d)) throw bad(`${label}: enter a date.`);
  return d;
};
// A zone is either round (centre and radius) or a free shape drawn corner by corner.
function freeShape(b) {
  const pts = Array.isArray(b.points) ? b.points.filter((q) => Array.isArray(q) && Number.isFinite(+q[0]) && Number.isFinite(+q[1]) && Math.abs(q[0]) <= 90 && Math.abs(q[1]) <= 180).map((q) => [+(+q[0]).toFixed(6), +(+q[1]).toFixed(6)]) : [];
  if (b.shape === 'POLY' || (pts.length && b.shape !== 'CIRCLE')) {
    if (pts.length < 3) throw bad('A free-shape zone needs at least 3 corners. Tap the map around the area.');
    if (pts.length > 200) throw bad('A free-shape zone can have at most 200 corners.');
    const c = polygonCircle(pts);
    if (c.radiusM > 20000) throw bad('That shape is too large. Keep a zone under 20 km across.');
    return { ...c, points: pts };
  }
  return { lat: num(b.lat, 'Position on the map', { min: -90, max: 90 }), lon: num(b.lon, 'Position on the map', { min: -180, max: 180 }), radiusM: num(b.radiusM ?? 300, 'Radius', { min: 50, max: 20000 }), points: null };
}
const windows = (v) => (Array.isArray(v) ? v : []).slice(0, 6).map((w) => ({ from: String(w?.from || ''), to: String(w?.to || '') })).filter((w) => /^\d{1,2}:\d{2}$/.test(w.from) && /^\d{1,2}:\d{2}$/.test(w.to));
const points = (v) => {
  const pts = (Array.isArray(v) ? v : []).map((p) => [Number(p?.[0]), Number(p?.[1])]).filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]) && Math.abs(p[0]) <= 90 && Math.abs(p[1]) <= 180);
  if (pts.length < 2) throw bad('Draw the route on the map: at least two points.');
  return pts.length > 1500 ? simplify(pts, 40).slice(0, 3000) : pts;
};

// How each master list is read from a form. Every function gets the request body and returns clean fields.
const ENTITIES = {
  transporters: {
    model: Transporter, name: 'Transporter', sort: { name: 1 },
    read: (b) => ({ name: str(b.name, 'Name', { min: 1, max: 80 }), contactPerson: str(b.contactPerson, 'Contact person', { max: 80 }), phone: phone(b.phone, 'Phone', true), notes: str(b.notes, 'Notes', { max: 300 }) }),
  },
  vehicles: {
    model: Vehicle, name: 'Vehicle', sort: { plate: 1 }, managerEdit: true,
    read: (b) => {
      const plate = cleanPlate(b.plate);
      if (!isValidPlate(plate)) throw bad('Enter a valid vehicle number, for example WB 23 C 4567.');
      const blacklisted = bool(b.blacklisted);
      const watch = bool(b.watch);
      const d = b.docs || {};
      return {
        plate, transporterId: idOrNull(b.transporterId), type: str(b.type, 'Type', { max: 40 }), tareKg: num(b.tareKg, 'Usual empty weight', { min: 500, max: 60000, optional: true }),
        capacityKg: num(b.capacityKg, 'Registered laden weight', { min: 1000, max: 120000, optional: true }),
        docs: { insurance: day(d.insurance, 'Insurance valid till'), fitness: day(d.fitness, 'Fitness valid till'), permit: day(d.permit, 'Permit valid till'), pollution: day(d.pollution, 'Pollution certificate valid till') },
        watch, watchReason: watch ? str(b.watchReason, 'Reason for watching', { min: 5, max: 200 }) : '',
        notes: str(b.notes, 'Notes', { max: 300 }), blacklisted, blacklistReason: blacklisted ? str(b.blacklistReason, 'Reason for blacklisting', { min: 5, max: 200 }) : '',
      };
    },
  },
  drivers: {
    model: Driver, name: 'Driver', sort: { name: 1 }, managerEdit: true,
    read: (b) => {
      const blacklisted = bool(b.blacklisted);
      const watch = bool(b.watch);
      return {
        name: str(b.name, 'Name', { min: 1, max: 80 }), phone: phone(b.phone, 'Phone'), licenseNo: str(b.licenseNo, 'Licence number', { max: 30 }), transporterId: idOrNull(b.transporterId),
        language: oneOf(b.language || 'hi', ['en', 'hi', 'bn'], 'Language'), watch, watchReason: watch ? str(b.watchReason, 'Reason for watching', { min: 5, max: 200 }) : '',
        blacklisted, blacklistReason: blacklisted ? str(b.blacklistReason, 'Reason for blacklisting', { min: 5, max: 200 }) : '',
      };
    },
  },
  materials: {
    model: Material, name: 'Material', sort: { name: 1 },
    read: (b) => ({
      name: str(b.name, 'Name', { min: 1, max: 60 }), tolerancePct: num(b.tolerancePct ?? 0.5, 'Allowed shortage %', { min: 0, max: 10 }), ratePerTonne: num(b.ratePerTonne, 'Rate per tonne', { min: 0, max: 1e7, optional: true }),
      highValue: bool(b.highValue), stopLimitMin: num(b.stopLimitMin, 'Stop limit for this material', { min: 1, max: 120, optional: true }),
      photoSlots: (Array.isArray(b.photoSlots) ? b.photoSlots : []).filter((s) => LOAD_SLOTS[s]),
    }),
  },
  sites: {
    model: Site, name: 'Site', sort: { name: 1 }, places: true,
    read: (b) => ({
      name: str(b.name, 'Name', { min: 1, max: 80 }), kind: oneOf(b.kind || 'BOTH', ['LOADING', 'UNLOADING', 'BOTH'], 'Used for'),
      lat: num(b.lat, 'Position on the map', { min: -90, max: 90 }), lon: num(b.lon, 'Position on the map', { min: -180, max: 180 }),
      radiusM: num(b.radiusM ?? 300, 'Boundary radius', { min: 50, max: 5000 }), address: str(b.address, 'Address', { max: 200 }),
    }),
  },
  zones: {
    model: Zone, name: 'Zone', sort: { kind: 1, name: 1 }, places: true,
    read: (b) => ({
      name: str(b.name, 'Name', { min: 1, max: 80 }), kind: oneOf(b.kind, ['RED', 'REST', 'NOENTRY', 'CHECKPOST', 'DEADZONE', 'WEIGH'], 'Kind of place'),
      ...freeShape(b), maxMinutes: num(b.maxMinutes, 'Allowed minutes', { min: 1, max: 1440, optional: true }),
      nightMaxMinutes: num(b.nightMaxMinutes, 'Allowed minutes at night', { min: 1, max: 1440, optional: true }),
      windows: windows(b.windows), note: str(b.note, 'Note', { max: 300 }),
      purpose: ['FOOD', 'FUEL', 'REST', 'TOILET', 'POLICE', 'OTHER'].includes(b.purpose) ? b.purpose : '',
    }),
  },
  routes: {
    model: Route, name: 'Route', sort: { name: 1 }, places: true,
    read: (b) => {
      const pts = points(b.points);
      return {
        name: str(b.name, 'Name', { min: 1, max: 80 }), fromSiteId: idOrNull(b.fromSiteId), toSiteId: idOrNull(b.toSiteId), points: pts,
        corridorM: num(b.corridorM ?? 500, 'Allowed distance from the route', { min: 100, max: 10000 }), distanceKm: +(lineLengthM(pts) / 1000).toFixed(1),
        expectedMinutes: num(b.expectedMinutes, 'Usual trip time in minutes', { min: 5, max: 10000, optional: true }),
      };
    },
  },
};

for (const [path, def] of Object.entries(ENTITIES)) {
  const after = () => { if (def.places) invalidatePlaces(); };
  router.get(`/${path}`, VIEW, h(async (req, res) => {
    res.json({ items: await def.model.find(req.query.all ? {} : { active: true }).sort(def.sort).limit(2000).lean() });
  }));
  router.post(`/${path}`, ADMIN, h(async (req, res) => {
    const doc = await def.model.create(def.read(req.body || {}));
    after();
    audit(req, 'CREATE', def.name, doc._id, `${def.name} added: ${doc.name || doc.plate}`);
    res.json({ item: doc });
  }));
  router.put(`/${path}/:id`, def.managerEdit ? need('ADMIN', 'MANAGER') : ADMIN, h(async (req, res) => {
    const doc = await def.model.findById(req.params.id);
    if (!doc) throw bad('Not found.', 404);
    const before = doc.toObject();
    Object.assign(doc, def.read(req.body || {}));
    if (req.body.active != null) doc.active = bool(req.body.active);
    await doc.save();
    after();
    const changed = Object.keys(def.read(req.body || {})).filter((k) => k !== 'points' && JSON.stringify(before[k] ?? '') !== JSON.stringify(doc[k] ?? ''));
    audit(req, 'UPDATE', def.name, doc._id, `${def.name} changed: ${doc.name || doc.plate}`, { changed });
    res.json({ item: doc });
  }));
  router.delete(`/${path}/:id`, ADMIN, h(async (req, res) => {
    const doc = await def.model.findById(req.params.id);
    if (!doc) throw bad('Not found.', 404);
    doc.active = false;
    await doc.save();
    after();
    audit(req, 'REMOVE', def.name, doc._id, `${def.name} removed: ${doc.name || doc.plate}`);
    res.json({ ok: true });
  }));
}

// Bring in many places at once from a map file (the screen reads KML, GeoJSON or CSV and sends plain rows here).
router.post('/import-places', ADMIN, h(async (req, res) => {
  const zones = (Array.isArray(req.body?.zones) ? req.body.zones : []).slice(0, 500);
  const routes = (Array.isArray(req.body?.routes) ? req.body.routes : []).slice(0, 100);
  if (!zones.length && !routes.length) throw bad('The file had no places or routes that could be read.');
  const made = { zones: 0, routes: 0, skipped: [] };
  for (const [i, z] of zones.entries()) {
    try { await Zone.create(ENTITIES.zones.read(z)); made.zones++; } catch (e) { made.skipped.push(`Place ${i + 1} (${String(z?.name || '').slice(0, 30) || 'no name'}): ${e.message}`); }
  }
  for (const [i, r] of routes.entries()) {
    try { await Route.create(ENTITIES.routes.read(r)); made.routes++; } catch (e) { made.skipped.push(`Route ${i + 1} (${String(r?.name || '').slice(0, 30) || 'no name'}): ${e.message}`); }
  }
  invalidatePlaces();
  audit(req, 'IMPORT', 'Zone', 'import', `Imported ${made.zones} places and ${made.routes} routes from a file`);
  res.json(made);
}));

// A clean finished trip can be saved as the approved route for its two sites.
router.post('/routes/from-trip/:tripId', ADMIN, h(async (req, res) => {
  const trip = await Trip.findById(req.params.tripId).lean();
  if (!trip || trip.status !== 'COMPLETED') throw bad('Pick a finished trip.');
  const Position = mongoose.model('Position');
  const pos = await Position.find({ tripId: trip._id, t: { $gte: trip.startedAt } }).sort({ t: 1 }).select('lat lon').lean();
  if (pos.length < 10) throw bad('This trip has too few GPS points to make a route.');
  const pts = simplify(pos.map((p) => [p.lat, p.lon]), 40);
  const minutes = Math.round((+(trip.arrival?.at || trip.completedAt) - +trip.startedAt) / 60000);
  const doc = await Route.create({
    name: str(req.body?.name || `${trip.fromName} to ${trip.toName}`, 'Name', { min: 1, max: 80 }), fromSiteId: trip.fromSiteId, toSiteId: trip.toSiteId,
    points: pts, corridorM: 500, distanceKm: +(lineLengthM(pts) / 1000).toFixed(1), expectedMinutes: minutes > 5 ? minutes : undefined,
  });
  invalidatePlaces();
  audit(req, 'CREATE', 'Route', doc._id, `Route made from trip ${trip.tripNo}`);
  res.json({ item: doc });
}));

// ---- users ----------------------------------------------------------------------------------
const tempPassword = () => `${crypto.randomBytes(5).toString('base64url')}${crypto.randomInt(10, 99)}a`;
// Usernames: letters, numbers, dot, dash, underscore and @, so an e-mail address works too.
const readUsername = (v) => {
  const u = str(v, 'Username', { min: 3, max: 60 }).toLowerCase().trim();
  if (!/^[a-z0-9._@-]+$/.test(u)) throw bad('Username may use letters, numbers, dot, dash, underscore and @ only.');
  return u;
};
// A password the admin chooses (the person is asked to pick their own at first sign-in unless told otherwise).
const readPassword = (v) => {
  const p = String(v || '');
  if (p.length < 6 || p.length > 100) throw bad('A password needs at least 6 characters.');
  return p;
};
const mayManage = (actor, role) => actor.role === 'OWNER' || !['OWNER', 'ADMIN'].includes(role);
const cleanUser = (u) => ({ locked: !!(u.lockedUntil && +new Date(u.lockedUntil) > Date.now()), failedLogins: u.failedLogins || 0, _id: u._id, name: u.name, username: u.username, role: u.role, phone: u.phone, siteIds: u.siteIds, transporterId: u.transporterId, notify: u.notify, active: u.active, lastLoginAt: u.lastLoginAt, mustChangePassword: u.mustChangePassword, twoStep: !!u.totp?.enabled, phoneBound: !!u.deviceKey, phoneAsk: u.deviceAsk?.key ? u.deviceAsk.at : null });

router.get('/users', need('ADMIN', 'AUDITOR', 'MANAGER'), h(async (req, res) => {
  res.json({ items: (await User.find().sort({ name: 1 }).lean()).map(cleanUser) });
}));

router.post('/users', ADMIN, h(async (req, res) => {
  const b = req.body || {};
  const role = oneOf(b.role, ROLES, 'Role');
  if (!mayManage(req.user, role)) throw bad('Only the owner can add owners and admins.', 403);
  const username = readUsername(b.username);
  if (await User.exists({ username })) throw bad('Someone already has that username.');
  if (role === 'TRANSPORTER' && !idOrNull(b.transporterId)) throw bad('Choose which transporter this person belongs to.');
  const password = b.password ? readPassword(b.password) : tempPassword();
  const user = await User.create({
    transporterId: role === 'TRANSPORTER' ? idOrNull(b.transporterId) : undefined,
    name: str(b.name, 'Name', { min: 1, max: 80 }), username, role, phone: phone(b.phone, 'Phone', true),
    siteIds: (Array.isArray(b.siteIds) ? b.siteIds : []).filter((s) => isId(String(s))), notify: b.notify !== false, passHash: hashPassword(password), mustChangePassword: b.password ? b.mustChange !== false : true,
  });
  audit(req, 'CREATE', 'User', user._id, `User added: ${username} (${role})`);
  res.json({ item: cleanUser(user), tempPassword: password });
}));

router.put('/users/:id', ADMIN, h(async (req, res) => {
  const b = req.body || {};
  const user = await User.findById(req.params.id);
  if (!user) throw bad('Not found.', 404);
  const role = oneOf(b.role || user.role, ROLES, 'Role');
  if (!mayManage(req.user, user.role) || !mayManage(req.user, role)) throw bad('Only the owner can change owners and admins.', 403);
  const active = b.active == null ? user.active : bool(b.active);
  if (String(user._id) === String(req.user._id) && (!active || role !== user.role)) throw bad('You cannot switch off your own account or change your own role.');
  if (user.role === 'OWNER' && (!active || role !== 'OWNER') && (await User.countDocuments({ role: 'OWNER', active: true })) <= 1) throw bad('There must always be one active owner.');
  if (!active && user.active) user.tokenVersion += 1;
  if (b.username && b.username.toLowerCase().trim() !== user.username) {
    const username = readUsername(b.username);
    if (await User.exists({ username, _id: { $ne: user._id } })) throw bad('Someone already has that username.');
    user.username = username;
  }
  Object.assign(user, { name: str(b.name ?? user.name, 'Name', { min: 1, max: 80 }), role, phone: phone(b.phone ?? user.phone, 'Phone', true), active, notify: b.notify == null ? user.notify : bool(b.notify) });
  if (Array.isArray(b.siteIds)) user.siteIds = b.siteIds.filter((s) => isId(String(s)));
  if (role === 'TRANSPORTER') {
    if (b.transporterId !== undefined) user.transporterId = idOrNull(b.transporterId) || undefined;
    if (!user.transporterId) throw bad('Choose which transporter this person belongs to.');
  } else user.transporterId = undefined;
  await user.save();
  audit(req, 'UPDATE', 'User', user._id, `User changed: ${user.username} (${role}${active ? '' : ', switched off'})`);
  res.json({ item: cleanUser(user) });
}));

router.post('/users/:id/reset-password', ADMIN, h(async (req, res) => {
  const user = await User.findById(req.params.id);
  if (!user) throw bad('Not found.', 404);
  if (!mayManage(req.user, user.role)) throw bad('Only the owner can reset owners and admins.', 403);
  const b = req.body || {};
  const password = b.password ? readPassword(b.password) : tempPassword();
  Object.assign(user, { passHash: hashPassword(password), mustChangePassword: b.password ? b.mustChange !== false : true, tokenVersion: user.tokenVersion + 1, failedLogins: 0, lockedUntil: undefined });
  await user.save();
  audit(req, 'PASSWORD_RESET', 'User', user._id, `Password reset for ${user.username}`);
  res.json({ tempPassword: password });
}));

// Remove a person for good. Their name stays on the trips, alerts and log entries they made.
router.delete('/users/:id', ADMIN, h(async (req, res) => {
  const user = await User.findById(req.params.id);
  if (!user) throw bad('Not found.', 404);
  if (String(user._id) === String(req.user._id)) throw bad('You cannot remove your own account.');
  if (!mayManage(req.user, user.role)) throw bad('Only the owner can remove owners and admins.', 403);
  if (user.role === 'OWNER' && (await User.countDocuments({ role: 'OWNER', active: true })) <= 1) throw bad('There must always be one active owner.');
  await User.deleteOne({ _id: user._id });
  audit(req, 'DELETE', 'User', user._id, `User removed: ${user.username} (${user.role})`);
  res.json({ ok: true });
}));

// Too many wrong passwords locked the account: open it again now.
router.post('/users/:id/unlock', ADMIN, h(async (req, res) => {
  const user = await User.findById(req.params.id);
  if (!user) throw bad('Not found.', 404);
  if (!mayManage(req.user, user.role)) throw bad('Only the owner can do this for owners and admins.', 403);
  await User.updateOne({ _id: user._id }, { $set: { failedLogins: 0 }, $unset: { lockedUntil: 1 } });
  audit(req, 'UNLOCK', 'User', user._id, `${user.username} unlocked by ${req.user.name}`);
  res.json({ ok: true });
}));

// Sign a person out everywhere (a lost or stolen phone).
router.post('/users/:id/sign-out', ADMIN, h(async (req, res) => {
  const user = await User.findById(req.params.id);
  if (!user) throw bad('Not found.', 404);
  if (!mayManage(req.user, user.role)) throw bad('Only the owner can do this for owners and admins.', 403);
  user.tokenVersion += 1;
  await user.save();
  audit(req, 'SIGNED_OUT', 'User', user._id, `${user.username} signed out everywhere by ${req.user.name}`);
  res.json({ ok: true });
}));

// Phone binding: approve the new phone a person asked for, refuse it, or forget the old one.
router.post('/users/:id/phone', ADMIN, h(async (req, res) => {
  const user = await User.findById(req.params.id);
  if (!user) throw bad('Not found.', 404);
  if (!mayManage(req.user, user.role)) throw bad('Only the owner can do this for owners and admins.', 403);
  const what = oneOf(req.body?.action, ['approve', 'refuse', 'forget'], 'Action');
  if (what === 'approve') {
    if (!user.deviceAsk?.key) throw bad('This person has not asked for a new phone.');
    user.deviceKey = user.deviceAsk.key;
  }
  if (what === 'forget') user.deviceKey = undefined;
  user.deviceAsk = undefined;
  if (what !== 'refuse') user.tokenVersion += 1;
  await user.save();
  audit(req, 'PHONE_BINDING', 'User', user._id, `${user.username}: ${{ approve: 'new phone approved', refuse: 'new phone refused', forget: 'phone binding cleared' }[what]}`);
  res.json({ item: cleanUser(user) });
}));

router.post('/users/:id/reset-2step', ADMIN, h(async (req, res) => {
  const user = await User.findById(req.params.id);
  if (!user) throw bad('Not found.', 404);
  if (!mayManage(req.user, user.role)) throw bad('Only the owner can do this for owners and admins.', 403);
  user.totp = { enabled: false };
  user.tokenVersion += 1;
  await user.save();
  audit(req, 'TWO_STEP_RESET', 'User', user._id, `Two-step login switched off for ${user.username} by ${req.user.name}`);
  res.json({ item: cleanUser(user) });
}));

// ---- trackers -------------------------------------------------------------------------------
// Custody log: who holds a tracker, and every hand-over on its way back to the loading point.
const HANDOVER = { ISSUED: ['Issued to a site', 'FREE'], SENT_BACK: ['Sent back to the loading point', 'RETURNING'], BACK_IN_STOCK: ['Back in stock, charged', 'FREE'], CHARGING: ['Put on charge', 'CHARGING'], REPAIR: ['Sent for repair', 'FAULTY'], LOST: ['Reported lost', 'LOST'] };
router.post('/devices/:id/custody', need('ADMIN', 'MANAGER', 'SUPERVISOR'), h(async (req, res) => {
  const b = req.body || {};
  const doc = await Device.findById(req.params.id);
  if (!doc) throw bad('Not found.', 404);
  const action = oneOf(b.action, Object.keys(HANDOVER), 'Hand-over');
  if (doc.currentTripId && (await Trip.exists({ _id: doc.currentTripId, status: { $in: ACTIVE_TRIP } }))) throw bad('This tracker is on a trip. Its hand-overs are recorded by the trip itself.');
  const site = idOrNull(b.siteId) ? await Site.findById(b.siteId).select('name').lean() : null;
  doc.status = HANDOVER[action][1];
  doc.statusAt = new Date();
  doc.currentTripId = undefined;
  if (site) doc.siteId = site._id;
  await doc.save();
  await custodyAdd(Device, doc._id, { action, byName: req.user.name, place: site?.name || str(b.place, 'Place', { max: 80 }), note: str(b.note, 'Note', { max: 200 }) });
  forgetCache();
  audit(req, 'CUSTODY', 'Device', doc._id, `${doc.code}: ${HANDOVER[action][0]}${site ? ` (${site.name})` : ''}`);
  res.json({ item: await Device.findById(doc._id).lean() });
}));

router.get('/devices', VIEW, h(async (req, res) => {
  const items = await Device.find(req.query.all ? {} : { active: true }).sort({ code: 1 }).lean();
  const trips = await Trip.find({ _id: { $in: items.map((d) => d.currentTripId).filter(Boolean) } }).select('tripNo plate status').lean();
  const byId = new Map(trips.map((t) => [String(t._id), t]));
  // Deleted trackers, newest first, so one can be added back with one tap.
  const gone = await Device.find({ active: false, simulated: { $ne: true } }).select('code imei altId model simNumber statusAt').sort({ statusAt: -1 }).limit(50).lean();
  const wasOf = (key) => gone.find((d) => d.imei === key || d.altId === key) || (key.length >= 10 && key.length < 15 ? gone.find((d) => d.imei?.endsWith(key)) : null);
  res.json({
    items: items.map((d) => ({ ...d, trip: d.currentTripId ? byId.get(String(d.currentTripId)) || null : null })),
    removed: gone.map((d) => ({ _id: d._id, code: d.code, imei: d.imei, altId: d.altId, model: d.model, simNumber: d.simNumber, removedAt: d.statusAt })),
    unknown: unknownTrackers().map((u) => { const w = wasOf(String(u.key || '')); return w ? { ...u, was: { _id: w._id, code: w.code } } : u; }),
    gateway: { ...gatewayStatus(), host: env('PUBLIC_HOST', req.hostname), publicPort: Number(env('PUBLIC_TRACKER_PORT', '')) || null, ingestKey: !!env('INGEST_KEY') },
  });
}));

// A deleted tracker comes back as the same code, with its SIM number, track and hand-over log.
async function addBack(req, old, b = {}) {
  old.active = true;
  old.status = 'FREE';
  old.statusAt = new Date();
  old.currentTripId = undefined;
  old.shadow = false;
  if (String(b.simNumber || '').trim()) old.simNumber = str(b.simNumber, 'SIM number', { max: 20 });
  if (String(b.model || '').trim()) old.model = str(b.model, 'Model', { max: 40 });
  if (String(b.notes || '').trim()) old.notes = str(b.notes, 'Notes', { max: 300 });
  await old.save();
  await custodyAdd(Device, old._id, { action: 'ADDED_BACK', byName: req.user.name, note: '' });
  forgetCache();
  for (const k of [old.imei, old.altId]) if (k) forgetUnknown(k);
  audit(req, 'UPDATE', 'Device', old._id, `Tracker added back: ${old.code} (${old.imei ? `IMEI ${old.imei}` : `ID ${old.altId}`})`);
  return Device.findById(old._id).lean();
}

// The next free code. The counter can be behind the codes in use (after the data was cleared), so codes
// that are taken, by a live or a deleted tracker, are skipped.
async function nextDeviceCode() {
  for (let i = 0; i < 10000; i++) {
    const code = `VG-${String(await nextSeq('device')).padStart(4, '0')}`;
    if (!(await Device.exists({ code }))) return code;
  }
  throw bad('No free tracker code left.');
}

router.post('/devices', ADMIN, h(async (req, res) => {
  const b = req.body || {};
  const simulated = bool(b.simulated);
  let imei = String(b.imei || '').replace(/\D/g, '');
  const altId = String(b.altId || '').replace(/\D/g, '') || undefined;
  if (simulated) imei = imei || `99${String(Date.now()).slice(-9)}${crypto.randomInt(1000, 9999)}`;
  else if (imei ? !imeiOk(imei) : (altId || '').length < 4) throw bad('Enter the 15-digit IMEI printed on the tracker. One of the digits looks wrong.');
  // The same tracker again: a second copy is refused; one removed earlier comes back with its code and history.
  if (!simulated) {
    const old = await Device.findOne(imei ? { imei } : { altId });
    if (old?.active) throw bad(`This tracker is already added, as ${old.code}.`, 409);
    if (old) {
      const item = await addBack(req, old, b);
      forgetUnknown(imei || altId);
      return res.json({ item, back: true });
    }
  }
  const code = await nextDeviceCode();
  const doc = await Device.create({ custody: [{ at: new Date(), action: 'REGISTERED', byName: req.user.name, note: '' }], code, imei: imei || undefined, simulated, model: str(b.model || 'A50L', 'Model', { max: 40 }), simNumber: str(b.simNumber, 'SIM number', { max: 20 }), altId, notes: str(b.notes, 'Notes', { max: 300 }) });
  forgetCache();
  if (!simulated) forgetUnknown(imei || altId);
  audit(req, 'CREATE', 'Device', doc._id, `Tracker added: ${code} (${imei ? `IMEI ${imei}` : `ID ${doc.altId}`})`);
  res.json({ item: doc });
}));

router.put('/devices/:id', ADMIN, h(async (req, res) => {
  const b = req.body || {};
  const doc = await Device.findById(req.params.id);
  if (!doc) throw bad('Not found.', 404);
  const busy = doc.currentTripId && (await Trip.exists({ _id: doc.currentTripId, status: { $in: ACTIVE_TRIP } }));
  if (b.status && b.status !== doc.status) {
    if (busy) throw bad('This tracker is on a trip. Its status changes by itself when the trip ends.');
    doc.status = oneOf(b.status, ['FREE', 'CHARGING', 'FAULTY', 'LOST'], 'Status');
    doc.statusAt = new Date();
    doc.currentTripId = undefined;
  }
  if (b.active === false) {
    if (busy) throw bad('This tracker is on a trip and cannot be removed now.');
    doc.active = false;
  }
  if (b.simNumber != null) doc.simNumber = str(b.simNumber, 'SIM number', { max: 20 });
  if (b.notes != null) doc.notes = str(b.notes, 'Notes', { max: 300 });
  if (b.model != null) doc.model = str(b.model, 'Model', { max: 40 });
  if (b.altId != null) doc.altId = String(b.altId).replace(/\D/g, '') || undefined;
  if (b.capture != null) doc.capture = bool(b.capture);
  if (b.relay != null) {
    if (!['OWNER', 'ADMIN'].includes(req.user.role)) throw bad('Only the owner or an admin can mark a tracker as wired to the engine.', 403);
    doc.relay = bool(b.relay);
  }
  if (b.siteId !== undefined) doc.siteId = idOrNull(b.siteId) || undefined;
  await doc.save();
  forgetCache();
  audit(req, 'UPDATE', 'Device', doc._id, `Tracker changed: ${doc.code} (${doc.status})`);
  res.json({ item: doc });
}));

// Delete a tracker from the list. Its trips, track and hand-over log stay; "Add back", or adding the same IMEI
// again, brings it back as the same code.
router.delete('/devices/:id', ADMIN, h(async (req, res) => {
  if (!isId(req.params.id)) throw bad('Not found.', 404);
  const doc = await Device.findById(req.params.id);
  if (!doc || !doc.active) throw bad('Not found.', 404);
  if (doc.currentTripId && (await Trip.exists({ _id: doc.currentTripId, status: { $in: ACTIVE_TRIP } }))) throw bad('This tracker is on a trip. End or cancel the trip first, then delete it.', 409);
  doc.active = false;
  doc.statusAt = new Date();
  doc.currentTripId = undefined;
  await doc.save();
  await custodyAdd(Device, doc._id, { action: 'REMOVED', byName: req.user.name, note: str(req.body?.reason, 'Reason', { max: 200 }) });
  forgetCache();
  audit(req, 'REMOVE', 'Device', doc._id, `Tracker deleted: ${doc.code} (${doc.imei ? `IMEI ${doc.imei}` : `ID ${doc.altId}`})`);
  res.json({ ok: true });
}));

// Add a deleted tracker back with one tap.
router.post('/devices/:id/back', ADMIN, h(async (req, res) => {
  if (!isId(req.params.id)) throw bad('Not found.', 404);
  const old = await Device.findById(req.params.id);
  if (!old) throw bad('Not found.', 404);
  if (old.active) throw bad(`${old.code} is already on the list.`, 409);
  res.json({ item: await addBack(req, old, req.body || {}), back: true });
}));

// One tracker's page: where it is, where it went in the chosen hours, the trips it rode on, and its hand-overs.
router.get('/devices/:id/history', VIEW, h(async (req, res) => {
  if (!isId(req.params.id)) throw bad('Not found.', 404);
  const d = await Device.findById(req.params.id).lean();
  if (!d) throw bad('Not found.', 404);
  const hours = Math.min(24 * 31, Math.max(1, Math.round(Number(req.query.hours) || 24)));
  const since = new Date(Date.now() - hours * 3600e3);
  const [trips, pos, current, site] = await Promise.all([
    Trip.find({ $or: [{ deviceId: d._id }, { deviceId2: d._id }] }).sort({ createdAt: -1 }).limit(25)
      .select('tripNo plate status fromName toName materialName createdAt startedAt completedAt flagged flagLevel weights unload deviceId sim sample').lean(),
    Position.find({ deviceId: d._id, t: { $gte: since } }).sort({ t: 1 }).select('lat lon t speed').limit(30000).lean(),
    d.currentTripId ? Trip.findOne({ _id: d.currentTripId, status: { $in: ACTIVE_TRIP } }).select('tripNo plate status fromName toName from to').lean() : null,
    d.siteId ? Site.findById(d.siteId).select('name').lean() : null,
  ]);
  // Distance and moving time over the period, leaving out GPS jumps.
  let km = 0;
  let movingMin = 0;
  for (let i = 1; i < pos.length; i++) {
    const a = pos[i - 1];
    const z = pos[i];
    const m = distM(a, z);
    const min = (z.t - a.t) / 60000;
    if (min > 0 && min < 30 && m < 20000 && m / 1000 / (min / 60) < 160) km += m / 1000;
    if ((z.speed || 0) > 3 && min > 0 && min < 10) movingMin += min;
  }
  const every = Math.max(1, Math.ceil(pos.length / 2500));
  const track = pos.filter((_, i) => i % every === 0 || i === pos.length - 1).map((p) => [p.lat, p.lon, +p.t, Math.round(p.speed || 0)]);
  const g = gatewayStatus();
  res.json({
    device: { ...d, siteName: site?.name || '', connected: trackerConnected(d.imei, d.altId), gps: gpsSeen(d._id) },
    trip: current, hours, track, points: pos.length, km: +km.toFixed(1), movingMin: Math.round(movingMin),
    trips: trips.map((t) => ({
      _id: t._id, tripNo: t.tripNo, plate: t.plate, status: t.status, fromName: t.fromName, toName: t.toName, materialName: t.materialName,
      createdAt: t.createdAt, startedAt: t.startedAt, completedAt: t.completedAt, flagged: !!t.flagged, flagLevel: t.flagLevel || '',
      netKg: t.weights?.netKg ?? null, shortKg: t.unload?.shortKg ?? null, shortPct: t.unload?.shortPct ?? null,
      hidden: String(t.deviceId) !== String(d._id), practice: !!(t.sim || t.sample),
    })),
    custody: [...(d.custody || [])].reverse().slice(0, 60),
    gateway: { host: env('PUBLIC_HOST', req.hostname), port: Number(env('PUBLIC_TRACKER_PORT', '')) || g.port || null },
    cellFix: cellFixStatus(),
  });
}));

router.get('/devices/labels', VIEW, h(async (req, res) => {
  const ids = String(req.query.ids || '').split(',').filter(isId);
  const items = await Device.find(ids.length ? { _id: { $in: ids } } : { active: true }).sort({ code: 1 }).lean();
  res.json({ items: await Promise.all(items.map(async (d) => { const payload = await qrPayload(d.code); return { code: d.code, imei: d.imei, payload, svg: await qrSvg(payload) }; })) });
}));

router.get('/devices/:id/packets', VIEW, h(async (req, res) => {
  const d = await Device.findById(req.params.id).lean();
  if (!d) throw bad('Not found.', 404);
  const keys = [d.imei, d.altId, d.imei?.slice(-12), d.imei?.slice(-11)].filter(Boolean);
  const live = keys.flatMap((k) => recentPackets(k));
  const saved = await PacketLog.find({ key: { $in: keys } }).sort({ at: -1 }).limit(40).lean();
  res.json({ device: d, live: live.slice(0, 60), saved });
}));

router.get('/packets', VIEW, h(async (req, res) => {
  const key = String(req.query.key || '').replace(/\D/g, '');
  const q = key ? { key } : { protocol: 'unknown' };
  res.json({ live: key ? recentPackets(key) : [], saved: await PacketLog.find(q).sort({ at: -1 }).limit(40).lean() });
}));

// ---- rules, health, activity log ------------------------------------------------------------
router.get('/settings', VIEW, h(async (req, res) => {
  res.json({
    values: await getSettings(),
    rules: Object.fromEntries(Object.entries(RULES).map(([k, v]) => [k, { type: typeof v[0], min: v[1], max: v[2], label: v[3], group: v[4], ownerOnly: !!v[5], long: typeof v[0] === 'string' && (v[2] || 0) > 120 }])),
    integrations: { call: callStatus(), notify: channelStatus(), traffic: trafficStatus(), plateReader: !!env('PLATE_RECOGNIZER_TOKEN'), ingestKey: !!env('INGEST_KEY') },
    health: { gateway: gatewayStatus(), watchdog: watchdogState, database: mongoose.connection.readyState === 1 },
  });
}));

// A test message to one number, to see that the WhatsApp and SMS keys in .env work (sent even when the
// "Send alerts on WhatsApp" switch is still off).
router.post('/notify/test', ADMIN, h(async (req, res) => {
  const phone = e164(req.body?.phone || req.user.phone);
  if (!phone) throw bad('Give a mobile number to send the test to.');
  const st = channelStatus();
  if (!st.whatsappKeys && !st.sms) throw bad('No WhatsApp or SMS service is set up in .env yet.', 422);
  const S = await getSettings();
  const text = `Vigilode test message${S.companyName ? ` from ${S.companyName}` : ''}: alerts will reach this number. Sent by ${req.user.name} at ${new Date().toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' })}.`;
  const results = [];
  if (st.whatsappKeys) {
    const channel = `WhatsApp (${st.whatsappVia === 'meta' ? `Meta Cloud API, template ${st.whatsappTemplate}` : 'Maytapi'})`;
    try { await sendWhatsApp(phone, text); results.push({ channel, ok: true }); } catch (e) { results.push({ channel, ok: false, error: e.message }); }
  }
  if (st.sms) {
    const channel = `SMS (${st.smsVia === 'fast2sms' ? 'Fast2SMS' : 'your SMS gateway'})`;
    try { await sendSms(phone, text); results.push({ channel, ok: true }); } catch (e) { results.push({ channel, ok: false, error: e.message }); }
  }
  audit(req, 'NOTIFY_TEST', 'Setting', 'main', `Test message to ${phone}: ${results.map((r) => `${r.channel} ${r.ok ? 'sent' : 'failed'}`).join(', ')}`);
  res.json({ to: phone, results });
}));

router.put('/settings', ADMIN, h(async (req, res) => {
  const r = await updateSettings(req.body || {}, req.user.role === 'OWNER');
  if (r.errors.length) throw bad(r.errors[0], 400, { errors: r.errors });
  if (Object.keys(r.changed).length) audit(req, 'SETTINGS', 'Setting', 'main', `Rules changed: ${Object.keys(r.changed).join(', ')}`, r.changed);
  res.json({ values: r.values });
}));

router.get('/audit', need('ADMIN', 'AUDITOR'), h(async (req, res) => {
  const q = {};
  if (req.query.before) q.seq = { $lt: Number(req.query.before) };
  if (req.query.entity) q.entity = String(req.query.entity);
  res.json({ items: await AuditLog.find(q).sort({ seq: -1 }).limit(Math.min(200, Number(req.query.limit) || 100)).lean() });
}));
router.get('/audit/verify', need('ADMIN', 'AUDITOR'), h(async (req, res) => res.json(await verifyChain())));
router.get('/outbox', VIEW, h(async (req, res) => res.json({ items: await Outbox.find().sort({ at: -1 }).limit(100).lean() })));

// ---- practice mode --------------------------------------------------------------------------
router.get('/sim', VIEW, h(async (req, res) => {
  const trips = await Trip.find({ sim: true, status: { $in: ['RUNNING', 'ARRIVED'] } }).select('tripNo plate status fromName toName flagged').sort({ createdAt: -1 }).lean();
  res.json({ scenarios: SCENARIOS, running: simList(), trips });
}));

router.post('/sim/start', ADMIN, h(async (req, res) => {
  try {
    res.json(await startSim({ tripId: req.body?.tripId, scenario: req.body?.scenario, factor: req.body?.factor }));
  } catch (e) {
    throw bad(e.message);
  }
}));
router.post('/sim/stop', ADMIN, h(async (req, res) => res.json({ stopped: stopSim(req.body?.tripId) })));

// One press: makes a practice trip on a pretend tracker and plays the chosen scenario.
router.post('/sim/demo', ADMIN, h(async (req, res) => {
  const S = await getSettings();
  const from = await Site.findOne({ active: true, kind: { $in: ['LOADING', 'BOTH'] } }).sort({ createdAt: 1 });
  const to = from ? await Site.findOne({ active: true, kind: { $in: ['UNLOADING', 'BOTH'] }, _id: { $ne: from._id } }).sort({ createdAt: 1 }) : null;
  const material = await Material.findOne({ active: true });
  if (!from || !to || !material) throw bad('Add one loading site, one unloading site and one material first (or run the sample data).');
  let dev = await Device.findOne({ simulated: true, active: true, status: { $in: ['FREE', 'RETURNING'] } });
  if (!dev) dev = await Device.create({ code: await nextDeviceCode(), imei: `99${String(Date.now()).slice(-9)}${crypto.randomInt(1000, 9999)}`, simulated: true, model: 'Simulator' });
  const n = await nextSeq('practice');
  const plate = `WB11ZZ${String(1000 + (n % 9000))}`;
  const route = await Route.findOne({ active: true, fromSiteId: from._id, toSiteId: to._id });
  const km = route?.distanceKm || +((distM(from, to) / 1000) * 1.3).toFixed(1);
  const minutes = route?.expectedMinutes || Math.round((km / S.avgSpeedKmh) * 60);
  const trip = await Trip.create({
    tripNo: `PRACTICE-${String(n).padStart(3, '0')}`, status: 'RUNNING', sim: true, plate, plateScan: { method: 'PRACTICE' }, driverName: 'Practice Driver', driverPhone: '9000000000',
    deviceId: dev._id, deviceCode: dev.code, materialId: material._id, materialName: material.name, tolerancePct: material.tolerancePct,
    fromSiteId: from._id, fromName: from.name, from: { lat: from.lat, lon: from.lon, radiusM: from.radiusM }, toSiteId: to._id, toName: to.name, to: { lat: to.lat, lon: to.lon, radiusM: to.radiusM },
    routeId: route?._id, routeName: route?.name, weights: { tareKg: 12000, grossKg: 40000, netKg: 28000 }, createdBy: req.user._id, createdByName: req.user.name,
    startedAt: new Date(), startedBy: req.user._id, distanceKm: km, expectedMinutes: minutes, etaAt: new Date(Date.now() + minutes * 60000), engine: {},
  });
  dev.status = 'ON_TRIP';
  dev.currentTripId = trip._id;
  await dev.save();
  forgetCache();
  audit(req, 'PRACTICE', 'Trip', trip._id, `Practice trip ${trip.tripNo} started (${req.body?.scenario || 'stop'})`);
  try {
    const sim = await startSim({ tripId: trip._id, scenario: req.body?.scenario || 'stop', factor: req.body?.factor || 60 });
    res.json({ tripId: String(trip._id), tripNo: trip.tripNo, ...sim });
  } catch (e) {
    throw bad(e.message);
  }
}));

export default router;
