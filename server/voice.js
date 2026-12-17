// The call to the driver when a truck is flagged.
//  none    - no telephony: the alert carries a "call the driver" task for the control room to do and log.
//  bolna   - an AI voice agent (bolna.ai) rings the driver, talks, and sends back the recording and transcript.
//  webhook - Vigilode posts the call request to CALL_WEBHOOK_URL; any dialler can pick it up and post the result back.
import { env } from './env.js';
import { Alert, Trip } from './models.js';
import { getSettings } from './settings.js';
import { e164, notifyPhone, isSampleNumber } from './notify.js';
import { Driver, Transporter } from './models.js';
import { judgeClaim } from './claims.js';
import { placeCall, twilioReady } from './telephony.js';

export const fillScript = (text, trip) => String(text || '').replace(/\{plate\}/g, String(trip.plate || '').split('').join(' ')).replace(/\{driver\}/g, trip.driverName || '').replace(/\{destination\}/g, trip.toName || '');

export const callStatus = () => ({
  bolna: !!(env('BOLNA_API_KEY') && env('BOLNA_AGENT_ID')),
  twilio: twilioReady(),
  webhook: !!env('CALL_WEBHOOK_URL'),
  hookKey: !!env('HOOK_KEY'),
});

async function http(url, opts) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 10000);
  try {
    const r = await fetch(url, { ...opts, signal: ctrl.signal });
    const text = await r.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* not json */ }
    if (!r.ok) throw new Error(`HTTP ${r.status} ${text.slice(0, 200)}`);
    return json;
  } finally {
    clearTimeout(timer);
  }
}

