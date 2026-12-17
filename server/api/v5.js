// Version 5: the driver can be reached on any phone, with no app.
//  - masked calls from the control room through the company number, and call recordings played in Vigilode
//  - the trip pass as a link, sent from the loader's own WhatsApp or SMS (no message service needed)
//  - a live-photo link: the driver opens it, the camera takes a picture of the load, with where the phone is
//  - a live-location link: while it is open on the driver's smartphone, the phone's position is compared with
//    the tracker's, so a tracker taken off the truck or put on another one shows up at once
//  - the recorded rules briefing, in each language, played to the driver at loading
import crypto from 'node:crypto';
import express from 'express';
import { Trip, Alert, Share, Photo, Setting, ACTIVE_TRIP } from '../models.js';
import { h, bad, need, siteAllowed } from '../auth.js';
import { audit } from '../audit.js';
import { getSettings } from '../settings.js';
import { withTrip, raise } from '../engine/rules.js';
import { buildPass } from '../pass.js';
import { view } from './trips.js';
import { num, str, needId } from './util.js';
import { distM, fmtDist } from '../../lib/geo.js';
import { formatPlate } from '../../lib/plates.js';
import { placeCall, twilioReady, fetchRecording } from '../telephony.js';
import { limited } from './public.js';
import { aiReady, comparePhotos, askData } from '../ai.js';
import { checkEwayBill, verifyRecord, liveReadings } from '../adapters.js';

const router = express.Router();
export const publicV5 = express.Router();
const CONTROL = need('CONTROL', 'MANAGER', 'ADMIN', 'SUPERVISOR');
const tenDigits = (v) => String(v || '').replace(/\D/g, '').slice(-10);
const token = () => crypto.randomBytes(18).toString('base64url');
const okToken = (t) => /^[A-Za-z0-9_-]{20,40}$/.test(String(t || ''));

/** Links that open WhatsApp or the SMS app on the sender's own phone, with the message written. */
export function sendLinks(phone, text) {
  const p = tenDigits(phone);
  return {
    whatsapp: p ? `https://wa.me/91${p}?text=${encodeURIComponent(text)}` : `https://wa.me/?text=${encodeURIComponent(text)}`,
    sms: p ? `sms:+91${p}?body=${encodeURIComponent(text)}` : `sms:?body=${encodeURIComponent(text)}`,
  };
}

async function shareFor(trip, kind, minutes, by, note = '') {
  return Share.create({ kind, token: token(), tripId: trip._id, tripNo: trip.tripNo, plate: trip.plate, expiresAt: new Date(Date.now() + minutes * 60000), createdByName: by, note });
}
async function openShare(t, kind) {
  if (!okToken(t)) throw bad('This link does not work.', 404);
  const s = await Share.findOne({ token: t, kind });
  if (!s || s.stopped) throw bad('This link does not work.', 404);
  if (+s.expiresAt < Date.now()) throw bad('This link has expired. Ask the control room for a new one.', 410);
  return s;
}
const origin = (req) => `${req.protocol}://${req.get('host')}`;

const sniffImage = (b) => (b[0] === 0xff && b[1] === 0xd8 ? 'image/jpeg' : b[0] === 0x89 && b[1] === 0x50 ? 'image/png' : b.slice(0, 4).toString() === 'RIFF' && b.slice(8, 12).toString() === 'WEBP' ? 'image/webp' : null);
const sniffAudio = (b) => (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3 ? 'audio/webm' : b.slice(0, 4).toString() === 'OggS' ? 'audio/ogg' : b.slice(4, 8).toString() === 'ftyp' ? 'audio/mp4' : b.slice(0, 3).toString() === 'ID3' || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0) ? 'audio/mpeg' : b.slice(0, 4).toString() === 'RIFF' && b.slice(8, 12).toString() === 'WAVE' ? 'audio/wav' : null);
const fromDataUrl = (v, max) => {
  const buf = Buffer.from(String(v || '').replace(/^data:[^,]*,/, ''), 'base64');
  if (buf.length < 200) throw bad('Nothing arrived. Try again.');
  if (buf.length > max) throw bad('The file is too large.');
  return buf;
};

