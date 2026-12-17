// Cutting a truck's engine through a tracker wired to its fuel/power relay.
// Safe by design: it must be switched on by the owner, the tracker must be marked as wired to the relay,
// one person asks (with a reason) and a different senior person agrees, and the command is sent only when
// the truck has stopped (a fresh position under 5 km/h). A truck that is still moving gets it the moment it
// stops. Giving the engine back needs one person. Every step goes to the audit log and to the trip.
import { EngineCommand, Trip, Device, ACTIVE_TRIP } from '../models.js';
import { getSettings } from '../settings.js';
import { sendToTracker, trackerConnected, trackerEvents } from '../gateway/index.js';
import { withTrip, raise } from './rules.js';
import { audit } from '../audit.js';

const auditSystem = (action, entity, id, summary) => audit({ name: 'Engine cut-off' }, action, entity, id, summary);

const APPROVE_WITHIN_MIN = 15;
const WAIT_STOP_HOURS = 2;
const STOPPED_KMH = 5;
const FRESH_MS = 3 * 60000;
export const ENGINE_WORDS = {
  WAITING_APPROVAL: 'Waiting for a second person to agree', WAITING_STOP: 'Agreed: will be sent the moment the truck stops', SENT: 'Sent to the tracker',
  DONE: 'Done: the tracker confirmed', FAILED: 'Failed', REFUSED: 'Not agreed', EXPIRED: 'Expired', CANCELLED: 'Cancelled',
};

export async function engineState(trip) {
  const S = await getSettings();
  const dev = trip.deviceId ? await Device.findById(trip.deviceId).select('code imei altId relay simulated protocol').lean() : null;
  const commands = await EngineCommand.find({ tripId: trip._id }).sort({ requestedAt: -1 }).limit(20).lean();
  const cut = commands.find((c) => c.action === 'CUT' && ['DONE', 'SENT'].includes(c.status));
  const restored = commands.find((c) => c.action === 'RESTORE' && ['DONE', 'SENT'].includes(c.status));
  return {
    enabled: !!S.engineCut, relay: !!dev?.relay, deviceCode: dev?.code || trip.deviceCode || '', online: dev ? trackerConnected(dev.imei, dev.altId) : false,
    engineOff: !!cut && (!restored || +new Date(restored.requestedAt) < +new Date(cut.requestedAt)),
    pending: commands.find((c) => ['WAITING_APPROVAL', 'WAITING_STOP'].includes(c.status)) || null,
    commands: commands.map((c) => ({ ...c, words: ENGINE_WORDS[c.status] })),
    speed: trip.lastPos?.speed ?? null, posAt: trip.lastPos?.t || null,
  };
}

function check(S, dev, trip) {
  if (!S.engineCut) return 'Engine cut-off is switched off. The owner can switch it on under Rules → Security.';
  if (!dev) return 'This trip has no tracker.';
  if (!dev.relay) return `Tracker ${dev.code} is not marked as wired to the engine relay (Trackers screen).`;
  if (!ACTIVE_TRIP.includes(trip.status)) return 'The trip is not running.';
  return null;
}

export async function askCut(trip, user, reason) {
  const S = await getSettings();
  const dev = trip.deviceId ? await Device.findById(trip.deviceId).lean() : null;
  const why = check(S, dev, trip);
  if (why) return { error: why };
  if (await EngineCommand.exists({ tripId: trip._id, status: { $in: ['WAITING_APPROVAL', 'WAITING_STOP'] } })) return { error: 'A cut-off for this truck is already waiting.' };
  const c = await EngineCommand.create({ tripId: trip._id, tripNo: trip.tripNo, plate: trip.plate, deviceId: dev._id, deviceCode: dev.code, action: 'CUT', reason, requestedBy: user._id, requestedByName: user.name, requestedAt: new Date() });
  await withTrip(trip._id, (t) => raise(t, { type: 'ENGINE_CUT', key: String(c._id), severity: 'CRITICAL', title: `Engine cut-off asked for by ${user.name}`, text: `${reason} A second person must agree within ${APPROVE_WITHIN_MIN} minutes.` }));
  return { command: c };
}

export async function agree(c, user) {
  if (c.status !== 'WAITING_APPROVAL') return { error: 'This is no longer waiting for agreement.' };
  if (String(c.requestedBy) === String(user._id)) return { error: 'A different person must agree. You asked for it.' };
  if (Date.now() - +new Date(c.requestedAt) > APPROVE_WITHIN_MIN * 60000) { c.status = 'EXPIRED'; await c.save(); return { error: `Too late: agreement must come within ${APPROVE_WITHIN_MIN} minutes. Ask again if it is still needed.` }; }
  c.status = 'WAITING_STOP';
  c.approvedBy = user._id;
  c.approvedByName = user.name;
  c.approvedAt = new Date();
  await c.save();
  await trySend(c);
  return { command: c };
}

