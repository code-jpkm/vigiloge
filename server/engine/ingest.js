// Everything a tracker says arrives here, whatever way it came in (TCP gateway, phone app, Traccar, simulator).
import { Device, Position, PacketLog } from '../models.js';
import { onPosition, onPosition2, onDeviceAlarm, onBattery } from './rules.js';
import { cellFix } from './cellfix.js';

const unknown = new Map(); // trackers heard from but not yet registered
const cache = new Map(); // tracker id -> { id, at }
const queues = new Map();
const lastStored = new Map(); // device id -> { t, still }
const recent = new Map(); // tracker id -> last raw packets (for the connection check screen)
const seen = new Map(); // device id -> when it last sent a check-in, a GPS fix, a point without a fix, cell towers, a saved point

/** What a tracker has sent lately, so its page can say why the position is old while it is connected. */
export const gpsSeen = (id) => seen.get(String(id)) || null;
// A live point more than this far behind our clock has a wrong clock, not a late arrival.
const CLOCK_SLACK_MS = 10 * 60000;

export const digits = (v) => String(v || '').replace(/\D/g, '');

export function unknownTrackers() {
  const cutoff = Date.now() - 24 * 3600 * 1000;
  for (const [k, v] of unknown) if (v.lastAt < cutoff) unknown.delete(k);
  return [...unknown.values()].sort((a, b) => b.lastAt - a.lastAt).slice(0, 50);
}
export const forgetCache = () => cache.clear();
export const forgetUnknown = (key) => unknown.delete(digits(key));

export async function findDevice(rawKey) {
  const key = digits(rawKey);
  if (!key) return null;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 60000) return hit.id ? Device.findById(hit.id) : null;
  let dev = await Device.findOne({ $or: [{ imei: key }, { altId: key }], active: true });
  if (!dev && key.length >= 10 && key.length < 15) {
    // Some protocols send only the last digits of the IMEI.
    const all = await Device.find({ active: true }).select('imei').lean();
    const match = all.filter((d) => d.imei && d.imei.endsWith(key));
    if (match.length === 1) dev = await Device.findById(match[0]._id);
  }
  cache.set(key, { id: dev ? String(dev._id) : null, at: dev ? Date.now() : Date.now() - 50000 });
  return dev;
}

/** Keeps the last raw packets per tracker in memory, and on disk for new or mis-behaving trackers. */
export function logPacket({ key, remote, protocol, dir, hex, note, persist }) {
  const k = digits(key) || `?${remote || ''}`;
  const row = { at: new Date(), key: k, remote, protocol, dir, hex: String(hex || '').slice(0, 1024), note: note || '' };
  const list = recent.get(k) || [];
  list.push(row);
  if (list.length > 60) list.shift();
  recent.set(k, list);
  if (recent.size > 500) recent.delete(recent.keys().next().value);
  if (persist) PacketLog.create(row).catch(() => {});
}
export const recentPackets = (key) => (recent.get(digits(key)) || []).slice().reverse();
export const recentKeys = () => [...recent.keys()];