// ---- masked calls and recordings -----------------------------------------------------------------------------------
router.post('/alerts/:id/bridge', CONTROL, h(async (req, res) => {
  if (!twilioReady()) throw bad('Calls through the company number need Twilio settings in .env (TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM, PUBLIC_URL).', 501);
  const a = await Alert.findById(needId(req.params.id, 'Alert'));
  if (!a?.tripId) throw bad('Not found.', 404);
  if (a.sample || (await Trip.exists({ _id: a.tripId, sample: true }))) throw bad('This is a sample truck made to show the app; its driver is made up, so no call is made.');
  const me = tenDigits(req.user.phone);
  if (!/^[6-9]\d{9}$/.test(me)) throw bad('Add your own mobile number to your login first (Lists and people → People).');
  const sid = await placeCall({ to: `+91${me}`, twimlPath: `/api/hooks/voice/twilio/bridge?a=${a._id}` });
  a.bridges = [...(a.bridges || []).map((x) => (x.toObject ? x.toObject() : x)), { sid, by: req.user.name, at: new Date(), status: 'QUEUED' }].slice(-20);
  await a.save();
  audit(req, 'MASKED_CALL', 'Alert', a._id, `${req.user.name} called the driver of ${a.plate} through the company number`);
  res.json({ ok: true, note: 'Your phone will ring now. Pick it up and you will be joined to the driver. He sees only the company number.' });
}));

router.get('/alerts/:id/recording', need('OWNER', 'ADMIN', 'MANAGER', 'CONTROL', 'AUDITOR', 'SUPERVISOR'), h(async (req, res) => {
  const a = await Alert.findById(needId(req.params.id, 'Alert')).select('call bridges plate').lean();
  if (!a) throw bad('Not found.', 404);
  const i = req.query.b != null ? Number(req.query.b) : null;
  const url = i == null ? a.call?.recordingUrl : a.bridges?.[i]?.recordingUrl;
  if (!url) throw bad('No recording yet.', 404);
  const r = await fetchRecording(url);
  if (!r.ok) throw bad('The recording could not be fetched from the calling service.', 502);
  res.setHeader('Content-Type', r.headers.get('content-type') || 'audio/mpeg');
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.send(Buffer.from(await r.arrayBuffer()));
}));

// ---- the trip pass as a link -----------------------------------------------------------------------------------------
router.post('/trips/:id/pass-link', need('LOADER', 'SUPERVISOR', 'ADMIN', 'MANAGER', 'CONTROL'), h(async (req, res) => {
  const t = await Trip.findById(needId(req.params.id, 'Trip'));
  if (!t) throw bad('Not found.', 404);
  if (!siteAllowed(req.user, t.fromSiteId)) throw bad('This trip does not belong to your site.', 403);
  let s = await Share.findOne({ tripId: t._id, kind: 'PASS', stopped: { $ne: true }, expiresAt: { $gt: new Date(Date.now() + 3600000) } });
  if (!s) s = await shareFor(t, 'PASS', 4 * 24 * 60, req.user.name, 'Trip pass for the driver');
  const pass = await buildPass(t, req.body?.lang);
  const link = `${origin(req)}/p/${s.token}`;
  const text = `${pass.companyName ? `${pass.companyName}: ` : ''}${pass.text}\n${link}`;
  audit(req, 'PASS_LINK', 'Trip', t._id, `${t.tripNo}: trip pass link made for the driver`);
  res.json({ path: `/p/${s.token}`, link, ...sendLinks(t.driverPhone, text) });
}));

publicV5.get('/pass/:token', h(async (req, res) => {
  if (limited(req, 'pass', 200, 10 * 60000)) throw bad('Too many requests. Wait a few minutes.', 429);
  const s = await openShare(req.params.token, 'PASS');
  const t = await Trip.findById(s.tripId).select('tripNo plate fromName toName materialName driverName driverPhone driverCode fromSiteId toSiteId routeId startedAt status from to').lean();
  if (!t) throw bad('This link does not work.', 404);
  Share.updateOne({ _id: s._id }, { $inc: { hits: 1 } }).catch(() => {});
  const pass = await buildPass(t, req.query.lang);
  res.json({ ...pass, tripNo: t.tripNo, plate: t.plate, fromName: t.fromName, toName: t.toName, materialName: t.materialName, driverName: t.driverName, status: t.status });
}));