export async function refuse(c, user, note) {
  if (!['WAITING_APPROVAL', 'WAITING_STOP'].includes(c.status)) return { error: 'This is no longer waiting.' };
  c.status = String(c.requestedBy) === String(user._id) ? 'CANCELLED' : 'REFUSED';
  c.refusedByName = user.name;
  c.refusedNote = note;
  await c.save();
  return { command: c };
}

/** Sends a cut when the truck has stopped; does nothing while it moves. */
export async function trySend(c) {
  if (c.status !== 'WAITING_STOP') return c;
  const trip = await Trip.findById(c.tripId).select('status lastPos plate tripNo').lean();
  const dev = await Device.findById(c.deviceId).lean();
  const S = await getSettings();
  const why = trip && check(S, dev, trip);
  if (!trip || why) { c.status = 'FAILED'; c.note = why || 'The trip is gone.'; await c.save(); return c; }
  const p = trip.lastPos;
  const fresh = p?.t && Date.now() - +new Date(p.t) <= FRESH_MS;
  if (!fresh || (p.speed || 0) >= STOPPED_KMH) return c; // wait: moving, or not heard from lately
  const r = sendToTracker([dev.imei, dev.altId], { text: S.engineCutCommand || 'RELAY,1#', word: 0x64 });
  if (!r.ok) { c.note = r.error; await c.save(); return c; }
  c.status = 'SENT';
  c.sentAt = new Date();
  c.sentHow = `${r.protocol}: ${r.how}`;
  c.speedAtSend = p.speed || 0;
  await c.save();
  auditSystem('ENGINE_CUT_SENT', 'Trip', c.tripId, `${c.plate} ${c.tripNo}: engine cut-off sent to tracker ${c.deviceCode} (${c.sentHow}) at ${Math.round(p.speed || 0)} km/h. Asked by ${c.requestedByName}, agreed by ${c.approvedByName}.`);
  return c;
}

export async function giveBack(trip, user, reason) {
  const S = await getSettings();
  const dev = trip.deviceId ? await Device.findById(trip.deviceId).lean() : null;
  if (!dev) return { error: 'This trip has no tracker.' };
  await EngineCommand.updateMany({ tripId: trip._id, status: { $in: ['WAITING_APPROVAL', 'WAITING_STOP'] } }, { $set: { status: 'CANCELLED', refusedByName: user.name, refusedNote: 'Engine given back' } });
  const r = sendToTracker([dev.imei, dev.altId], { text: S.engineRestoreCommand || 'RELAY,0#', word: 0x65 });
  const c = await EngineCommand.create({
    tripId: trip._id, tripNo: trip.tripNo, plate: trip.plate, deviceId: dev._id, deviceCode: dev.code, action: 'RESTORE', reason, requestedBy: user._id, requestedByName: user.name, requestedAt: new Date(),
    status: r.ok ? 'SENT' : 'FAILED', sentAt: r.ok ? new Date() : undefined, sentHow: r.ok ? `${r.protocol}: ${r.how}` : undefined, note: r.ok ? undefined : r.error,
  });
  return { command: c, error: r.ok ? null : r.error };
}

/** The watchdog's turn: expire old requests and send cuts to trucks that have now stopped. */
export async function engineTick() {
  const now = Date.now();
  await EngineCommand.updateMany({ status: 'WAITING_APPROVAL', requestedAt: { $lt: new Date(now - APPROVE_WITHIN_MIN * 60000) } }, { $set: { status: 'EXPIRED', note: `No second person agreed within ${APPROVE_WITHIN_MIN} minutes` } });
  await EngineCommand.updateMany({ status: 'WAITING_STOP', approvedAt: { $lt: new Date(now - WAIT_STOP_HOURS * 3600000) } }, { $set: { status: 'EXPIRED', note: `The truck did not stop within ${WAIT_STOP_HOURS} hours` } });
  await EngineCommand.updateMany({ status: 'SENT', sentAt: { $lt: new Date(now - 10 * 60000) } }, { $set: { status: 'FAILED', note: 'The tracker did not confirm within 10 minutes' } });
  for (const c of await EngineCommand.find({ status: 'WAITING_STOP' }).limit(50)) await trySend(c).catch(() => {});
}

// The tracker's answer to the last command sent to it.
trackerEvents.on('reply', async ({ key, ok, text }) => {
  try {
    const dev = await Device.findOne({ $or: [{ imei: key }, { altId: key }] }).select('_id').lean();
    if (!dev) return;
    const c = await EngineCommand.findOne({ deviceId: dev._id, status: 'SENT' }).sort({ sentAt: -1 });
    if (!c) return;
    c.status = ok ? 'DONE' : 'FAILED';
    c.answeredAt = new Date();
    c.answer = String(text || '').slice(0, 200);
    await c.save();
    auditSystem(ok ? 'ENGINE_DONE' : 'ENGINE_FAILED', 'Trip', c.tripId, `${c.plate} ${c.tripNo}: tracker ${c.deviceCode} answered the engine ${c.action === 'CUT' ? 'cut-off' : 'give-back'}: ${c.answer || (ok ? 'done' : 'failed')}`);
  } catch (e) {
    console.error('[engine] reply', e.message);
  }
});
