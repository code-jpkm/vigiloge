// Alerts on the phone or computer even when Vigilode is closed (Web Push). Needs no paid service:
// the keys are made on the first start and kept in the database. Works on https pages, and on localhost.
import webpush from 'web-push';
import { Setting, User } from './models.js';
import { env } from './env.js';

let ready = null;
export async function pushKeys() {
  if (ready) return ready;
  let doc = await Setting.findOne({ key: 'vapid' }).lean();
  if (!doc?.values?.publicKey) {
    const k = webpush.generateVAPIDKeys();
    await Setting.findOneAndUpdate({ key: 'vapid' }, { $set: { values: { publicKey: k.publicKey, privateKey: k.privateKey } } }, { upsert: true });
    doc = await Setting.findOne({ key: 'vapid' }).lean();
  }
  webpush.setVapidDetails(env('PUSH_CONTACT', 'mailto:alerts@example.com'), doc.values.publicKey, doc.values.privateKey);
  ready = { publicKey: doc.values.publicKey };
  return ready;
}

// The Vigilode Android app gets its alerts through Expo's push service, which passes them to Firebase.
const EXPO_PUSH = 'https://exp.host/--/api/v2/push/send';
const expoToken = (t) => /^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]{10,80}\]$/.test(String(t || ''));
async function pushToApps(u, payload) {
  const tokens = (u.appTokens || []).map((x) => x.token).filter(expoToken);
  if (!tokens.length) return 0;
  const critical = payload.severity === 'CRITICAL';
  const messages = tokens.map((to) => ({
    to, title: String(payload.title || 'Vigilode').slice(0, 120), body: String(payload.body || '').slice(0, 400),
    data: { url: payload.url || '/home', tag: payload.tag || '', severity: payload.severity || '' }, sound: 'default',
    priority: critical || payload.severity === 'ALERT' ? 'high' : 'default', channelId: critical ? 'critical' : 'alerts', ttl: 3600,
  }));
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const headers = { accept: 'application/json', 'content-type': 'application/json' };
    if (env('EXPO_ACCESS_TOKEN')) headers.authorization = `Bearer ${env('EXPO_ACCESS_TOKEN')}`;
    const r = await fetch(EXPO_PUSH, { method: 'POST', headers, body: JSON.stringify(messages), signal: ctrl.signal });
    const out = await r.json().catch(() => ({}));
    let sent = 0;
    for (const [i, t] of (out.data || []).entries()) {
      if (t.status === 'ok') sent++;
      // The app was removed or its alerts switched off: forget that phone.
      else if (t.details?.error === 'DeviceNotRegistered') await User.updateOne({ _id: u._id }, { $pull: { appTokens: { token: tokens[i] } } }).catch(() => {});
    }
    return sent;
  } catch {
    return 0;
  } finally {
    clearTimeout(timer);
  }
}

/** Sends one notification to every phone or computer the given people switched alerts on for. */
export async function pushTo(users, payload) {
  if (!users.length) return 0;
  await pushKeys();
  let sent = 0;
  const body = JSON.stringify(payload);
  for (const u of users) {
    sent += await pushToApps(u, payload);
    for (const sub of u.push || []) {
      try {
        await webpush.sendNotification({ endpoint: sub.endpoint, keys: sub.keys }, body, { TTL: 3600, urgency: payload.severity === 'CRITICAL' ? 'high' : 'normal', timeout: 8000 });
        sent++;
      } catch (e) {
        // The browser threw the subscription away (app removed, alerts switched off): forget it.
        if ([404, 410].includes(e.statusCode)) await User.updateOne({ _id: u._id }, { $pull: { push: { endpoint: sub.endpoint } } }).catch(() => {});
      }
    }
  }
  return sent;
}

export async function pushToRoles(roles, payload) {
  const users = await User.find({ active: true, notify: true, role: { $in: roles }, $or: [{ 'push.0': { $exists: true } }, { 'appTokens.0': { $exists: true } }] }).select('push appTokens').lean();
  return pushTo(users, payload);
}
