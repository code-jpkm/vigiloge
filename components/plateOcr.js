'use client';
// Reads a number plate from a photo on the phone itself (Tesseract, loaded from /ocr on this server,
// so no photo leaves your system). The steps:
//   1. find where the plate probably is (the patch with the most upright strokes),
//   2. clean that patch: black-and-white, drop the plate border, bolts and specks,
//   3. read it, and accept only text that fits an Indian number-plate layout.
// If the server has a plate-reading service set up, that is tried first.
import { findPlate } from '@/lib/plates';
import { api } from './api';

let workerPromise = null;

export function getWorker() {
  if (!workerPromise) {
    workerPromise = (async () => {
      const { createWorker } = await import('tesseract.js');
      const worker = await createWorker('eng', 1, { workerPath: '/ocr/worker.min.js', corePath: '/ocr', langPath: '/ocr/lang', gzip: true });
      await worker.setParameters({ tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789' });
      return worker;
    })().catch((e) => { workerPromise = null; throw e; });
  }
  return workerPromise;
}

const ctx2d = (c) => c.getContext('2d', { willReadFrequently: true });

export function cropCanvas(src, box) {
  const x = Math.max(0, Math.round(box.x));
  const y = Math.max(0, Math.round(box.y));
  const w = Math.min(src.width - x, Math.round(box.w));
  const h = Math.min(src.height - y, Math.round(box.h));
  const c = document.createElement('canvas');
  c.width = Math.max(2, w);
  c.height = Math.max(2, h);
  ctx2d(c).drawImage(src, x, y, w, h, 0, 0, c.width, c.height);
  return c;
}

function grey(src, width, height) {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  const g = ctx2d(c);
  g.drawImage(src, 0, 0, width, height);
  const d = g.getImageData(0, 0, width, height).data;
  const out = new Uint8Array(width * height);
  for (let i = 0, j = 0; i < d.length; i += 4, j++) out[j] = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8;
  return out;
}

/** Up to `max` boxes (in source pixels) where a plate is likely: dense upright strokes in a wide band. */
export function findPlateRegions(src, max = 3) {
  const W = 420;
  const k = W / src.width;
  const H = Math.max(8, Math.round(src.height * k));
  const g = grey(src, W, H);
  const e = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 1; x < W - 1; x++) if (Math.abs(g[y * W + x + 1] - g[y * W + x - 1]) > 26) e[y * W + x] = 1;
  const rows = new Float32Array(H);
  for (let y = 0; y < H; y++) { let s = 0; for (let x = 0; x < W; x++) s += e[y * W + x]; rows[y] = s; }
  const win = Math.max(3, Math.round(H * 0.035));
  const smooth = new Float32Array(H);
  for (let y = 0; y < H; y++) { let s = 0, n = 0; for (let j = -win; j <= win; j++) if (y + j >= 0 && y + j < H) { s += rows[y + j]; n++; } smooth[y] = s / n; }
  const taken = new Uint8Array(H);
  const out = [];
  for (let pick = 0; pick < max + 2 && out.length < max; pick++) {
    let py = -1, pv = 0;
    for (let y = 0; y < H; y++) if (!taken[y] && smooth[y] > pv) { pv = smooth[y]; py = y; }
    if (py < 0 || pv < 4) break;
    let y0 = py, y1 = py;
    while (y0 > 0 && smooth[y0 - 1] > pv * 0.4) y0--;
    while (y1 < H - 1 && smooth[y1 + 1] > pv * 0.4) y1++;
    for (let y = Math.max(0, y0 - win); y <= Math.min(H - 1, y1 + win); y++) taken[y] = 1;
    // sideways extent inside the band
    const cols = new Float32Array(W);
    for (let x = 0; x < W; x++) { let s = 0; for (let y = y0; y <= y1; y++) s += e[y * W + x]; cols[x] = s; }
    const cw = Math.max(4, Math.round(W * 0.03));
    const cs = new Float32Array(W);
    for (let x = 0; x < W; x++) { let s = 0, n = 0; for (let j = -cw; j <= cw; j++) if (x + j >= 0 && x + j < W) { s += cols[x + j]; n++; } cs[x] = s / n; }
    let px = 0;
    for (let x = 1; x < W; x++) if (cs[x] > cs[px]) px = x;
    const floor = cs[px] * 0.22;
    const gap = Math.round(W * 0.05);
    let x0 = px, x1 = px, miss = 0;
    for (let x = px; x >= 0; x--) { if (cs[x] > floor) { x0 = x; miss = 0; } else if (++miss > gap) break; }
    miss = 0;
    for (let x = px; x < W; x++) { if (cs[x] > floor) { x1 = x; miss = 0; } else if (++miss > gap) break; }
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
    if (bw < W * 0.1 || bh < 6 || bw / bh < 1.1 || bw / bh > 12) continue;
    const mx = bw * 0.1, my = bh * 0.3;
    out.push({ x: (x0 - mx) / k, y: (y0 - my) / k, w: (bw + 2 * mx) / k, h: (bh + 2 * my) / k });
  }
  return out;
}

/**
 * Turns a patch into clean black text on white: threshold, then keep only blobs that are the size
 * of plate characters. `lightText` handles plates with light letters on a dark background.
 */
export function cleanPatch(src, lightText = false) {
  const H = 170;
  const W = Math.max(60, Math.min(1300, Math.round((src.width / src.height) * H)));
  const g = grey(src, W, H);
  // Otsu threshold
  const hist = new Uint32Array(256);
  for (let i = 0; i < g.length; i++) hist[g[i]]++;
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0, wB = 0, best = 0, thr = 127;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (!wB) continue;
    const wF = g.length - wB;
    if (!wF) break;
    sumB += t * hist[t];
    const mB = sumB / wB, mF = (sum - sumB) / wF;
    const v = wB * wF * (mB - mF) * (mB - mF);
    if (v > best) { best = v; thr = t; }
  }
  const ink = new Uint8Array(W * H);
  for (let i = 0; i < g.length; i++) ink[i] = (lightText ? g[i] > thr : g[i] <= thr) ? 1 : 0;
  // connected blobs
  const label = new Int32Array(W * H);
  const keep = new Uint8Array(W * H);
  const stack = new Int32Array(W * H);
  let kept = 0;
  for (let start = 0; start < ink.length; start++) {
    if (!ink[start] || label[start]) continue;
    let top = 0, n = 0, minX = W, maxX = 0, minY = H, maxY = 0;
    stack[top++] = start;
    label[start] = start + 1;
    const members = [];
    while (top) {
      const p = stack[--top];
      members.push(p);
      n++;
      const x = p % W, y = (p - x) / W;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (x > 0 && ink[p - 1] && !label[p - 1]) { label[p - 1] = start + 1; stack[top++] = p - 1; }
      if (x < W - 1 && ink[p + 1] && !label[p + 1]) { label[p + 1] = start + 1; stack[top++] = p + 1; }
      if (y > 0 && ink[p - W] && !label[p - W]) { label[p - W] = start + 1; stack[top++] = p - W; }
      if (y < H - 1 && ink[p + W] && !label[p + W]) { label[p + W] = start + 1; stack[top++] = p + W; }
    }
    const bw = maxX - minX + 1, bh = maxY - minY + 1;
    const charLike = bh >= H * 0.16 && bh <= H * 0.9 && bw <= Math.max(H * 0.9, W * 0.2) && bw >= 2 && n >= 14 && bh / bw >= 0.6 && minY > 1 && maxY < H - 2;
    if (charLike) { for (const p of members) keep[p] = 1; kept++; }
  }
  const pad = 14;
  const c = document.createElement('canvas');
  c.width = W + pad * 2;
  c.height = H + pad * 2;
  const cx = ctx2d(c);
  cx.fillStyle = '#fff';
  cx.fillRect(0, 0, c.width, c.height);
  const img = cx.getImageData(pad, pad, W, H);
  for (let i = 0; i < keep.length; i++) { const v = keep[i] ? 0 : 255; img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v; img.data[i * 4 + 3] = 255; }
  cx.putImageData(img, pad, pad);
  return { canvas: c, blobs: kept };
}

