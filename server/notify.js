// Sends alerts out of the app. The in-app alert inbox always works; the channels here are extra:
//  - a plain webhook (NOTIFY_WEBHOOK_URL) for any automation tool
//  - WhatsApp, when switched on under Rules, through Meta's own WhatsApp Cloud API (WHATSAPP_TOKEN,
//    WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_TEMPLATE) or, failing that, Maytapi (MAYTAPI_PRODUCT_ID, MAYTAPI_PHONE_ID, MAYTAPI_TOKEN)
//  - SMS through Fast2SMS (FAST2SMS_API_KEY) or any gateway that accepts a JSON post (SMS_WEBHOOK_URL)
// Who is told first, and who next when nobody acts, is the escalation ladder: LADDER below.
import { env } from './env.js';
import { Outbox, User, Driver, Transporter } from './models.js';
import { getSettings } from './settings.js';
import { pushToRoles } from './push.js';

export const e164 = (phone) => {
  const d = String(phone || '').replace(/\D/g, '');
  if (d.length === 10) return `+91${d}`;
  if (d.length === 12 && d.startsWith('91')) return `+${d}`;
  if (d.length === 11 && d.startsWith('0')) return `+91${d.slice(1)}`;
  return d.length >= 11 ? `+${d}` : null;
};

async function post(url, body, headers = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal: ctrl.signal });
    if (!r.ok) {
      // Keep the service's own reason (for example "template not found"), without any key in it.
      const why = (await r.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 240);
      throw new Error(`HTTP ${r.status}${why ? `: ${why}` : ''}`);
    }
    // Fast2SMS answers 200 with { return: false } when it refuses a message.
    const j = await r.clone().json().catch(() => null);
    if (j && j.return === false) throw new Error(String(j.message || 'refused').slice(0, 240));
    return true;
  } finally {
    clearTimeout(timer);
  }
}

// ---- the WhatsApp and SMS services ----
export const whatsappVia = () => (env('WHATSAPP_TOKEN') && env('WHATSAPP_PHONE_NUMBER_ID') ? 'meta' : env('MAYTAPI_PRODUCT_ID') && env('MAYTAPI_PHONE_ID') && env('MAYTAPI_TOKEN') ? 'maytapi' : null);
export const smsVia = () => (env('FAST2SMS_API_KEY') ? 'fast2sms' : env('SMS_WEBHOOK_URL') ? 'webhook' : null);
// WhatsApp template values may not hold line breaks, tabs or long runs of spaces.
const oneLine = (t, max) => String(t || '').replace(/[\r\n\t]+/g, ' · ').replace(/ {4,}/g, '   ').trim().slice(0, max);

/** One WhatsApp message. Meta's Cloud API needs an approved template for messages the business starts
 *  (WHATSAPP_TEMPLATE, default vigilode_alert, with one {{1}} in its body); "off" sends plain text, which
 *  WhatsApp delivers only within 24 hours of the person's last message to the business number. */
export function sendWhatsApp(to, text) {
  const via = whatsappVia();
  const number = to.replace('+', '');
  if (via === 'meta') {
    const tpl = env('WHATSAPP_TEMPLATE', 'vigilode_alert');
    const body = tpl === 'off'
      ? { messaging_product: 'whatsapp', recipient_type: 'individual', to: number, type: 'text', text: { body: String(text).slice(0, 4000), preview_url: true } }
      : { messaging_product: 'whatsapp', recipient_type: 'individual', to: number, type: 'template', template: { name: tpl, language: { code: env('WHATSAPP_TEMPLATE_LANG', 'en') }, components: [{ type: 'body', parameters: [{ type: 'text', text: oneLine(text, 900) }] }] } };
    return post(`https://graph.facebook.com/${env('WHATSAPP_API_VERSION', 'v25.0')}/${env('WHATSAPP_PHONE_NUMBER_ID')}/messages`, body, { authorization: `Bearer ${env('WHATSAPP_TOKEN')}` });
  }
  if (via === 'maytapi') {
    const url = `https://api.maytapi.com/api/${env('MAYTAPI_PRODUCT_ID')}/${env('MAYTAPI_PHONE_ID')}/sendMessage`;
    return post(url, { to_number: number, type: 'text', message: text }, { 'x-maytapi-key': env('MAYTAPI_TOKEN') });
  }
  return Promise.reject(new Error('No WhatsApp service is set up in .env'));
}

/** One SMS. Fast2SMS takes Indian numbers only; its route "q" (Quick SMS) needs no DLT registration. */
export function sendSms(to, text) {
  if (smsVia() === 'fast2sms') {
    if (!to.startsWith('+91')) return Promise.reject(new Error('Fast2SMS sends to Indian numbers only'));
    return post('https://www.fast2sms.com/dev/bulkV2', { route: env('FAST2SMS_ROUTE', 'q'), message: String(text).slice(0, 700), language: 'english', flash: 0, numbers: to.slice(3) }, { authorization: env('FAST2SMS_API_KEY') });
  }
  return post(env('SMS_WEBHOOK_URL'), { to, text });
}

async function log(channel, to, text, alertId, fn) {
  let ok = true;
  let error;
  try {
    await fn();
  } catch (e) {
    ok = false;
    error = e.message;
  }
  await Outbox.create({ at: new Date(), channel, to, text: text.slice(0, 500), ok, error, alertId }).catch(() => {});
}

