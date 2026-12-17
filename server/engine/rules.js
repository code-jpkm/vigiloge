// The watch rules: finds stops, decides whether each one is innocent or suspicious, and raises alerts.
// Everything that changes a trip goes through withTrip(), which handles one change at a time per trip.
import { Trip, Device, Zone, Route, Stop, Alert, SEVERITY } from '../models.js';
// (claims.js and voice.js import this file too; they only call into it later, so the circle is harmless)
import { getSettings } from '../settings.js';
import { distM, nearestOnLine, lineLengthM, windowState, fmtDist, inZone } from '../../lib/geo.js';
import { jamEvidence, offRoadM } from '../traffic.js';
import { notePassed } from './checkpoints.js';
import { parseTimeBands, timeBandAt } from '../../lib/bands.js';
import { notifyAlert } from '../notify.js';
import { startCall } from '../voice.js';

const WATCHED = ['RUNNING', 'ARRIVED'];
const mins = (ms) => Math.round(ms / 60000);
const clock = (ms, tz) => new Date(ms + tz * 60000).toISOString().slice(11, 16);
const isNight = (t, S) => windowState(t, [{ from: S.nightFrom, to: S.nightTo }], S.tzOffsetMin).active;

// ---- places cache -------------------------------------------------------------------------
let places = null;
let placesAt = 0;
export function invalidatePlaces() { places = null; }
async function getPlaces() {
  if (places && Date.now() - placesAt < 15000) return places;
  const [zones, routes] = await Promise.all([Zone.find({ active: true }).lean(), Route.find({ active: true }).lean()]);
  places = { zones, routes: new Map(routes.map((r) => [String(r._id), r])) };
  placesAt = Date.now();
  return places;
}

// ---- one-at-a-time access to a trip ---------------------------------------------------------
const queues = new Map();
export function withTrip(id, fn) {
  const key = String(id);
  const run = (queues.get(key) || Promise.resolve()).then(async () => {
    const trip = await Trip.findById(key);
    if (!trip) return null;
    if (!trip.engine) trip.engine = {};
    const out = await fn(trip);
    trip.markModified('engine');
    await trip.save();
    return out;
  });
  const tail = run.catch((e) => { console.error('[rules]', key, e.message); });
  queues.set(key, tail);
  tail.then(() => { if (queues.get(key) === tail) queues.delete(key); });
  return run;
}

// ---- alerts and flags -----------------------------------------------------------------------
function refreshFlag(trip) {
  const live = (trip.flags || []).filter((f) => !f.void);
  trip.flagged = live.length > 0;
  trip.flagLevel = live.some((f) => f.severity === 'CRITICAL') ? 'CRITICAL' : live.length ? 'ALERT' : undefined;
  if (trip.flagged) trip.inspection.required = true;
}

/**
 * Raises an alert on a trip, or strengthens the existing one for the same thing.
 * ALERT and CRITICAL also put a flag on the trip, which makes inspection compulsory at unloading.
 */
export async function raise(trip, a) {
  const at = new Date(a.at || Date.now());
  const dedupe = `${a.type}:${a.key ?? ''}`;
  let alert = await Alert.findOne({ tripId: trip._id, dedupe });
  let fresh = false;
  let gotMedia = false;
  if (alert && a.media?.url && !(alert.media || []).some((m) => m.url === a.media.url)) {
    alert.media = [...(alert.media || []).map((m) => (m.toObject ? m.toObject() : m)), a.media].slice(-12);
    gotMedia = true;
  }
  if (!alert) {
    alert = new Alert({
      tripId: trip._id, tripNo: trip.tripNo, plate: trip.plate, deviceId: trip.deviceId, dedupe, type: a.type, severity: a.severity,
      title: a.title, text: a.text || '', lat: a.lat, lon: a.lon, stopId: a.stopId, at, sim: !!trip.sim, sample: trip.sample ? true : undefined, media: a.media?.url ? [a.media] : undefined,
    });
    trip.counts.alerts = (trip.counts.alerts || 0) + 1;
    fresh = true;
  } else if (SEVERITY[a.severity] > SEVERITY[alert.severity]) {
    alert.severity = a.severity;
    alert.title = a.title;
    alert.text = a.text || alert.text;
    alert.status = 'OPEN';
    alert.escalatedAt = undefined;
    alert.escalatedAt2 = undefined;
    alert.level = 0;
    fresh = true;
  } else if (a.refresh) {
    alert.title = a.title;
    if (a.text) alert.text = a.text;
    await alert.save();
    const f = (trip.flags || []).find((x) => String(x.alertId) === String(alert._id));
    if (f) f.text = a.title;
    return alert;
  } else {
    if (gotMedia) await alert.save();
    return alert;
  }
  await alert.save();
  if (SEVERITY[alert.severity] >= SEVERITY.ALERT) {
    const others = (trip.flags || []).filter((f) => String(f.alertId) !== String(alert._id)).map((f) => (f.toObject ? f.toObject() : f));
    trip.flags = [...others, { at, raisedAt: new Date(), type: a.type, severity: alert.severity, text: alert.title, alertId: alert._id }];
    refreshFlag(trip);
  }
  if (SEVERITY[alert.severity] >= SEVERITY.WATCH) notifyAlert(alert).catch(() => {});
  if (a.call && SEVERITY[alert.severity] >= SEVERITY.ALERT && !alert.call?.status) await startCall(alert, trip);
  return alert;
}

