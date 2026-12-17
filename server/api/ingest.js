// Ways for positions to arrive over HTTP instead of the TCP gateway:
//   /api/ingest/osmand   - the free "Traccar Client" phone app (a phone acting as a tracker), also OsmAnd
//   /api/ingest/traccar  - positions forwarded by a Traccar server, for tracker models Vigilode cannot read directly
//   /api/hooks/voice/... - results posted back by the calling service
// All of them need the shared key from the server settings (INGEST_KEY / HOOK_KEY) in the address: ?key=...
import crypto from 'node:crypto';
import express from 'express';
import { env } from '../env.js';
import { ingest } from '../engine/ingest.js';
import { hardwareEvent } from '../engine/hardware.js';
import { tollCrossing, weighbridgeReading, smsPosition, lockPermit } from '../adapters.js';
import { saveCallResult, fromBolna } from '../voice.js';
import { fillScript } from '../voice.js';
import { Alert, Trip, Driver, ACTIVE_TRIP } from '../models.js';
import { getSettings } from '../settings.js';
import { judgeClaim } from '../claims.js';
import { withTrip, raise } from '../engine/rules.js';
import { validTwilio, twiml, scriptTwiml, answerTwiml, bridgeTwiml, KEYS, KEY_WORDS, STATUS } from '../telephony.js';

const sameKey = (given, want) => {
  const a = Buffer.from(String(given || ''));
  const b = Buffer.from(String(want || ''));
  return b.length >= 12 && a.length === b.length && crypto.timingSafeEqual(a, b);
};
const guard = (name) => (req, res, next) => {
  if (!sameKey(req.query.key, env(name))) return res.status(403).json({ error: `Wrong or missing key. Set ${name} on the server (12+ characters) and add ?key=... to the address.` });
  next();
};

const KNOTS = 1.852;
const ALARM = { tampering: 'tamper', removing: 'removal', sos: 'sos', powerCut: 'powerCut', powerOff: 'powerOff', lowBattery: 'lowBattery', jamming: 'jamming' };
const ms = (v) => {
  if (v == null || v === '') return Date.now();
  const n = Number(v);
  if (Number.isFinite(n)) return n < 1e11 ? n * 1000 : n;
  const d = Date.parse(v);
  return Number.isFinite(d) ? d : Date.now();
};

export const ingestRouter = express.Router();
ingestRouter.use(express.json({ limit: '200kb' }), express.urlencoded({ extended: false, limit: '50kb' }));

// Add-on hardware and cameras: body-up sensor, tailgate or tarpaulin e-lock, on-board weighing, electronic seal,
// gate camera, AI dashcam. Each posts { imei or plate, type, value, lat, lon, at } here with ?key=INGEST_KEY.
ingestRouter.post('/event', guard('INGEST_KEY'), async (req, res) => {
  try {
    const r = await hardwareEvent({ ...(req.body || {}), at: ms(req.body?.at) });
    res.status(r.ok ? 200 : 404).json(r);
  } catch (e) {
    res.status(400).json({ ok: false, error: e.message });
  }
});

ingestRouter.all('/osmand', guard('INGEST_KEY'), async (req, res) => {
  try {
    const b = req.body || {};
    let m;
    if (b.location?.coords) {
      // newer Traccar Client: one JSON object per position
      const c = b.location.coords;
      const batt = b.location.battery?.level;
      m = { key: b.device_id, time: ms(b.location.timestamp), lat: +c.latitude, lon: +c.longitude, speed: Math.max(0, +c.speed || 0) * 3.6, course: +c.heading || 0, battery: batt != null ? batt * 100 : undefined, charging: b.location.battery?.is_charging };
    } else {
      const q = { ...req.query, ...b };
      m = { key: q.id || q.deviceid, time: ms(q.timestamp), lat: +q.lat, lon: +q.lon, speed: (+q.speed || 0) * KNOTS, course: +q.bearing || +q.heading || 0, battery: q.batt != null ? +q.batt : undefined };
    }
    if (!m.key || !Number.isFinite(m.lat) || !Number.isFinite(m.lon)) return res.status(400).json({ error: 'id, lat and lon are needed.' });
    const r = await ingest({ ...m, protocol: 'phone', kind: 'position', absoluteTime: true, valid: true, remote: req.ip });
    res.json({ ok: true, known: r.known });
  } catch (e) {
    res.status(500).json({ error: 'Could not store the position.' });
  }
});

