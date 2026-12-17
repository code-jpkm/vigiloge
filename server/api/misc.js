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

// Place search for "pick the destination on the map". Uses OpenStreetMap's free search, politely:
// at most one request a second, with results remembered.
const geoCache = new Map();
let geoChain = Promise.resolve();
let geoLast = 0;
router.get('/geocode', need(), h(async (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 100);
  if (q.length < 3) return res.json({ items: [] });
  const key = q.toLowerCase();
  if (geoCache.has(key)) return res.json({ items: geoCache.get(key) });
  const run = geoChain.then(async () => {
    const wait = 1100 - (Date.now() - geoLast);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    geoLast = Date.now();
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 7000);
    try {
      const url = `${env('GEOCODE_URL', 'https://nominatim.openstreetmap.org/search')}?format=jsonv2&limit=6&countrycodes=in&q=${encodeURIComponent(q)}`;
      const r = await fetch(url, { headers: { 'User-Agent': `Vigilode/1.0 (${env('PUBLIC_HOST', 'self-hosted')})`, 'Accept-Language': 'en' }, signal: ctrl.signal });
      if (!r.ok) return [];
      return (await r.json()).map((x) => ({ name: x.display_name, lat: +x.lat, lon: +x.lon })).filter((x) => Number.isFinite(x.lat));
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  });
  geoChain = run.catch(() => {});
  const items = await run;
  if (items === null) throw bad('Place search is not reachable right now. Tap the map to drop the pin instead.', 502);
  if (geoCache.size > 500) geoCache.clear();
  geoCache.set(key, items);
  res.json({ items });
}));

export default router;
