// The AI brain: one loop that watches every truck and the whole system, and acts.
//  1. For every truck on a trip: the arrival time left, learnt from past trips on the same way, and a live risk
//     score from 0 to 100 built from its open alerts, the model trained on your finished trips, how long it has
//     stood, how long its tracker has been silent, how late it is, and the driver's phone.
//  2. As the risk climbs it acts, each action once per truck per half hour: it calls the driver, messages the
//     control room (WhatsApp or SMS, and an alert on their phones), e-mails, and at the top wakes the owner.
//  3. It inspects every finished trip for the owner: km driven, time taken, stops, weights against the usual for
//     that transporter and route, the steps of the procedure, and gives a verdict: clean, review or suspicious.
//  4. It watches the system itself: trackers gone quiet, the tracker gateway, calls that fail, alerts nobody took.
// Every decision is written to the brain log with the reasons, so anyone can see why it did what it did.
import { env } from './env.js';
import { Trip, Alert, Route, Stop, Position, User, Device, Outbox, Material, BrainLog, Setting } from './models.js';
import { nearestOnLine, lineLengthM, distM, windowState } from '../lib/geo.js';
import { startCall } from './voice.js';
import { notifyPhone } from './notify.js';
import { pushToRoles } from './push.js';
import { sendMail, mailReady } from './mail.js';
import { aiReady } from './ai.js';
import { getSettings } from './settings.js';
import { drivingOf } from '../lib/driving.js';

const MIN = 60000;
const LEVELS = [[75, 'CRITICAL'], [55, 'HIGH'], [30, 'ELEVATED'], [0, 'LOW']];
const levelOf = (s) => LEVELS.find(([n]) => s >= n)[1];
const link = (path) => `${String(env('PUBLIC_URL') || '').replace(/\/+$/, '')}${path}`;
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : null; };
const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * p))] : null; };

// ---- learning from finished trips -------------------------------------------------------------------------------
let learnt = { at: 0, ways: new Map(), transporters: new Map() };
export async function learn(force = false) {
  if (!force && Date.now() - learnt.at < 60 * MIN) return learnt;
  const done = await Trip.find({ status: 'COMPLETED', sim: { $ne: true }, startedAt: { $ne: null }, completedAt: { $gte: new Date(Date.now() - 120 * 86400000) } })
    .select('fromSiteId toSiteId distanceKm startedAt arrival.at receive.at completedAt transporterName unload.shortPct metrics.gpsKm').limit(8000).lean();
  const ways = new Map(), tr = new Map();
  for (const t of done) {
    const end = +new Date(t.arrival?.at || t.receive?.at || t.completedAt);
    const mins = (end - +new Date(t.startedAt)) / MIN;
    const key = `${t.fromSiteId}>${t.toSiteId}`;
    const w = ways.get(key) || { mins: [], kmh: [] };
    if (mins > 5 && mins < 3 * 24 * 60) {
      w.mins.push(mins);
      const km = t.metrics?.gpsKm || t.distanceKm;
      if (km > 0) { const v = km / (mins / 60); if (v >= 5 && v <= 80) w.kmh.push(v); }
    }
    ways.set(key, w);
    if (t.transporterName && Number.isFinite(t.unload?.shortPct)) { const x = tr.get(t.transporterName) || []; x.push(t.unload.shortPct); tr.set(t.transporterName, x); }
  }
  const W = new Map([...ways.entries()].map(([k, w]) => [k, { n: w.mins.length, p50: median(w.mins), p90: pct(w.mins, 0.9), kmh: median(w.kmh) }]));
  const T = new Map([...tr.entries()].map(([k, a]) => { const m = a.reduce((s, x) => s + x, 0) / a.length; const sd = Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / Math.max(1, a.length - 1)); return [k, { n: a.length, mean: m, sd }]; }));
  learnt = { at: Date.now(), ways: W, transporters: T };
  return learnt;
}

