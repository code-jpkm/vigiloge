// Runs every 30 seconds: checks things that are true because nothing happened (a truck still standing,
// a silent tracker, an overdue trip, an alert nobody accepted) and does the housekeeping.
import { engineTick } from './engineCut.js';
import { Trip, Alert, Position, PacketLog, Outbox, Photo } from '../models.js';
import { getSettings } from '../settings.js';
import { tickTrip } from './rules.js';
import { notifyAlert } from '../notify.js';
import { pollCalls, retryCalls } from '../voice.js';
import { sendDigestIfDue } from '../digest.js';
import { watchCheckpoints } from './checkpoints.js';
import { brainTick } from '../brain.js';
import { riskChance } from '../api/v4.js';
let lastBrain = 0;
import { pollSimLocations } from '../adapters.js';
import { syncSampleTrucks } from '../sample.js';

let timer = null;
let busy = false;
let lastPrune = 0;
export const watchdogState = { lastRunAt: null, lastError: null, running: false };

export async function runOnce(now = Date.now()) {
  const S = await getSettings();
  await syncSampleTrucks(S);
  await engineTick().catch((e) => console.error('[engine]', e.message));
  const trips = await Trip.find({ status: { $in: ['RUNNING', 'ARRIVED'] }, sim: { $ne: true } }).select('_id').lean();
  for (const t of trips) await tickTrip(t._id, now).catch(() => {});

  // The escalation ladder: an ALERT or CRITICAL that nobody has accepted climbs to the managers, then to the owner.
  const waiting = await Alert.find({ status: 'OPEN', severity: { $in: ['ALERT', 'CRITICAL'] }, sim: { $ne: true }, at: { $lte: new Date(now - S.escalateMin * 60000) }, level: { $ne: 2 } }).limit(80);
  // A breakdown that nobody has gone to look at, for too long, becomes a real alert.
  const longBreak = await Alert.find({ type: 'BREAKDOWN', status: { $ne: 'CLOSED' }, severity: 'WATCH', sim: { $ne: true }, at: { $lte: new Date(now - S.breakdownMaxMin * 60000) }, 'patrol.status': { $ne: 'DONE' } }).limit(40);
  for (const a of longBreak) {
    a.severity = 'ALERT';
    a.title = `Breakdown for over ${S.breakdownMaxMin} min and nobody has checked it`;
    a.text = 'A long breakdown is a common cover for unloading on the way. Send a patrol or call the transporter now.';
    a.status = 'OPEN';
    await a.save();
    notifyAlert(a).catch(() => {});
  }
  for (const a of waiting) {
    const age = (now - +a.at) / 60000;
    const want = age >= Math.max(S.escalateMin2, S.escalateMin + 1) ? 2 : 1;
    if ((a.level || 0) >= want) continue;
    a.level = want;
    if (!a.escalatedAt) a.escalatedAt = new Date(now);
    if (want === 2) a.escalatedAt2 = new Date(now);
    await a.save();
    notifyAlert(a, { prefix: `NOT ACCEPTED FOR ${Math.round(age)} MIN: ` }).catch(() => {});
  }

  await watchCheckpoints(now, S).catch((e) => console.error('[checkpoints]', e.message));
  if (now - lastBrain >= 55000) { lastBrain = now; await brainTick(now, { S, watchdogState, riskChance }).catch((e) => console.error('[brain]', e.message)); }
  await pollSimLocations(now, S).catch((e) => console.error('[sim-location]', e.message));
  await pollCalls().catch(() => {});
  await retryCalls(now).catch((e) => console.error('[calls]', e.message));
  await sendDigestIfDue(now).catch((e) => console.error('[digest]', e.message));

  if (now - lastPrune > 3600000) {
    lastPrune = now;
    const day = 24 * 3600 * 1000;
    await Position.deleteMany({ t: { $lt: new Date(now - S.retainPositionsDays * day) } });
    await PacketLog.deleteMany({ at: { $lt: new Date(now - S.retainPacketsDays * day) } });
    await Outbox.deleteMany({ at: { $lt: new Date(now - 60 * day) } });
    if (S.retainPhotosDays > 0) await Photo.deleteMany({ createdAt: { $lt: new Date(now - S.retainPhotosDays * day) } });
  }
}

export function startWatchdog(everyMs = 30000) {
  if (timer) return;
  watchdogState.running = true;
  timer = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      await runOnce();
      watchdogState.lastRunAt = new Date();
      watchdogState.lastError = null;
    } catch (e) {
      watchdogState.lastError = e.message;
      console.error('[watchdog]', e.message);
    } finally {
      busy = false;
    }
  }, everyMs);
  timer.unref?.();
}
