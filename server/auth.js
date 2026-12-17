import crypto from 'node:crypto';
import { env } from './env.js';
import { User } from './models.js';

// The key that signs login sessions. Taken from AUTH_SECRET if set; otherwise server.js loads one that is
// generated once and kept in the database, so nobody is signed out when the server restarts.
let secret = env('AUTH_SECRET');
if (!secret || secret.length < 24) secret = crypto.randomBytes(32).toString('hex');
export async function initAuthSecret(loadStored) {
  if (env('AUTH_SECRET').length >= 24) return;
  secret = await loadStored();
}

export const COOKIE = 'vgl_session';
const SESSION_HOURS = 12;
const b64 = (v) => Buffer.from(v).toString('base64url');

export const hmac = (data, key = secret) => crypto.createHmac('sha256', key).update(data).digest('hex');

export function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(String(password), salt, 64, { N: 16384, r: 8, p: 1 });
  return `s1$${b64(salt)}$${b64(hash)}`;
}

export function verifyPassword(password, stored) {
  const [v, salt, hash] = String(stored || '').split('$');
  if (v !== 's1' || !salt || !hash) return false;
  const want = Buffer.from(hash, 'base64url');
  const got = crypto.scryptSync(String(password), Buffer.from(salt, 'base64url'), want.length, { N: 16384, r: 8, p: 1 });
  return crypto.timingSafeEqual(want, got);
}

export function passwordProblem(pw) {
  const s = String(pw || '');
  if (s.length < 10) return 'Use at least 10 characters.';
  if (!/[a-zA-Z]/.test(s) || !/[0-9]/.test(s)) return 'Use both letters and numbers.';
  return null;
}

export function signToken(payload, ttlSec = SESSION_HOURS * 3600) {
  const head = b64(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = b64(JSON.stringify({ ...payload, exp: Math.floor(Date.now() / 1000) + ttlSec }));
  const sig = crypto.createHmac('sha256', secret).update(`${head}.${body}`).digest('base64url');
  return `${head}.${body}.${sig}`;
}

export function verifyToken(token) {
  const [head, body, sig] = String(token || '').split('.');
  if (!head || !body || !sig) return null;
  const want = crypto.createHmac('sha256', secret).update(`${head}.${body}`).digest('base64url');
  if (want.length !== sig.length || !crypto.timingSafeEqual(Buffer.from(want), Buffer.from(sig))) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString());
    return p.exp && p.exp > Date.now() / 1000 ? p : null;
  } catch {
    return null;
  }
}

function readCookie(req, name) {
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}

export function setSession(req, res, user) {
  const token = signToken({ uid: String(user._id), tv: user.tokenVersion });
  const secure = req.secure || req.headers['x-forwarded-proto'] === 'https';
  res.setHeader('Set-Cookie', `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_HOURS * 3600}${secure ? '; Secure' : ''}`);
}

export function clearSession(res) {
  res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
}

/** Attaches req.user when a valid session cookie is present. */
export async function loadUser(req, res, next) {
  try {
    const p = verifyToken(readCookie(req, COOKIE));
    if (p?.uid) {
      const u = await User.findById(p.uid).lean();
      if (u && u.active && u.tokenVersion === p.tv) req.user = u;
    }
    next();
  } catch (e) {
    next(e);
  }
}

/** Route guard. OWNER may do everything; other roles must be listed. */
export const need = (...roles) => (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Please sign in.' });
  if (req.user.role !== 'OWNER' && roles.length && !roles.includes(req.user.role)) {
    return res.status(403).json({ error: 'Your role is not allowed to do this.' });
  }
  if (req.user.mustChangePassword && !req.originalUrl.startsWith('/api/auth/')) {
    return res.status(403).json({ error: 'Change your password first.', mustChangePassword: true });
  }
  next();
};

export class HttpError extends Error {
  constructor(status, message, extra) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}
export const bad = (message, status = 400, extra) => new HttpError(status, message, extra);
export const h = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

/** Limits a user to the sites they are posted at. An empty list means all sites. */
export function siteAllowed(user, siteId) {
  if (['OWNER', 'ADMIN', 'MANAGER', 'CONTROL', 'AUDITOR'].includes(user.role)) return true;
  if (!user.siteIds?.length) return true;
  return !!siteId && user.siteIds.some((s) => String(s) === String(siteId));
}

export const clientIp = (req) => String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '').split(',')[0].trim();
