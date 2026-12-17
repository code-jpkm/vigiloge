// What the driver said on the call, sorted into a reason and checked against what the map shows.
// A reason that does not fit the evidence makes the alert stronger, not weaker.
import { Alert, Stop, Trip, User } from './models.js';
import { distM } from '../lib/geo.js';
import { getSettings } from './settings.js';
import { withTrip, raise } from './engine/rules.js';

const WORDS = {
  JAM: ['jam', 'traffic', 'queue', 'line lagi', 'gaadi khadi', 'जाम', 'ट्रैफिक', 'ट्रैफ़िक', 'लाइन लगी', 'জ্যাম', 'যানজট', 'ট্রাফিক', 'ট্র্যাফিক', 'লাইন'],
  POLICE: ['police', 'checking', 'check post', 'checkpost', 'rto', 'mvi', 'challan kat', 'thana', 'mining officer', 'khanij', 'पुलिस', 'चेकिंग', 'चालान', 'थाना', 'खनिज', 'পুলিশ', 'চেকিং', 'থানা', 'চালান'],
  BREAKDOWN: ['breakdown', 'break down', 'puncture', 'punchar', 'pankchar', 'tyre', 'tire', 'engine', 'mechanic', 'mistri', 'garage', 'clutch', 'axle', 'brake', 'kharab', 'bigad', 'पंचर', 'टायर', 'इंजन', 'मिस्त्री', 'खराब', 'बिगड़', 'পাংচার', 'টায়ার', 'ইঞ্জিন', 'মিস্ত্রি', 'খারাপ', 'বিগড়ে'],
  MEAL: ['khana', 'food', 'meal', 'lunch', 'dinner', 'breakfast', 'nasta', 'nashta', 'tea', 'chai', 'dhaba', 'toilet', 'bathroom', 'sleep', 'so raha', 'so gaya', 'neend', 'rest', 'aaram', 'खाना', 'नाश्ता', 'चाय', 'ढाबा', 'नींद', 'सो रहा', 'आराम', 'খাবার', 'খাওয়া', 'চা', 'ধাবা', 'ঘুম', 'বিশ্রাম'],
};
export const REASONS = ['JAM', 'POLICE', 'BREAKDOWN', 'MEAL', 'OTHER'];
export const REASON_NAME = { JAM: 'traffic jam', POLICE: 'police or check-post', BREAKDOWN: 'breakdown', MEAL: 'food or rest', OTHER: 'another reason' };

/** Picks the reason whose words appear most in the text. Null when there is nothing to go on. */
export function sortReason(text) {
  const s = ` ${String(text || '').toLowerCase().replace(/\s+/g, ' ')} `;
  if (s.trim().length < 3) return null;
  let best = 'OTHER';
  let top = 0;
  for (const [reason, words] of Object.entries(WORDS)) {
    const n = words.filter((w) => s.includes(w)).length;
    if (n > top) { top = n; best = reason; }
  }
  return best;
}

const norm = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/**
 * Records the driver's reason on the alert and compares it with the evidence.
 * `text` is what he said (transcript, summary or the operator's note); `reason` may be given by the operator.
 */
