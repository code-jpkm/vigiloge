import crypto from 'node:crypto';
import express from 'express';
import { User } from '../models.js';
import { h, bad, need, setSession, clearSession, verifyPassword, hashPassword, passwordProblem, clientIp } from '../auth.js';
import { newCaptcha, checkCaptcha, captchaOff } from '../captcha.js';
import { audit } from '../audit.js';
import { getSettings } from '../settings.js';
import { env } from '../env.js';
import { newSecret, checkCode, otpUrl } from '../totp.js';
import { qrSvg } from '../qr.js';
import { twilioReady } from '../telephony.js';
import { aiReady } from '../ai.js';
import { adapterStatus } from '../adapters.js';

const router = express.Router();
const tries = new Map();

function tooMany(ip) {
  const now = Date.now();
  const t = tries.get(ip);
  if (!t || now - t.at > 10 * 60000) { tries.set(ip, { at: now, n: 1 }); return false; }
  t.n++;
  if (tries.size > 5000) for (const [k, v] of tries) if (now - v.at > 10 * 60000) tries.delete(k);
  return t.n > 20;
}

const TWO_STEP_ROLES = ['OWNER', 'ADMIN', 'MANAGER', 'CONTROL'];
const FIELD_ROLES = ['LOADER', 'RECEIVER', 'PATROL', 'SUPERVISOR'];
const BOUND_ROLES = ['LOADER', 'RECEIVER', 'PATROL'];
const deviceHash = (id) => (/^[A-Za-z0-9_-]{16,80}$/.test(String(id || '')) ? crypto.createHash('sha256').update(String(id)).digest('hex') : null);

export const publicUser = (u, S) => ({
  id: String(u._id), name: u.name, username: u.username, role: u.role, siteIds: (u.siteIds || []).map(String), transporterId: u.transporterId ? String(u.transporterId) : null, mustChangePassword: !!u.mustChangePassword,
  twoStep: !!u.totp?.enabled, mustSetTwoStep: !!(S?.requireTwoStep && TWO_STEP_ROLES.includes(u.role) && !u.totp?.enabled),
});

router.get('/captcha', (req, res) => res.json(captchaOff() ? { off: true } : newCaptcha()));

