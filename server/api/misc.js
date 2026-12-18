// Photos, the optional server-side plate reader, and place search for the destination picker.
import crypto from 'node:crypto';
import express from 'express';
import { Photo, isId } from '../models.js';
import { h, bad, need } from '../auth.js';
import { env } from '../env.js';
import { getSettings } from '../settings.js';
import { readLoc } from './util.js';
import { findPlate } from '../../lib/plates.js';

const router = express.Router();

function sniff(buf) {
  if (buf[0] === 0xff && buf[1] === 0xd8) return 'image/jpeg';
  if (buf.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return 'image/png';
  if (buf.subarray(0, 4).toString() === 'RIFF' && buf.subarray(8, 12).toString() === 'WEBP') return 'image/webp';
  return null;
}

router.post('/photos', need('LOADER', 'RECEIVER', 'SUPERVISOR', 'PATROL', 'MANAGER', 'ADMIN', 'CONTROL'), h(async (req, res) => {
  const raw = String(req.body?.data || '').replace(/^data:[^,]*,/, '');
  const buf = Buffer.from(raw, 'base64');
  if (buf.length < 200) throw bad('The photo did not upload. Take it again.');
  if (buf.length > 5 * 1024 * 1024) throw bad('The photo is too large.');
  const mime = sniff(buf);
  if (!mime) throw bad('Only JPEG, PNG or WebP photos are accepted.');
  const loc = readLoc(req.body?.loc);
  const kind = ['PLATE', 'LOAD', 'SLIP', 'INSPECTION', 'SELFIE', 'CHECKPOINT', 'OTHER'].includes(req.body?.kind) ? req.body.kind : 'OTHER';
  // With camera-only switched on, a picture that was not taken in the app's own camera is refused.
  if ((await getSettings()).cameraOnly && req.body?.live !== true && kind !== 'PLATE') throw bad('Take the photo with the camera inside Vigilode. Saved pictures are not accepted.');
  const p = await Photo.create({ kind, live: req.body?.live === true, slot: String(req.body?.slot || '').slice(0, 20) || undefined, by: req.user._id, mime, size: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex'), lat: loc?.lat, lon: loc?.lon, data: buf });
  res.json({ id: String(p._id) });
}));

router.get('/photos/:id', need(), h(async (req, res) => {
  if (!isId(req.params.id)) throw bad('Not found.', 404);
  const p = await Photo.findById(req.params.id);
  if (!p) throw bad('Not found.', 404);
  res.setHeader('Content-Type', p.mime);
  res.setHeader('Cache-Control', 'private, max-age=86400');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(p.data);
}));

// Optional: a specialist plate-reading service gives far better results than on-phone reading.
router.post('/plate/read', need('LOADER', 'RECEIVER', 'ADMIN'), h(async (req, res) => {
  const token = env('PLATE_RECOGNIZER_TOKEN');
  if (!token) throw bad('Server plate reading is not set up.', 501);
  if (!isId(String(req.body?.photoId || ''))) throw bad('Photo is needed.');
  const p = await Photo.findById(req.body.photoId);
  if (!p) throw bad('Photo not found.', 404);
  const form = new FormData();
  form.append('upload', new Blob([p.data], { type: p.mime }), 'plate.jpg');
  form.append('regions', 'in');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 12000);
  try {
    const r = await fetch('https://api.platerecognizer.com/v1/plate-reader/', { method: 'POST', headers: { Authorization: `Token ${token}` }, body: form, signal: ctrl.signal });
    if (!r.ok) throw bad('The plate reading service did not answer. Reading on the phone instead.', 502);
    const j = await r.json();
    const best = (j.results || []).sort((a, b) => (b.score || 0) - (a.score || 0))[0];
    const found = best ? findPlate(best.plate) : null;
    res.json({ plate: found?.plate || null, raw: best?.plate || '', score: best?.score || 0 });
  } catch (e) {
    if (e.status) throw e;
    throw bad('The plate reading service did not answer. Reading on the phone instead.', 502);
  } finally {
    clearTimeout(timer);
  }
}));

// Place search for the loading place and the destination ("search or pin", like a taxi app).
// Photon (OpenStreetMap data, made for search-as-you-type) first, near the given point and inside India;
// OpenStreetMap's own search as a fallback, at most one request a second. Results are remembered.
const geoCache = new Map();
let osmChain = Promise.resolve();
let osmLast = 0;
const INDIA = '68.1,6.5,97.5,35.7';
const uniq = (parts) => parts.filter((x, i, a) => x && a.indexOf(x) === i);
const fromPhoton = (f) => {
  const g = f.properties || {};
  const [lon, lat] = f.geometry?.coordinates || [];
  const name = g.name || uniq([g.housenumber, g.street]).join(' ') || g.district || g.city || g.county || g.state || '';
  const address = uniq([g.name && g.street ? g.street : '', g.locality, g.district, g.city || g.county, g.state, g.postcode]).filter((x) => x !== name).join(', ');
  return { name, address, lat: +lat, lon: +lon };
};
const fromOsm = (x) => {
  const parts = String(x.display_name || '').split(',').map((t) => t.trim()).filter(Boolean);
  return { name: x.name || parts[0] || '', address: parts.slice(x.name ? 0 : 1).filter((t) => t !== x.name && t !== 'India').slice(0, 4).join(', '), lat: +x.lat, lon: +x.lon };
};
async function getJson(url, ms = 6000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    const r = await fetch(url, { headers: { 'User-Agent': `Vigilode/1.0 (${env('PUBLIC_HOST', 'self-hosted')})`, 'Accept-Language': 'en' }, signal: ctrl.signal });
    return r.ok ? await r.json() : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
// OpenStreetMap's own service allows one request a second.
function osm(url) {
  const run = osmChain.then(async () => {
    const wait = 1100 - (Date.now() - osmLast);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    osmLast = Date.now();
    return getJson(url, 7000);
  });
  osmChain = run.catch(() => {});
  return run;
}
const photonUrl = () => env('PHOTON_URL', 'https://photon.komoot.io');
const point = (q) => {
  const lat = Number(q.lat);
  const lon = Number(q.lon);
  return Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat: +lat.toFixed(3), lon: +lon.toFixed(3) } : null;
};
const remember = (key, items) => {
  if (geoCache.size > 1000) geoCache.clear();
  geoCache.set(key, items);
  return items;
};

router.get('/geocode', need(), h(async (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 100);
  if (q.length < 3) return res.json({ items: [] });
  const near = point(req.query);
  const key = `s:${q.toLowerCase()}:${near ? `${near.lat},${near.lon}` : ''}`;
  if (geoCache.has(key)) return res.json({ items: geoCache.get(key) });
  let items = null;
  if (photonUrl() !== 'off') {
    const j = await getJson(`${photonUrl()}/api/?q=${encodeURIComponent(q)}&limit=8&lang=en&bbox=${INDIA}${near ? `&lat=${near.lat}&lon=${near.lon}` : ''}`);
    if (j?.features) items = j.features.map(fromPhoton);
  }
  if (!items?.length) {
    const j = await osm(`${env('GEOCODE_URL', 'https://nominatim.openstreetmap.org/search')}?format=jsonv2&limit=8&countrycodes=in&q=${encodeURIComponent(q)}`);
    if (Array.isArray(j)) items = j.map(fromOsm);
  }
  if (items === null) throw bad('Place search is not reachable right now. Tap the map to drop the pin instead.', 502);
  items = items.filter((x) => Number.isFinite(x.lat) && Number.isFinite(x.lon) && x.name);
  res.json({ items: remember(key, items) });
}));

// The name of a pinned point ("what is here?").
router.get('/geocode/reverse', need(), h(async (req, res) => {
  const p = point({ lat: Number(req.query.lat), lon: Number(req.query.lon) }) && { lat: Number(req.query.lat), lon: Number(req.query.lon) };
  if (!p) throw bad('Give the point as lat and lon.');
  const key = `r:${p.lat.toFixed(4)},${p.lon.toFixed(4)}`;
  if (geoCache.has(key)) return res.json({ item: geoCache.get(key) });
  let item = null;
  if (photonUrl() !== 'off') {
    const j = await getJson(`${photonUrl()}/reverse?lat=${p.lat}&lon=${p.lon}&lang=en&limit=1`);
    if (j?.features?.length) item = fromPhoton(j.features[0]);
  }
  if (!item?.name) {
    const j = await osm(`${env('REVERSE_GEOCODE_URL', 'https://nominatim.openstreetmap.org/reverse')}?format=jsonv2&lat=${p.lat}&lon=${p.lon}&zoom=17`);
    if (j && !j.error) item = fromOsm(j);
  }
  res.json({ item: item?.name ? remember(key, { name: item.name, address: item.address }) : null });
}));

export default router;