// FASTag / toll crossings, weighbridge machines and tracker SMS messages (see server/adapters.js).
ingestRouter.post('/toll', guard('INGEST_KEY'), async (req, res) => {
  try {
    const b = req.body || {};
    const r = await tollCrossing({ plate: b.plate || b.vehicleNo, plaza: b.plaza || b.tollPlaza || b.plazaName, lat: Number(b.lat), lon: Number(b.lon ?? b.lng), at: ms(b.at || b.time) });
    res.status(r.ok ? 200 : 404).json(r);
  } catch (e) { res.status(400).json({ ok: false, error: e.message }); }
});
// E-locks ask before they open: only inside the trip's destination (or at loading, inside the loading place).
ingestRouter.all('/lock-permit', guard('INGEST_KEY'), async (req, res) => {
  try {
    const b = { ...(req.query || {}), ...(req.body || {}) };
    const r = await lockPermit({ imei: b.imei || b.deviceId, plate: b.plate, lat: Number(b.lat), lon: Number(b.lon ?? b.lng) });
    res.json(r);
  } catch (e) { res.status(400).json({ allow: false, reason: e.message }); }
});
ingestRouter.post('/weight', guard('INGEST_KEY'), (req, res) => {
  try { res.json(weighbridgeReading(req.body || {})); } catch (e) { res.status(400).json({ ok: false, error: e.message }); }
});
ingestRouter.post('/sms', guard('INGEST_KEY'), async (req, res) => {
  try {
    const b = req.body || {};
    const r = await smsPosition({ from: b.from || b.From || b.sender, text: b.text || b.Body || b.message });
    res.status(r.ok ? 200 : 404).json(r);
  } catch (e) { res.status(400).json({ ok: false, error: e.message }); }
});

ingestRouter.post('/traccar', guard('INGEST_KEY'), async (req, res) => {
  try {
    const b = req.body || {};
    const p = b.position;
    const key = b.device?.uniqueId;
    if (!key) return res.status(400).json({ error: 'device.uniqueId is needed.' });
    const alarmName = b.event?.attributes?.alarm || p?.attributes?.alarm;
    const alarm = alarmName ? ALARM[String(alarmName).split(',')[0]] : undefined;
    const battery = p?.attributes?.batteryLevel;
    if (p && Number.isFinite(+p.latitude)) {
      await ingest({ key, protocol: 'traccar', kind: 'position', absoluteTime: true, time: ms(p.fixTime || p.deviceTime), lat: +p.latitude, lon: +p.longitude, speed: (+p.speed || 0) * KNOTS, course: +p.course || 0, valid: p.valid !== false, battery, alarm, remote: req.ip });
    } else await ingest({ key, protocol: 'traccar', kind: 'status', battery, alarm, remote: req.ip });
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: 'Could not store the position.' });
  }
});

export const hooksRouter = express.Router();
hooksRouter.use(express.json({ limit: '1mb' }));

hooksRouter.post('/voice/bolna', guard('HOOK_KEY'), async (req, res) => {
  try {
    const out = fromBolna(req.body || {});
    if (out.executionId && out.status) await saveCallResult(out.executionId, out);
    res.json({ ok: true });
  } catch {
    res.status(500).json({ error: 'Could not store the call result.' });
  }
});