async function voidAlert(trip, alertId, note) {
  const alert = await Alert.findById(alertId);
  if (alert && alert.status !== 'CLOSED') {
    alert.status = 'CLOSED';
    alert.closedBy = 'System';
    alert.closedAt = new Date();
    alert.outcome = 'EXPLAINED';
    alert.closeNote = note;
    await alert.save();
  }
  for (const f of trip.flags || []) if (String(f.alertId) === String(alertId)) { f.void = true; f.text = `${f.text} (${note})`; }
  refreshFlag(trip);
}

// ---- judging a stop -------------------------------------------------------------------------
async function placeContext(trip, point) {
  const { zones } = await getPlaces();
  const inside = zones.filter((z) => inZone(point, z));
  const pick = (k) => inside.find((z) => z.kind === k);
  const red = pick('RED');
  if (red) return { kind: 'RED', zoneId: String(red._id), zoneName: red.name };
  if (trip.to?.lat != null && distM(point, trip.to) <= (trip.to.radiusM || 300)) return { kind: 'DEST' };
  if (trip.from?.lat != null && distM(point, trip.from) <= (trip.from.radiusM || 300)) return { kind: 'ORIGIN' };
  for (const k of ['REST', 'NOENTRY', 'CHECKPOST']) {
    const z = pick(k);
    if (z) return { kind: k, zoneId: String(z._id), zoneName: z.name };
  }
  return { kind: 'ROAD' };
}

