'use client';
import { createContext, useContext } from 'react';
import { queue as keep, queuePhoto, hasPending, newId, flush, resolvePending } from './outbox';

/** A random id kept on this phone or computer. Field logins can be tied to it (phone binding). */
export function deviceId() {
  try {
    let id = window.localStorage.getItem('vgl_device');
    if (!id) {
      const b = new Uint8Array(18);
      window.crypto.getRandomValues(b);
      id = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
      window.localStorage.setItem('vgl_device', id);
    }
    return id;
  } catch {
    return '';
  }
}

/**
 * Calls the Vigilode API. Throws an Error with the server's plain-language message.
 * With { queue: 'what it is' }, a change that cannot be sent for lack of signal is kept on the phone and sent
 * later by itself; the call then returns { queued: true }.
 */
export async function api(url, { method = 'GET', body: given, queue } = {}) {
  let r;
  const idem = queue ? newId() : null;
  let body = resolvePending(given);
  if (!queue && hasPending(body)) {
    await flush();
    body = resolvePending(body);
    if (hasPending(body)) throw new Error('A photo is still waiting on this phone for signal. Try again once it has been sent.');
  }
  if (queue && hasPending(body)) {
    // It uses a photo that is still waiting on the phone: send it after the photo, in order.
    await keep({ url, method, body, label: queue, idem });
    flush();
    return { queued: true };
  }
  try {
    r = await fetch(url, {
      method,
      credentials: 'same-origin',
      headers: { 'x-vigilode': '1', ...(idem ? { 'x-idem': idem } : {}), ...(url.includes('/api/auth/login') ? { 'x-device': deviceId() } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    if (queue) {
      try {
        await keep({ url, method, body, label: queue, idem });
        window.dispatchEvent(new CustomEvent('vgl-toast', { detail: { text: 'No signal. Saved on this phone; it will be sent by itself when the signal is back.', kind: 'warn' } }));
        return { queued: true };
      } catch { /* no storage on this phone: fall through */ }
    }
    const e = new Error('No connection to the server. Check your internet and try again.');
    e.network = true;
    throw e;
  }
  let data = null;
  try { data = await r.json(); } catch { /* no body */ }
  if (r.status === 401 && !url.includes('/api/auth/login')) {
    if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/login')) window.location.href = '/login';
    throw new Error('Please sign in.');
  }
  if (!r.ok) {
    const e = new Error(data?.error || 'Something went wrong. Try again.');
    e.status = r.status;
    e.data = data || {};
    throw e;
  }
  return data;
}

export const MeContext = createContext(null);
export const useMe = () => useContext(MeContext);

/** The phone's location, or null if it cannot be read. Never throws. */
export function getLocation(timeoutMs = 15000) {
  return new Promise((resolve) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 20000 },
    );
  });
}

/** Shrinks a photo in the browser and returns { dataUrl, canvas }. Keeps uploads small on mobile data. */
export function shrinkImage(file, maxDim = 1600, quality = 0.8) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, maxDim / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * k);
      canvas.height = Math.round(img.height * k);
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      resolve({ dataUrl: canvas.toDataURL('image/jpeg', quality), canvas });
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('That file is not a photo.')); };
    img.src = url;
  });
}

export async function uploadPhoto(dataUrl, kind, { live = false, slot = '', loc } = {}) {
  const where = loc === undefined ? await getLocation(4000) : loc;
  try {
    const r = await api('/api/photos', { method: 'POST', body: { kind, data: dataUrl, loc: where, live, slot } });
    return r.id;
  } catch (e) {
    // No signal: keep the photo on the phone; the form can still be sent and will follow the photo.
    if (e.network) return queuePhoto({ dataUrl, kind, live, slot, loc: where });
    throw e;
  }
}