// For any other dialler: { id, status: COMPLETED|NO_ANSWER|FAILED, answered, transcript, summary, recordingUrl }
hooksRouter.post('/voice/generic', guard('HOOK_KEY'), async (req, res) => {
  try {
    const b = req.body || {};
    const status = ['COMPLETED', 'NO_ANSWER', 'FAILED', 'BUSY', 'RINGING', 'IN_PROGRESS'].includes(b.status) ? b.status : null;
    if (!b.id || !status) return res.status(400).json({ error: 'id and status are needed.' });
    const a = await saveCallResult(b.id, { status, answered: b.answered, transcript: b.transcript, summary: b.summary, recordingUrl: b.recordingUrl });
    res.json({ ok: !!a });
  } catch {
    res.status(500).json({ error: 'Could not store the call result.' });
  }
});

// ---- Twilio: the keypad call to the driver, masked calls and the SOS number ---------------------------------------
hooksRouter.use('/voice/twilio', express.urlencoded({ extended: false, limit: '100kb' }));
hooksRouter.use('/missed-call', express.urlencoded({ extended: false, limit: '50kb' }));
const fromTwilio = (req, res, next) => (validTwilio(req) ? next() : res.status(403).type('text/xml').send(twiml('<Reject/>')));
const langOf = async (phone) => ((await Driver.findOne({ phone }).select('language').lean())?.language || 'hi');
const lastTen = (v) => String(v || '').replace(/\D/g, '').slice(-10);

hooksRouter.post('/voice/twilio/script', fromTwilio, async (req, res) => {
  res.type('text/xml');
  try {
    const a = await Alert.findById(String(req.query.a || '')).select('tripId').lean();
    const t = a && (await Trip.findById(a.tripId).select('plate driverName driverPhone toName').lean());
    if (!t) return res.send(twiml('<Hangup/>'));
    const S = await getSettings();
    const lang = await langOf(t.driverPhone);
    const question = fillScript(S[`callScript${lang === 'bn' ? 'Bn' : lang === 'en' ? 'En' : 'Hi'}`], t);
    res.send(scriptTwiml({ alertId: String(a._id), lang, opening: S.callOpening, question, round: Number(req.query.round) || 1 }));
  } catch {
    res.send(twiml('<Hangup/>'));
  }
});

hooksRouter.post('/voice/twilio/answer', fromTwilio, async (req, res) => {
  res.type('text/xml');
  try {
    const alert = await Alert.findById(String(req.query.a || ''));
    if (!alert) return res.send(twiml('<Hangup/>'));
    const t = await Trip.findById(alert.tripId).select('driverPhone plate lastPos').lean();
    const lang = await langOf(t?.driverPhone);
    const key = KEYS[String(req.body?.Digits || '').slice(0, 1)] || null;
    const S = await getSettings();
    alert.call.answered = true;
    alert.call.keypad = key || 'NONE';
    alert.call.transcript = key ? `Driver pressed ${req.body.Digits}: ${KEY_WORDS[key]}` : 'Driver did not press a known key';
    alert.call.status = 'IN_PROGRESS';
    alert.markModified('call');
    await alert.save();
    if (['JAM', 'POLICE', 'BREAKDOWN', 'MEAL'].includes(key)) await judgeClaim(alert._id, { reason: key, text: alert.call.transcript }).catch(() => {});
    if (key === 'HELP') {
      await withTrip(alert.tripId, async (trip) => {
        await raise(trip, { type: 'SOS', key: 'keypad', severity: 'CRITICAL', title: 'Driver pressed 9 for help on the automatic call', text: 'He may be in danger or forced to say something else. Send help and call him back.', lat: trip.lastPos?.lat, lon: trip.lastPos?.lon, at: Date.now() });
      }).catch(() => {});
    }
    res.send(answerTwiml({ lang, key, controlPhone: S.controlRoomPhone ? `+91${lastTen(S.controlRoomPhone)}` : '' }));
  } catch {
    res.send(twiml('<Hangup/>'));
  }
});