async function handle(m) {
  const now = m.now || Date.now();
  const dev = await findDevice(m.key);
  if (!dev) {
    const k = digits(m.key);
    if (k) {
      const u = unknown.get(k) || { key: k, firstAt: now, count: 0 };
      Object.assign(u, { lastAt: now, protocol: m.protocol, remote: m.remote, count: u.count + 1 });
      if (m.kind === 'position' && m.lat != null) u.lastPos = { lat: m.lat, lon: m.lon };
      if (m.battery != null) u.battery = m.battery;
      unknown.set(k, u);
    }
    return { known: false };
  }
  unknown.delete(digits(m.key));
  const set = { lastSeenAt: new Date(now) };
  if (m.protocol) set.protocol = m.protocol;
  if (m.battery != null) set.battery = Math.max(0, Math.min(100, Math.round(m.battery)));
  if (m.charging != null) set.charging = !!m.charging;

  let pos = null;
  const hasFix = m.kind === 'position' && m.valid !== false && Number.isFinite(m.lat) && Number.isFinite(m.lon) && Math.abs(m.lat) <= 90 && Math.abs(m.lon) <= 180 && !(m.lat === 0 && m.lon === 0);
  const g = seen.get(String(dev._id)) || {};
  if (m.kind === 'position') {
    if (hasFix) g.fixAt = now;
    else g.noFixAt = now;
    if (m.offline) g.savedAt = now;
  } else if (m.via === 'cells') g.cellAt = now;
  else g.checkAt = now;
  seen.set(String(dev._id), g);
  if (hasFix) {
    let t = Number(m.time) || now;
    // Trackers send their clock without a time zone. If the clock runs ahead of ours by a round number of
    // half-hours, the tracker is on local time: remember the offset and take it off.
    if (!m.absoluteTime) {
      let off = dev.tzOffsetMin || 0;
      const ahead = (t - now) / 60000;
      if (Math.abs(ahead) <= 3) off = 0;
      else if (ahead > 3) {
        const guess = Math.round(ahead / 30) * 30;
        if (guess >= 30 && guess <= 840 && Math.abs(ahead - guess) <= 3) off = guess;
      }
      t -= off * 60000;
      if (off !== (dev.tzOffsetMin || 0)) set.tzOffsetMin = off;
    }
    // A point the tracker marks as live cannot be from hours ago (saved points come marked apart).
    // When its clock is behind, take the time it arrived, or a moving truck would look "3 h ago".
    if (m.live && t < now - CLOCK_SLACK_MS) {
      g.clockMin = Math.round((t - now) / 60000);
      g.clockAt = now;
      t = now;
    }
    if (t > now + 180000) t = now;
    if (t > now - 7 * 24 * 3600 * 1000) {
      pos = { t, lat: m.lat, lon: m.lon, speed: Math.max(0, Number(m.speed) || 0), course: Number(m.course) || 0 };
      if (!dev.lastPos?.t || t >= +dev.lastPos.t) set.lastPos = { ...pos, t: new Date(t) };
      // Store every moving point (at most one per 5 s) but only one point per 2 minutes while standing.
      const id = String(dev._id);
      const ls = lastStored.get(id);
      const still = pos.speed <= 3;
      const gap = ls ? Math.abs(t - ls.t) / 1000 : Infinity;
      if (!ls || (still && ls.still ? gap >= 120 : gap >= 5)) {
        lastStored.set(id, { t, still });
        await Position.create({ deviceId: dev._id, tripId: dev.shadow ? undefined : dev.currentTripId || undefined, t: new Date(t), rt: new Date(now), ...pos, battery: set.battery });
      }
    }
  }
  await Device.updateOne({ _id: dev._id }, { $set: set });
  // No GPS, only phone towers: work out a rough position in the background (never holds up the queue).
  if (m.via === 'cells') cellFix(dev, m, now);
  if (dev.currentTripId) {
    if (pos) await (dev.shadow ? onPosition2(dev.currentTripId, pos) : onPosition(dev.currentTripId, pos, now));
    if (m.alarm) await onDeviceAlarm(dev.currentTripId, m.alarm, pos, now);
    if (set.battery != null && !dev.shadow) await onBattery(dev.currentTripId, set.battery, now);
  }
  return { known: true, deviceId: String(dev._id), code: dev.code };
}

/**
 * m: { key, protocol, remote, kind: 'position' | 'status' | 'login', time, absoluteTime, lat, lon, speed (km/h),
 *      course, valid, battery, charging, alarm, now }
 * Messages from one tracker are handled strictly in the order they arrive.
 */
export function ingest(m) {
  const k = digits(m.key) || '?';
  const run = (queues.get(k) || Promise.resolve()).then(() => handle(m));
  const tail = run.catch((e) => { console.error('[ingest]', k, e.message); });
  queues.set(k, tail);
  tail.then(() => { if (queues.get(k) === tail) queues.delete(k); });
  return run;
}