// Step 0: the control room (and managers at once for a critical alert). Step 1: managers and admins. Step 2: the owner.
export const LADDER = [['CONTROL'], ['MANAGER', 'ADMIN'], ['OWNER']];
export const ladderRoles = (level, severity) => (level === 0 && severity === 'CRITICAL' ? ['CONTROL', 'MANAGER'] : LADDER[Math.min(level, 2)]);
const mapLink = (lat, lon) => (lat != null && lon != null ? ` https://maps.google.com/?q=${(+lat).toFixed(5)},${(+lon).toFixed(5)}` : '');

/** One message to one phone number (driver, transporter, a manager). Always written to the outbox, sent or not. */
/** True for a made-up number of the sample ("npm run seed"): a sample driver's or transporter's, and no login's. */
export async function isSampleNumber(phone) {
  const last10 = String(phone || '').replace(/\D/g, '').slice(-10);
  if (last10.length < 10) return false;
  const ends = new RegExp(`${last10}$`);
  if (await User.exists({ phone: ends })) return false;
  return !!((await Driver.exists({ sample: true, phone: ends })) || (await Transporter.exists({ sample: true, phone: ends })));
}

export async function notifyPhone(phone, text, { alertId = null } = {}) {
  const to = e164(phone);
  if (!to) return false;
  // The last guard: the sample's drivers and transporters are made up, and their numbers may belong to real people.
  if (await isSampleNumber(to)) {
    await Outbox.create({ at: new Date(), channel: 'not sent', to, text: text.slice(0, 500), ok: false, error: 'A made-up number of the sample data: nothing is sent to it', alertId }).catch(() => {});
    return false;
  }
  const S = await getSettings();
  const st = channelStatus();
  let sent = false;
  if (S.whatsapp && st.whatsappKeys) {
    await log('whatsapp', to, text, alertId, () => sendWhatsApp(to, text));
    sent = true;
  }
  if (st.sms) {
    await log('sms', to, text, alertId, () => sendSms(to, text));
    sent = true;
  }
  if (!sent) await Outbox.create({ at: new Date(), channel: 'not sent', to, text: text.slice(0, 500), ok: false, error: 'No WhatsApp or SMS service is connected', alertId }).catch(() => {});
  return sent;
}

export const channelStatus = () => ({
  sms: !!smsVia(),
  smsVia: smsVia(),
  webhook: !!env('NOTIFY_WEBHOOK_URL'),
  whatsappKeys: !!whatsappVia(),
  whatsappVia: whatsappVia(),
  whatsappTemplate: whatsappVia() === 'meta' ? env('WHATSAPP_TEMPLATE', 'vigilode_alert') : null,
});

/**
 * Tells staff about an alert. `roles` picks who gets WhatsApp; `siteId` narrows loaders/receivers to one site.
 * Simulated trips never send anything outside the app.
 */
export async function notifyAlert(alert, { roles = null, siteId = null, prefix = '' } = {}) {
  if (alert.sim) return;
  if (!roles) roles = ladderRoles(alert.level || 0, alert.severity);
  // Alerts of the sample trucks reach the app and its phone notifications, never WhatsApp, SMS or webhooks.
  const outside = !alert.sample;
  if (['ALERT', 'CRITICAL'].includes(alert.severity)) {
    pushToRoles(roles, { title: `${prefix}${alert.severity === 'CRITICAL' ? 'CRITICAL' : 'Alert'} · ${alert.plate || ''}`.trim(), body: `${alert.title}${alert.tripNo ? ` (trip ${alert.tripNo})` : ''}`, tag: String(alert._id), url: alert.tripId ? `/trips/${alert.tripId}` : '/control', severity: alert.severity }).catch((e) => console.error('[push]', e.message));
  }
  const text = `${prefix}[${alert.severity}] ${alert.plate || ''} ${alert.title}${alert.text ? ` - ${alert.text}` : ''} (trip ${alert.tripNo || ''})${mapLink(alert.lat, alert.lon)}`.trim();
  const payload = {
    event: 'alert', id: String(alert._id), severity: alert.severity, type: alert.type, title: alert.title, text: alert.text,
    plate: alert.plate, tripNo: alert.tripNo, lat: alert.lat, lon: alert.lon, at: alert.at,
  };
  const jobs = [];
  if (!outside) return;
  if (env('NOTIFY_WEBHOOK_URL')) jobs.push(log('webhook', 'webhook', text, alert._id, () => post(env('NOTIFY_WEBHOOK_URL'), payload)));
  const S = await getSettings();
  const st = channelStatus();
  if (S.whatsapp && st.whatsappKeys) {
    const users = await User.find({ active: true, notify: true, role: { $in: roles } }).select('phone role siteIds').lean();
    for (const u of users) {
      const to = e164(u.phone);
      if (!to) continue;
      if (siteId && ['LOADER', 'RECEIVER'].includes(u.role) && u.siteIds?.length && !u.siteIds.some((s) => String(s) === String(siteId))) continue;
      jobs.push(log('whatsapp', to, text, alert._id, () => sendWhatsApp(to, text)));
    }
  }
  if (st.sms && ['ALERT', 'CRITICAL'].includes(alert.severity)) {
    const users = await User.find({ active: true, notify: true, role: { $in: roles } }).select('phone').lean();
    for (const u of users) { const to = e164(u.phone); if (to) jobs.push(log('sms', to, text, alert._id, () => sendSms(to, text))); }
  }
  await Promise.all(jobs);
}