async function ocr(worker, canvas, mode) {
  await worker.setParameters({ tessedit_pageseg_mode: mode });
  const { data } = await worker.recognize(canvas);
  return (data.text || '').trim();
}

/** Reads one patch. `quick` does the least work (used while the camera is live). */
export async function readPatch(worker, patch, quick = false) {
  let raw = '';
  const tries = [[false, '6'], [true, '6'], [false, '7'], [true, '7']].slice(0, quick ? 2 : 4);
  for (const [light, mode] of tries) {
    const { canvas, blobs } = cleanPatch(patch, light);
    if (blobs < 4 || blobs > 40) continue;
    const text = await ocr(worker, canvas, mode);
    raw = `${raw} ${text}`.trim();
    const hit = findPlate(text);
    if (hit) return { plate: hit.plate, raw: text.slice(0, 80) };
  }
  return { plate: null, raw: raw.slice(0, 80) };
}

/**
 * Returns { plate, raw, via } - plate is null when no valid Indian number could be found.
 * `canvas` is the photo. `box` (optional) is the part of it the person framed. `photoId` lets the
 * server-side reader be used when it is set up.
 */
export async function readPlate({ canvas, box, photoId, useServer, quick }) {
  if (useServer && photoId) {
    try {
      const r = await api('/api/plate/read', { method: 'POST', body: { photoId } });
      if (r.plate) return { plate: r.plate, raw: r.raw, via: 'server' };
    } catch {
      // fall through to reading on the phone
    }
  }
  const worker = await getWorker();
  const patches = [];
  if (box) {
    const framed = cropCanvas(canvas, box);
    patches.push(framed);
    if (!quick) for (const r of findPlateRegions(framed, 2)) patches.push(cropCanvas(framed, r));
  }
  if (!box || !quick) for (const r of findPlateRegions(canvas, 3)) patches.push(cropCanvas(canvas, r));
  let raw = '';
  for (const p of patches) {
    const r = await readPatch(worker, p, quick);
    if (r.plate) return { ...r, via: 'phone' };
    raw = `${raw} ${r.raw}`.trim();
  }
  return { plate: null, raw: raw.slice(0, 80), via: 'phone' };
}