/** Starts (or queues) the driver call for an alert. Never throws: the outcome is written on the alert. */
export async function startCall(alert, trip) {
  const S = await getSettings();
  const phone = e164(trip.driverPhone);
  const call = { ...(alert.call?.toObject?.() || alert.call || {}), phone: phone || trip.driverPhone || '', attempts: (alert.call?.attempts || 0) + 1, startedAt: new Date() };
  // Practice trips, the sample trucks made by "npm run seed", and the sample's made-up numbers never ring a real phone.
  const madeUp = !trip.sim && !trip.sample && S.callProvider !== 'none' && (await isSampleNumber(trip.driverPhone));
  const provider = trip.sim || trip.sample || madeUp ? 'none' : S.callProvider;
  call.provider = provider;
  const facts = {
    driver_name: trip.driverName || 'driver', vehicle_number: trip.plate, trip_no: trip.tripNo,
    reason: alert.title, material: trip.materialName || '', destination: trip.toName || '', alert_id: String(alert._id),
    opening_line: S.callOpening || '', language: (await Driver.findOne({ phone: trip.driverPhone }).select('language').lean())?.language || 'hi',
  };
  facts.script = fillScript(S[`callScript${facts.language === 'bn' ? 'Bn' : facts.language === 'en' ? 'En' : 'Hi'}`], trip);
  try {
    if (provider === 'bolna') {
      if (!callStatus().bolna) throw new Error('BOLNA_API_KEY or BOLNA_AGENT_ID is not set on the server');
      if (!phone) throw new Error('Driver phone number is missing or not valid');
      const body = { agent_id: env('BOLNA_AGENT_ID'), recipient_phone_number: phone, user_data: facts };
      if (env('BOLNA_FROM_NUMBER')) body.from_phone_number = env('BOLNA_FROM_NUMBER');
      const r = await http('https://api.bolna.ai/call', { method: 'POST', headers: { authorization: `Bearer ${env('BOLNA_API_KEY')}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
      call.executionId = r?.execution_id || r?.run_id || '';
      call.status = 'QUEUED';
    } else if (provider === 'twilio') {
      if (!phone) throw new Error('Driver phone number is missing or not valid');
      call.executionId = await placeCall({ to: phone, twimlPath: `/api/hooks/voice/twilio/script?a=${alert._id}` });
      call.status = 'QUEUED';
    } else if (provider === 'webhook') {
      if (!callStatus().webhook) throw new Error('CALL_WEBHOOK_URL is not set on the server');
      await http(env('CALL_WEBHOOK_URL'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ event: 'call_request', phone, ...facts }) });
      call.executionId = String(alert._id);
      call.status = 'QUEUED';
    } else if (trip.sample || madeUp) {
      call.status = 'MANUAL';
      call.note = trip.sample ? 'Sample truck: no real call is made (its driver is made up).' : 'This number belongs to a made-up driver of the sample data, so no automatic call is made. Check the driver\'s real number.';
    } else {
      call.status = 'MANUAL';
      call.note = 'Call the driver now and write down what he says.';
    }
  } catch (e) {
    call.status = 'FAILED';
    call.note = `Automatic call could not be placed: ${e.message}. Call the driver by phone.`;
  }
  alert.call = call;
  await alert.save();
  return call;
}

/** Writes a call result on its alert. Used by the provider callbacks and by the status poll. */
export async function saveCallResult(executionId, r) {
  if (!executionId) return null;
  const alert = await Alert.findOne({ 'call.executionId': String(executionId) });
  if (!alert) return null;
  const c = alert.call;
  if (r.status) c.status = r.status;
  if (r.transcript) c.transcript = String(r.transcript).slice(0, 20000);
  if (r.summary) c.summary = String(r.summary).slice(0, 2000);
  if (r.recordingUrl && /^https:\/\//.test(r.recordingUrl)) c.recordingUrl = r.recordingUrl;
  if (r.answered != null) c.answered = !!r.answered;
  if (['COMPLETED', 'NO_ANSWER', 'FAILED', 'BUSY'].includes(c.status)) c.endedAt = new Date();
  alert.markModified('call');
  await alert.save();
  // Sort what he said into a reason and compare it with the map. Never let this break the callback.
  if (c.status === 'COMPLETED' && (c.transcript || c.summary)) await judgeClaim(alert._id, { text: `${c.summary || ''} ${c.transcript || ''}` }).catch((e) => console.error('[claims]', e.message));
  return alert;
}

/**
 * The no-answer ladder: try the automatic call again, then tell the transporter, then hand it to a person.
 * Runs from the watch clock.
 */
export async function retryCalls(now = Date.now()) {
  const S = await getSettings();
  const open = await Alert.find({ status: { $ne: 'CLOSED' }, sim: { $ne: true }, sample: { $ne: true }, 'call.status': { $in: ['NO_ANSWER', 'BUSY'] }, 'call.ladderAt': { $exists: false } }).limit(20);
  for (const a of open) {
    const c = a.call;
    if (!['bolna', 'webhook', 'twilio'].includes(c.provider)) continue;
    if (c.endedAt && now - +c.endedAt < S.callRetryMin * 60000) continue;
    const trip = await Trip.findById(a.tripId);
    if (!trip || trip.sample || !['RUNNING', 'ARRIVED'].includes(trip.status)) continue;
    if ((c.attempts || 0) <= S.callRetries) { await startCall(a, trip); continue; }
    const tp = trip.transporterId ? await Transporter.findById(trip.transporterId).select('phone name').lean() : null;
    const told = tp?.phone ? await notifyPhone(tp.phone, `Vigilode: driver ${trip.driverName} of ${trip.plate} is not answering (${c.attempts} calls). Reason for the call: ${a.title}. Please reach him now.`, { alertId: a._id }) : false;
    a.call.ladderAt = new Date(now);
    a.call.status = 'MANUAL';
    a.call.note = `Driver did not answer ${c.attempts} automatic calls. ${tp ? (told ? `Transporter ${tp.name} has been told.` : `Phone transporter ${tp.name}${tp.phone ? ` on ${tp.phone}` : ''}.`) : 'No transporter on this trip.'} Phone the driver yourself now.`;
    a.markModified('call');
    await a.save();
  }
}

const BOLNA_STATES = {
  completed: 'COMPLETED', 'call-disconnected': 'COMPLETED', 'no-answer': 'NO_ANSWER', busy: 'BUSY', failed: 'FAILED', error: 'FAILED',
  canceled: 'FAILED', 'balance-low': 'FAILED', queued: 'QUEUED', initiated: 'QUEUED', ringing: 'RINGING', 'in-progress': 'IN_PROGRESS', stopped: 'FAILED',
};

/** Turns a Bolna execution record into our fields. */
export function fromBolna(p) {
  const status = BOLNA_STATES[String(p?.status || '').toLowerCase()] || null;
  const dur = Number(p?.conversation_duration ?? p?.telephony_data?.duration ?? 0);
  return {
    executionId: p?.id || p?.execution_id,
    status,
    transcript: p?.transcript,
    summary: p?.summary || (p?.extracted_data ? JSON.stringify(p.extracted_data) : ''),
    recordingUrl: p?.telephony_data?.recording_url,
    answered: status === 'COMPLETED' ? dur > 0 : status === 'NO_ANSWER' || status === 'BUSY' ? false : null,
  };
}

/** Asks the provider about calls that are still in progress (in case the callback never arrives). */
export async function pollCalls() {
  if (!callStatus().bolna) return;
  const open = await Alert.find({ 'call.provider': 'bolna', 'call.status': { $in: ['QUEUED', 'RINGING', 'IN_PROGRESS'] } }).select('call').limit(20).lean();
  for (const a of open) {
    if (!a.call?.executionId) continue;
    try {
      const r = await http(`https://api.bolna.ai/executions/${encodeURIComponent(a.call.executionId)}`, { headers: { authorization: `Bearer ${env('BOLNA_API_KEY')}` } });
      const out = fromBolna(r);
      if (out.status) await saveCallResult(a.call.executionId, out);
    } catch {
      // try again on the next round
    }
  }
}
