// "npm run seed" against a scratch database: the logins for every kind of user, the sample world (depots, works,
// routes, zones, transporters, trucks, drivers), three months of trips with their tracker traces, stock, spare
// trackers and the AI's inspections go in; running it twice adds nothing; --remove takes the sample away and
// --remove-logins the logins too, but never the only owner login. Nothing in the sample can reach a real phone.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import { createMemDb } from '../scripts/memdb.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const run = (uri, ...args) => new Promise((resolve) => {
  const env = { ...process.env, MONGODB_URI: uri, OSRM_URL: 'off' };
  delete env.SEED_PASSWORD;
  const p = spawn(process.execPath, [path.join(root, 'scripts', 'seed.mjs'), ...args], { cwd: root, env });
  let out = '';
  p.stdout.on('data', (d) => { out += d; });
  p.stderr.on('data', (d) => { out += d; });
  p.on('close', (code) => resolve({ code, out }));
});

test('npm run seed: sample logins and data in, and out again', async () => {
  const mem = createMemDb();
  const port = await mem.listen(0);
  const uri = `mongodb://127.0.0.1:${port}/seedtest`;

  const first = await run(uri);
  assert.equal(first.code, 0, first.out);
  for (const u of ['admin@example.com', 'loading.supervisor@example.com', 'unloading.supervisor@example.com', 'manager@example.com', 'auditor@example.com', 'control@example.com']) assert.match(first.out, new RegExp(u.replace(/\./g, '\\.')));
  assert.match(first.out, /admin@123/);

  const conn = await mongoose.createConnection(uri).asPromise();
  const col = (n) => conn.db.collection(n);
  try {
    const admin = await col('users').findOne({ username: 'admin@example.com' });
    assert.equal(admin.role, 'OWNER');
    assert.equal(admin.mustChangePassword, false);
    assert.equal(await col('users').countDocuments({ username: /@example\.com$/ }), 11);
    assert.equal(await col('users').countDocuments({ username: /@example\.com$/, phone: { $exists: true, $ne: null } }), 0, 'sample logins carry no phone number');
    const depot = await col('sites').findOne({ name: 'Raniganj Coal Depot' });
    assert.ok(depot?.sample, 'the sample depot is there and marked');
    const loadSup = await col('users').findOne({ username: 'loading.supervisor@example.com' });
    assert.ok(loadSup.siteIds.map(String).includes(String(depot._id)), 'the loading supervisor belongs to the depot');
    const tl = await col('users').findOne({ username: 'transporter@example.com' });
    assert.equal((await col('transporters').findOne({ _id: tl.transporterId })).name, 'Bhowmick Roadlines');
    assert.equal(await col('routes').countDocuments({ sample: true }), 2);
    assert.equal(await col('zones').countDocuments({ sample: true }), 6);
    assert.equal(await col('vehicles').countDocuments({ sample: true }), 16);
    assert.ok(await col('drivers').countDocuments({ sample: true }) >= 17);

    const trips = await col('trips').countDocuments({ sample: true, status: 'COMPLETED' });
    assert.ok(trips > 500, `${trips} sample trips`);
    const one = await col('trips').findOne({ sample: true, status: 'COMPLETED' });
    assert.match(one.tripNo, /^VGL-\d{6}-\d{3}$/);
    assert.match(one.docs.challanNo, /^(RCD|ACY)\/\d\d-\d\d\/\d{5}$/);
    assert.match(one.docs.ewayNo, /^\d{12}$/);
    assert.match(one.sealNo, /^RF\d{7}$/);
    assert.ok(one.receive.byName && one.bridge.unloadOperator && one.createdByName, 'people on duty are named');
    assert.ok(await col('positions').countDocuments({ tripId: one._id }) > 20, 'each past trip has its tracker trace');
    assert.equal(await col('trips').countDocuments({ sample: true, review: null, status: 'COMPLETED' }), 0, 'the AI inspected every sample trip');
    assert.equal(await col('alerts').countDocuments({ sample: { $ne: true } }), 0, 'every alert of the sample is marked sample');
    assert.ok(await col('stockmoves').countDocuments({ kind: 'OPENING', sample: true }) >= 3);
    assert.equal(await col('devices').countDocuments({ code: /^VG-020/ }), 6);
    assert.equal((await col('settings').findOne({ key: 'main' })).values.sampleTrucks, true, 'the sample trucks are switched on');
    assert.equal((await col('settings').findOne({ key: 'main' })).values.companyName, 'Rarh Fuels & Minerals Pvt Ltd');

    // Twice: nothing new.
    const again = await run(uri);
    assert.equal(again.code, 0, again.out);
    assert.match(again.out, /already there/);
    assert.equal(await col('trips').countDocuments({ sample: true, status: 'COMPLETED' }), trips);

    // Away again: the data goes, the logins stay.
    const gone = await run(uri, '--remove');
    assert.equal(gone.code, 0, gone.out);
    for (const c of ['trips', 'sites', 'routes', 'zones', 'vehicles', 'drivers', 'devices', 'stockmoves', 'tips', 'handovers', 'blacklistlogs']) assert.equal(await col(c).countDocuments({ sample: true }), 0, `${c} left behind`);
    assert.deepEqual((await col('transporters').find({ sample: true }).toArray()).map((t) => t.name), ['Bhowmick Roadlines'], 'only the transporter the transporter login belongs to stays');
    assert.equal(await col('positions').countDocuments({}), 0);
    assert.equal(await col('sites').countDocuments({ name: /^Sample / }), 0);
    assert.equal(await col('users').countDocuments({ username: /@example\.com$/ }), 11);
    assert.equal((await col('settings').findOne({ key: 'main' })).values.companyName, '');
    // And the logins, except the only owner login.
    const all = await run(uri, '--remove', '--remove-logins');
    assert.equal(all.code, 0, all.out);
    assert.deepEqual((await col('users').find({ username: /@example\.com$/ }).toArray()).map((u) => u.username), ['admin@example.com']);
    assert.equal(await col('transporters').countDocuments({}), 0, 'the sample transporter of the transporter login went with it');
  } finally {
    await conn.close();
    await mem.close();
  }
});

test('sample numbers never get a message', async () => {
  const mem = createMemDb();
  const port = await mem.listen(0);
  const uri = `mongodb://127.0.0.1:${port}/samplenumbers`;
  const conn = await mongoose.connect(uri);
  try {
    const { Driver, User } = await import('../server/models.js');
    const { isSampleNumber } = await import('../server/notify.js');
    await Driver.create({ name: 'Made-up driver', phone: '9734418820', sample: true });
    await Driver.create({ name: 'Real driver', phone: '9830099887' });
    assert.equal(await isSampleNumber('+919734418820'), true);
    assert.equal(await isSampleNumber('9830099887'), false);
    // A real login with that number wins.
    await User.create({ name: 'Someone', username: 'someone', role: 'CONTROL', passHash: 'x', phone: '9734418820' });
    assert.equal(await isSampleNumber('9734418820'), false);
  } finally {
    await conn.disconnect();
    await mem.close();
  }
});
