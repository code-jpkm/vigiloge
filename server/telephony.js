// Calls through Twilio (or any Twilio-compatible service): works with keypad phones, needs no AI.
//  - the automatic call to the driver plays the opening line and the question in his language, and he answers
//    with one key: 1 jam, 2 police, 3 breakdown, 4 food or rest, 9 needs help, 0 talk to the control room
//  - every call is recorded; the control room plays the recording through Vigilode
//  - masked calling: the control room is rung first and then joined to the driver; both see the company number
//  - an SOS number: a missed call from a driver's phone raises a critical alert on his trip
// Needs TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM (the company number) and PUBLIC_URL (https address
// of this server, which Twilio calls back).
import crypto from 'node:crypto';
import { env } from './env.js';

export const twilioReady = () => !!(env('TWILIO_ACCOUNT_SID') && env('TWILIO_AUTH_TOKEN') && env('TWILIO_FROM') && /^https:\/\//.test(env('PUBLIC_URL')));
export const publicUrl = () => String(env('PUBLIC_URL') || '').replace(/\/+$/, '');

export const VOICES = {
  hi: { language: 'hi-IN', voice: 'Polly.Aditi' },
  bn: { language: 'bn-IN', voice: 'Google.bn-IN-Standard-A' },
  en: { language: 'en-IN', voice: 'Polly.Raveena' },
};
export const KEYS = { 1: 'JAM', 2: 'POLICE', 3: 'BREAKDOWN', 4: 'MEAL', 9: 'HELP', 0: 'TALK' };
export const KEY_WORDS = { JAM: 'traffic jam', POLICE: 'police or check-post', BREAKDOWN: 'breakdown', MEAL: 'food or rest', HELP: 'needs help', TALK: 'asked to talk to the control room' };
const THANKS = {
  hi: 'धन्यवाद। कंट्रोल रूम को बता दिया गया है।',
  bn: 'ধন্যবাদ। কন্ট্রোল রুমকে জানানো হয়েছে।',
  en: 'Thank you. The control room has been told.',
};
const NO_KEY = {
  hi: 'कोई बटन नहीं दबाया गया। कंट्रोल रूम आपको फ़ोन करेगा।',
  bn: 'কোনো বোতাম টেপা হয়নি। কন্ট্রোল রুম আপনাকে ফোন করবে।',
  en: 'No key was pressed. The control room will call you.',
};

const xml = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const say = (lang, text) => { const v = VOICES[lang] || VOICES.hi; return `<Say language="${v.language}" voice="${v.voice}">${xml(text)}</Say>`; };
export const twiml = (inner) => `<?xml version="1.0" encoding="UTF-8"?><Response>${inner}</Response>`;

/** Twilio signs every callback: HMAC-SHA1 of the full address plus the sorted form fields, with the auth token. */
export function validTwilio(req) {
  const sig = req.headers['x-twilio-signature'];
  const token = env('TWILIO_AUTH_TOKEN');
  if (!sig || !token) return false;
  const url = publicUrl() + req.originalUrl;
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const data = url + Object.keys(body).sort().map((k) => k + body[k]).join('');
  const want = crypto.createHmac('sha1', token).update(Buffer.from(data, 'utf8')).digest('base64');
  const a = Buffer.from(String(sig)), b = Buffer.from(want);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function twilioPost(path, form, events = []) {
  const sid = env('TWILIO_ACCOUNT_SID');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 12000);
  try {
    const r = await fetch(`${env('TWILIO_API_BASE', 'https://api.twilio.com')}/2010-04-01/Accounts/${sid}${path}`, {
      method: 'POST', signal: ctrl.signal,
      headers: { authorization: `Basic ${Buffer.from(`${sid}:${env('TWILIO_AUTH_TOKEN')}`).toString('base64')}`, 'content-type': 'application/x-www-form-urlencoded' },
      body: (() => { const p = new URLSearchParams(); for (const [k, v] of Object.entries(form)) p.append(k, v); for (const e of events) p.append('StatusCallbackEvent', e); return p.toString(); })(),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.message || `Twilio answered ${r.status}`);
    return j;
  } finally { clearTimeout(timer); }
}

/** Rings a number; Twilio fetches what to say from twimlPath. Returns the call id. */
export async function placeCall({ to, twimlPath, record = true }) {
  if (!twilioReady()) throw new Error('TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM and PUBLIC_URL (https) must be set');
  const base = publicUrl();
  const form = {
    To: to, From: env('TWILIO_FROM'), Url: base + twimlPath, Method: 'POST',
    StatusCallback: `${base}/api/hooks/voice/twilio/status`, StatusCallbackMethod: 'POST',
  };
  if (record) Object.assign(form, { Record: 'true', RecordingStatusCallback: `${base}/api/hooks/voice/twilio/recording`, RecordingStatusCallbackMethod: 'POST' });
  const j = await twilioPost('/Calls.json', form, ['initiated', 'ringing', 'answered', 'completed']);
  return j.sid;
}

/** What the driver hears: the opening line, then the question with the keys, asked twice at most. */
export function scriptTwiml({ alertId, lang, opening, question, round = 1 }) {
  const base = publicUrl();
  const again = `${base}/api/hooks/voice/twilio/script?a=${alertId}&round=${round + 1}`;
  if (round > 2) return twiml(`${say(lang, NO_KEY[lang] || NO_KEY.hi)}<Hangup/>`);
  return twiml(`${round === 1 && opening ? say(lang, opening) : ''}<Gather input="dtmf" numDigits="1" timeout="8" action="${xml(`${base}/api/hooks/voice/twilio/answer?a=${alertId}`)}" method="POST">${say(lang, question)}</Gather><Redirect method="POST">${xml(again)}</Redirect>`);
}

export function answerTwiml({ lang, key, controlPhone }) {
  if (key === 'TALK' && controlPhone) return twiml(`<Dial callerId="${xml(env('TWILIO_FROM'))}" record="record-from-answer" timeout="25">${xml(controlPhone)}</Dial>`);
  return twiml(`${say(lang, THANKS[lang] || THANKS.hi)}<Hangup/>`);
}

export function bridgeTwiml({ to, plate }) {
  return twiml(`${say('en', `Connecting you to the driver of ${String(plate || '').split('').join(' ')}. This call is recorded.`)}<Dial callerId="${xml(env('TWILIO_FROM'))}" record="record-from-answer-dual" timeout="30">${xml(to)}</Dial>`);
}

export const STATUS = { queued: 'QUEUED', initiated: 'QUEUED', ringing: 'RINGING', 'in-progress': 'IN_PROGRESS', answered: 'IN_PROGRESS', completed: 'COMPLETED', busy: 'BUSY', 'no-answer': 'NO_ANSWER', failed: 'FAILED', canceled: 'FAILED' };

/** Streams a call recording from Twilio to the browser, so nobody needs the Twilio password to listen. */
export async function fetchRecording(url) {
  const sid = env('TWILIO_ACCOUNT_SID');
  if (!/^https:\/\/api\.twilio\.com\//.test(url)) return fetch(url);
  return fetch(url.endsWith('.mp3') ? url : `${url}.mp3`, { headers: { authorization: `Basic ${Buffer.from(`${sid}:${env('TWILIO_AUTH_TOKEN')}`).toString('base64')}` } });
}