router.post('/login', h(async (req, res) => {
  const ip = clientIp(req);
  if (tooMany(ip)) throw bad('Too many tries. Wait ten minutes and try again.', 429);
  const username = String(req.body?.username || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  if (!checkCaptcha(req.body?.captcha, req.body?.captchaToken)) throw bad('The numbers in the picture did not match. Try the new picture.', 400, { captcha: true });
  const user = username ? await User.findOne({ username }) : null;
  const fail = 'Wrong username or password.';
  if (!user || !user.active) throw bad(fail, 401);
  if (user.lockedUntil && user.lockedUntil > new Date()) throw bad('This account is locked for 15 minutes after too many wrong passwords.', 423);
  if (!verifyPassword(password, user.passHash)) {
    user.failedLogins = (user.failedLogins || 0) + 1;
    if (user.failedLogins >= 5) {
      user.lockedUntil = new Date(Date.now() + 15 * 60000);
      user.failedLogins = 0;
      audit({ name: user.name, headers: req.headers, socket: req.socket }, 'LOGIN_LOCKED', 'User', user._id, `${user.username} locked after wrong passwords`);
    }
    await user.save();
    throw bad(fail, 401);
  }
  const S = await getSettings();
  // Second step: the 6-digit code from the person's authenticator app. A code works once.
  if (user.totp?.enabled) {
    if (!String(req.body?.code || '').trim()) throw bad('Enter the 6-digit code from your authenticator app.', 401, { twoStep: true });
    const step = checkCode(user.totp.secret, req.body.code, { after: user.totp.last || 0 });
    if (step == null) {
      user.failedLogins = (user.failedLogins || 0) + 1;
      if (user.failedLogins >= 5) { user.lockedUntil = new Date(Date.now() + 15 * 60000); user.failedLogins = 0; }
      await user.save();
      throw bad('That code is not right, or it has already been used. Wait for the next code and try again.', 401, { twoStep: true });
    }
    user.totp.last = step;
  }
  // Phone binding: field logins work on one phone. A different phone asks the admin for approval.
  if (S.bindPhones && BOUND_ROLES.includes(user.role)) {
    const key = deviceHash(req.headers['x-device']);
    if (!key) throw bad('This login works only from the Vigilode screen on a phone browser with storage switched on.', 403, { code: 'PHONE' });
    if (!user.deviceKey) user.deviceKey = key;
    else if (user.deviceKey !== key) {
      user.deviceAsk = { key, at: new Date(), label: String(req.headers['user-agent'] || '').slice(0, 120) };
      await user.save();
      audit({ user, headers: req.headers, socket: req.socket }, 'PHONE_ASK', 'User', user._id, `${user.username} tried to sign in from a different phone`);
      throw bad('This login is tied to another phone. Your request to use this phone has gone to the admin. Sign in again after it is approved.', 403, { code: 'PHONE' });
    }
  }
  user.failedLogins = 0;
  user.lockedUntil = undefined;
  user.lastLoginAt = new Date();
  // One login at a time for field staff: signing in here signs out wherever else this user was.
  if (S.singleLogin && FIELD_ROLES.includes(user.role)) user.tokenVersion += 1;
  await user.save();
  setSession(req, res, user);
  audit({ user, headers: req.headers, socket: req.socket }, 'LOGIN', 'User', user._id, `${user.username} signed in`);
  res.json({ user: publicUser(user, S) });
}));

router.post('/logout', (req, res) => {
  clearSession(res);
  res.json({ ok: true });
});

router.get('/me', need(), h(async (req, res) => {
  const S = await getSettings();
  res.json({
    user: publicUser(req.user, S),
    config: {
      companyName: S.companyName, strictLocation: S.strictLocation, allowCustomDestination: S.allowCustomDestination, allowCustomStart: S.allowCustomStart,
      requireMountPhoto: S.requireMountPhoto, requireDriverPhoto: S.requireDriverPhoto, requireLoadPhotos: S.requireLoadPhotos, requireDocs: S.requireDocs, requireConsent: S.requireConsent,
      requireSelfie: S.requireSelfie, cameraOnly: S.cameraOnly, secondApprover: S.secondApprover, controlRoomPhone: S.controlRoomPhone, duressPhrase: ['OWNER', 'ADMIN', 'MANAGER', 'CONTROL'].includes(req.user.role) ? S.duressPhrase : '',
      // Google map pictures: a browser key locked to this website (Map Tiles API), never the server key.
      googleMapsKey: env('GOOGLE_MAPS_BROWSER_KEY'),
      plateServer: !!env('PLATE_RECOGNIZER_TOKEN'), tileUrl: env('MAP_TILE_URL', 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'),
      satelliteUrl: env('SATELLITE_TILE_URL', ''), terrainUrl: env('TERRAIN_TILE_URL', 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'),
      requireInspectionPhoto: S.requireInspectionPhoto, alwaysInspect: S.alwaysInspect, photosOptional: S.photosOptional,
      twilio: twilioReady(), ai: aiReady(), adapters: adapterStatus(), walkaround: S.walkaround, sosNumber: S.sosNumber || '', language: req.user.prefs?.lang || 'en', theme: req.user.prefs?.theme || '',
    },
  });
}));

router.post('/password', need(), h(async (req, res) => {
  const user = await User.findById(req.user._id);
  if (!verifyPassword(String(req.body?.current || ''), user.passHash)) throw bad('Your current password is not right.', 400);
  const problem = passwordProblem(req.body?.next);
  if (problem) throw bad(problem);
  if (req.body.next === req.body.current) throw bad('Choose a password different from the current one.');
  user.passHash = hashPassword(req.body.next);
  user.mustChangePassword = false;
  user.tokenVersion += 1;
  await user.save();
  setSession(req, res, user);
  audit(req, 'PASSWORD_CHANGED', 'User', user._id, `${user.username} changed their password`);
  res.json({ ok: true });
}));

// ---- two-step login: set up, confirm, switch off -------------------------------------------------
router.post('/2step/begin', need(), h(async (req, res) => {
  const user = await User.findById(req.user._id);
  if (user.totp?.enabled) throw bad('Two-step login is already on.', 409);
  const secret = newSecret();
  user.totp = { secret, enabled: false };
  await user.save();
  const S = await getSettings();
  const url = otpUrl(secret, user.username, S.companyName ? `Vigilode ${S.companyName}` : 'Vigilode');
  res.json({ secret, svg: await qrSvg(url) });
}));

router.post('/2step/confirm', need(), h(async (req, res) => {
  const user = await User.findById(req.user._id);
  if (!user.totp?.secret || user.totp.enabled) throw bad('Start the set-up again.', 409);
  const step = checkCode(user.totp.secret, req.body?.code);
  if (step == null) throw bad('That code is not right. Check the time on your phone is correct and try the next code.');
  user.totp = { secret: user.totp.secret, enabled: true, at: new Date(), last: step };
  await user.save();
  audit(req, 'TWO_STEP_ON', 'User', user._id, `${user.username} switched on two-step login`);
  res.json({ ok: true });
}));

router.post('/2step/off', need(), h(async (req, res) => {
  const S = await getSettings();
  const user = await User.findById(req.user._id);
  if (S.requireTwoStep && TWO_STEP_ROLES.includes(user.role)) throw bad('Two-step login is compulsory for your role.', 403);
  if (!verifyPassword(String(req.body?.password || ''), user.passHash)) throw bad('Your password is not right.', 400);
  user.totp = { enabled: false };
  await user.save();
  audit(req, 'TWO_STEP_OFF', 'User', user._id, `${user.username} switched off two-step login`);
  res.json({ ok: true });
}));

// Sign out of every phone and computer at once.
router.post('/sign-out-everywhere', need(), h(async (req, res) => {
  await User.updateOne({ _id: req.user._id }, { $inc: { tokenVersion: 1 } });
  clearSession(res);
  audit(req, 'SIGNED_OUT', 'User', req.user._id, `${req.user.username} signed out everywhere`);
  res.json({ ok: true });
}));

export default router;