/** Time left for a truck: distance still to go, at the speed trucks really make on this way. */
export function etaOf(trip, S, route, L) {
  const p = trip.lastPos;
  if (!p?.lat || !trip.to?.lat) return null;
  let remainingKm, source;
  if (route?.points?.length > 1) {
    const near = nearestOnLine(p, route.points);
    remainingKm = Math.max(0, (lineLengthM(route.points) - near.alongM) / 1000) + (near.d > 2000 ? near.d / 1000 : 0);
    source = 'route';
  } else {
    remainingKm = (distM(p, trip.to) / 1000) * 1.25;
    source = 'straight line + 25%';
  }
  const way = L.ways.get(`${trip.fromSiteId}>${trip.toSiteId}`);
  const kmh = way?.kmh && way.n >= 3 ? way.kmh : S.avgSpeedKmh;
  const minutesLeft = Math.round((remainingKm / kmh) * 60);
  const eta = Date.now() + minutesLeft * MIN;
  const planned = trip.etaAt ? +new Date(trip.etaAt) : null;
  return { remainingKm: +remainingKm.toFixed(1), minutesLeft, at: new Date(eta), kmh: Math.round(kmh), learnt: !!(way?.kmh && way.n >= 3), trips: way?.n || 0, lateMin: planned ? Math.max(0, Math.round((eta - planned) / MIN)) : 0, source };
}

// ---- the live risk score --------------------------------------------------------------------------------------------
const SEV = { CRITICAL: 35, ALERT: 20, WATCH: 6 };
export function scoreTrip({ trip, alerts, model, eta, S, now }) {
  let s = 0;
  const why = [];
  const open = alerts.filter((a) => a.status !== 'CLOSED');
  if (open.length) {
    const top = open.reduce((m, a) => (SEV[a.severity] > SEV[m.severity] ? a : m), open[0]);
    s += SEV[top.severity] || 0;
    why.push(`${{ CRITICAL: 'Critical alert', ALERT: 'Alert', WATCH: 'Watch' }[top.severity] || 'Alert'}: ${top.title}`);
    if (open.length > 1) { s += Math.min(12, (open.length - 1) * 4); why.push(`${open.length} open alerts`); }
    if (open.some((a) => a.call?.mismatch)) { s += 10; why.push('the driver\'s reason does not fit the map'); }
  } else if (trip.flagged) { s += 10; why.push('flagged earlier on this trip'); }
  if (model?.p != null) {
    s += Math.round(model.p * 30);
    if (model.p >= 0.35) why.push(`trained model: ${Math.round(model.p * 100)}% chance of trouble${model.why?.length ? ` (${model.why.join(', ').toLowerCase()})` : ''}`);
  }
  const e = trip.engine || {};
  if (e.anchor?.t && trip.status === 'RUNNING') {
    const m = Math.round((now - +new Date(e.anchor.t)) / MIN);
    const lim = e.limit || S.stopLimitMin;
    if (m >= lim * 0.6) { s += Math.min(20, Math.round((m / lim) * 10)); why.push(`standing ${m} min (limit ${lim})`); }
  }
  const quiet = trip.lastPos?.t ? Math.round((now - +new Date(trip.lastPos.t)) / MIN) : null;
  if (quiet != null && trip.status === 'RUNNING' && quiet >= S.signalLostMin * 0.7) { s += Math.min(20, Math.round((quiet / S.signalLostMin) * 10)); why.push(`tracker silent ${quiet} min`); }
  if (eta?.lateMin >= 30) { s += Math.min(12, Math.round(eta.lateMin / 30) * 3); why.push(`about ${eta.lateMin} min behind time`); }
  if (trip.phonePos?.apartM > 1500) { s += 15; why.push(`driver's phone ${Math.round(trip.phonePos.apartM / 100) / 10} km from the tracker`); }
  if (windowState(now, [{ from: S.nightFrom, to: S.nightTo }], S.tzOffsetMin).active && trip.status === 'RUNNING') { s += 5; why.push('night'); }
  const score = Math.max(0, Math.min(100, s));
  return { score, level: levelOf(score), reasons: why.slice(0, 6) };
}

