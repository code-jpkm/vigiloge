'use client';
// The phone's outbox. When the signal drops, a photo or a report is kept on the phone (IndexedDB) and sent by
// itself, in the same order, as soon as the signal is back. A photo taken offline gets a stand-in id
// ("pending:..."); the report that uses it is sent after the photo, with the real id put in.
// Each change carries its own id, and the server answers a repeat with the first answer, so nothing is done twice.

const DB = 'vigilode';
const STORE = 'outbox';
const previews = new Map(); // stand-in id -> the photo, so the screen can still show it

function open() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('no storage'));
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains(STORE)) r.result.createObjectStore(STORE, { keyPath: 'id' }); };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
async function tx(mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const out = fn(t.objectStore(STORE));
    t.oncomplete = () => resolve(out?.result ?? out);
    t.onerror = () => reject(t.error);
  });
}
export const newId = () => {
  const b = new Uint8Array(15);
  window.crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(36).padStart(2, '0')).join('').slice(0, 24);
};
const announce = async () => {
  try {
    const items = await list();
    window.dispatchEvent(new CustomEvent('vgl-outbox', { detail: { count: items.filter((x) => !x.error).length, failed: items.filter((x) => x.error).length } }));
  } catch { /* ignore */ }
};

export async function list() {
  const all = await tx('readonly', (s) => s.getAll());
  return (all || []).sort((a, b) => a.at - b.at);
}
export async function put(item) {
  await tx('readwrite', (s) => s.put(item));
  announce();
}
export async function drop(id) {
  await tx('readwrite', (s) => s.delete(id));
  announce();
}
export const isPending = (id) => typeof id === 'string' && id.startsWith('pending:');
export const photoSrc = (id) => (isPending(id) ? previews.get(id) || '' : `/api/photos/${id}`);
export const hasPending = (body) => JSON.stringify(body || {}).includes('"pending:');

/** Keeps a change to send later. */
export async function queue({ url, method = 'POST', body, label = 'Change', idem }) {
  const id = idem || newId();
  await put({ id, url, method, body, label, at: Date.now(), tries: 0 });
  return id;
}

/** Keeps a photo to upload later and returns its stand-in id. */
export async function queuePhoto({ dataUrl, kind, live, slot, loc }) {
  const id = newId();
  const stand = `pending:${id}`;
  previews.set(stand, dataUrl);
  await put({ id, url: '/api/photos', method: 'POST', body: { kind, data: dataUrl, loc, live, slot }, label: 'Photo', photoFor: stand, at: Date.now(), tries: 0 });
  return stand;
}

const swap = (v, map) => {
  if (typeof v === 'string') return map.get(v) || v;
  if (Array.isArray(v)) return v.map((x) => swap(x, map));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, swap(x, map)]));
  return v;
};

/** Puts in the real ids of photos that have been sent since they were taken. */
export function resolvePending(body) {
  if (!hasPending(body)) return body;
  try { return swap(body, new Map(JSON.parse(window.localStorage.getItem('vgl_pending_ids') || '[]'))); } catch { return body; }
}

let flushing = null;
/** Sends what is waiting, oldest first. Stops at the first failure caused by the network. */
export function flush() {
  if (flushing) return flushing;
  flushing = (async () => {
    let sent = 0;
    try {
      const map = new Map(JSON.parse(window.localStorage.getItem('vgl_pending_ids') || '[]'));
      for (const item of await list()) {
        if (item.error) continue;
        let r;
        try {
          r = await fetch(item.url, { method: item.method, credentials: 'same-origin', headers: { 'x-vigilode': '1', 'content-type': 'application/json', 'x-idem': item.id }, body: JSON.stringify(swap(item.body, map)) });
        } catch {
          break; // still no signal
        }
        if (r.status === 401) break; // signed out: keep it until they sign in again
        const data = await r.json().catch(() => ({}));
        if (r.status >= 500 || r.status === 429) { await put({ ...item, tries: (item.tries || 0) + 1 }); break; }
        if (!r.ok) { await put({ ...item, error: data?.error || `Refused (${r.status})` }); continue; }
        if (item.photoFor && data.id) {
          map.set(item.photoFor, data.id);
          try { window.localStorage.setItem('vgl_pending_ids', JSON.stringify([...map.entries()].slice(-200))); } catch { /* ignore */ }
        }
        await drop(item.id);
        sent++;
      }
    } finally {
      flushing = null;
      announce();
    }
    if (sent) window.dispatchEvent(new CustomEvent('vgl-toast', { detail: { text: `${sent} saved ${sent === 1 ? 'item was' : 'items were'} sent now that the signal is back.`, kind: 'ok' } }));
    return sent;
  })();
  return flushing;
}

let started = false;
export function startOutbox() {
  if (started || typeof window === 'undefined') return;
  started = true;
  window.addEventListener('online', () => flush());
  setInterval(() => { if (navigator.onLine !== false) flush(); }, 30000);
  setTimeout(() => flush(), 2000);
  announce();
}