// ---- a live photo from the driver's phone -------------------------------------------------------------------------
router.post('/trips/:id/snap-link', CONTROL, h(async (req, res) => {
  const t = await Trip.findById(needId(req.params.id, 'Trip'));
  if (!t) throw bad('Not found.', 404);
  if (!ACTIVE_TRIP.includes(t.status)) throw bad('This truck is not on a trip now.', 409);
  const minutes = num(req.body?.minutes ?? 30, 'Minutes', { min: 5, max: 240 });
  const s = await shareFor(t, 'SNAP', minutes, req.user.name, str(req.body?.what || 'the load, from the top', 'What to photograph', { max: 80 }));
  const link = `${origin(req)}/s/${s.token}`;
  const text = `Vigilode: ${formatPlate(t.plate)} - please open this link now and take a photo of ${s.note}. ${link}`;
  audit(req, 'SNAP_LINK', 'Trip', t._id, `${t.tripNo}: live photo asked from the driver`);
  res.json({ path: `/s/${s.token}`, link, expiresAt: s.expiresAt, ...sendLinks(t.driverPhone, text) });
}));

publicV5.get('/snap/:token', h(async (req, res) => {
  if (limited(req, 'snap', 200, 10 * 60000)) throw bad('Too many requests. Wait a few minutes.', 429);
  const s = await openShare(req.params.token, 'SNAP');
  res.json({ plate: s.plate, tripNo: s.tripNo, what: s.note, expiresAt: s.expiresAt, taken: s.hits || 0 });
}));