async function verdictFor(trip, e, stopMin, t, S) {
  const ctx = e.ctx;
  const { zones, routes } = await getPlaces();
  const zone = ctx.zoneId ? zones.find((z) => String(z._id) === ctx.zoneId) : null;
  const n = Math.round(stopMin);
  if (ctx.kind === 'RED') return { verdict: 'RED', severity: 'CRITICAL', title: `Stopped inside red zone "${ctx.zoneName}" - ${n} min`, call: true };
  if (ctx.kind === 'DEST' || ctx.kind === 'ORIGIN') return { verdict: 'SITE' };
  // The control room allowed this stop (the driver called about a breakdown, food, police ...).
  const al = (trip.allowances || []).find((x) => distM(e.anchor, x) <= (x.radiusM || 300) && +new Date(x.at) - 3600000 <= t && e.anchor.t <= +new Date(x.until));
  if (al) {
    const till = new Date(al.until).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Kolkata' });
    if (t <= +new Date(al.until)) return { verdict: 'ALLOWED', reason: `Allowed by ${al.byName} until ${till}: ${al.reason}` };
    return { verdict: 'OVERSTAY', severity: 'ALERT', title: `Still standing after the allowed stop ended at ${till} - ${n} min (${al.reason})`, call: true };
  }
  const night = isNight(t, S);
  if (ctx.kind === 'REST') {
    const max = (night && zone?.nightMaxMinutes) || zone?.maxMinutes || S.restDefaultMaxMin;
    if (stopMin <= max) return { verdict: 'REST', reason: `Authorised rest place "${ctx.zoneName}" (up to ${max} min)` };
    return { verdict: 'OVERSTAY', severity: 'ALERT', title: `Overstayed at rest place "${ctx.zoneName}" - ${n} min (allowed ${max})`, call: true };
  }
  // The strictest of: the general limit, the limit for this material, and the night limit.
  const band = timeBandAt(parseTimeBands(S.stopBands), t, S.tzOffsetMin);
  const base = Math.min(band ?? S.stopLimitMin, trip.rule?.stopLimitMin || Infinity);
  const limit = night ? Math.min(base, S.nightStopLimitMin) : base;
  e.limit = limit;
  if (stopMin < limit) return { verdict: 'SHORT' };
  if (ctx.kind === 'NOENTRY') {
    const w = windowState(t, zone?.windows, S.tzOffsetMin);
    if (w.active) return { verdict: 'NOENTRY', severity: 'WATCH', title: `Held at no-entry point "${ctx.zoneName}" - ${n} min (opens ${w.endLabel})`, reason: 'No-entry hours' };
    if (w.sinceEndMin <= S.noEntryGraceMin) return { verdict: 'NOENTRY', severity: 'WATCH', title: `At no-entry point "${ctx.zoneName}" - ${n} min (window just ended)`, reason: 'No-entry hours just ended' };
    return { verdict: 'UNEXPLAINED', severity: 'ALERT', title: `Stopped ${n} min at "${ctx.zoneName}" outside its no-entry hours`, call: true };
  }
  if (ctx.kind === 'CHECKPOST') {
    const max = zone?.maxMinutes || S.checkpostMaxMin;
    if (stopMin <= max) return { verdict: 'CHECKPOST', severity: 'INFO', title: `At check-post "${ctx.zoneName}" - ${n} min`, reason: 'Check-post' };
    return { verdict: 'UNEXPLAINED', severity: 'ALERT', title: `Too long at check-post "${ctx.zoneName}" - ${n} min (allowed ${max})`, call: true };
  }
  // Open road: look for a traffic jam before calling it suspicious. Re-check every 3 minutes.
  if (!e.jam || t - e.jam.at >= 180000) {
    const route = trip.routeId ? routes.get(String(trip.routeId)) : null;
    const j = await jamEvidence({ trip, point: e.anchor, route, S, refTime: t });
    e.jam = { at: t, jam: !!j.jam, km: j.km || 0, source: j.source || '' };
  }
  // In a real jam trucks inch forward. One that has not moved at all for a long time is not just stuck in traffic.
  const deadStill = (t - (e.creepT || e.anchor.t)) / 60000;
  if (e.jam.jam && stopMin <= S.jamMaxMin && deadStill < S.jamStillMin) {
    return { verdict: 'JAM', severity: 'WATCH', title: `Standing ${n} min - traffic jam for about ${e.jam.km} km`, reason: e.jam.source, jamKm: e.jam.km };
  }
  // Where no approved route is drawn, ask a road map how far the truck stands from the nearest road (once per stop).
  if (e.offRoadM === undefined && !trip.sim) {
    const route = trip.routeId ? routes.get(String(trip.routeId)) : null;
    e.offRoadM = route?.points?.length > 1 ? null : await offRoadM(e.anchor).catch(() => null);
  }
  const offRoad = e.offRoadM != null && e.offRoadM >= S.offRoadM;
  const severity = stopMin >= limit * 2 || (offRoad && stopMin >= limit * 1.3) ? 'CRITICAL' : 'ALERT';
  if (offRoad) return { verdict: 'UNEXPLAINED', severity, title: `Stopped ${n} min off the road, ${fmtDist(e.offRoadM)} from the nearest road${night ? ', at night' : ''}`, reason: 'A truck has no reason to leave the road and stand in a field, yard or godown.', call: true };
  const why = e.jam.jam ? (deadStill >= S.jamStillMin && stopMin <= S.jamMaxMin ? `a jam is reported, but the truck has not inched forward for ${Math.round(deadStill)} min` : `jam cleared or went on too long (${e.jam.source})`) : e.jam.source;
  return { verdict: 'UNEXPLAINED', severity, title: `Unexplained stop${night ? ' at night' : ''} - ${n} min`, reason: why, call: true };
}

/** Looks at the stop in progress as of time t and raises or strengthens its alert when due. */
async function judgeStop(trip, t, S) {
  const e = trip.engine;
  const a = e.anchor;
  if (!a) return null;
  const sec = (t - a.t) / 1000;
  if (sec < S.microStopMinSec) return null;
  if (!e.ctx) e.ctx = await placeContext(trip, a);
  let stop = e.stopId ? await Stop.findById(e.stopId) : null;
  if (!stop) {
    stop = new Stop({ tripId: trip._id, startAt: new Date(a.t), lat: a.lat, lon: a.lon, open: true, zoneId: e.ctx.zoneId, zoneName: e.ctx.zoneName, late: !!a.late });
    e.stopId = String(stop._id);
    trip.counts.stops = (trip.counts.stops || 0) + 1;
  }
  const stopMin = sec / 60;
  const v = await verdictFor(trip, e, stopMin, t, S);
  stop.minutes = +stopMin.toFixed(1);
  stop.verdict = v.verdict;
  stop.reason = v.reason || '';
  stop.jamKm = v.jamKm;
  if (v.severity) {
    const toGo = trip.to?.lat != null ? `${fmtDist(distM(a, trip.to))} before ${trip.toName}` : '';
    const text = [`Standing since ${clock(a.t, S.tzOffsetMin)}`, toGo, v.reason, a.late ? 'found from tracker data that arrived late' : ''].filter(Boolean).join(' · ');
    const alert = await raise(trip, { type: 'STOP', key: e.stopId, severity: v.severity, title: v.title, text, lat: a.lat, lon: a.lon, stopId: stop._id, at: t, call: v.call, refresh: true });
    stop.alertId = alert._id;
  }
  await stop.save();
  return stop;
}