// ---- acting on the risk ------------------------------------------------------------------------------------------------
async function phonesOf(roles) {
  return (await User.find({ role: { $in: roles }, active: true, phone: { $nin: [null, ''] } }).select('phone').lean()).map((u) => u.phone);
}
async function act(trip, r, alerts, S, now) {
  const b = trip.brain || {};
  const done = [];
  const since = (k, m) => !b[k] || now - +new Date(b[k]) >= m * MIN || (b.level && LEVELS.findIndex(([, l]) => l === r.level) < LEVELS.findIndex(([, l]) => l === b.level));
  const head = `Vigilode AI: ${trip.plate} risk ${r.score}/100 (${r.level.toLowerCase()})`;
  const body = `${head}. ${r.reasons.slice(0, 3).join('; ')}. ${trip.fromName} → ${trip.toName}.${trip.lastPos?.lat ? ` Last seen https://maps.google.com/?q=${trip.lastPos.lat},${trip.lastPos.lon}` : ''} ${link(`/trips/${trip._id}`)}`;
  if (r.score >= S.brainCallAt && since('call', 25)) {
    const a = alerts.filter((x) => x.status !== 'CLOSED' && ['ALERT', 'CRITICAL'].includes(x.severity)).sort((x, y) => +y.at - +x.at)[0];
    const busy = a?.call && ['QUEUED', 'RINGING', 'IN_PROGRESS'].includes(a.call.status) && now - +new Date(a.call.startedAt || 0) < 20 * MIN;
    const recent = a?.call?.startedAt && now - +new Date(a.call.startedAt) < 25 * MIN;
    if (a && !busy && !recent && S.callProvider !== 'none') {
      const full = await Alert.findById(a._id);
      if (full) { await startCall(full, trip).catch(() => {}); done.push(trip.sample ? 'would call the driver (sample truck: no real call)' : 'called the driver'); b.call = new Date(now); }
    }
  }
  if (r.score >= S.brainMsgAt && since('msg', 30)) {
    await pushToRoles(['CONTROL'], { title: head, body: r.reasons.slice(0, 2).join('; '), tag: `brain-${trip._id}`, url: `/trips/${trip._id}`, severity: r.level === 'CRITICAL' ? 'CRITICAL' : 'ALERT' }).catch(() => {});
    if (!trip.sample) for (const p of await phonesOf(['CONTROL'])) await notifyPhone(p, body).catch(() => {});
    done.push('messaged the control room');
    b.msg = new Date(now);
  }
  if (r.score >= S.brainMailAt && since('mail', 60) && !trip.sample && mailReady() && (S.brainEmails || S.reportEmails)) {
    const ok = await sendMail({ to: S.brainEmails || S.reportEmails, subject: `[Vigilode AI] ${r.level} risk: ${trip.plate} (${trip.tripNo})`, text: `${body}\n\nWhy:\n- ${r.reasons.join('\n- ')}` });
    if (ok) { done.push('e-mailed'); b.mail = new Date(now); }
  }
  if (r.score >= S.brainOwnerAt && since('owner', 60)) {
    await pushToRoles(['OWNER', 'MANAGER'], { title: head, body: r.reasons.slice(0, 2).join('; '), tag: `brain-owner-${trip._id}`, url: `/trips/${trip._id}`, severity: 'CRITICAL' }).catch(() => {});
    if (!trip.sample) for (const p of await phonesOf(['OWNER', 'MANAGER'])) await notifyPhone(p, body).catch(() => {});
    done.push('told the owner and managers');
    b.owner = new Date(now);
  }
  b.level = r.level;
  return { done, brain: b };
}