hooksRouter.post('/voice/twilio/status', fromTwilio, async (req, res) => {
  try {
    const sid = String(req.body?.CallSid || '');
    const status = STATUS[String(req.body?.CallStatus || '').toLowerCase()];
    if (sid && status) {
      const a = await Alert.findOne({ 'call.executionId': sid });
      if (a) {
        // A keypad answer was already judged; the end of the call only closes the record.
        a.call.status = a.call.keypad && status === 'COMPLETED' ? 'COMPLETED' : status === 'COMPLETED' && !a.call.keypad ? 'NO_ANSWER' : status;
        if (['COMPLETED', 'NO_ANSWER', 'FAILED', 'BUSY'].includes(a.call.status)) a.call.endedAt = new Date();
        a.markModified('call');
        await a.save();
      } else {
        await Alert.updateOne({ 'bridges.sid': sid }, { $set: { 'bridges.$.status': status, ...(['COMPLETED', 'NO_ANSWER', 'FAILED', 'BUSY'].includes(status) ? { 'bridges.$.endedAt': new Date() } : {}) } });
      }
    }
    res.type('text/xml').send(twiml(''));
  } catch {
    res.type('text/xml').send(twiml(''));
  }
});

hooksRouter.post('/voice/twilio/recording', fromTwilio, async (req, res) => {
  try {
    const sid = String(req.body?.CallSid || '');
    const url = String(req.body?.RecordingUrl || '');
    if (sid && /^https:\/\//.test(url)) {
      const r = await Alert.updateOne({ 'call.executionId': sid }, { $set: { 'call.recordingUrl': url } });
      if (!r.modifiedCount) await Alert.updateOne({ 'bridges.sid': sid }, { $set: { 'bridges.$.recordingUrl': url } });
    }
  } catch { /* keep Twilio happy */ }
  res.type('text/xml').send(twiml(''));
});

hooksRouter.post('/voice/twilio/bridge', fromTwilio, async (req, res) => {
  res.type('text/xml');
  try {
    const a = await Alert.findById(String(req.query.a || '')).select('tripId').lean();
    const t = a && (await Trip.findById(a.tripId).select('plate driverPhone').lean());
    if (!t?.driverPhone) return res.send(twiml('<Hangup/>'));
    res.send(bridgeTwiml({ to: `+91${lastTen(t.driverPhone)}`, plate: t.plate }));
  } catch {
    res.send(twiml('<Hangup/>'));
  }
});

// A missed call to the SOS number from a driver on a trip. Twilio: point the number's voice address here; the call
// is rejected, so the driver pays nothing. Other missed-call services post { from } with ?key=HOOK_KEY.
async function sosFrom(phone, via) {
  const p = lastTen(phone);
  if (!/^[6-9]\d{9}$/.test(p)) return false;
  const t = await Trip.findOne({ driverPhone: p, status: { $in: ACTIVE_TRIP } }).sort({ createdAt: -1 }).select('_id').lean();
  if (!t) return false;
  await withTrip(t._id, async (trip) => {
    await raise(trip, { type: 'SOS', key: `missed:${Math.floor(Date.now() / 600000)}`, severity: 'CRITICAL', title: 'Driver gave a missed call to the SOS number', text: `Received ${via}. Call him back from a different number and send the nearest patrol.`, lat: trip.lastPos?.lat, lon: trip.lastPos?.lon, at: Date.now() });
  });
  return true;
}
hooksRouter.post('/voice/twilio/sos', fromTwilio, async (req, res) => {
  await sosFrom(req.body?.From, 'through the SOS number').catch(() => false);
  res.type('text/xml').send(twiml('<Reject reason="busy"/>'));
});
hooksRouter.all('/missed-call', guard('HOOK_KEY'), async (req, res) => {
  const b = { ...(req.query || {}), ...(req.body || {}) };
  const ok = await sosFrom(b.from || b.From || b.CallFrom || b.caller || b.msisdn, 'through the missed-call service').catch(() => false);
  res.json({ ok });
});