/** Ends the stop in progress at endT: final verdict, short-stop counting, and late-data corrections. */
async function closeStop(trip, endT, S) {
  const e = trip.engine;
  const a = e.anchor;
  if (!a) return;
  const sec = (endT - a.t) / 1000;
  let stop = await judgeStop(trip, endT, S);
  if (!stop && e.stopId) {
    // The clock had already opened this stop, but late data shows it was only a brief halt.
    stop = await Stop.findById(e.stopId);
    if (stop) { stop.minutes = +(sec / 60).toFixed(1); stop.verdict = 'SHORT'; }
  }
  if (stop) {
    stop.open = false;
    stop.endAt = new Date(endT);
    if (stop.alertId && sec / 60 < (e.limit || S.stopLimitMin) && !['RED'].includes(stop.verdict) && e.ctx?.kind === 'ROAD') {
      await voidAlert(trip, stop.alertId, `late tracker data showed the stop lasted only ${Math.round(sec / 60)} min`);
    }
    await stop.save();
    if (!trip.sim && e.ctx?.kind === 'ROAD' && sec >= 120) await habitCheck(trip, a, endT).catch(() => {});
    if (stop.verdict !== 'SITE') trip.counts.stoppedMin = +((trip.counts.stoppedMin || 0) + sec / 60).toFixed(1);
    if (stop.verdict === 'SHORT') {
      trip.counts.microStops = (trip.counts.microStops || 0) + 1;
      e.microSec = (e.microSec || 0) + sec;
      e.micro = [...(e.micro || []).filter((x) => x > endT - S.microStopWindowMin * 60000), endT];
      const many = e.micro.length >= S.microStopCount;
      const long = e.microSec / 60 >= S.microStopTotalMin;
      if (many || long) {
        const { routes } = await getPlaces();
        const j = await jamEvidence({ trip, point: a, route: trip.routeId ? routes.get(String(trip.routeId)) : null, S, refTime: endT });
        const title = many
          ? `${e.micro.length} short stops in ${S.microStopWindowMin} min`
          : `Short stops add up to ${Math.round(e.microSec / 60)} min on this trip`;
        await raise(trip, {
          type: 'SHORT_STOPS', key: many ? `n${Math.floor(endT / (S.microStopWindowMin * 60000))}` : 'total', severity: j.jam ? 'WATCH' : 'ALERT',
          title: j.jam ? `${title} (traffic jam: ${j.source})` : title, text: 'Many brief halts can hide small pilferage.', lat: a.lat, lon: a.lon, at: endT, call: !j.jam,
        });
        if (many) e.micro = [];
      }
    }
  }
  e.anchor = null;
  e.stopId = null;
  e.ctx = null;
  e.jam = null;
  delete e.offRoadM;
  e.creepPos = null;
  e.creepT = null;
  e.limit = null;
}

/** A driver who keeps stopping at the same unapproved spot, trip after trip, even briefly. */
async function habitCheck(trip, at, t) {
  const since = new Date(t - 45 * 86400000);
  const mine = await Trip.find({ driverPhone: trip.driverPhone, _id: { $ne: trip._id }, sim: { $ne: true }, createdAt: { $gte: since } }).select('_id').limit(300).lean();
  if (mine.length < 2) return;
  const stops = await Stop.find({ tripId: { $in: mine.map((x) => x._id) }, verdict: { $in: ['SHORT', 'UNEXPLAINED'] } }).select('lat lon tripId').limit(3000).lean();
  const trips = new Set(stops.filter((s) => s.lat != null && distM(s, at) <= 200).map((s) => String(s.tripId)));
  if (trips.size < 2) return;
  await raise(trip, {
    type: 'HABIT_STOP', key: `${Math.round(at.lat / 0.002)}:${Math.round(at.lon / 0.002)}`, severity: trips.size >= 4 ? 'ALERT' : 'WATCH',
    title: `Same spot again: this driver has stopped here on ${trips.size} earlier trips`, text: 'Brief stops at one unapproved place, trip after trip, are a pattern worth a patrol visit.', lat: at.lat, lon: at.lon, at: t,
  });
}

