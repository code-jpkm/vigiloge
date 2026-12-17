// The watch rules added in version 3, run directly against the stand-in database with fixed clock times:
// night limit, per-material limit, crawling, a jam the truck does not inch through, no-network stretches,
// silence inside a red zone, battery drain, the three-step escalation ladder, the no-answer ladder,
// the driver's reason checked against the map, the duress phrase, and the daily summary.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { createMemDb } from '../scripts/memdb.mjs';

process.env.AUTH_SECRET = 'rules3-test-secret-rules3-test-secret-123';
let mem, M, rules, settings;
const IST = 330 * 60000;
// A fixed day far from any real "now" would be pruned by nothing here, so use yesterday at a given local hour.
const at = (hour, minute = 0) => {
  const d = new Date(Date.now() + IST);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - 1, hour, minute) - IST;
};
const A = { lat: 23.6236, lon: 87.1146 }, B = { lat: 23.535, lon: 87.292 };
const ROAD = { lat: 23.6, lon: 87.16 };
let n = 0;
async function makeTrip(extra = {}) {
  n++;
  const dev = await M.Device.create({ code: `VG-7${String(n).padStart(3, '0')}`, imei: String(700000000000000 + n), status: 'ON_TRIP', lastSeenAt: new Date() });
  const trip = await M.Trip.create({
    tripNo: `R3-${n}`, plate: `WB23C${7000 + n}`, status: 'RUNNING', driverName: 'Test Driver', driverPhone: `98765${String(10000 + n)}`, materialName: 'Coal', fromName: 'A', toName: 'B',
    from: { ...A, radiusM: 300 }, to: { ...B, radiusM: 300 }, weights: { tareKg: 12000, grossKg: 40000, netKg: 28000 }, deviceId: dev._id, deviceCode: dev.code,
    startedAt: new Date(at(0)), expectedMinutes: 3000, etaAt: new Date(Date.now() + 86400000), engine: {}, ...extra,
  });
  await M.Device.updateOne({ _id: dev._id }, { $set: { currentTripId: trip._id } });
  return trip;
}
const point = (trip, t, p, speed = 0) => rules.onPosition(trip._id, { t, lat: p.lat, lon: p.lon, speed, course: 0 }, t);
const alertsOf = (trip) => M.Alert.find({ tripId: trip._id }).lean();

before(async () => {
  mem = createMemDb();
  await mongoose.connect(`mongodb://127.0.0.1:${await mem.listen(0)}/vigilode_r3`);
  M = await import('../server/models.js');
  rules = await import('../server/engine/rules.js');
  settings = await import('../server/settings.js');
});
after(async () => {
  await mongoose.disconnect();
  await mem.close();
});

test('a 7-minute stop is ignored by day and flagged at night; a high-value material has its own limit', async () => {
  const day = await makeTrip();
  await point(day, at(14, 0), ROAD);
  await point(day, at(14, 7), ROAD);
  assert.equal((await alertsOf(day)).length, 0, 'seven minutes at 2 pm is under the 10-minute limit');

  const night = await makeTrip();
  await point(night, at(23, 0), ROAD);
  await point(night, at(23, 7), ROAD);
  const a = (await alertsOf(night)).find((x) => x.type === 'STOP');
  assert.ok(a, 'seven minutes at 11 pm is over the 5-minute night limit');
  assert.match(a.title, /Unexplained stop at night - 7 min/);
  // drives off after 8 minutes: the alert stands, because 8 minutes is over the limit that applied
  await point(night, at(23, 9), { lat: ROAD.lat - 0.01, lon: ROAD.lon + 0.01 }, 40);
  assert.equal((await M.Alert.findById(a._id).lean()).status, 'OPEN');
  assert.equal((await M.Trip.findById(night._id).lean()).flagged, true);

  const ore = await makeTrip({ rule: { stopLimitMin: 4 } });
  await point(ore, at(14, 0), ROAD);
  await point(ore, at(14, 5), ROAD);
  assert.ok((await alertsOf(ore)).some((x) => x.type === 'STOP'), 'the material limit of 4 minutes applies');
});