export async function judgeClaim(alertId, { reason, text } = {}) {
  const alert = await Alert.findById(alertId);
  if (!alert?.tripId) return null;
  const S = await getSettings();
  const said = String(text || '');
  const why = REASONS.includes(reason) ? reason : sortReason(said);
  const duress = S.duressPhrase && norm(S.duressPhrase).length >= 3 && norm(said).includes(norm(S.duressPhrase));
  if (!why && !duress) return alert;
  let mismatch = '';
  let sentPatrol = null;
  await withTrip(alert.tripId, async (trip) => {
    const at = Date.now();
    const where = { lat: alert.lat ?? trip.lastPos?.lat, lon: alert.lon ?? trip.lastPos?.lon };
    if (duress) {
      await raise(trip, { type: 'DURESS', key: String(alert._id), severity: 'CRITICAL', title: 'Duress phrase heard on the call with the driver', text: 'He said the agreed phrase: he may be under threat. Do not question him on the phone. Send a patrol and inform the police.', ...where, at });
    }
    const stop = alert.stopId ? await Stop.findById(alert.stopId).lean() : null;
    const minutes = stop ? Math.round(stop.open ? (at - +stop.startAt) / 60000 : stop.minutes || 0) : 0;
    if (why === 'JAM' && stop && !['JAM', 'NOENTRY'].includes(stop.verdict)) {
      mismatch = `Driver says traffic jam, but no jam is seen at that place${stop.reason ? ` (${stop.reason})` : ''}.`;
      await raise(trip, { type: 'STOP', key: String(stop._id), severity: 'CRITICAL', title: `Unexplained stop - ${minutes} min · driver's reason does not match`, text: mismatch, ...where, stopId: stop._id, at });
    }
    if (why === 'POLICE') {
      if (stop && minutes > S.checkpostMaxMin) mismatch = `Driver says police check, but the stop has lasted ${minutes} min.`;
      const since = new Date(at - 30 * 86400000);
      const trips = await Trip.find({ driverPhone: trip.driverPhone, createdAt: { $gte: since } }).select('_id').limit(500).lean();
      const earlier = await Alert.countDocuments({ tripId: { $in: trips.map((t) => t._id) }, 'call.reason': 'POLICE', _id: { $ne: alert._id } });
      if (earlier >= 2) {
        await raise(trip, { type: 'POLICE_CLAIMS', key: 'driver', severity: 'ALERT', title: `Driver has given "police check" as the reason ${earlier + 1} times in 30 days`, text: 'Repeated police claims by one driver need a closer look.', ...where, at });
      }
    }
    if (why === 'POLICE' && where.lat != null) {
      // A real check-post stops more than one truck. Look at the other trucks around that place in the last 12 hours.
      const since = new Date(at - 12 * 3600000);
      const box = 0.005;
      const near = await Stop.find({ tripId: { $ne: trip._id }, startAt: { $gte: since }, lat: { $gte: where.lat - box, $lte: where.lat + box }, lon: { $gte: where.lon - box, $lte: where.lon + box } }).select('tripId lat lon').limit(300).lean();
      const stoppedToo = new Set(near.filter((s) => distM(s, where) <= 400).map((s) => String(s.tripId))).size;
      const passed = trip.routeId ? await Trip.countDocuments({ _id: { $ne: trip._id }, routeId: trip.routeId, startedAt: { $gte: since }, sim: { $ne: true } }) : 0;
      const seen = stoppedToo
        ? `${stoppedToo} other truck${stoppedToo > 1 ? 's' : ''} also stopped within 400 m of this place in the last 12 hours: a check there is likely.`
        : passed >= 2 ? `${passed} other trucks used this route in the last 12 hours and none of them stopped here: the police check is not confirmed.` : '';
      if (seen) trip.checks = [...(trip.checks || []).map((c) => (c.toObject ? c.toObject() : c)), { level: stoppedToo ? 'INFO' : 'WARN', text: seen }];
      if (!stoppedToo && passed >= 2 && !mismatch) mismatch = seen;
    }
    if (why === 'BREAKDOWN') {
      // Send the nearest patrol whose phone has reported recently, so somebody sees the breakdown for real.
      const pos = trip.lastPos?.lat != null ? trip.lastPos : where;
      const free = pos?.lat != null ? await User.find({ role: 'PATROL', active: true, 'lastPos.at': { $gte: new Date(at - 20 * 60000) } }).select('name lastPos').lean() : [];
      const best = free.map((u) => ({ u, d: distM(u.lastPos, pos) })).filter((x) => x.d <= 60000).sort((x, y) => x.d - y.d)[0];
      if (best && !alert.patrol?.userId) {
        const patrol = { userId: best.u._id, name: best.u.name, by: 'Vigilode (breakdown)', assignedAt: new Date(), status: 'SENT', distM: Math.round(best.d) };
        await Alert.updateOne({ _id: alert._id }, { $set: { patrol } });
        sentPatrol = patrol;
      }
    }
    if (why === 'BREAKDOWN') {
      await raise(trip, { type: 'BREAKDOWN', key: String(alert.stopId || alert._id), severity: 'WATCH', title: 'Driver reports a breakdown', text: 'Send a patrol or a mechanic to photograph it. A long breakdown with nobody sent is treated as an unexplained stop.', ...where, at });
      if (sentPatrol) await Alert.updateOne({ tripId: trip._id, dedupe: `BREAKDOWN:${String(alert.stopId || alert._id)}` }, { $set: { patrol: sentPatrol } });
    }
    if (mismatch) trip.checks = [...(trip.checks || []).map((c) => (c.toObject ? c.toObject() : c)), { level: 'WARN', text: mismatch }];
  });
  const fresh = await Alert.findById(alertId);
  fresh.call = { ...(fresh.call?.toObject?.() || fresh.call || {}), reason: why || fresh.call?.reason, mismatch };
  await fresh.save();
  return fresh;
}