// ---- a new GPS point ------------------------------------------------------------------------
async function processPoint(trip, p, now) {
  if (!WATCHED.includes(trip.status)) return;
  const S = await getSettings();
  const e = trip.engine;
  if (e.lastT && p.t <= e.lastT) return;
  // Points from before the truck left belong to the yard, not to this trip.
  if (trip.startedAt && p.t < +trip.startedAt - 60000) return;
  const prev = e.lastT ? { lat: e.lastLat, lon: e.lastLon, t: e.lastT } : null;
  const { zones, routes } = await getPlaces();

  if (prev) {
    const d = distM(prev, p);
    const dt = (p.t - prev.t) / 1000;
    const impossible = d > 3000 && dt > 0 && (d / dt) * 3.6 > 160;
    if (impossible) {
      const agree = e.jump && distM(e.jump, p) < 1500;
      e.jump = { lat: p.lat, lon: p.lon, n: agree ? e.jump.n + 1 : 1, t: e.jump?.t && agree ? e.jump.t : p.t };
      await raise(trip, { type: 'GPS_JUMP', key: String(e.jump.t), severity: 'WATCH', title: `Position jumped ${fmtDist(d)} in ${Math.max(1, Math.round(dt))} s`, text: 'No truck can move like that, so the new position is not believed until more points agree with it. Can mean a jammer, a faked location, or the tracker riding on another vehicle.', lat: p.lat, lon: p.lon, at: p.t });
      if (e.jump.n < 3) return;
    } else {
      e.jump = null;
      if (d > 20) trip.counts.km = +((trip.counts.km || 0) + d / 1000).toFixed(2);
      // A long silent gap with almost no movement is a hidden stop (dead zone, or tracker asleep).
      if (!e.anchor && dt > 180 && (d / dt) * 3.6 <= 5) e.anchor = { lat: prev.lat, lon: prev.lon, t: prev.t, late: true };
    }
  }

  const still = (p.speed || 0) <= S.stillSpeedKmh;
  if (e.anchor) {
    const d = distM(e.anchor, p);
    if (d > S.moveRadiusM || (!still && d > S.stopRadiusM)) {
      // Work out when it really left: the time now minus the driving time for the distance covered.
      const drive = (d / (Math.max(p.speed || 0, 30) / 3.6)) * 1000;
      const endT = Math.max(prev ? prev.t : e.anchor.t, p.t - drive);
      await closeStop(trip, Math.max(endT, e.anchor.t), S);
      if (still) e.anchor = { lat: p.lat, lon: p.lon, t: p.t };
    }
  } else if (still) e.anchor = { lat: p.lat, lon: p.lon, t: p.t };

  if (e.anchor && (!e.creepPos || distM(e.creepPos, p) >= 20)) { e.creepPos = { lat: p.lat, lon: p.lon }; e.creepT = p.t; }

  e.lastT = p.t;
  e.lastLat = p.lat;
  e.lastLon = p.lon;
  e.lastRt = now;
  trip.lastPos = { lat: p.lat, lon: p.lon, speed: p.speed || 0, course: p.course || 0, t: new Date(p.t) };

  const dDest = trip.to?.lat != null ? distM(p, trip.to) : Infinity;
  const dOrigin = trip.from?.lat != null ? distM(p, trip.from) : Infinity;
  const atSite = dDest <= (trip.to?.radiusM || 300) || dOrigin <= (trip.from?.radiusM || 300);

  // Crawling: moving, but far too slowly, with no jam to explain it. Material can be thrown off a rolling truck.
  const crawling = !e.anchor && !atSite && (p.speed || 0) > S.stillSpeedKmh && (p.speed || 0) <= S.crawlSpeedKmh;
  if (crawling) {
    if (!e.crawlSince) e.crawlSince = p.t;
    const crawled = (p.t - e.crawlSince) / 60000;
    if (crawled >= S.crawlMin && (!e.crawlChecked || p.t - e.crawlChecked >= 180000)) {
      e.crawlChecked = p.t;
      const j = await jamEvidence({ trip, point: p, route: trip.routeId ? routes.get(String(trip.routeId)) : null, S, refTime: p.t });
      if (!j.jam) await raise(trip, { type: 'CRAWL', key: String(e.crawlSince), severity: crawled >= S.crawlMin * 2 ? 'ALERT' : 'WATCH', title: `Crawling at ${Math.round(p.speed)} km/h for ${Math.round(crawled)} min with no traffic jam`, text: 'Slow rolling can hide material being thrown off the truck.', lat: p.lat, lon: p.lon, at: p.t, call: crawled >= S.crawlMin * 2, refresh: true });
    }
  } else { e.crawlSince = null; e.crawlChecked = null; }

  // Speeding: a loaded truck racing is a danger in itself, and often a driver hurrying to an unloading spot.
  if ((p.speed || 0) > S.maxSpeedKmh) {
    e.fast = (e.fast || 0) + 1;
    if (e.fast === 2) await raise(trip, { type: 'SPEEDING', key: String(Math.floor(p.t / 1800000)), severity: p.speed > S.maxSpeedKmh * 1.3 ? 'ALERT' : 'WATCH', title: `Speeding at ${Math.round(p.speed)} km/h (limit ${S.maxSpeedKmh})`, text: 'Two readings in a row over the limit.', lat: p.lat, lon: p.lon, at: p.t });
  } else e.fast = 0;

  // Approved route corridor
  const route = trip.routeId ? routes.get(String(trip.routeId)) : null;
  if (route?.points?.length > 1) {
    const near = nearestOnLine(p, route.points);
    // The furthest back along the route this truck has been seen: check-post timing starts only from there.
    if (near.d <= 2000 && (e.minAlongM == null || near.alongM < e.minAlongM)) e.minAlongM = Math.round(near.alongM);
    const len = lineLengthM(route.points);
    if (len > 0) trip.progressPct = Math.round((near.alongM / len) * 100);
    if (near.d > (route.corridorM || S.corridorM) && !atSite) {
      if (!e.offSince) e.offSince = p.t;
      if (p.t - e.offSince >= S.deviationMin * 60000) {
        await raise(trip, { type: 'DEVIATION', key: String(e.offSince), severity: 'ALERT', title: `Off the approved route by ${fmtDist(near.d)}`, text: `Left "${route.name}" at ${clock(e.offSince, S.tzOffsetMin)}`, lat: p.lat, lon: p.lon, at: p.t, call: true, refresh: true });
      }
    } else e.offSince = null;
  } else if (trip.distanceKm > 0 && dDest < Infinity) {
    trip.progressPct = Math.max(0, Math.min(100, Math.round((1 - dDest / (trip.distanceKm * 1000)) * 100)));
  }

  notePassed(trip, p, zones, inZone);
  // Red zones: a truck should pass straight through
  const red = zones.find((z) => z.kind === 'RED' && inZone(p, z));
  if (red) {
    if (e.red?.id !== String(red._id)) e.red = { id: String(red._id), t: p.t };
    const max = red.maxMinutes || S.redZoneMaxMin;
    if (p.t - e.red.t >= max * 60000) {
      await raise(trip, { type: 'RED_ZONE', key: `${e.red.id}:${e.red.t}`, severity: 'CRITICAL', title: `Inside red zone "${red.name}" for ${mins(p.t - e.red.t)} min`, text: `Trucks should pass through in under ${max} min.`, lat: p.lat, lon: p.lon, at: p.t, call: true, refresh: true });
    }
    const sp = p.speed || 0;
    e.red.crawl = sp > S.stillSpeedKmh && sp <= S.crawlSpeedKmh ? (e.red.crawl || 0) + 1 : 0;
    if (e.red.crawl >= 2) {
      await raise(trip, { type: 'RED_ZONE', key: `${e.red.id}:${e.red.t}`, severity: 'CRITICAL', title: `Crawling at ${Math.round(sp)} km/h inside red zone "${red.name}"`, text: 'Trucks should pass through a red zone at normal speed.', lat: p.lat, lon: p.lon, at: p.t, call: true });
    }
  } else e.red = null;

  // A trip picked for a surprise weighment: tell the control room as the truck nears the check weighbridge.
  if (trip.surprise?.zoneId && !trip.surprise.toldAt) {
    const wz = zones.find((z) => String(z._id) === String(trip.surprise.zoneId));
    if (wz && distM(p, wz) <= Math.max(3000, wz.radiusM)) {
      trip.surprise.toldAt = new Date(p.t);
      await raise(trip, { type: 'WEIGH_CHECK', key: 'surprise', severity: 'WATCH', title: `Surprise weighment due at "${wz.name}"`, text: 'This trip was picked at random. Phone the driver now and send him to the check weighbridge. Staff there enter the weight on the Checkpoint screen.', lat: p.lat, lon: p.lon, at: p.t });
    }
  }

  // Destination
  if (trip.status === 'RUNNING' && dDest <= (trip.to?.radiusM || 300)) {
    trip.status = 'ARRIVED';
    trip.arrival = { at: new Date(p.t), by: 'GEOFENCE' };
    const alert = await raise(trip, { type: 'ARRIVED', key: String(p.t), severity: 'INFO', title: trip.flagged ? `Arrived at ${trip.toName} - FLAGGED, inspect before unloading` : `Arrived at ${trip.toName}`, lat: p.lat, lon: p.lon, at: p.t });
    if (trip.flagged) notifyAlert(alert, { roles: ['RECEIVER', 'SUPERVISOR'], siteId: trip.toSiteId, prefix: 'CHECK DEEPLY: ' }).catch(() => {});
    if (trip.surprise?.toldAt && !trip.surprise.doneAt) await raise(trip, { type: 'WEIGH_SKIPPED', key: 'surprise', severity: 'ALERT', title: 'Surprise weighment was not done', text: `The truck was sent to "${trip.surprise.zoneName}" and reached the destination without a weight being recorded there.`, lat: p.lat, lon: p.lon, at: p.t });
  } else if (trip.status === 'ARRIVED' && dDest > (trip.to?.radiusM || 300) + 300) {
    trip.status = 'RUNNING';
    await raise(trip, { type: 'LEFT_DESTINATION', key: String(+trip.arrival?.at || p.t), severity: 'ALERT', title: `Left ${trip.toName} without being received`, text: 'The truck reached the destination and drove away before staff scanned it in.', lat: p.lat, lon: p.lon, at: p.t, call: true });
  }

  if (e.anchor) await judgeStop(trip, p.t, S);
}