test('crawling with no jam is flagged; a truck dead still in a reported jam is not excused', async () => {
  const t = await makeTrip();
  let p = { ...ROAD };
  for (let m = 0; m <= 14; m++) { p = { lat: p.lat - 0.0007, lon: p.lon + 0.0007 }; await point(t, at(13, m), p, 6); }
  const crawl = (await alertsOf(t)).find((x) => x.type === 'CRAWL');
  assert.ok(crawl, 'crawl alert');
  assert.equal(crawl.severity, 'ALERT', 'twelve minutes and more of crawling flags the trip');

  // practice-style jam evidence (engine.simJam), but the truck never inches forward
  const j = await makeTrip({ sim: true, engine: { simJam: 1.2 } });
  for (let m = 0; m <= 12; m += 2) await point(j, at(13, m), ROAD);
  let stop = (await alertsOf(j)).find((x) => x.type === 'STOP');
  assert.equal(stop.severity, 'WATCH', 'in a jam for 12 minutes: watched only');
  for (let m = 14; m <= 18; m += 2) await point(j, at(13, m), ROAD);
  stop = (await alertsOf(j)).find((x) => x.type === 'STOP');
  assert.equal(stop.severity, 'ALERT', 'dead still for 15 minutes while the queue would have moved');
  assert.match(stop.text, /has not inched forward/);
});

test('silence is tolerated in a known no-network stretch and treated as jamming inside a red zone', async () => {
  await M.Zone.create({ name: 'Forest stretch', kind: 'DEADZONE', lat: 23.59, lon: 87.19, radiusM: 2000, maxMinutes: 40 });
  await M.Zone.create({ name: 'Dark culvert', kind: 'RED', lat: 23.55, lon: 87.25, radiusM: 400 });
  rules.invalidatePlaces();
  const now = Date.now();
  const mk = async (pos) => {
    const t = await makeTrip({ lastPos: { ...pos, speed: 40, t: new Date(now - 25 * 60000) }, engine: { lastT: now - 25 * 60000, lastRt: now - 25 * 60000, lastLat: pos.lat, lastLon: pos.lon } });
    await M.Device.updateOne({ _id: t.deviceId }, { $set: { lastSeenAt: new Date(now - 25 * 60000) } });
    return t;
  };
  const inDead = await mk({ lat: 23.59, lon: 87.19 });
  const open = await mk({ lat: 23.62, lon: 87.13 });
  const inRed = await mk({ lat: 23.55, lon: 87.25 });
  for (const t of [inDead, open, inRed]) await rules.tickTrip(t._id, now);
  assert.equal((await alertsOf(inDead)).length, 0, '25 silent minutes inside a 40-minute no-network stretch raise nothing');
  assert.equal((await alertsOf(open))[0].severity, 'WATCH');
  const red = (await alertsOf(inRed))[0];
  assert.equal(red.severity, 'CRITICAL');
  assert.match(red.text, /possible jammer/);
});

test('battery falling fast is warned about once', async () => {
  const t = await makeTrip();
  const t0 = at(10);
  await rules.onBattery(t._id, 90, t0);
  await rules.onBattery(t._id, 86, t0 + 20 * 60000);
  assert.equal((await alertsOf(t)).length, 0);
  await rules.onBattery(t._id, 70, t0 + 45 * 60000);
  const a = (await alertsOf(t)).filter((x) => x.type === 'BATTERY_DRAIN');
  assert.equal(a.length, 1);
  await rules.onBattery(t._id, 60, t0 + 60 * 60000);
  assert.equal((await alertsOf(t)).filter((x) => x.type === 'BATTERY_DRAIN').length, 1);
});

test('an alert nobody accepts climbs the ladder: managers, then the owner', async () => {
  const { runOnce } = await import('../server/engine/watchdog.js');
  await M.Alert.deleteMany({});
  await M.Trip.updateMany({}, { $set: { status: 'COMPLETED' } });
  const now = Date.now();
  const a = await M.Alert.create({ type: 'STOP', severity: 'ALERT', status: 'OPEN', title: 'Unexplained stop', at: new Date(now), plate: 'WB23C0001', tripNo: 'X' });
  await runOnce(now + 3 * 60000);
  assert.equal((await M.Alert.findById(a._id).lean()).level, 0, 'three minutes: still with the control room');
  await runOnce(now + 6 * 60000);
  let x = await M.Alert.findById(a._id).lean();
  assert.equal(x.level, 1);
  assert.ok(x.escalatedAt && !x.escalatedAt2);
  await runOnce(now + 16 * 60000);
  x = await M.Alert.findById(a._id).lean();
  assert.equal(x.level, 2);
  assert.ok(x.escalatedAt2);
  const { ladderRoles } = await import('../server/notify.js');
  assert.deepEqual(ladderRoles(0, 'ALERT'), ['CONTROL']);
  assert.deepEqual(ladderRoles(0, 'CRITICAL'), ['CONTROL', 'MANAGER']);
  assert.deepEqual(ladderRoles(2, 'ALERT'), ['OWNER']);
});