// ---- the inspection of a finished trip -----------------------------------------------------------------------------------
export async function metricsOf(trip) {
  const pts = await Position.find({ tripId: trip._id }).select('lat lon t speed course').sort({ t: 1 }).limit(20000).lean();
  const S = await getSettings();
  const driving = drivingOf(pts, { limitKmh: S.maxSpeedKmh || 60 });
  let km = 0, maxSpeed = 0;
  for (let i = 1; i < pts.length; i++) {
    const d = distM(pts[i - 1], pts[i]);
    if (d < 5000) km += d;
    maxSpeed = Math.max(maxSpeed, pts[i].speed || 0);
  }
  const stops = await Stop.find({ tripId: trip._id }).select('minutes verdict').lean();
  const end = trip.arrival?.at || trip.receive?.at || trip.completedAt;
  const transitMin = trip.startedAt && end ? Math.round((+new Date(end) - +new Date(trip.startedAt)) / MIN) : null;
  const unexplainedMin = stops.filter((s) => ['UNEXPLAINED', 'OVERSTAY', 'RED'].includes(s.verdict)).reduce((s, x) => s + (x.minutes || 0), 0);
  const slots = new Set((trip.photos || []).map((p) => `${p.stage}:${p.slot}`));
  const steps = [
    ['Number plate scanned at loading', trip.plateScan?.method === 'SCAN'],
    ['Tracker scanned at loading', trip.deviceScan?.method === 'SCAN'],
    ['Load photographed from the top', slots.has('LOAD:TOP')],
    ['Driver photographed', slots.has('LOAD:DRIVER')],
    ...(trip.mark?.num ? [['Mark checked at unloading', !!trip.idCheck?.at]] : []),
    ['Number plate scanned at unloading', trip.receive?.plateMethod === 'SCAN'],
    ['Load photographed at unloading', [...slots].some((x) => x.startsWith('UNLOAD:'))],
    ['Weights entered from the slip', !!trip.unload?.slipNo],
  ];
  return {
    // Old points are cleared after a while; the distance the engine counted live stays on the trip.
    gpsKm: pts.length > 1 ? +(km / 1000).toFixed(1) : trip.counts?.km > 0 ? +(+trip.counts.km).toFixed(1) : null,
    points: pts.length, maxSpeed: pts.length > 1 ? Math.round(maxSpeed) : null, transitMin,
    loadingMin: trip.startedAt ? Math.round((+new Date(trip.startedAt) - +new Date(trip.createdAt)) / MIN) : null,
    unloadingMin: trip.completedAt && trip.receive?.at ? Math.round((+new Date(trip.completedAt) - +new Date(trip.receive.at)) / MIN) : null,
    stops: stops.length, stopMin: stops.reduce((s, x) => s + (x.minutes || 0), 0), unexplainedMin,
    sop: steps.map(([name, ok]) => ({ name, ok: !!ok })), sopPct: Math.round((steps.filter(([, ok]) => ok).length / steps.length) * 100),
    driving,
  };
}

