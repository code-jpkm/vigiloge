// The clock-driven rules: a truck that keeps standing while its tracker sleeps, a silent tracker,
// an overdue trip, and an alert nobody accepts. Runs the watchdog directly against the stand-in database.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { createMemDb } from '../scripts/memdb.mjs';

process.env.AUTH_SECRET = 'watchdog-test-secret-watchdog-test-secret';
let mem;

before(async () => {
  mem = createMemDb();
  await mongoose.connect(`mongodb://127.0.0.1:${await mem.listen(0)}/vigilode_wd`);
});
after(async () => {
  await mongoose.disconnect();
  await mem.close();
});

test('standing truck, silent tracker, overdue trip and unaccepted alert are all picked up by the clock', async () => {
  const { Trip, Device, Alert } = await import('../server/models.js');
  const { runOnce } = await import('../server/engine/watchdog.js');
  // keep the night limit out of the way so this test gives the same result at any hour
  // ("night" itself is moved to one minute twelve hours away, so the wording never says "at night")
  const away = new Date(Date.now() + 330 * 60000 + 12 * 3600000);
  const hm = (d) => `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
  await (await import('../server/settings.js')).updateSettings({ nightStopLimitMin: 60, nightFrom: hm(away), nightTo: hm(new Date(+away + 60000)) }, true);
  const now = Date.now();
  const min = (n) => now + n * 60000;
  const base = {
    status: 'RUNNING', driverName: 'Test', driverPhone: '9876543210', materialName: 'Coal', fromName: 'A', toName: 'B',
    from: { lat: 23.6236, lon: 87.1146, radiusM: 300 }, to: { lat: 23.535, lon: 87.292, radiusM: 300 }, weights: { tareKg: 12000, grossKg: 40000, netKg: 28000 },
    startedAt: new Date(min(-90)), expectedMinutes: 50,
  };

  // 1. Parked 12 minutes ago on the open road; the tracker still sends heartbeats but no new points.
  const d1 = await Device.create({ code: 'VG-9001', imei: '111111111111111', status: 'ON_TRIP', lastSeenAt: new Date(min(-1)) });
  const parked = await Trip.create({ ...base, tripNo: 'T-PARKED', plate: 'WB23C1111', deviceId: d1._id, deviceCode: d1.code, etaAt: new Date(min(60)), engine: { anchor: { lat: 23.6, lon: 87.16, t: min(-12) }, lastT: min(-12), lastRt: min(-12), lastLat: 23.6, lastLon: 87.16 } });
  // 2. Moving when last heard, 20 minutes ago. Nothing since.
  const d2 = await Device.create({ code: 'VG-9002', imei: '222222222222222', status: 'ON_TRIP', lastSeenAt: new Date(min(-20)) });
  const silent = await Trip.create({ ...base, tripNo: 'T-SILENT', plate: 'WB23C2222', deviceId: d2._id, deviceCode: d2.code, etaAt: new Date(min(60)), engine: { lastT: min(-20), lastRt: min(-20), lastLat: 23.59, lastLon: 87.2 } });
  // 3. Fine in every way, but an hour past its expected arrival.
  const d3 = await Device.create({ code: 'VG-9003', imei: '333333333333333', status: 'ON_TRIP', lastSeenAt: new Date(now) });
  const late = await Trip.create({ ...base, tripNo: 'T-LATE', plate: 'WB23C3333', deviceId: d3._id, deviceCode: d3.code, etaAt: new Date(min(-60)), engine: { lastT: now, lastRt: now, lastLat: 23.58, lastLon: 87.21 } });

  await runOnce(now);
  const stop = await Alert.findOne({ tripId: parked._id, type: 'STOP' }).lean();
  assert.ok(stop, 'stop alert from the clock');
  assert.equal(stop.severity, 'ALERT');
  assert.match(stop.title, /Unexplained stop - 12 min/);
  assert.equal(stop.call.status, 'MANUAL');
  assert.equal((await Trip.findById(parked._id).lean()).flagged, true);

  const lost = await Alert.findOne({ tripId: silent._id, type: 'SIGNAL_LOST' }).lean();
  assert.equal(lost.severity, 'WATCH');
  assert.equal((await Trip.findById(silent._id).lean()).flagged, false, 'a short silence is watched, not flagged');

  const overdue = await Alert.findOne({ tripId: late._id, type: 'OVERDUE' }).lean();
  assert.equal(overdue.severity, 'WATCH');
  assert.equal(await Alert.countDocuments({ tripId: late._id }), 1);

  // Half an hour later: the parked truck is still there, the silent one is still silent.
  await runOnce(min(30));
  assert.equal((await Alert.findById(stop._id).lean()).severity, 'CRITICAL', 'a stop that goes on gets stronger');
  const lost2 = await Alert.findOne({ tripId: silent._id, type: 'SIGNAL_LOST' }).lean();
  assert.equal(lost2.severity, 'ALERT');
  assert.equal((await Trip.findById(silent._id).lean()).flagged, true);
  assert.equal(await Alert.countDocuments({ tripId: silent._id, type: 'SIGNAL_LOST' }), 1, 'one alert, strengthened, not a pile of copies');

  // Nobody accepted the stop alert: it is escalated exactly once.
  const esc = await Alert.findById(stop._id).lean();
  assert.ok(esc.escalatedAt, 'escalated');
  await runOnce(min(31));
  assert.equal(+(await Alert.findById(stop._id).lean()).escalatedAt, +esc.escalatedAt);

  // The tracker wakes up 5 km away with one late point: the stop is closed at its real length.
  const { ingest } = await import('../server/engine/ingest.js');
  await Device.updateOne({ _id: d1._id }, { $set: { currentTripId: parked._id } });
  await ingest({ key: '111111111111111', protocol: 'test', kind: 'position', absoluteTime: true, time: min(40), now: min(40), lat: 23.57, lon: 87.2, speed: 42, valid: true });
  const { Stop } = await import('../server/models.js');
  const closed = await Stop.findOne({ tripId: parked._id }).lean();
  assert.equal(closed.open, false);
  assert.ok(closed.minutes > 35 && closed.minutes < 52, `stop length ${closed.minutes}`);
  assert.equal((await Trip.findById(parked._id).lean()).engine.anchor, null);
});