/** Feeds one GPS point (already time-corrected) into the trip's rules. */
export const onPosition = (tripId, p, now = Date.now()) => withTrip(tripId, (trip) => processPoint(trip, p, now));

/** A point from the hidden second tracker. The two must ride together: a gap means one has left the truck. */
export const onPosition2 = (tripId, p) => withTrip(tripId, async (trip) => {
  if (!WATCHED.includes(trip.status)) return;
  const S = await getSettings();
  trip.pos2 = { lat: p.lat, lon: p.lon, t: new Date(p.t) };
  const main = trip.lastPos;
  if (!main?.t || Math.abs(p.t - +main.t) > 180000) return;
  const d = distM(main, p);
  if (d > S.twoTrackerGapM) {
    await raise(trip, { type: 'TRACKERS_APART', key: String(Math.floor(p.t / 1800000)), severity: 'CRITICAL', title: `The two trackers on this truck are ${fmtDist(d)} apart`, text: `Tracker ${trip.deviceCode} and hidden tracker ${trip.deviceCode2} left together. One of them is no longer on the truck.`, lat: p.lat, lon: p.lon, at: p.t, call: true });
  }
});

const ALARMS = {
  removal: ['TRACKER_REMOVED', 'CRITICAL', 'Tracker reports it was pulled off the truck'],
  tamper: ['TRACKER_TAMPER', 'CRITICAL', 'Tracker reports tampering'],
  sos: ['SOS', 'CRITICAL', 'SOS button pressed on the tracker'],
  powerOff: ['TRACKER_OFF', 'ALERT', 'Tracker was switched off'],
  powerCut: ['TRACKER_OFF', 'ALERT', 'Tracker power was cut'],
  jamming: ['JAMMER', 'CRITICAL', 'Tracker reports signal jamming'],
  lowBattery: ['LOW_BATTERY', 'WATCH', 'Tracker battery is low'],
};

