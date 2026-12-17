// The blacklist: trucks, drivers and transporters that may not load. The loading gate asks here before a
// trip starts. A ban can end on a date; the office can let one load once (for a few hours) with a reason.
import { Vehicle, Driver, Transporter, BlacklistLog } from './models.js';

export const KIND = { VEHICLE: Vehicle, DRIVER: Driver, TRANSPORTER: Transporter };
export const isLive = (x, now = Date.now()) => !!x?.blacklisted && (!x.blacklistUntil || +new Date(x.blacklistUntil) > now);
const CLEAR = { blacklisted: false, blacklistReason: '', blacklistUntil: null, blacklistedAt: null, blacklistedBy: '', blacklistTripNo: '', allowOnceUntil: null, allowOnceBy: '', allowOnceReason: '' };
export const labelOf = (kind, x) => (kind === 'VEHICLE' ? x.plate : kind === 'DRIVER' ? `${x.name} (${x.phone})` : x.name);
export const keyOf = (kind, x) => (kind === 'VEHICLE' ? x.plate : kind === 'DRIVER' ? x.phone : String(x._id));

/** Bans whose end date has passed come off the list by themselves, and the log says so. */
export async function expireBans(now = Date.now()) {
  for (const [kind, Model] of Object.entries(KIND)) {
    const old = await Model.find({ blacklisted: true, blacklistUntil: { $ne: null, $lte: new Date(now) } }).lean();
    for (const x of old) {
      await Model.updateOne({ _id: x._id }, { $set: CLEAR });
      await BlacklistLog.create({ kind, key: keyOf(kind, x), label: labelOf(kind, x), action: 'EXPIRED', reason: x.blacklistReason, byName: 'System' });
    }
  }
}

export async function ban(kind, doc, { reason, until = null, tripNo = '', byName }) {
  const Model = KIND[kind];
  const now = new Date();
  await Model.updateOne({ _id: doc._id }, { $set: { blacklisted: true, blacklistReason: reason, blacklistedAt: now, blacklistedBy: byName, blacklistUntil: until, blacklistTripNo: tripNo, allowOnceUntil: null, allowOnceBy: '', allowOnceReason: '' } });
  await BlacklistLog.create({ at: now, kind, key: keyOf(kind, doc), label: labelOf(kind, doc), action: 'ADD', reason, byName, until, tripNo });
}

export async function unban(kind, doc, { reason, byName }) {
  await KIND[kind].updateOne({ _id: doc._id }, { $set: CLEAR });
  await BlacklistLog.create({ kind, key: keyOf(kind, doc), label: labelOf(kind, doc), action: 'REMOVE', reason, byName });
}

export async function allowOnce(kind, doc, { reason, hours, byName }) {
  const until = new Date(Date.now() + hours * 3600000);
  await KIND[kind].updateOne({ _id: doc._id }, { $set: { allowOnceUntil: until, allowOnceBy: byName, allowOnceReason: reason } });
  await BlacklistLog.create({ kind, key: keyOf(kind, doc), label: labelOf(kind, doc), action: 'ALLOW_ONCE', reason, byName, until });
}

/**
 * The loading gate's question: may this truck, this driver and this transporter load? Returns null when
 * yes, or the message to show. A one-time pass from the office is used up here.
 */
export async function gateCheck({ plate, driverPhone, transporterId, byName, use = true }) {
  const now = Date.now();
  const checks = [
    ['VEHICLE', plate ? await Vehicle.findOne({ plate }).lean() : null, 'truck'],
    ['DRIVER', driverPhone ? await Driver.findOne({ phone: driverPhone }).lean() : null, 'driver'],
    ['TRANSPORTER', transporterId ? await Transporter.findById(transporterId).lean() : null, 'transporter'],
  ];
  for (const [kind, x, word] of checks) {
    if (!isLive(x, now)) continue;
    if (x.allowOnceUntil && +new Date(x.allowOnceUntil) > now) {
      if (use) {
        await KIND[kind].updateOne({ _id: x._id }, { $set: { allowOnceUntil: null } });
        await BlacklistLog.create({ kind, key: keyOf(kind, x), label: labelOf(kind, x), action: 'USED_ONCE', reason: x.allowOnceReason, byName });
      }
      continue;
    }
    if (use) await BlacklistLog.create({ kind, key: keyOf(kind, x), label: labelOf(kind, x), action: 'BLOCKED', reason: x.blacklistReason, byName });
    const till = x.blacklistUntil ? ` until ${new Date(x.blacklistUntil).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' })}` : '';
    return `This ${word} is BLACKLISTED${till}: ${x.blacklistReason || 'no reason recorded'}. Do not load. Call the office.`;
  }
  return null;
}
