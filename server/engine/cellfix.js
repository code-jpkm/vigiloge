// A rough position from the phone towers (and Wi-Fi) a tracker hears, for when its GPS cannot see the sky:
// a tracker hidden in a cabin, under metal, or a truck parked in a shed. Google's Geolocation API turns the
// towers into a point and a radius (usually a few hundred metres to 2 km).
//
// Costs are kept down three ways: answers are kept per set of towers (towers do not move), a tracker is
// asked about at most once a minute and only while its GPS is out, and there is a daily limit (rule
// cellFixPerDay). Nothing here feeds the theft rules: a rough position is shown, never judged.
import { env } from '../env.js';
import { Device, CellFix } from '../models.js';
import { getSettings } from '../settings.js';

const URL_DEFAULT = 'https://www.googleapis.com/geolocation/v1/geolocate';
const keyOf = () => env('GOOGLE_GEOLOCATION_KEY') || env('GOOGLE_MAPS_API_KEY');
const memo = new Map(); // tower set -> { lat, lon, accM, found, at }
const lastAsk = new Map(); // device id -> { at, set }
const state = { day: '', count: 0, lastError: '', errorAt: 0, lookups: 0 };

export const cellFixStatus = () => ({ on: !!keyOf(), lookupsToday: state.count, lastError: state.errorAt > Date.now() - 6 * 3600e3 ? state.lastError : '' });

const okMac = (mac) => /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i.test(mac || '') && !/^ff:ff:ff:ff:ff:ff$/i.test(mac) && !/^00:00:5e/i.test(mac) && !(parseInt(mac.slice(0, 2), 16) & 0x02);

/** The towers and Wi-Fi a report names, cleaned up the way Google wants them, plus a key for the set. */
export function towersOf(m) {
  const radio = m.radio === 'lte' ? 'lte' : 'gsm';
  const max = radio === 'lte' ? 268435455 : 65535;
  const seen = new Set();
  const cellTowers = [];
  for (const c of m.cells || []) {
    const cell = Number(c.cell);
    const lac = Number(c.lac);
    if (!(cell > 0 && cell <= max) || !(lac >= 0 && lac <= 65535) || !(c.mcc > 0 && c.mcc < 1000) || !(c.mnc >= 0 && c.mnc < 1000) || seen.has(cell)) continue;
    seen.add(cell);
    cellTowers.push({ cellId: cell, locationAreaCode: lac, mobileCountryCode: c.mcc, mobileNetworkCode: c.mnc, ...(Number.isFinite(c.signal) && c.signal < 0 ? { signalStrength: c.signal } : {}) });
  }
  const wifi = (m.wifi || []).filter((w) => okMac(w.mac)).sort((a, b) => (b.signal || -100) - (a.signal || -100)).slice(0, 6);
  const wifiAccessPoints = wifi.length >= 2 ? wifi.map((w) => ({ macAddress: w.mac.toLowerCase(), ...(Number.isFinite(w.signal) ? { signalStrength: w.signal } : {}) })) : [];
  const key = [...cellTowers.map((c) => `${c.mobileCountryCode}-${c.mobileNetworkCode}-${c.locationAreaCode}-${c.cellId}`).sort(), ...wifiAccessPoints.map((w) => w.macAddress).sort()].join('|');
  return { radio, cellTowers, wifiAccessPoints, key };
}

async function remembered(key) {
  const hit = memo.get(key);
  if (hit) return hit;
  const doc = await CellFix.findOne({ key }).lean();
  if (!doc) return null;
  // A tower nobody knew is asked about again after a day; a known one is good for the life of the record.
  if (!doc.found && Date.now() - +doc.at > 24 * 3600e3) return null;
  const v = { lat: doc.lat, lon: doc.lon, accM: doc.accM, found: doc.found !== false };
  memo.set(key, v);
  return v;
}

async function keep(key, v) {
  memo.set(key, v);
  if (memo.size > 5000) memo.delete(memo.keys().next().value);
  await CellFix.updateOne({ key }, { $set: { ...v, at: new Date() } }, { upsert: true }).catch(() => {});
}

async function ask(t) {
  const today = new Date().toISOString().slice(0, 10);
  if (state.day !== today) Object.assign(state, { day: today, count: 0 });
  const S = await getSettings();
  if (!(S.cellFixPerDay > 0) || state.count >= S.cellFixPerDay) return null;
  // After the key is refused, wait 10 minutes before trying again, so a wrong key does not hammer Google.
  if (state.errorAt && Date.now() - state.errorAt < 10 * 60000 && /key|denied|enabled|billing/i.test(state.lastError)) return null;
  state.count++;
  state.lookups++;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 7000);
  try {
    const res = await fetch(`${env('GOOGLE_GEOLOCATE_URL', URL_DEFAULT)}?key=${encodeURIComponent(keyOf())}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ considerIp: false, radioType: t.radio, cellTowers: t.cellTowers, ...(t.wifiAccessPoints.length ? { wifiAccessPoints: t.wifiAccessPoints } : {}) }),
      signal: ctl.signal,
    });
    const body = await res.json().catch(() => ({}));
    if (res.ok && Number.isFinite(body?.location?.lat) && Number.isFinite(body?.location?.lng)) {
      return { lat: +body.location.lat.toFixed(6), lon: +body.location.lng.toFixed(6), accM: Math.round(body.accuracy || 0), found: true };
    }
    if (res.status === 404) return { found: false };
    state.lastError = `Google ${res.status}: ${String(body?.error?.message || body?.error?.status || 'no answer').slice(0, 160)}`;
    state.errorAt = Date.now();
    console.error('[cellfix]', state.lastError);
    return null;
  } catch (e) {
    state.lastError = e.name === 'AbortError' ? 'Google did not answer in time' : e.message;
    state.errorAt = Date.now();
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Called for each cell-tower report from a registered tracker. Saves device.cellPos when Google (or an
 * earlier answer for the same towers) knows where they are. Never throws.
 */
export async function cellFix(dev, m, now = Date.now()) {
  try {
    if (!keyOf() || m.offline) return null;
    // While GPS is fresh there is nothing to work out.
    if (dev.lastPos?.t && now - +dev.lastPos.t < 3 * 60000) return null;
    const t = towersOf(m);
    if (!t.key || (!t.cellTowers.length && !t.wifiAccessPoints.length)) return null;
    const id = String(dev._id);
    const last = lastAsk.get(id);
    if (last && now - last.at < Number(env('CELLFIX_GAP_MS', '60000'))) return null;
    lastAsk.set(id, { at: now, set: t.key });
    let v = await remembered(t.key);
    if (!v) {
      v = await ask(t);
      if (!v) return null;
      await keep(t.key, v);
    }
    if (!v.found) return null;
    const cellPos = { lat: v.lat, lon: v.lon, accM: v.accM, t: new Date(now), via: t.wifiAccessPoints.length ? 'wifi' : 'cells' };
    await Device.updateOne({ _id: dev._id }, { $set: { cellPos } });
    return cellPos;
  } catch (e) {
    console.error('[cellfix]', e.message);
    return null;
  }
}