/** A warning sent by the tracker itself (removed, tampered, switched off ...). */
export function onDeviceAlarm(tripId, alarm, p, now = Date.now()) {
  const def = ALARMS[alarm];
  if (!def) return Promise.resolve(null);
  return withTrip(tripId, async (trip) => {
    if (!WATCHED.includes(trip.status)) return null;
    const [type, severity, title] = def;
    const where = p || trip.lastPos || {};
    return raise(trip, { type, key: type === 'LOW_BATTERY' ? 'once' : String(Math.floor(now / 600000)), severity, title, lat: where.lat, lon: where.lon, at: now, call: severity !== 'WATCH' });
  });
}

export function onBattery(tripId, pct, now = Date.now()) {
  return withTrip(tripId, async (trip) => {
    const S = await getSettings();
    if (!WATCHED.includes(trip.status) || pct == null) return null;
    const e = trip.engine;
    if (!e.batt || pct > e.batt.pct) e.batt = { pct, t: now };
    const hours = (now - e.batt.t) / 3600000;
    if (hours >= 0.5 && e.batt.pct - pct >= 8 && (e.batt.pct - pct) / hours >= S.drainPctPerHour) {
      await raise(trip, { type: 'BATTERY_DRAIN', key: 'once', severity: 'WATCH', title: `Tracker battery is falling fast: ${e.batt.pct}% to ${pct}% in ${Math.round(hours * 60)} min`, text: 'It may not last the trip. A sudden drain can also mean someone is interfering with the tracker.', lat: trip.lastPos?.lat, lon: trip.lastPos?.lon, at: now });
    }
    if (pct > S.lowBatteryPct) return null;
    return raise(trip, { type: 'LOW_BATTERY', key: 'once', severity: 'WATCH', title: `Tracker battery is low (${pct}%)`, lat: trip.lastPos?.lat, lon: trip.lastPos?.lon, at: now });
  });
}