export function reviewOf(trip, m, L, alerts) {
  let pts = 0;
  const why = [];
  const u = trip.unload || {};
  if (u.withinTolerance === false) { pts += 40; why.push(`short by ${u.shortKg} kg (${u.shortPct}%), over the ${trip.tolerancePct}% allowed`); }
  const tb = L.transporters.get(trip.transporterName);
  if (tb && tb.n >= 8 && tb.sd > 0 && Number.isFinite(u.shortPct)) {
    const z = (u.shortPct - tb.mean) / tb.sd;
    if (z >= 2.5) { pts += 18; why.push(`shortage far above this transporter's usual (${tb.mean.toFixed(2)}%)`); }
  }
  const crit = alerts.filter((a) => a.severity === 'CRITICAL' && a.outcome !== 'FALSE_ALARM').length;
  const al = alerts.filter((a) => a.severity === 'ALERT' && a.outcome !== 'FALSE_ALARM').length;
  if (crit) { pts += Math.min(45, crit * 30); why.push(`${crit} critical alert${crit > 1 ? 's' : ''}`); }
  if (al) { pts += Math.min(24, al * 12); why.push(`${al} alert${al > 1 ? 's' : ''}`); }
  if (alerts.some((a) => a.outcome === 'THEFT')) { pts += 60; why.push('closed as theft by the control room'); }
  if (m.unexplainedMin > 20) { pts += 15; why.push(`${m.unexplainedMin} min of unexplained stops`); }
  const way = L.ways.get(`${trip.fromSiteId}>${trip.toSiteId}`);
  if (way?.p90 && way.n >= 5 && m.transitMin > way.p90 * 1.3) { pts += 12; why.push(`took ${m.transitMin} min against the usual ${Math.round(way.p50)}`); }
  if (trip.distanceKm > 0 && m.gpsKm > trip.distanceKm * 1.35 && m.gpsKm - trip.distanceKm > 8) { pts += 10; why.push(`drove ${m.gpsKm} km for a ${trip.distanceKm} km trip`); }
  if (m.sopPct < 75) { pts += 8; why.push(`only ${m.sopPct}% of the procedure steps done`); }
  if (trip.idCheck?.markOk === false || trip.idCheck?.markIntact === false) { pts += 25; why.push('load mark did not match'); }
  if (trip.idCheck?.codeOk === false) { pts += 15; why.push('driver could not give the trip code'); }
  if (trip.nfc?.ok === false) { pts += 30; why.push('NFC seal swapped'); }
  if (trip.faceMatch && trip.faceMatch.same === false) { pts += 15; why.push('face check: a different man'); }
  if (trip.aiCompare?.verdict === 'CHANGED') { pts += 15; why.push('load photos look different'); }
  if ((trip.tolls || []).some((x) => x.apartM > 5000) || trip.phonePos?.apartM > 1500) { pts += 25; why.push('tracker was not with the truck at some point'); }
  const score = Math.min(100, pts);
  const verdict = score >= 45 ? 'SUSPICIOUS' : score >= 20 ? 'REVIEW' : 'CLEAN';
  const summary = verdict === 'CLEAN'
    ? `Clean: ${m.gpsKm != null ? `${m.gpsKm} km` : 'distance not recorded'} in ${m.transitMin ?? '?'} min, ${m.unexplainedMin ? `${m.unexplainedMin} min of unexplained stops, ` : 'no unexplained stops, '}received within the allowed limit.`
    : `${verdict === 'SUSPICIOUS' ? 'Suspicious' : 'Needs a look'}: ${why.slice(0, 3).join('; ')}.`;
  return { verdict, score, reasons: why, summary, at: new Date(), by: aiReady() ? 'AI + rules' : 'rules' };
}