publicV5.post('/snap/:token', express.json({ limit: '7mb' }), h(async (req, res) => {
  if (limited(req, 'snap-post', 30, 10 * 60000)) throw bad('Too many photos. Wait a few minutes.', 429);
  const s = await openShare(req.params.token, 'SNAP');
  if ((s.hits || 0) >= 5) throw bad('Enough photos have been sent on this link.', 409);
  const buf = fromDataUrl(req.body?.data, 5 * 1024 * 1024);
  const mime = sniffImage(buf);
  if (!mime) throw bad('Only photos are accepted.');
  const lat = Number(req.body?.lat), lon = Number(req.body?.lon), acc = Number(req.body?.acc);
  const hasLoc = Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && (lat || lon);
  const p = await Photo.create({ kind: 'SNAP', tripId: s.tripId, live: true, mime, size: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex'), lat: hasLoc ? lat : undefined, lon: hasLoc ? lon : undefined, data: buf });
  await Share.updateOne({ _id: s._id }, { $inc: { hits: 1 } });
  let far = null;
  await withTrip(s.tripId, async (t) => {
    const tp = t.lastPos?.lat != null ? t.lastPos : null;
    const d = hasLoc && tp ? distM({ lat, lon }, tp) : null;
    t.snaps = [...(t.snaps || []).map((x) => (x.toObject ? x.toObject() : x)), { at: new Date(), photoId: p._id, lat: hasLoc ? lat : undefined, lon: hasLoc ? lon : undefined, acc: Number.isFinite(acc) ? Math.round(acc) : undefined, apartM: d != null ? Math.round(d) : undefined, askedBy: s.createdByName }].slice(-30);
    if (d != null && d > Math.max(1500, (acc || 0) * 2)) {
      far = d;
      await raise(t, { type: 'PHONE_APART', key: `snap:${Math.floor(Date.now() / 1800000)}`, severity: 'ALERT', title: `Driver's photo was taken ${fmtDist(d)} away from the tracker`, text: 'Either the tracker is not on this truck any more, or the photo is not from the truck. Check both now.', lat, lon, at: Date.now() });
    }
    return t;
  });
  res.json({ ok: true, far: far != null });
}));

// ---- the driver's phone as a second position (smartphones only, nothing to install) -------------------------------------
router.post('/trips/:id/drive-link', need('LOADER', 'SUPERVISOR', 'ADMIN', 'MANAGER', 'CONTROL'), h(async (req, res) => {
  const t = await Trip.findById(needId(req.params.id, 'Trip'));
  if (!t) throw bad('Not found.', 404);
  if (!ACTIVE_TRIP.includes(t.status)) throw bad('This truck is not on a trip now.', 409);
  let s = await Share.findOne({ tripId: t._id, kind: 'DRIVE', stopped: { $ne: true }, expiresAt: { $gt: new Date() } });
  if (!s) s = await shareFor(t, 'DRIVE', 3 * 24 * 60, req.user.name, 'Driver phone position');
  const link = `${origin(req)}/d/${s.token}`;
  const text = `Vigilode: ${formatPlate(t.plate)} - open this link and keep it open during the trip, with location on. ${link}`;
  res.json({ path: `/d/${s.token}`, link, ...sendLinks(t.driverPhone, text) });
}));

publicV5.get('/drive/:token', h(async (req, res) => {
  if (limited(req, 'drive', 400, 10 * 60000)) throw bad('Too many requests. Wait a few minutes.', 429);
  const s = await openShare(req.params.token, 'DRIVE');
  const t = await Trip.findById(s.tripId).select('status toName plate phonePos').lean();
  res.json({ plate: s.plate, tripNo: s.tripNo, toName: t?.toName, active: !!t && ACTIVE_TRIP.includes(t.status), last: t?.phonePos?.at || null });
}));

publicV5.post('/drive/:token', express.json({ limit: '10kb' }), h(async (req, res) => {
  if (limited(req, 'drive-post', 600, 10 * 60000)) throw bad('Too many positions. Slow down.', 429);
  const s = await openShare(req.params.token, 'DRIVE');
  const lat = Number(req.body?.lat), lon = Number(req.body?.lon), acc = Number(req.body?.acc);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180 || (!lat && !lon)) throw bad('No position.');
  let stop = false;
  await withTrip(s.tripId, async (t) => {
    if (!ACTIVE_TRIP.includes(t.status)) { stop = true; return t; }
    const tp = t.lastPos?.lat != null && Date.now() - +new Date(t.lastPos.t) < 20 * 60000 ? t.lastPos : null;
    const apart = tp ? Math.round(distM({ lat, lon }, tp)) : null;
    const prev = t.phonePos || {};
    const farNow = apart != null && apart > Math.max(1500, (Number.isFinite(acc) ? acc : 0) * 2);
    t.phonePos = { at: new Date(), lat, lon, acc: Number.isFinite(acc) ? Math.round(acc) : undefined, battery: Number(req.body?.battery) || undefined, apartM: apart ?? undefined, farCount: farNow ? (prev.farCount || 0) + 1 : 0 };
    // Two readings in a row far from the tracker, not one, so a single bad GPS fix does not raise an alert.
    if (t.phonePos.farCount === 2) await raise(t, { type: 'PHONE_APART', key: `drive:${Math.floor(Date.now() / 3600000)}`, severity: 'ALERT', title: `Driver's phone is ${fmtDist(apart)} away from the tracker`, text: 'The tracker may have been taken off this truck or put on another one. Call the driver and check the truck.', lat, lon, at: Date.now() });
    t.markModified('phonePos');
    return t;
  });
  res.json({ ok: true, stop });
}));

// ---- the recorded rules briefing --------------------------------------------------------------------------------------
const BRIEF_KEY = (lang) => `briefing:${lang}`;
router.post('/briefing/:lang', need('ADMIN', 'MANAGER'), express.json({ limit: '9mb' }), h(async (req, res) => {
  const lang = ['en', 'hi', 'bn'].includes(req.params.lang) ? req.params.lang : null;
  if (!lang) throw bad('Language must be en, hi or bn.');
  const buf = fromDataUrl(req.body?.data, 6 * 1024 * 1024);
  const mime = sniffAudio(buf);
  if (!mime) throw bad('Only recorded sound is accepted (webm, ogg, mp3, m4a or wav).');
  const p = await Photo.create({ kind: 'BRIEFING', live: req.body?.live === true, mime, size: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex'), slot: lang, by: req.user._id, data: buf });
  await Setting.updateOne({ key: BRIEF_KEY(lang) }, { $set: { key: BRIEF_KEY(lang), values: { photoId: String(p._id), at: new Date(), by: req.user.name, seconds: num(req.body?.seconds ?? 0, 'Seconds', { min: 0, max: 900 }) } } }, { upsert: true });
  audit(req, 'BRIEFING_RECORDED', 'Setting', null, `Rules briefing recorded in ${lang}`);
  res.json({ ok: true });
}));
router.get('/briefing', need(), h(async (req, res) => {
  const rows = await Setting.find({ key: { $in: ['en', 'hi', 'bn'].map(BRIEF_KEY) } }).lean();
  res.json({ items: Object.fromEntries(rows.map((r) => [r.key.split(':')[1], r.values])) });
}));
router.get('/briefing/:lang/audio', need(), h(async (req, res) => {
  const r = await Setting.findOne({ key: BRIEF_KEY(String(req.params.lang)) }).lean();
  const p = r?.values?.photoId && (await Photo.findById(r.values.photoId));
  if (!p) throw bad('No briefing recorded in this language yet.', 404);
  res.setHeader('Content-Type', p.mime);
  res.setHeader('Cache-Control', 'private, max-age=600');
  res.end(p.data);
}));
router.post('/trips/:id/briefed', need('LOADER', 'SUPERVISOR', 'ADMIN'), h(async (req, res) => {
  const trip = await withTrip(needId(req.params.id, 'Trip'), async (t) => {
    t.briefing = { at: new Date(), byName: req.user.name, lang: String(req.body?.lang || '').slice(0, 2), heard: req.body?.heard === true };
    return t;
  });
  audit(req, 'BRIEFING_PLAYED', 'Trip', trip._id, `${trip.tripNo}: rules briefing played to the driver`);
  res.json({ ok: true });
}));

// ---- automatic face check (worked out on the receiver's phone) ------------------------------------------------------
router.post('/trips/:id/face-match', need('RECEIVER', 'SUPERVISOR', 'ADMIN'), h(async (req, res) => {
  const S = await getSettings();
  const d = num(req.body?.distance, 'Face distance', { min: 0, max: 3 });
  const trip = await withTrip(needId(req.params.id, 'Trip'), async (t) => {
    if (!['RECEIVED', 'ARRIVED'].includes(t.status)) throw bad('Check the face when the truck is at the unloading gate.', 409);
    if (!siteAllowed(req.user, t.toSiteId)) throw bad('This truck is not booked for your site.', 403);
    const same = d < 0.6;
    t.faceMatch = { score: +Math.max(0, Math.min(1, 1 - d / 1.2)).toFixed(2), same, at: new Date(), byName: req.user.name };
    if (!same) await raise(t, { type: 'FACE_MISMATCH', key: 'face', severity: 'ALERT', title: 'Automatic face check: the man at the gate does not look like the driver photographed at loading', text: 'Check his licence and call the transporter. A person must confirm before anything else is done.', at: Date.now() });
    return t;
  });
  audit(req, 'FACE_CHECK', 'Trip', trip._id, `${trip.tripNo}: automatic face check says ${trip.faceMatch.same ? 'same man' : 'DIFFERENT man'}`);
  res.json({ trip: view(trip, req.user, S) });
}));

// ---- optional AI: photo comparison and questions in your own words ----------------------------------------------------
router.post('/trips/:id/ai-compare', need('RECEIVER', 'SUPERVISOR', 'ADMIN', 'MANAGER', 'CONTROL'), h(async (req, res) => {
  if (!aiReady()) throw bad('AI photo comparison needs ANTHROPIC_API_KEY in .env.', 501);
  const t = await Trip.findById(needId(req.params.id, 'Trip')).select('tripNo plate materialName photos toSiteId').lean();
  if (!t) throw bad('Not found.', 404);
  if (!siteAllowed(req.user, t.toSiteId)) throw bad('This trip does not belong to your site.', 403);
  const ORDER = ['TOP', 'MARK', 'W5', 'W1', 'W3', 'W7', 'BACK', 'LEFT', 'RIGHT'];
  const pick = (stage) => (t.photos || []).filter((p) => p.stage === stage && ORDER.includes(p.slot)).sort((a, b) => ORDER.indexOf(a.slot) - ORDER.indexOf(b.slot)).slice(0, 4);
  const load = pick('LOAD'), unload = pick('UNLOAD');
  if (!load.length || !unload.length) throw bad('Photos of the load are needed from both ends: the top or back at loading, and the same at unloading.', 409);
  const get = async (list) => (await Photo.find({ _id: { $in: list.map((x) => x.id) } }).lean()).map((p) => ({ mime: p.mime, data: p.data.buffer ? Buffer.from(p.data.buffer) : Buffer.from(p.data) }));
  const result = await comparePhotos({ before: await get(load), after: await get(unload), material: t.materialName, plate: formatPlate(t.plate) });
  await withTrip(t._id, async (trip) => {
    trip.aiCompare = { ...result, at: new Date(), byName: req.user.name };
    trip.markModified('aiCompare');
    if (result.verdict === 'CHANGED' && result.confidence >= 0.6) await raise(trip, { type: 'AI_PHOTO', key: 'compare', severity: 'ALERT', title: 'The load looks different from the loading photos', text: `${result.findings.slice(0, 2).join(' ')} A person must look at both photos before deciding.`, at: Date.now() });
    return trip;
  });
  audit(req, 'AI_COMPARE', 'Trip', t._id, `${t.tripNo}: AI photo check says ${result.verdict} (${Math.round(result.confidence * 100)}%)`);
  res.json(result);
}));

router.get('/ask/ai', need('ADMIN', 'MANAGER', 'AUDITOR', 'CONTROL'), h(async (req, res) => {
  if (!aiReady()) throw bad('Questions in your own words need ANTHROPIC_API_KEY in .env. The quick questions above still work without it.', 501);
  const q = String(req.query.q || '').trim().slice(0, 400);
  if (q.length < 4) throw bad('Type a question.');
  const since = new Date(Date.now() - 30 * 86400000);
  const [alerts, active, done] = await Promise.all([
    Alert.find({ status: { $ne: 'CLOSED' }, sim: { $ne: true } }).sort({ at: -1 }).limit(60).select('plate tripNo title severity status at level acceptedBy call.reason call.mismatch patrol.status').lean(),
    Trip.find({ status: { $in: ACTIVE_TRIP }, sim: { $ne: true } }).limit(200).select('tripNo plate status driverName transporterName fromName toName flagged flagLevel lastPos.t lastPos.speed counts startedAt materialName weights.netKg').lean(),
    Trip.find({ status: 'COMPLETED', sim: { $ne: true }, completedAt: { $gte: since } }).limit(3000).select('transporterName driverName plate flagged unload.shortKg unload.withinTolerance materialName fromName toName completedAt').lean(),
  ]);
  const by = (key) => {
    const m = new Map();
    for (const t of done) { const k = t[key] || '-'; const x = m.get(k) || { trips: 0, flagged: 0, shortKg: 0, overLimit: 0 }; x.trips++; if (t.flagged) x.flagged++; x.shortKg += Math.max(0, t.unload?.shortKg || 0); if (t.unload?.withinTolerance === false) x.overLimit++; m.set(k, x); }
    return Object.fromEntries([...m.entries()].sort((a, b) => b[1].shortKg - a[1].shortKg).slice(0, 40));
  };
  const facts = { openAlerts: alerts, trucksOutNow: active, last30Days: { trips: done.length, byTransporter: by('transporterName'), byDriver: by('driverName'), byTruck: by('plate') } };
  const answer = await askData(q, facts);
  audit(req, 'ASK_AI', 'System', null, `Asked: ${q.slice(0, 120)}`);
  res.json({ answer });
}));

// ---- outside records: e-way bill, RC and licence, live weighbridge readings ----------------------------------------------
router.post('/trips/:id/ewb-check', need('LOADER', 'SUPERVISOR', 'ADMIN', 'MANAGER', 'CONTROL', 'RECEIVER'), h(async (req, res) => {
  const t0 = await Trip.findById(needId(req.params.id, 'Trip')).select('docs plate').lean();
  if (!t0) throw bad('Not found.', 404);
  let out;
  try { out = await checkEwayBill(t0); } catch (e) { throw bad(e.message, /needs/.test(e.message) ? 501 : 400); }
  await withTrip(t0._id, async (t) => {
    t.ewb = out;
    t.markModified('ewb');
    if (out.vehicleMatches === false || out.active === false || out.validNow === false) await raise(t, { type: 'EWB_PROBLEM', key: 'ewb', severity: 'ALERT', title: out.vehicleMatches === false ? `E-way bill is for vehicle ${out.vehicle}, not this truck` : out.active === false ? 'E-way bill is cancelled or rejected' : 'E-way bill has run out', text: 'The paperwork does not match the truck that is carrying the load.', at: Date.now() });
    return t;
  });
  res.json(out);
}));
router.post('/admin/verify', need('ADMIN', 'MANAGER'), h(async (req, res) => {
  const type = req.body?.type === 'DL' ? 'DL' : 'RC';
  const number = str(req.body?.number, type === 'DL' ? 'Licence number' : 'Vehicle number', { min: 6, max: 20 }).toUpperCase().replace(/\s/g, '');
  let out;
  try { out = await verifyRecord(type, number); } catch (e) { throw bad(e.message, /needs/.test(e.message) ? 501 : 400); }
  audit(req, 'RECORD_CHECK', type === 'DL' ? 'Driver' : 'Vehicle', null, `${type} ${number} checked with the government record`);
  res.json(out);
}));
router.get('/weighbridges/live', need(), h(async (req, res) => res.json({ items: liveReadings() })));

export default router;