// ---- the clock: things that are true because nothing happened ----------------------------------
async function tick(trip, now) {
  if (!WATCHED.includes(trip.status)) return;
  const S = await getSettings();
  const e = trip.engine;
  // A parked tracker goes to sleep, so the stop keeps running on our clock from the last point we got.
  if (e.anchor && e.lastRt) await judgeStop(trip, e.lastT + (now - e.lastRt), S);
  if (trip.status === 'ARRIVED' && trip.arrival?.at) {
    const wait = (now - +trip.arrival.at) / 60000;
    if (wait >= S.gateWaitMin) await raise(trip, { type: 'NOT_RECEIVED', key: 'gate', severity: wait >= S.gateWaitMin * 2 ? 'ALERT' : 'WATCH', title: `At ${trip.toName} for ${Math.round(wait)} min but not received`, text: 'The truck reached the destination and nobody has scanned it in.', lat: trip.lastPos?.lat, lon: trip.lastPos?.lon, at: now, refresh: true });
  }
  if (trip.status !== 'RUNNING') return;

  let seen = e.lastRt || +trip.startedAt;
  if (!trip.sim) {
    const dev = await Device.findById(trip.deviceId).select('lastSeenAt').lean();
    if (dev?.lastSeenAt) seen = Math.max(seen, +dev.lastSeenAt);
  }
  const silent = (now - seen) / 60000;
  const { zones } = await getPlaces();
  const here = trip.lastPos?.lat != null ? zones.filter((z) => inZone(trip.lastPos, z)) : [];
  const dead = here.find((z) => z.kind === 'DEADZONE');
  const inRed = here.find((z) => z.kind === 'RED');
  // Silence that begins in a known no-network stretch is expected for the minutes set on that stretch.
  const quietOk = dead ? Math.max(S.signalLostMin, dead.maxMinutes || 30) : S.signalLostMin;
  const twin = trip.pos2?.t && now - +trip.pos2.t <= 5 * 60000 ? trip.pos2 : null;
  if (silent >= quietOk && twin) {
    // The hidden tracker is still talking: follow the truck with it, and say the main one has gone quiet.
    trip.lastPos = { lat: twin.lat, lon: twin.lon, speed: 0, course: 0, t: twin.t };
    await raise(trip, { type: 'SIGNAL_LOST', key: String(seen), severity: 'ALERT', title: `Main tracker ${trip.deviceCode} silent for ${Math.round(silent)} min - hidden tracker ${trip.deviceCode2} still reporting`, text: 'The main tracker may have been removed, shielded or switched off. The map now follows the hidden tracker.', lat: twin.lat, lon: twin.lon, at: now, call: true, refresh: true });
  } else if (silent >= quietOk) {
    const hard = silent >= S.signalLostAlertMin || !!inRed;
    await raise(trip, {
      type: 'SIGNAL_LOST', key: String(seen), severity: inRed ? 'CRITICAL' : hard ? 'ALERT' : 'WATCH', title: inRed ? `Tracker went silent inside red zone "${inRed.name}" - ${Math.round(silent)} min` : `No signal from the tracker for ${Math.round(silent)} min`,
      text: inRed ? 'Location and network lost together in a theft-prone place: possible jammer or shielding.' : `Last heard at ${clock(seen, S.tzOffsetMin)}. Could be a dead zone, a flat battery, or the tracker switched off or shielded.`,
      lat: trip.lastPos?.lat, lon: trip.lastPos?.lon, at: now, call: hard, refresh: true,
    });
  }
  if (trip.etaAt) {
    const late = (now - +trip.etaAt) / 60000;
    if (late >= S.etaGraceMin) {
      await raise(trip, { type: 'OVERDUE', key: 'eta', severity: late >= S.etaGraceMin * 3 ? 'ALERT' : 'WATCH', title: `Overdue by ${Math.round(late)} min`, text: `Expected at ${trip.toName} by ${clock(+trip.etaAt, S.tzOffsetMin)}.`, lat: trip.lastPos?.lat, lon: trip.lastPos?.lon, at: now, refresh: true });
    }
  }
}

export const tickTrip = (tripId, now = Date.now()) => withTrip(tripId, (trip) => tick(trip, now));