// ---- watching the system itself -------------------------------------------------------------------------------------------
export const health = { at: null, checks: [], problems: [] };
let lastProblems = new Set();
export async function healthTick(now, S, watchdogState) {
  const active = await Trip.find({ status: { $in: ['RUNNING', 'ARRIVED'] }, sim: { $ne: true } }).select('lastPos deviceId plateScan').lean();
  const silent = active.filter((t) => !t.lastPos?.t || now - +new Date(t.lastPos.t) > S.signalLostMin * MIN).length;
  const newest = await Device.findOne({ simulated: { $ne: true }, lastSeenAt: { $ne: null } }).sort({ lastSeenAt: -1 }).select('lastSeenAt').lean();
  const gatewayQuiet = active.length && (!newest || now - +new Date(newest.lastSeenAt) > 10 * MIN);
  const unaccepted = await Alert.countDocuments({ status: 'OPEN', severity: { $in: ['ALERT', 'CRITICAL'] }, sim: { $ne: true }, at: { $lte: new Date(now - S.escalateMin * MIN) } });
  const failedCalls = await Alert.countDocuments({ 'call.status': 'FAILED', 'call.startedAt': { $gte: new Date(now - 60 * MIN) } });
  const failedMsgs = await Outbox.countDocuments({ ok: false, at: { $gte: new Date(now - 60 * MIN) } });
  const lowBattery = await Device.countDocuments({ _id: { $in: active.map((t) => t.deviceId).filter(Boolean) }, battery: { $lt: 20 } });
  const today = new Date(now - (now % 86400000));
  const typed = await Trip.countDocuments({ createdAt: { $gte: today }, sim: { $ne: true }, 'plateScan.method': { $ne: 'SCAN' } });
  const all = await Trip.countDocuments({ createdAt: { $gte: today }, sim: { $ne: true } });
  const watchdogLate = watchdogState?.lastRunAt && now - +new Date(watchdogState.lastRunAt) > 3 * MIN;
  const checks = [
    { key: 'gateway', ok: !gatewayQuiet, text: gatewayQuiet ? 'No tracker has reported for 10 minutes while trucks are out: the tracker gateway or the network may be down.' : 'Trackers are reporting.' },
    { key: 'silent', ok: silent === 0, text: silent ? `${silent} truck${silent > 1 ? 's' : ''} on the road with a silent tracker.` : 'Every tracker on the road is reporting.' },
    { key: 'unaccepted', ok: unaccepted === 0, text: unaccepted ? `${unaccepted} alert${unaccepted > 1 ? 's' : ''} not taken by anyone in the control room.` : 'Every alert has been taken.' },
    { key: 'calls', ok: failedCalls === 0, text: failedCalls ? `${failedCalls} automatic call${failedCalls > 1 ? 's' : ''} failed in the last hour. Check the calling service.` : 'Automatic calls are going through.' },
    { key: 'messages', ok: failedMsgs === 0, text: failedMsgs ? `${failedMsgs} message${failedMsgs > 1 ? 's' : ''} failed in the last hour. Check WhatsApp or SMS settings.` : 'Messages are going through.' },
    { key: 'battery', ok: lowBattery === 0, text: lowBattery ? `${lowBattery} tracker${lowBattery > 1 ? 's' : ''} on the road below 20% battery.` : 'Tracker batteries are fine.' },
    { key: 'typed', ok: !all || typed / all <= 0.3, text: all && typed / all > 0.3 ? `${Math.round((typed / all) * 100)}% of today's number plates were typed, not scanned.` : 'Number plates are being scanned.' },
    { key: 'watchdog', ok: !watchdogLate, text: watchdogLate ? 'The rule checker has not run for 3 minutes.' : 'The rule checker is running.' },
  ];
  health.at = new Date(now);
  health.checks = checks;
  health.problems = checks.filter((c) => !c.ok).map((c) => c.key);
  const fresh = health.problems.filter((k) => !lastProblems.has(k));
  lastProblems = new Set(health.problems);
  if (fresh.length && S.brainOn) {
    const text = `Vigilode system check: ${checks.filter((c) => fresh.includes(c.key)).map((c) => c.text).join(' ')}`;
    await pushToRoles(['ADMIN', 'CONTROL'], { title: 'Vigilode system check', body: text.slice(0, 180), tag: 'health', url: '/brain', severity: 'ALERT' }).catch(() => {});
    for (const p of await phonesOf(['ADMIN'])) await notifyPhone(p, text).catch(() => {});
    await BrainLog.create({ kind: 'HEALTH', reasons: checks.filter((c) => fresh.includes(c.key)).map((c) => c.text), actions: ['told the admins and the control room'] });
  }
  return health;
}

// ---- the loop --------------------------------------------------------------------------------------------------------------
let lastHealth = 0;
export async function brainTick(now = Date.now(), { S, watchdogState, riskChance } = {}) {
  const L = await learn();
  const trips = await Trip.find({ status: { $in: ['LOADING', 'RUNNING', 'ARRIVED', 'RECEIVED'] }, sim: { $ne: true } })
    .select('tripNo plate status sim fromSiteId toSiteId fromName toName to lastPos routeId etaAt engine flagged phonePos brain liveRisk driverPhone driverName transporterName materialId materialName distanceKm risk startedAt createdAt').lean();
  const alerts = await Alert.find({ tripId: { $in: trips.map((t) => t._id) }, sim: { $ne: true } }).select('tripId status severity title at call outcome').lean();
  const byTrip = new Map();
  for (const a of alerts) { const k = String(a.tripId); if (!byTrip.has(k)) byTrip.set(k, []); byTrip.get(k).push(a); }
  const routes = new Map((await Route.find({ _id: { $in: trips.map((t) => t.routeId).filter(Boolean) } }).select('points').lean()).map((r) => [String(r._id), r]));
  for (const t of trips) {
    const mine = byTrip.get(String(t._id)) || [];
    const eta = ['RUNNING', 'ARRIVED'].includes(t.status) ? etaOf(t, S, routes.get(String(t.routeId)), L) : null;
    const model = riskChance ? await riskChance(t).catch(() => null) : null;
    const r = scoreTrip({ trip: t, alerts: mine, model, eta, S, now });
    const set = { eta: eta || undefined, liveRisk: { ...r, at: new Date(now) } };
    if (S.brainOn && ['RUNNING', 'ARRIVED'].includes(t.status)) {
      const { done, brain } = await act(t, r, mine, S, now);
      set.brain = brain;
      if (done.length || r.level !== t.liveRisk?.level) await BrainLog.create({ at: new Date(now), tripId: t._id, tripNo: t.tripNo, plate: t.plate, score: r.score, level: r.level, reasons: r.reasons, actions: done, kind: 'RISK' });
    }
    await Trip.updateOne({ _id: t._id }, { $set: set });
  }
  // Inspect finished trips that have not been inspected yet, a few at a time.
  const todo = await Trip.find({ status: 'COMPLETED', sim: { $ne: true }, review: null }).sort({ completedAt: -1 }).limit(40).lean();
  for (const t of todo) {
    const m = await metricsOf(t);
    const rv = reviewOf(t, m, L, await Alert.find({ tripId: t._id }).select('severity outcome').lean());
    await Trip.updateOne({ _id: t._id }, { $set: { metrics: m, review: rv } });
    if (rv.verdict !== 'CLEAN') await BrainLog.create({ at: new Date(now), tripId: t._id, tripNo: t.tripNo, plate: t.plate, score: rv.score, level: rv.verdict, reasons: rv.reasons, actions: ['inspected the finished trip'], kind: 'REVIEW' });
  }
  if (now - lastHealth >= 5 * MIN) { lastHealth = now; await healthTick(now, S, watchdogState).catch((e) => console.error('[brain health]', e.message)); }
}

