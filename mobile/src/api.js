// Talks to the Vigilode server the company runs. The app signs in like the web app does (a session cookie
// kept by the phone and shared with the web pages shown inside the app), and sends the same headers.
import * as Crypto from 'expo-crypto';
import { getItem, setItem } from './store';

let base = '';
let device = '';
let signedOut = null;

export const serverUrl = () => base;
export const deviceKey = () => device;

/** The server address and this phone's own id, read once when the app starts. */
export async function loadSettings() {
  base = (await getItem('vgl_server')) || '';
  device = (await getItem('vgl_device')) || '';
  if (!device) {
    device = Array.from(Crypto.getRandomBytes(18), (x) => x.toString(16).padStart(2, '0')).join('');
    await setItem('vgl_device', device);
  }
  return base;
}

/** What the person typed, as a full address: https for names, http for a computer's address on the Wi-Fi. */
export function cleanServer(input) {
  let s = String(input || '').trim().replace(/\s+/g, '');
  if (!s) return '';
  if (!/^https?:\/\//i.test(s)) {
    const local = /^(localhost|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\d+\.\d+\.\d+\.\d+)/.test(s);
    s = `${local ? 'http' : 'https'}://${s}`;
  }
  return s.replace(/\/+$/, '');
}

export async function saveServer(url) {
  base = url;
  await setItem('vgl_server', url);
}

/** Called when the server says the session is over (signed out elsewhere, or 12 hours passed). */
export const onSignedOut = (fn) => { signedOut = fn; };

export class ApiError extends Error {
  constructor(message, status, data) {
    super(message);
    this.status = status;
    this.data = data || {};
  }
}

/** Calls the Vigilode API and returns its answer; throws an ApiError with the server's own words. */
export async function api(path, { method = 'GET', body, timeout = 20000, at = base, keepSession = false } = {}) {
  if (!at) throw new ApiError('Choose the server first.', 0);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  let r;
  try {
    r = await fetch(`${at}${path}`, {
      method,
      headers: { accept: 'application/json', 'x-vigilode': '1', 'x-device': device, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      credentials: 'include',
      signal: ctrl.signal,
    });
  } catch {
    throw new ApiError(ctrl.signal.aborted ? 'The server took too long to answer. Check the signal and try again.' : 'Cannot reach the server. Check the internet and the server address.', 0);
  } finally {
    clearTimeout(timer);
  }
  let data = null;
  try {
    data = await r.json();
  } catch {
    data = null;
  }
  if (!r.ok) {
    if (r.status === 401 && !keepSession && signedOut) signedOut();
    throw new ApiError(data?.error || `The server answered with error ${r.status}.`, r.status, data);
  }
  return data;
}

/** Checks that an address answers as a Vigilode server, before it is kept. */
export async function probe(url) {
  const r = await api('/api/auth/captcha', { at: url, timeout: 12000, keepSession: true });
  if (!r || (!r.svg && !r.off)) throw new ApiError('This address answers, but not as a Vigilode server.', 0);
  return r;
}