test('no answer after the retries: the transporter is told and a person takes over', async () => {
  const { retryCalls } = await import('../server/voice.js');
  const tp = await M.Transporter.create({ name: 'Road Kings', phone: '9830011111' });
  const t = await makeTrip({ transporterId: tp._id, transporterName: tp.name });
  const a = await M.Alert.create({ tripId: t._id, tripNo: t.tripNo, plate: t.plate, type: 'STOP', severity: 'ALERT', status: 'OPEN', title: 'Unexplained stop - 12 min', at: new Date(), call: { provider: 'webhook', status: 'NO_ANSWER', attempts: 3, endedAt: new Date(Date.now() - 10 * 60000) } });
  await retryCalls();
  const x = await M.Alert.findById(a._id).lean();
  assert.equal(x.call.status, 'MANUAL');
  assert.ok(x.call.ladderAt);
  assert.match(x.call.note, /did not answer 3 automatic calls.*Road Kings/);
  const out = await M.Outbox.findOne({ to: '+919830011111' }).lean();
  assert.ok(out, 'the message to the transporter is in the outbox, sent or not');
  assert.match(out.text, /is not answering/);
});

test("the driver's reason is checked against the map, and the duress phrase raises a silent critical alert", async () => {
  const { sortReason, judgeClaim } = await import('../server/claims.js');
  assert.equal(sortReason('sir bahut jam hai, line lagi hai'), 'JAM');
  assert.equal(sortReason('पुलिस चेकिंग चल रही है'), 'POLICE');
  assert.equal(sortReason('টায়ার পাংচার হয়েছে'), 'BREAKDOWN');
  assert.equal(sortReason('khana kha raha hoon dhaba pe'), 'MEAL');
  assert.equal(sortReason('I will tell you later'), 'OTHER');

  const t = await makeTrip();
  await point(t, at(15, 0), ROAD);
  await point(t, at(15, 12), ROAD);
  const stop = (await alertsOf(t)).find((x) => x.type === 'STOP');
  assert.equal(stop.severity, 'ALERT');
  const after = await judgeClaim(stop._id, { text: 'Sir traffic jam hai aage' });
  assert.equal(after.call.reason, 'JAM');
  assert.match(after.call.mismatch, /no jam is seen/);
  assert.equal((await M.Alert.findById(stop._id).lean()).severity, 'CRITICAL', 'a reason that does not fit makes the alert stronger');

  await settings.updateSettings({ duressPhrase: 'mausam kharab hai' }, true);
  const t2 = await makeTrip();
  await point(t2, at(15, 0), ROAD);
  await point(t2, at(15, 12), ROAD);
  const s2 = (await alertsOf(t2)).find((x) => x.type === 'STOP');
  await judgeClaim(s2._id, { text: 'Haan sir, sab theek... Mausam  kharab hai.' });
  const d = (await alertsOf(t2)).find((x) => x.type === 'DURESS');
  assert.ok(d && d.severity === 'CRITICAL');
  assert.ok(!d.call?.status, 'no new call is placed to a driver who may be under threat');
});

test('the daily summary adds up yesterday', async () => {
  const { buildDigest, localMidnight } = await import('../server/digest.js');
  const mid = localMidnight(Date.now(), 330);
  await M.Trip.create({ tripNo: 'D-1', plate: 'WB23C9001', status: 'COMPLETED', startedAt: new Date(mid - 20 * 3600000), completedAt: new Date(mid - 10 * 3600000), weights: { netKg: 30000 }, unload: { netKg: 29500, shortKg: 500, withinTolerance: false }, flagged: true });
  await M.Trip.create({ tripNo: 'D-2', plate: 'WB23C9002', status: 'COMPLETED', startedAt: new Date(mid - 19 * 3600000), completedAt: new Date(mid - 9 * 3600000), weights: { netKg: 20000 }, unload: { netKg: 19980, shortKg: 20, withinTolerance: true } });
  const d = await buildDigest(mid - 86400000, mid);
  assert.equal(d.numbers.completed, 2);
  assert.equal(d.numbers.shortKg, 520);
  assert.equal(d.numbers.overLimit, 1);
  assert.equal(d.numbers.shortPct, 1.04);
  assert.match(d.text, /WB23C9001 D-1: short 500 kg/);
});