/** The owner's view: what the AI found across trips, and the money it puts at risk. */
export async function ownerView(days = 1) {
  const since = new Date(Date.now() - days * 86400000);
  const trips = await Trip.find({ status: 'COMPLETED', sim: { $ne: true }, completedAt: { $gte: since } })
    .select('tripNo plate transporterName driverName fromName toName materialId materialName unload completedAt review metrics flagged').sort({ completedAt: -1 }).limit(3000).lean();
  const rates = new Map((await Material.find().select('ratePerTonne').lean()).map((m) => [String(m._id), m.ratePerTonne || 0]));
  const by = { CLEAN: 0, REVIEW: 0, SUSPICIOUS: 0, PENDING: 0 };
  let lossKg = 0, lossRs = 0, sop = 0, sopN = 0;
  const trs = new Map();
  for (const t of trips) {
    const v = t.review?.verdict || 'PENDING';
    by[v]++;
    const short = Math.max(0, t.unload?.shortKg || 0);
    if (t.unload?.withinTolerance === false) { lossKg += short; lossRs += (short / 1000) * (rates.get(String(t.materialId)) || 0); }
    if (t.metrics?.sopPct != null) { sop += t.metrics.sopPct; sopN++; }
    const x = trs.get(t.transporterName || '-') || { name: t.transporterName || '-', trips: 0, bad: 0 };
    x.trips++; if (v === 'SUSPICIOUS' || v === 'REVIEW') x.bad++;
    trs.set(x.name, x);
  }
  const needYou = trips.filter((t) => ['SUSPICIOUS', 'REVIEW'].includes(t.review?.verdict)).sort((a, b) => (b.review.score || 0) - (a.review.score || 0)).slice(0, 60)
    .map((t) => ({ _id: t._id, tripNo: t.tripNo, plate: t.plate, transporterName: t.transporterName, driverName: t.driverName, route: `${t.fromName} → ${t.toName}`, verdict: t.review.verdict, score: t.review.score, summary: t.review.summary, reasons: t.review.reasons, completedAt: t.completedAt, shortKg: t.unload?.shortKg }));
  return {
    days, inspected: trips.length - by.PENDING, total: trips.length, by, lossKg: Math.round(lossKg), lossRs: Math.round(lossRs), sopPct: sopN ? Math.round(sop / sopN) : null,
    transporters: [...trs.values()].filter((x) => x.trips >= 2).map((x) => ({ ...x, pct: Math.round((x.bad / x.trips) * 100) })).sort((a, b) => b.pct - a.pct).slice(0, 8),
    needYou,
  };
}
