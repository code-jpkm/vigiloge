// The morning summary: yesterday in a few lines, sent to the owner and admins. Mondays add the week.
import { Trip, Alert, User, Setting } from './models.js';
import { getSettings } from './settings.js';
import { notifyPhone } from './notify.js';
import { sendMail, mailReady } from './mail.js';

const csvCell = (v) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

/** Yesterday's trips as a CSV file for the e-mail. */
export async function tripsCsv(fromMs, toMs) {
  const rows = await Trip.find({ sim: { $ne: true }, startedAt: { $gte: new Date(fromMs), $lt: new Date(toMs) } })
    .select('tripNo plate status transporterName driverName materialName fromName toName weights unload flagged flagLevel counts startedAt completedAt').sort({ startedAt: 1 }).lean();
  const head = ['Trip', 'Vehicle', 'Status', 'Transporter', 'Driver', 'Material', 'From', 'To', 'Loaded kg', 'Received kg', 'Short kg', 'Short %', 'Within limit', 'Flagged', 'Stops', 'Alerts', 'Started', 'Completed'];
  const body = rows.map((t) => [t.tripNo, t.plate, t.status, t.transporterName, t.driverName, t.materialName, t.fromName, t.toName, t.weights?.netKg, t.unload?.netKg, t.unload?.shortKg, t.unload?.shortPct, t.unload?.at ? (t.unload.withinTolerance ? 'yes' : 'NO') : '', t.flagged ? t.flagLevel || 'yes' : '', t.counts?.stops || 0, t.counts?.alerts || 0, t.startedAt ? new Date(t.startedAt).toISOString() : '', t.completedAt ? new Date(t.completedAt).toISOString() : ''].map(csvCell).join(','));
  return `\ufeff${[head.join(','), ...body].join('\n')}`;
}

const n = (v) => Math.round(v || 0).toLocaleString('en-IN');

export async function buildDigest(fromMs, toMs, title = 'Yesterday') {
  const S = await getSettings();
  const from = new Date(fromMs);
  const to = new Date(toMs);
  const real = { sim: { $ne: true } };
  const [started, done, alerts, waiting, onRoad, held] = await Promise.all([
    Trip.find({ ...real, startedAt: { $gte: from, $lt: to } }).select('weights.netKg').lean(),
    Trip.find({ ...real, status: 'COMPLETED', completedAt: { $gte: from, $lt: to } }).select('weights.netKg unload.netKg unload.shortKg unload.withinTolerance flagged plate tripNo').lean(),
    Alert.find({ ...real, at: { $gte: from, $lt: to }, severity: { $in: ['ALERT', 'CRITICAL'] } }).select('severity type').lean(),
    Alert.countDocuments({ ...real, status: 'OPEN', severity: { $in: ['ALERT', 'CRITICAL'] } }),
    Trip.countDocuments({ ...real, status: { $in: ['RUNNING', 'ARRIVED'] } }),
    Trip.countDocuments({ ...real, status: 'RECEIVED' }),
  ]);
  const loadedKg = started.reduce((s, t) => s + (t.weights?.netKg || 0), 0);
  const sentKg = done.reduce((s, t) => s + (t.weights?.netKg || 0), 0);
  const shortKg = done.reduce((s, t) => s + Math.max(0, t.unload?.shortKg || 0), 0);
  const over = done.filter((t) => t.unload?.withinTolerance === false);
  const flagged = done.filter((t) => t.flagged).length;
  const critical = alerts.filter((a) => a.severity === 'CRITICAL').length;
  const worst = over.slice().sort((a, b) => (b.unload?.shortKg || 0) - (a.unload?.shortKg || 0)).slice(0, 3);
  const day = new Date(fromMs + S.tzOffsetMin * 60000).toISOString().slice(0, 10);
  const numbers = {
    started: started.length, loadedT: +(loadedKg / 1000).toFixed(1), completed: done.length, flagged, shortKg: Math.round(shortKg),
    shortPct: sentKg ? +((shortKg / sentKg) * 100).toFixed(2) : 0, overLimit: over.length, alerts: alerts.length, critical, waiting, onRoad, unloading: held,
  };
  const lines = [
    `Vigilode · ${title} (${day})${S.companyName ? ` · ${S.companyName}` : ''}`,
    `Trips started: ${numbers.started} (${n(loadedKg / 1000)} t) · completed: ${numbers.completed}`,
    `Flagged trips: ${flagged} · alerts: ${alerts.length} (${critical} critical)`,
    `Shortage: ${n(shortKg)} kg (${numbers.shortPct}%) · over the limit on ${over.length} trip${over.length === 1 ? '' : 's'}`,
    ...worst.map((t) => `  ${t.plate} ${t.tripNo}: short ${n(t.unload.shortKg)} kg`),
    `Right now: ${onRoad} on the road · ${held} being unloaded · ${waiting} alert${waiting === 1 ? '' : 's'} waiting for someone to accept`,
  ];
  return { day, title, numbers, text: lines.join('\n') };
}

/** Local midnight (as UTC ms) of the day that contains `now`. */
export function localMidnight(now, tzOffsetMin) {
  const local = new Date(now + tzOffsetMin * 60000);
  return Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - tzOffsetMin * 60000;
}

export async function sendDigestIfDue(now = Date.now()) {
  const S = await getSettings();
  if (!S.digest && !(S.reportEmails && mailReady())) return false;
  const local = new Date(now + S.tzOffsetMin * 60000);
  if (local.getUTCHours() < S.digestHour) return false;
  const today = local.toISOString().slice(0, 10);
  const doc = await Setting.findOne({ key: 'digest' }).lean();
  if (doc?.values?.lastDay === today) return false;
  await Setting.findOneAndUpdate({ key: 'digest' }, { $set: { values: { lastDay: today } } }, { upsert: true });
  const start = localMidnight(now, S.tzOffsetMin);
  const texts = [(await buildDigest(start - 86400000, start)).text];
  if (local.getUTCDay() === 1) texts.push((await buildDigest(start - 7 * 86400000, start, 'Last 7 days')).text);
  const users = await User.find({ active: true, notify: true, role: { $in: ['OWNER', 'ADMIN'] } }).select('phone').lean();
  if (S.digest) for (const u of users) for (const text of texts) if (u.phone) await notifyPhone(u.phone, text);
  if (S.reportEmails && mailReady()) {
    const day = new Date(start - 86400000 + S.tzOffsetMin * 60000).toISOString().slice(0, 10);
    await sendMail({ to: S.reportEmails, subject: `Vigilode daily summary ${day}${S.companyName ? ` · ${S.companyName}` : ''}`, text: texts.join('\n\n'), attachments: [{ filename: `vigilode-trips-${day}.csv`, content: await tripsCsv(start - 86400000, start) }] });
  }
  return true;
}
