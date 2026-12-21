// End-to-end check of the whole trip loop against a running server:
// a tracker connects over TCP (GT06), a truck is loaded and started, it makes an unexplained stop,
// rests at an allowed place, halts in a red zone, the tracker reports removal, it arrives, and the
// unloading side cannot complete the trip until the flagged truck has been inspected and weighed.
//
// By default it uses the in-memory stand-in database. To run it against your own MongoDB, set
// TEST_MONGODB_URI to a throw-away database name (it is emptied first).
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import { createMemDb } from '../scripts/memdb.mjs';
import * as gt06 from '../server/gateway/gt06.js';
import * as jt808 from '../server/gateway/jt808.js';
import * as topin from '../server/gateway/topin.js';
import { codeAt, stepOf } from '../server/totp.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3911;
const TPORT = 5911;
const BASE = `http://127.0.0.1:${PORT}`;
const A = { lat: 23.6236, lon: 87.1146 };
const B = { lat: 23.535, lon: 87.292 };
const REST = { lat: 23.593, lon: 87.19 };
const RED = { lat: 23.57, lon: 87.23 };
const P1 = { lat: 23.6114, lon: 87.1448 };
const min = (n) => Date.now() + n * 60000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function luhnImei(base14) {
  let sum = 0;
  for (let i = 0; i < 14; i++) { let d = +base14[i]; if (i % 2 === 1) { d *= 2; if (d > 9) d -= 9; } sum += d; }
  return base14 + ((10 - (sum % 10)) % 10);
}
const IMEI1 = luhnImei('86420505123456');
const IMEI2 = luhnImei('86420505123457');
const IMEI3 = luhnImei('86420505999001');
const IMEI4 = luhnImei('86420505123458');

function client() {
  let cookie = '';
  const call = async (method, url, body) => {
    const r = await fetch(BASE + url, { method, headers: { 'content-type': 'application/json', 'x-vigilode': '1', cookie }, body: body ? JSON.stringify(body) : undefined });
    const sc = r.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    let json = null;
    try { json = await r.json(); } catch { /* empty */ }
    return { status: r.status, body: json };
  };
  return { get: (u) => call('GET', u), post: (u, b) => call('POST', u, b || {}), put: (u, b) => call('PUT', u, b || {}), del: (u, b) => call('DELETE', u, b || {}), raw: (u) => fetch(BASE + u, { headers: { cookie } }) };
}
const ok = (r, what) => { assert.ok(r.status < 300, `${what}: HTTP ${r.status} ${JSON.stringify(r.body)}`); return r.body; };

let mem, server, db, sock;
const owner = client(), loader = client(), receiver = client(), control = client();
const ctx = {};

function tracker() {
  return new Promise((resolve, reject) => {
    const s = net.connect(TPORT, '127.0.0.1', () => resolve(s));
    s.on('error', reject);
    s.replies = [];
    s.on('data', (d) => s.replies.push(d));
  });
}
let serial = 10;
const sendPoint = async (s, p, t, speed) => { s.write(gt06.buildLocation({ time: t, lat: p.lat, lon: p.lon, speed, course: 90 }, serial++)); };
const settle = async (ms = 400) => sleep(ms);

// A stand-in for Google's Geolocation API: towers 404404 are unknown, anything else is found.
const google = { calls: [], server: null, url: '' };

before(async () => {
  google.server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      let j = {};
      try { j = JSON.parse(body); } catch { /* not JSON */ }
      google.calls.push({ url: req.url, body: j });
      res.setHeader('content-type', 'application/json');
      if ((j.cellTowers || []).some((c) => c.cellId === 404404)) {
        res.statusCode = 404;
        res.end(JSON.stringify({ error: { code: 404, message: 'Not Found', errors: [{ domain: 'geolocation', reason: 'notFound' }] } }));
        return;
      }
      res.end(JSON.stringify({ location: { lat: 23.6512, lng: 87.1402 }, accuracy: 1250.4 }));
    });
  });
  await new Promise((r) => google.server.listen(0, '127.0.0.1', r));
  google.url = `http://127.0.0.1:${google.server.address().port}/geolocation/v1/geolocate`;
  let uri = process.env.TEST_MONGODB_URI;
  if (!uri) {
    mem = createMemDb();
    uri = `mongodb://127.0.0.1:${await mem.listen(0)}/vigilode_e2e`;
  }
  db = await mongoose.createConnection(uri).asPromise();
  await db.dropDatabase();
  server = spawn(process.execPath, ['server.js'], {
    cwd: root,
    env: { ...process.env, NODE_ENV: 'test', MONGODB_URI: uri, API_ONLY: '1', PORT: String(PORT), TRACKER_PORT: String(TPORT), AUTH_SECRET: 'e2e-secret-e2e-secret-e2e-secret-123', CAPTCHA_DISABLED: '1', OWNER_PASSWORD: 'OwnerPass1234', INGEST_KEY: 'ingest-key-123456', HOOK_KEY: 'hook-key-1234567', GOOGLE_GEOLOCATION_KEY: 'test-geo-key', GOOGLE_GEOLOCATE_URL: google.url, GOOGLE_MAPS_BROWSER_KEY: 'test-browser-key', CELLFIX_GAP_MS: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  server.stdout.on('data', (d) => { log += d; });
  server.stderr.on('data', (d) => { log += d; });
  ctx.log = () => log;
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(`${BASE}/healthz`)).ok) return; } catch { /* not up yet */ }
    await sleep(150);
  }
  throw new Error(`server did not start:\n${log}`);
});

after(async () => {
  google.server?.close();
  sock?.destroy();
  server?.kill('SIGTERM');
  await db?.close();
  await mem?.close();
});

test('sign-in, masters, users and trackers', async () => {
  assert.equal((await owner.post('/api/auth/login', { username: 'owner', password: 'wrong-password' })).status, 401);
  ok(await owner.post('/api/auth/login', { username: 'owner', password: 'OwnerPass1234' }), 'owner login');
  assert.equal((await client().get('/api/admin/users')).status, 401, 'no session, no data');
  assert.equal((await fetch(`${BASE}/api/admin/materials`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status, 403, 'cross-site style post is blocked');

  // "Night" is moved to a one-minute window twelve hours from now, so night rules (and the extra photos a
  // high-risk night trip needs) never change the result with the time the tests happen to run.
  const away = new Date(Date.now() + 330 * 60000 + 12 * 3600000);
  const hm = (d) => `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
  ok(await owner.put('/api/admin/settings', { nightStopLimitMin: 60, nightFrom: hm(away), nightTo: hm(new Date(+away + 60000)) }), 'night kept out of the way so the tests pass at any hour');
  // Photos are optional out of the box; these tests check the compulsory-photo rules, so they are switched on here.
  ok(await owner.put('/api/admin/settings', { photosOptional: false }), 'compulsory photos for these tests');
  ctx.material = ok(await owner.post('/api/admin/materials', { name: 'Coal', tolerancePct: 0.5 }), 'material').item;
  ctx.transporter = ok(await owner.post('/api/admin/transporters', { name: 'Sample Roadlines', phone: '9830012345' }), 'transporter').item;
  ctx.siteA = ok(await owner.post('/api/admin/sites', { name: 'Siding A', kind: 'LOADING', ...A, radiusM: 300 }), 'site A').item;
  ctx.siteB = ok(await owner.post('/api/admin/sites', { name: 'Plant B', kind: 'UNLOADING', ...B, radiusM: 300 }), 'site B').item;
  ok(await owner.post('/api/admin/zones', { name: 'Highway dhaba', kind: 'REST', ...REST, radiusM: 300, maxMinutes: 30 }), 'rest zone');
  ok(await owner.post('/api/admin/zones', { name: 'Dark stretch', kind: 'RED', ...RED, radiusM: 300 }), 'red zone');
  assert.equal((await owner.post('/api/admin/vehicles', { plate: 'XX99ZZ' })).status, 400, 'bad plate refused');

  for (const [c, username, role, siteIds] of [[loader, 'loader1', 'LOADER', [ctx.siteA._id]], [receiver, 'receiver1', 'RECEIVER', [ctx.siteB._id]], [control, 'control1', 'CONTROL', []]]) {
    const made = ok(await owner.post('/api/admin/users', { name: username, username, role, siteIds }), `user ${username}`);
    ok(await c.post('/api/auth/login', { username, password: made.tempPassword }), `${username} login`);
    assert.equal((await c.get('/api/trips/base')).status, 403, 'must change the temporary password first');
    ok(await c.post('/api/auth/password', { current: made.tempPassword, next: `${username}-Pass-2026` }), `${username} password`);
  }
  assert.equal((await loader.get('/api/admin/users')).status, 403, 'loader cannot open admin lists');
  assert.equal((await loader.get('/api/live')).status, 403, 'loader cannot see the control room');

  assert.equal((await owner.post('/api/admin/devices', { imei: '864205051234560' })).status, 400, 'IMEI with a wrong digit refused');
  ctx.dev1 = ok(await owner.post('/api/admin/devices', { imei: IMEI1, simNumber: '8991000000000000001' }), 'tracker 1').item;
  ctx.dev2 = ok(await owner.post('/api/admin/devices', { imei: IMEI2 }), 'tracker 2').item;
  assert.equal(ctx.dev1.code, 'VG-0001');
  const labels = ok(await owner.get('/api/admin/devices/labels'), 'labels').items;
  ctx.qr1 = labels.find((l) => l.code === 'VG-0001').payload;
  ctx.qr2 = labels.find((l) => l.code === 'VG-0002').payload;
  assert.match(ctx.qr1, /^VGL1:VG-0001:[0-9a-f]{12}$/);
  assert.ok(labels[0].svg.includes('<svg'));
});

test('a GT06 tracker connects, is answered, and its position shows up', async () => {
  sock = await tracker();
  sock.write(gt06.buildLogin(IMEI1, 1));
  await settle();
  assert.equal(sock.replies[0]?.toString('hex').slice(0, 8), '78780501', 'login acknowledged');
  await sendPoint(sock, A, Date.now(), 0);
  sock.write(gt06.buildHeartbeat({ batteryLevel: 5 }, serial++));
  await settle();
  const list = ok(await owner.get('/api/admin/devices'), 'devices');
  const d = list.items.find((x) => x.code === 'VG-0001');
  assert.equal(d.protocol, 'gt06');
  assert.ok(Math.abs(d.lastPos.lat - A.lat) < 1e-4 && Math.abs(d.lastPos.lon - A.lon) < 1e-4);
  assert.equal(d.battery, 83);
  assert.equal(list.gateway.listening, true);

  // An unregistered tracker is heard and listed so it can be added with one tap.
  const s2 = await tracker();
  s2.write(gt06.buildLogin(IMEI3, 1));
  s2.write(gt06.buildLocation({ time: Date.now(), lat: 22.57, lon: 88.36, speed: 0 }, 2));
  await settle();
  s2.destroy();
  const again = ok(await owner.get('/api/admin/devices'), 'devices');
  assert.ok(again.unknown.some((u) => u.key === IMEI3), 'unknown tracker listed');
  const pk = ok(await owner.get(`/api/admin/packets?key=${IMEI3}`), 'packets');
  assert.ok(pk.saved.length >= 1 && /^7878/.test(pk.saved[pk.saved.length - 1].hex), 'raw packets kept for diagnosis');

  // Garbage on the tracker port is kept as raw hex and the line is dropped.
  const s3 = await tracker();
  s3.write(Buffer.from('aabbccddeeff00112233', 'hex'));
  await settle();
  const unk = ok(await owner.get('/api/admin/packets'), 'unknown packets');
  assert.ok(unk.saved.some((p) => p.hex.startsWith('aabbccdd')));
  s3.destroy();
});

test('JT808 and phone-app inputs are accepted too', async () => {
  const made = ok(await owner.post('/api/admin/devices', { imei: luhnImei('35847500012345'), altId: '13800138000' }), 'jt device').item;
  const s = await tracker();
  s.write(jt808.buildLocationFrame('13800138000', { time: Date.now(), lat: 22.6, lon: 88.4, speed: 12, tzOffsetMin: 480 }));
  await settle();
  assert.ok(s.replies.length >= 1 && s.replies[0][0] === 0x7e, 'JT808 general response sent');
  s.destroy();
  let d = ok(await owner.get('/api/admin/devices'), 'devices').items.find((x) => x.code === made.code);
  assert.equal(d.protocol, 'jt808');
  assert.equal(d.tzOffsetMin, 480, 'local-time clock detected and corrected');
  assert.ok(Math.abs(+new Date(d.lastPos.t) - Date.now()) < 5000);

  assert.equal((await fetch(`${BASE}/api/ingest/osmand?id=${made.imei}&lat=22.7&lon=88.5`)).status, 403, 'no key, no entry');
  const r = await fetch(`${BASE}/api/ingest/osmand?key=ingest-key-123456&id=${made.imei}&lat=22.7&lon=88.5&timestamp=${Math.floor(Date.now() / 1000)}&speed=0&batt=64`, { method: 'POST' });
  assert.equal(r.status, 200);
  d = ok(await owner.get('/api/admin/devices'), 'devices').items.find((x) => x.code === made.code);
  assert.equal(d.protocol, 'phone');
  assert.equal(d.battery, 64);
  assert.ok(Math.abs(d.lastPos.lat - 22.7) < 1e-6);
});

test('loading: plate, tracker QR, destination, weights, start - and no way to end it', async () => {
  const v = ok(await loader.get('/api/trips/vehicle?plate=wb%2023%20c%204567'), 'vehicle lookup');
  assert.equal(v.plate, 'WB23C4567');
  assert.equal(v.known, false);
  assert.equal((await loader.post('/api/trips/tracker', { qr: 'VGL1:VG-0001:000000000000' })).status, 422, 'forged QR refused');
  const t = ok(await loader.post('/api/trips/tracker', { qr: ctx.qr1 }), 'tracker lookup');
  assert.equal(t.status, 'FREE');
  assert.equal(t.reporting, true);

  const body = {
    plate: 'WB23C4567', plateMethod: 'SCAN', qr: ctx.qr1, fromSiteId: ctx.siteA._id, toSiteId: ctx.siteB._id, materialId: ctx.material._id,
    tareKg: 12000, grossKg: 40000, driverName: 'Ram Kumar', driverPhone: '9876543210', transporterId: ctx.transporter._id, sealNo: 'S-1001', tarpaulin: true,
  };
  const who = ok(await loader.get('/api/trips/driver?phone=9876543210'), 'driver lookup');
  assert.equal(who.known, false);
  assert.equal(who.consent, false);
  const noConsent = await loader.post('/api/trips', body);
  assert.equal(noConsent.status, 422, 'a new driver must give consent first');
  assert.equal(noConsent.body.code, 'CONSENT');
  Object.assign(body, { consentMethod: 'READ_OUT', driverLanguage: 'bn', challanNo: 'CH-5501', ewayNo: '1234 5678 9012' });
  assert.equal((await loader.post('/api/trips', { ...body, ewayNo: '12345' })).status, 400, 'an e-way bill number has 12 digits');
  assert.equal((await loader.post('/api/trips', { ...body, plateMethod: 'TYPED' })).status, 400, 'typed plate needs a photo');
  assert.equal((await loader.post('/api/trips', { ...body, grossKg: 9000 })).status, 400, 'gross below tare refused');
  assert.equal((await receiver.post('/api/trips', body)).status, 403, 'receiver cannot create trips');
  const trip = ok(await loader.post('/api/trips', body), 'create trip').trip;
  ctx.tripId = trip._id;
  assert.equal(trip.status, 'LOADING');
  assert.equal(trip.weights.netKg, 28000);
  assert.match(trip.tripNo, /^VGL-\d{6}-001$/);
  assert.equal(trip.docs.ewayNo, '123456789012');
  assert.equal(trip.risk, undefined, 'loading staff are not shown the risk reasons');
  assert.equal(ok(await loader.get('/api/trips/driver?phone=9876543210'), 'driver lookup').consent, true, 'consent is stored once');
  const seenByOwner = ok(await owner.get(`/api/trips/${ctx.tripId}`), 'owner view').trip;
  assert.ok(seenByOwner.risk.reasons.includes('First trip for this truck'), 'risk level worked out with its reasons');
  const pass = ok(await loader.get(`/api/trips/${ctx.tripId}/pass?lang=bn`), 'trip pass').pass;
  assert.match(pass.text, /ট্রিপ পাস/);
  assert.ok(pass.rest.some((r) => r.name === 'Highway dhaba'), 'the pass lists the approved rest place on the way');
  assert.equal((await loader.post('/api/trips', { ...body, plate: 'WB23C9999' })).status, 409, 'tracker cannot be linked twice');

  assert.equal((await loader.post(`/api/trips/${ctx.tripId}/start`, {})).status, 422, 'start needs the phone location');
  assert.equal((await loader.post(`/api/trips/${ctx.tripId}/start`, { loc: { lat: 22.5, lon: 88.3, acc: 10 } })).status, 422, 'start refused away from the loading place');
  const started = ok(await loader.post(`/api/trips/${ctx.tripId}/start`, { loc: { ...A, acc: 12 } }), 'start').trip;
  assert.equal(started.status, 'RUNNING');
  assert.equal(started.flags, undefined, 'loader does not see flags');
  assert.equal((await loader.post(`/api/trips/${ctx.tripId}/cancel`, { reason: 'trying to end it' })).status, 403, 'loader cannot end a running trip');
  assert.equal((await loader.post(`/api/trips/${ctx.tripId}/complete`, {})).status, 403, 'loader cannot complete');
  assert.equal((await loader.post(`/api/trips/${ctx.tripId}/start`, { loc: { ...A, acc: 12 } })).status, 409, 'cannot start twice');
});

test('on the road: unexplained stop is flagged, rest place is not, red zone and tracker removal are critical', async () => {
  // Pretend the truck left two hours ago, then upload its buffered track (as after a dead zone).
  await db.collection('trips').updateOne({ _id: new mongoose.Types.ObjectId(ctx.tripId) }, { $set: { startedAt: new Date(min(-120)), etaAt: new Date(min(120)) } });
  const live = async () => ok(await control.get('/api/live'), 'live');
  const mine = (l) => l.trips.find((x) => x._id === ctx.tripId);

  await sendPoint(sock, A, min(-110), 30);
  await sendPoint(sock, P1, min(-105), 0);
  for (let m = -104; m <= -97; m++) await sendPoint(sock, P1, min(m), 0);
  await settle(600);
  let l = await live();
  assert.equal(mine(l).flagged, false, '8 minutes standing is not yet an alert');
  for (let m = -96; m <= -90; m++) await sendPoint(sock, P1, min(m), 0);
  await settle(600);
  l = await live();
  const stopAlert = l.alerts.find((a) => a.tripId === ctx.tripId && a.type === 'STOP');
  assert.ok(stopAlert, 'stop alert raised');
  ctx.stopAlertId = stopAlert._id;
  assert.equal(stopAlert.severity, 'ALERT');
  assert.match(stopAlert.title, /Unexplained stop/);
  assert.equal(stopAlert.call.status, 'MANUAL', 'call task created for the control room');
  assert.equal(mine(l).flagged, true);
  assert.equal(mine(l).stop.verdict, 'UNEXPLAINED');

  // drives on, then rests 20 minutes inside the authorised rest place: no new alert
  await sendPoint(sock, { lat: P1.lat - 0.002, lon: P1.lon + 0.003 }, min(-89), 40);
  await sendPoint(sock, REST, min(-85), 0);
  for (let m = -84; m <= -65; m++) await sendPoint(sock, REST, min(m), 0);
  await sendPoint(sock, { lat: REST.lat - 0.003, lon: REST.lon + 0.004 }, min(-64), 40);
  await settle(700);
  l = await live();
  assert.equal(l.alerts.filter((a) => a.tripId === ctx.tripId && a.type === 'STOP').length, 1, 'rest place stop raised nothing');

  // halts three minutes inside the red zone
  await sendPoint(sock, RED, min(-60), 0);
  for (let m = -59; m <= -57; m++) await sendPoint(sock, RED, min(m), 0);
  await sendPoint(sock, { lat: RED.lat - 0.003, lon: RED.lon + 0.004 }, min(-56), 40);
  await settle(700);
  l = await live();
  const red = l.alerts.find((a) => a.tripId === ctx.tripId && a.type === 'STOP' && /red zone/.test(a.title));
  assert.ok(red, 'red zone stop raised');
  assert.equal(red.severity, 'CRITICAL');
  assert.equal(mine(l).flagLevel, 'CRITICAL');

  // tracker reports removal, then the truck reaches the destination
  sock.write(gt06.buildAlarm({ time: min(-54), lat: RED.lat - 0.01, lon: RED.lon + 0.02, alarmCode: 0x18 }, serial++));
  await sendPoint(sock, { lat: B.lat + 0.01, lon: B.lon - 0.02 }, min(-52), 40);
  await sendPoint(sock, B, min(-50), 0);
  await sendPoint(sock, B, Date.now(), 0);
  await settle(800);
  l = await live();
  assert.ok(l.alerts.some((a) => a.tripId === ctx.tripId && a.type === 'TRACKER_REMOVED' && a.severity === 'CRITICAL'), 'removal alarm raised');
  assert.equal(mine(l).status, 'ARRIVED');

  const detail = ok(await control.get(`/api/trips/${ctx.tripId}`), 'trip detail');
  const verdicts = detail.stops.map((s) => s.verdict);
  assert.ok(verdicts.includes('UNEXPLAINED') && verdicts.includes('REST') && verdicts.includes('RED'), `stop verdicts: ${verdicts}`);
  const firstStop = detail.stops.find((s) => s.verdict === 'UNEXPLAINED');
  assert.ok(firstStop.minutes > 14 && firstStop.minutes < 17, `stop length ${firstStop.minutes}`);
  assert.equal(firstStop.open, false);
  assert.ok(detail.track.length > 20, 'track stored');
  assert.equal(detail.trip.engine, undefined, 'internal state is not sent to screens');

  // control room works the alert
  ok(await control.post(`/api/alerts/${stopAlert._id}/accept`), 'accept');
  const logged = ok(await control.post(`/api/alerts/${stopAlert._id}/call-log`, { note: 'Driver says tyre puncture', answered: true }), 'call log').item;
  assert.equal(logged.call.reason, 'BREAKDOWN', 'his reason is sorted');
  assert.ok((await live()).alerts.some((a) => a.tripId === ctx.tripId && a.type === 'BREAKDOWN'), 'a reported breakdown asks for a patrol or mechanic');
  assert.equal((await control.post(`/api/alerts/${stopAlert._id}/close`, { outcome: 'SUSPICIOUS' })).status, 400, 'closing needs a note');
  ok(await control.post(`/api/alerts/${stopAlert._id}/close`, { outcome: 'SUSPICIOUS', note: 'No puncture shop nearby, inspect at plant' }), 'close');
  assert.equal(mine(await live()).flagged, true, 'closing an alert does not lift the flag');
});

test('unloading: both scans, then Complete stays locked until inspection remarks and weights are in', async () => {
  assert.equal((await loader.post('/api/trips/find', { plate: 'WB23C4567' })).status, 403);
  const found = ok(await receiver.post('/api/trips/find', { plate: 'WB23C4567' }), 'find').trip;
  assert.equal(found._id, ctx.tripId);
  assert.equal(found.flagged, true, 'receiver is told the truck is flagged');
  assert.ok(found.flags.length >= 2);
  assert.equal(found.lastPos, undefined, 'receiver does not get the live position');

  let r = await receiver.post(`/api/trips/${ctx.tripId}/complete`);
  assert.equal(r.status, 409, 'cannot complete before scanning');
  r = await receiver.post(`/api/trips/${ctx.tripId}/receive`, { plate: 'WB23C4567', plateMethod: 'SCAN', qr: ctx.qr1, loc: { lat: 22.5, lon: 88.3, acc: 10 } });
  assert.equal(r.status, 422, 'receive refused away from the destination');
  r = await receiver.post(`/api/trips/${ctx.tripId}/receive`, { plate: 'WB23C4567', plateMethod: 'SCAN', qr: ctx.qr2, loc: { ...B, acc: 10 } });
  assert.equal(r.status, 422, 'wrong tracker refused');
  assert.equal(r.body.code, 'MISMATCH');
  const rec = ok(await receiver.post(`/api/trips/${ctx.tripId}/receive`, { plate: 'WB23C4567', plateMethod: 'SCAN', qr: ctx.qr1, loc: { ...B, acc: 10 } }), 'receive').trip;
  assert.equal(rec.status, 'RECEIVED');
  assert.equal(rec.receive.trackerWithTruck, true);
  assert.equal(rec.inspection.required, true);
  assert.ok(rec.blockers.length >= 2, 'both inspection and weights are outstanding');

  r = await receiver.post(`/api/trips/${ctx.tripId}/complete`);
  assert.equal(r.status, 409);
  assert.match(r.body.error, /FLAGGED/);

  const un = ok(await receiver.post(`/api/trips/${ctx.tripId}/unload`, { grossKg: 39400, tareKg: 12000, slipNo: 'WB-77' }), 'unload').trip;
  assert.equal(un.unload.netKg, 27400);
  assert.equal(un.unload.shortKg, 600);
  assert.equal(un.unload.withinTolerance, false);
  r = await receiver.post(`/api/trips/${ctx.tripId}/complete`);
  assert.equal(r.status, 409, 'weights alone are not enough for a flagged truck');

  assert.equal((await receiver.post(`/api/trips/${ctx.tripId}/inspection`, { remarks: 'ok', verdict: 'CLEAR' })).status, 400, 'remarks too short');
  assert.equal((await receiver.post(`/api/trips/${ctx.tripId}/inspection`, { remarks: 'Tarpaulin rope was re-tied, load level low at rear', verdict: 'SUSPECT' })).status, 400, 'photo needed');
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(400, 7)]).toString('base64');
  const photo = ok(await receiver.post('/api/photos', { kind: 'INSPECTION', data: jpeg, loc: { ...B, acc: 9 } }), 'photo');
  assert.equal((await receiver.post('/api/photos', { kind: 'INSPECTION', data: Buffer.alloc(400, 1).toString('base64') })).status, 400, 'non-image refused');
  // the seal fitted at loading was S-1001; a different one arrives
  const sealed = ok(await receiver.post(`/api/trips/${ctx.tripId}/seal`, { sealSeen: 's-9999' }), 'seal check').trip;
  assert.equal(sealed.seal.ok, false);
  assert.ok(sealed.flags.some((f) => f.type === 'SEAL_MISMATCH' && f.severity === 'CRITICAL'), 'seal swap flagged');
  // The mark painted on the load and the driver's trip code: the receiver is told neither, and must get both right.
  assert.equal(found.mark, undefined, 'the receiver is not told the mark');
  assert.equal(found.driverCode, undefined, 'the receiver is not told the code');
  const secret = ok(await owner.get(`/api/trips/${ctx.tripId}`), 'owner view').trip;
  assert.ok(secret.mark?.num && /^\d{4}$/.test(secret.driverCode), 'the load has a mark and the driver a code');
  const pass = ok(await loader.get(`/api/trips/${ctx.tripId}/pass?lang=en`), 'pass').pass;
  assert.equal(pass.code, secret.driverCode, 'the code is printed on the pass');
  assert.equal((await receiver.get(`/api/trips/${ctx.tripId}/pass`)).status, 403, 'the receiver cannot open the pass');
  const opts = ok(await receiver.get(`/api/trips/${ctx.tripId}/marks`), 'marks').options;
  assert.equal(opts.length, 4);
  assert.deepEqual(ok(await receiver.get(`/api/trips/${ctx.tripId}/marks`), 'marks again').options, opts, 'same four marks every time');
  const right = opts.findIndex((m) => m.shapes === secret.mark.shapes && m.num === secret.mark.num && m.color === secret.mark.color);
  assert.ok(right >= 0, 'the real mark is one of the four');
  assert.ok(ok(await receiver.get(`/api/trips/${ctx.tripId}`), 'receiver view').trip.blockers.some((b) => /mark painted/.test(b)), 'completing waits for the mark and the code');
  const wrongCode = String((Number(secret.driverCode) + 1) % 10000).padStart(4, '0');
  r = await receiver.post(`/api/trips/${ctx.tripId}/identity`, { pick: right, intact: true, code: wrongCode });
  assert.equal(r.status, 400);
  assert.equal(r.body.triesLeft, 2);
  const idc = ok(await receiver.post(`/api/trips/${ctx.tripId}/identity`, { pick: right, intact: true, code: secret.driverCode }), 'identity').trip;
  assert.equal(idc.idCheck.codeOk, true);
  assert.equal(idc.idCheck.markOk, true);
  assert.equal((await receiver.post(`/api/trips/${ctx.tripId}/identity`, { pick: right, intact: true, code: secret.driverCode })).status, 409, 'checked once only');
  const ins = ok(await receiver.post(`/api/trips/${ctx.tripId}/inspection`, { remarks: 'Tarpaulin rope was re-tied, load level low at rear', verdict: 'SUSPECT', sealOk: false, tarpaulinOk: false, trackerOk: true, loadLevelOk: false, photoIds: [photo.id] }), 'inspection').trip;
  ctx.photoId = photo.id;
  assert.equal(ins.blockers.length, 1, 'a critical flag still needs a second person');
  assert.match(ins.blockers[0], /second person/);
  assert.equal((await receiver.post(`/api/trips/${ctx.tripId}/complete`)).status, 409, 'cannot complete before the second approval');
  assert.equal((await receiver.post(`/api/trips/${ctx.tripId}/approve`, { remarks: 'I approve my own work here' })).status, 403, 'the receiver cannot approve his own truck');
  assert.equal(ok(await owner.get('/api/approvals'), 'approvals').trips.length, 1, 'it shows in the approvals inbox');
  const sheet = ok(await receiver.get(`/api/trips/${ctx.tripId}/stops`), 'stop sheet for the receiver').items;
  assert.ok(sheet.some((x) => x.verdict === 'UNEXPLAINED') && sheet.every((x) => x.lat === undefined), 'the receiver sees the stops, not the map');
  const appr = ok(await owner.post(`/api/trips/${ctx.tripId}/approve`, { remarks: 'Checked the load with the receiver, shortage noted' }), 'second approval').trip;
  assert.deepEqual(appr.blockers, []);
  assert.equal((await receiver.post(`/api/trips/${ctx.tripId}/complete`, { tracker: { state: 'DAMAGED' } })).status, 400, 'a damaged tracker needs a note');
  const done = ok(await receiver.post(`/api/trips/${ctx.tripId}/complete`, { tracker: { state: 'OK', note: 'magnet fine' } }), 'complete').trip;
  assert.equal(done.checkin.state, 'OK');
  assert.equal(done.status, 'COMPLETED');

  const devs = ok(await owner.get('/api/admin/devices'), 'devices').items;
  const back = devs.find((d) => d.code === 'VG-0001');
  assert.equal(back.status, 'RETURNING');
  assert.deepEqual(back.custody.map((c) => c.action), ['REGISTERED', 'FITTED', 'TAKEN_OFF'], 'custody log kept');
  const veh = ok(await owner.get('/api/admin/vehicles'), 'vehicles').items.find((x) => x.plate === 'WB23C4567');
  assert.equal(veh.stats.trips, 1);
  assert.equal(veh.stats.flagged, 1);
  assert.equal(veh.stats.shortKg, 600);
  const img = await fetch(`${BASE}/api/photos/${photo.id}`);
  assert.equal(img.status, 401, 'photos need a login');
});

test('practice mode: clean trip stays clean, a jam is only watched, an open-road stop is flagged', async () => {
  const wait = async (tripId, pred, label) => {
    for (let i = 0; i < 160; i++) {
      const d = ok(await control.get(`/api/trips/${tripId}`), 'detail');
      if (pred(d)) return d;
      await sleep(250);
    }
    throw new Error(`timed out waiting for: ${label}\n${ctx.log().slice(-1500)}`);
  };
  const clean = ok(await owner.post('/api/admin/sim/demo', { scenario: 'normal', factor: 600 }), 'demo normal');
  let d = await wait(clean.tripId, (x) => x.trip.status === 'ARRIVED', 'clean trip arrives');
  assert.equal(d.trip.flagged, false);
  assert.equal(d.alerts.filter((a) => a.severity !== 'INFO').length, 0);
  ok(await owner.post(`/api/trips/${clean.tripId}/cancel`, { reason: 'practice run finished' }), 'cancel practice');

  const jam = ok(await owner.post('/api/admin/sim/demo', { scenario: 'jam', factor: 600 }), 'demo jam');
  d = await wait(jam.tripId, (x) => x.alerts.some((a) => a.type === 'STOP'), 'jam stop seen');
  const ja = d.alerts.find((a) => a.type === 'STOP');
  assert.equal(ja.severity, 'WATCH');
  assert.match(ja.title, /traffic jam for about 1.2 km/);
  assert.equal(d.trip.flagged, false, 'a jam does not flag the truck');
  ok(await owner.post(`/api/trips/${jam.tripId}/cancel`, { reason: 'practice run finished' }), 'cancel practice');

  const stop = ok(await owner.post('/api/admin/sim/demo', { scenario: 'stop', factor: 600 }), 'demo stop');
  d = await wait(stop.tripId, (x) => x.trip.flagged, 'stop flagged');
  assert.ok(d.alerts.some((a) => a.type === 'STOP' && /Unexplained stop/.test(a.title)));
  const real = ok(await control.get('/api/live'), 'live');
  assert.ok(!real.trips.some((t) => t.sim), 'practice trips stay out of the real control room view');
  ok(await owner.post(`/api/trips/${stop.tripId}/cancel`, { reason: 'practice run finished' }), 'cancel practice');
});

test('panels: manager, supervisor, transporter and patrol each get their own view', async () => {
  ok(await owner.put(`/api/admin/materials/${ctx.material._id}`, { name: 'Coal', tolerancePct: 0.5, ratePerTonne: 8000 }), 'material rate');
  const people = {};
  for (const [username, role, extra] of [['manager1', 'MANAGER', {}], ['super1', 'SUPERVISOR', { siteIds: [ctx.siteB._id] }], ['trans1', 'TRANSPORTER', { transporterId: ctx.transporter._id }], ['patrol1', 'PATROL', {}]]) {
    const made = ok(await owner.post('/api/admin/users', { name: username, username, role, ...extra }), `user ${username}`);
    const c = client();
    ok(await c.post('/api/auth/login', { username, password: made.tempPassword }), `${username} login`);
    ok(await c.post('/api/auth/password', { current: made.tempPassword, next: `${username}-Pass-2026` }), `${username} password`);
    people[username] = { c, id: made.item._id };
  }
  ctx.people = people;
  assert.equal((await owner.post('/api/admin/users', { name: 'x', username: 'trans2', role: 'TRANSPORTER' })).status, 400, 'transporter login needs its transporter');

  // manager: numbers for the period, exports, and blacklisting, but not the rules
  const m = people.manager1.c;
  const dash = ok(await m.get('/api/dash?days=30'), 'manager dash');
  assert.equal(dash.period.trips, 1);
  assert.equal(dash.period.flaggedTrips, 1);
  assert.equal(dash.period.shortKg, 600);
  assert.equal(dash.period.shortValue, 4800);
  assert.equal(dash.transporters[0].name, 'Sample Roadlines');
  assert.ok(dash.alerts.critical >= 2 && dash.alerts.byType.length >= 3);
  assert.equal(dash.trackers.total, 3);
  assert.equal(dash.series.length, 30);
  const csv = await fetch(`${BASE}/api/reports/trips.csv?days=30`);
  assert.equal(csv.status, 401, 'export needs a login');
  const veh = ok(await m.get('/api/admin/vehicles'), 'vehicles').items[0];
  ok(await m.put(`/api/admin/vehicles/${veh._id}`, { plate: veh.plate, blacklisted: true, blacklistReason: 'Shortage and seal swap on VGL trip' }), 'manager blacklists a truck');
  assert.equal((await m.put('/api/admin/settings', { stopLimitMin: 30 })).status, 403, 'manager cannot change the rules');
  assert.equal((await m.post('/api/admin/users', { name: 'y', username: 'yy1', role: 'LOADER' })).status, 403, 'manager cannot add people');
  const found = ok(await m.get('/api/search?q=4567'), 'search');
  assert.equal(found.trips.length, 1);
  assert.equal(found.vehicles[0].risk, 'MEDIUM');
  assert.equal(ok(await loader.get('/api/trips/vehicle?plate=WB23C4567'), 'lookup').blacklisted, true, 'loading staff are told at once');

  // supervisor of the unloading site: that site only
  const s = people.super1.c;
  const sd = ok(await s.get('/api/dash?days=30'), 'supervisor dash');
  assert.equal(sd.period.trips, 1);
  assert.equal(ok(await s.get('/api/trips?scope=done&practice=0'), 'supervisor trips').items.length, 1);
  assert.equal((await s.get('/api/admin/users')).status, 403);
  assert.equal((await s.get('/api/live')).status, 403);

  // transporter: own trucks and what will be recovered, nothing else
  const t = people.trans1.c;
  const portal = ok(await t.get('/api/portal'), 'portal');
  assert.equal(portal.done.length, 1);
  assert.equal(portal.totals.shortKg, 600);
  assert.equal(portal.totals.recovery, 3680, 'only the part beyond tolerance is charged: 460 kg at 8000 a tonne');
  assert.equal(portal.done[0].flags, undefined, 'the reasons for a flag are not shown to the transporter');
  for (const path of ['/api/trips', '/api/live', '/api/dash', `/api/trips/${ctx.tripId}`]) assert.equal((await t.get(path)).status, 403, `transporter blocked from ${path}`);

  // patrol: sent by the control room, reports from the spot
  const p = people.patrol1.c;
  assert.equal(ok(await p.get('/api/patrol/tasks'), 'tasks').items.length, 0);
  assert.equal(ok(await control.get('/api/patrol/users'), 'patrol list').items.length, 1);
  ok(await control.post(`/api/alerts/${ctx.stopAlertId}/patrol`, { userId: people.patrol1.id }), 'send patrol');
  const tasks = ok(await p.get('/api/patrol/tasks'), 'tasks').items;
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].plate, 'WB23C4567');
  assert.equal(tasks[0].driverPhone, '9876543210');
  assert.equal((await p.post(`/api/patrol/${ctx.stopAlertId}/report`, { found: 'SUSPICIOUS', remarks: 'Two men with sacks beside the tail-gate' })).status, 400, 'photo needed');
  const rep = ok(await p.post(`/api/patrol/${ctx.stopAlertId}/report`, { found: 'SUSPICIOUS', remarks: 'Two men with sacks beside the tail-gate', photoIds: [ctx.photoId], loc: { ...P1, acc: 10 } }), 'patrol report').item;
  assert.equal(rep.patrol.status, 'DONE');
  const after = ok(await control.get(`/api/trips/${ctx.tripId}`), 'trip after patrol');
  assert.ok(after.alerts.some((a) => a.type === 'PATROL_REPORT' && a.severity === 'CRITICAL'));
  assert.equal((await p.get('/api/live')).status, 403);
});

test('corrections, recovery, dispute, case file, ledger and the pattern reports', async () => {
  const m = ctx.people.manager1.c;
  const t = ctx.people.trans1.c;
  // a correction changes nothing until a second person approves it
  assert.equal((await loader.post(`/api/trips/${ctx.tripId}/correction`, { reason: 'unloading weight typed wrong', changes: { unloadGrossKg: 39500 } })).status, 403, 'loading staff cannot touch unloading figures');
  const asked = ok(await receiver.post(`/api/trips/${ctx.tripId}/correction`, { reason: 'Slip shows 39,500 not 39,400', changes: { unloadGrossKg: 39500 } }), 'ask correction').item;
  assert.equal(asked.status, 'PENDING');
  assert.equal(asked.changes.unloadGrossKg.from, 39400);
  assert.equal(ok(await m.get(`/api/trips/${ctx.tripId}`), 'trip').trip.unload.grossKg, 39400, 'nothing changes while it waits');
  assert.equal((await receiver.post(`/api/corrections/${asked._id}/decide`, { ok: true })).status, 403, 'the person who asked cannot approve');
  ok(await m.post(`/api/corrections/${asked._id}/decide`, { ok: true, note: 'slip photo checked' }), 'approve correction');
  let trip = ok(await m.get(`/api/trips/${ctx.tripId}`), 'trip').trip;
  assert.equal(trip.unload.shortKg, 500, 'shortage worked out again from the corrected weight');
  assert.ok(trip.checks.some((c) => /Corrected after entry/.test(c.text)));
  const extras = ok(await m.get(`/api/trips/${ctx.tripId}/extras`), 'extras');
  assert.equal(extras.corrections[0].status, 'APPROVED');
  assert.equal(extras.hold, true, 'a shortage beyond the limit puts the trip on payment hold');

  // recovery note, the transporter contests it, the manager decides
  assert.equal(trip.recovery.status, 'DRAFT');
  const rec = ok(await m.post(`/api/trips/${ctx.tripId}/recovery`, { status: 'RAISED', amount: 2880 }), 'raise recovery').recovery;
  assert.match(rec.noteNo, /^DN-\d{4}-001$/);
  const ledger = ok(await m.get('/api/ledger?days=30'), 'ledger');
  assert.equal(ledger.holds.length, 1);
  assert.equal(ledger.transporters[0].name, 'Sample Roadlines');
  assert.equal(ledger.transporters[0].shortKg, 500);
  assert.equal((await t.post('/api/portal/dispute', { tripNo: trip.tripNo, text: 'too short' })).status, 400);
  ok(await t.post('/api/portal/dispute', { tripNo: trip.tripNo, text: 'Our weighbridge slip at loading shows a lower gross weight.' }), 'dispute');
  const shown = ok(await t.get(`/api/portal/trip/${trip.tripNo}`), 'evidence for the transporter').trip;
  assert.equal(shown.unload.shortKg, 500);
  assert.equal(shown.flags, undefined, 'the transporter sees weights and the inspection, not the alert reasons');
  assert.equal(ok(await m.get('/api/approvals'), 'approvals').disputes.length, 1);
  ok(await m.post(`/api/trips/${ctx.tripId}/dispute`, { accept: true, reply: 'Loading slip checked, weighbridge error accepted.' }), 'decide dispute');
  trip = ok(await m.get(`/api/trips/${ctx.tripId}`), 'trip').trip;
  assert.equal(trip.recovery.status, 'WAIVED');
  assert.equal(ok(await m.get('/api/ledger?days=30'), 'ledger').holds.length, 1, 'still held: the inspection called it suspicious');
  ok(await m.post(`/api/trips/${ctx.tripId}/hold`, { reason: 'Reviewed with the owner, release payment' }), 'release hold');
  assert.equal(ok(await m.get('/api/ledger?days=30'), 'ledger').holds.length, 0);

  // case file
  const c = ok(await control.post('/api/cases', { tripId: ctx.tripId, title: 'Seal swapped and load short' }), 'open case').item;
  assert.match(c.caseNo, /^CASE-\d{4}-001$/);
  assert.equal((await control.post('/api/cases', { tripId: ctx.tripId, title: 'again again' })).status, 409, 'one case per trip');
  ok(await control.post(`/api/cases/${c._id}/note`, { text: 'Driver phone switched off since unloading' }), 'case note');
  assert.equal((await control.post(`/api/cases/${c._id}/close`, { outcome: 'THEFT_LIKELY', note: 'Recovered from the transporter' })).status, 403, 'only a manager or admin closes a case');
  const closed = ok(await m.post(`/api/cases/${c._id}/close`, { outcome: 'THEFT_LIKELY', note: 'Recovered from the transporter', lossKg: 500, firNo: 'GD-221' }), 'close case').item;
  assert.equal(closed.status, 'CLOSED');
  const file = ok(await control.get(`/api/cases/${c._id}`), 'case file');
  assert.ok(file.alerts.length >= 4 && file.stops.length >= 3 && file.case.notes.length === 2);

  // pattern reports
  const sc = ok(await m.get('/api/scorecards?days=30'), 'scorecards');
  assert.equal(sc.drivers[0].phone, '9876543210');
  assert.ok(sc.drivers[0].score < 80 && sc.drivers[0].stops >= 2, 'a flagged, short trip gives the driver a low score');
  assert.equal(sc.trackers.find((x) => x.code === 'VG-0001').faults, 1);
  const ins = ok(await m.get('/api/insights?days=30'), 'insights');
  assert.ok(ins.heat.length >= 2 && ins.funnel.raised >= 4 && ins.funnel.accepted >= 1);
  assert.equal(ins.months.length, 1);
  assert.equal(ins.operators[0].name, 'control1');
  const ask = ok(await m.get(`/api/ask?q=${encodeURIComponent('stops over 10 minutes outside rest places last 7 days')}`), 'ask');
  assert.match(ask.understood, /Stops outside approved places of 10 minutes or more in the last 7 days/);
  assert.equal(ask.rows.length, 1);
  assert.equal(ok(await m.get(`/api/ask?q=${encodeURIComponent('flagged trips this month')}`), 'ask').count, 1);
  const dg = ok(await m.get('/api/digest'), 'digest');
  assert.match(dg.text, /Trips started: 1/);
  const day = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
  const match = ok(await m.post('/api/match', { day, rows: [{ plate: 'WB 23 C 4567', netKg: 27000 }, { plate: 'WB11AA1111', netKg: 20000 }] }), 'three-way match');
  assert.equal(match.matched, 1);
  assert.equal(match.registerOnly[0].plate, 'WB11AA1111', 'a truck weighed with no trip is the first thing to chase');
  assert.equal(match.weightDiff[0].diffKg, 1000);
});

test('two trackers on one truck, checkpoint scan, police link, handover, tips and place import', async () => {
  const m = ctx.people.manager1.c;
  const p = ctx.people.patrol1.c;
  const labels = ok(await owner.get('/api/admin/devices/labels'), 'labels').items;
  const qr3 = labels.find((l) => l.code === 'VG-0003').payload;
  // both trackers report from the loading place
  const s2 = await tracker();
  s2.write(gt06.buildLogin(IMEI2, 1));
  s2.write(gt06.buildLocation({ time: Date.now(), lat: A.lat, lon: A.lon, speed: 0 }, 2));
  const hid = await tracker();
  hid.write(jt808.buildLocationFrame('13800138000', { time: Date.now(), lat: A.lat, lon: A.lon, speed: 0, tzOffsetMin: 480 }));
  await settle(600);
  const body = { plate: 'WB23C7788', plateMethod: 'SCAN', qr: ctx.qr2, qr2: qr3, fromSiteId: ctx.siteA._id, toSiteId: ctx.siteB._id, materialId: ctx.material._id, tareKg: 12000, grossKg: 41000, driverName: 'Shyam Das', driverPhone: '9876500001', consentMethod: 'SIGNED' };
  assert.equal((await loader.post('/api/trips', { ...body, qr2: ctx.qr2 })).status, 400, 'the hidden tracker must be a different one');
  const trip = ok(await loader.post('/api/trips', body), 'trip with two trackers').trip;
  assert.equal(trip.deviceCode2, 'VG-0003');
  assert.equal((await loader.post(`/api/trips/${trip._id}/start`, { loc: { lat: A.lat + 0.02, lon: A.lon, acc: 10 } })).status, 422, 'start refused when the phone is not beside the tracker');
  ok(await loader.post(`/api/trips/${trip._id}/start`, { loc: { ...A, acc: 10 } }), 'start');

  // police link: works without signing in, shows one truck, and can be switched off
  const share = ok(await control.post(`/api/trips/${trip._id}/share`, { hours: 2, note: 'Raniganj police station' }), 'share').item;
  const pub = await fetch(`${BASE}/api/public/watch/${share.token}`);
  assert.equal(pub.status, 200);
  const seen = await pub.json();
  assert.equal(seen.plate, 'WB23C7788');
  assert.equal(seen.driverPhone, undefined);
  assert.equal((await fetch(`${BASE}/api/public/watch/${'x'.repeat(24)}`)).status, 404);

  // on the road together, then the main tracker is carried away while the hidden one stays with the truck
  const X = { lat: 23.6, lon: 87.16 };
  const now = Date.now();
  s2.write(gt06.buildLocation({ time: now + 1000, lat: X.lat, lon: X.lon, speed: 35 }, 3));
  hid.write(jt808.buildLocationFrame('13800138000', { time: now + 1000, lat: X.lat, lon: X.lon, speed: 35, tzOffsetMin: 480 }));
  await settle(600);
  let d = ok(await control.get(`/api/trips/${trip._id}`), 'detail');
  assert.ok(!d.alerts.some((a) => a.type === 'TRACKERS_APART'), 'riding together raises nothing');
  s2.write(gt06.buildLocation({ time: now + 60000, lat: X.lat - 0.007, lon: X.lon + 0.007, speed: 60 }, 4));
  await settle(400);
  hid.write(jt808.buildLocationFrame('13800138000', { time: now + 61000, lat: X.lat, lon: X.lon, speed: 0, tzOffsetMin: 480 }));
  await settle(700);
  d = ok(await control.get(`/api/trips/${trip._id}`), 'detail');
  const apart = d.alerts.find((a) => a.type === 'TRACKERS_APART');
  assert.ok(apart && apart.severity === 'CRITICAL', 'the two trackers moving apart is critical');
  s2.write(gt06.buildLocation({ time: now + 120000, lat: X.lat - 0.014, lon: X.lon + 0.014, speed: 60 }, 5));
  await settle(500);
  // a position no truck could reach is flagged and not believed
  s2.write(gt06.buildLocation({ time: now + 125000, lat: X.lat + 0.5, lon: X.lon + 0.5, speed: 60 }, 6));
  await settle(500);
  d = ok(await control.get(`/api/trips/${trip._id}`), 'detail');
  assert.ok(d.alerts.some((a) => a.type === 'GPS_JUMP'), 'impossible jump flagged');
  assert.ok(Math.abs(d.trip.lastPos.lat - (X.lat - 0.014)) < 1e-4, 'and the truck stays where it really was on the map');

  // checkpoint: a person on the road scans the plate; the truck is where the hidden tracker says, not the main one
  assert.equal((await p.post('/api/checkpoint', { plate: 'WB23C7788' })).status, 422, 'a checkpoint scan needs the phone location');
  const none = await p.post('/api/checkpoint', { plate: 'WB11AA1111', loc: { ...X, acc: 10 } });
  assert.equal(none.status, 404);
  assert.equal(none.body.code, 'NO_TRIP');
  const cp = ok(await p.post('/api/checkpoint', { plate: 'WB23C7788', loc: { ...X, acc: 10 }, place: 'Bridge checkpoint', tarpaulinOk: false, grossKg: 40200 }), 'checkpoint scan');
  assert.equal(cp.midway.shortKg, 800);
  assert.ok(cp.warnings.length >= 3, `warnings: ${cp.warnings}`);
  d = ok(await control.get(`/api/trips/${trip._id}`), 'detail');
  for (const type of ['TRACKER_NOT_WITH_TRUCK', 'COVER_OPEN', 'MIDWAY_SHORT']) assert.ok(d.alerts.some((a) => a.type === type), `${type} raised from the checkpoint`);
  assert.equal(d.trip.sightings.length, 1);

  // nearest patrol first, shift handover
  ok(await p.post('/api/patrol/ping', { loc: { ...X, acc: 12 } }), 'patrol ping');
  const near = ok(await control.get(`/api/patrol/users?alertId=${apart._id}`), 'patrols').items;
  assert.ok(near[0].distM != null && near[0].distM < 6000, 'distance from the patrol to the truck is shown');
  assert.equal(ok(await control.get('/api/live'), 'live').patrols.length, 1);
  ok(await control.post('/api/handover', { text: 'WB23C7788 trackers apart, patrol sent. Watch it to the plant.' }), 'handover');
  const ho = ok(await m.get('/api/handover'), 'handover list');
  assert.equal(ho.items[0].byName, 'control1');
  assert.ok(ho.items[0].watch.includes('WB23C7788'));

  ok(await control.post(`/api/shares/${share._id}/stop`), 'stop sharing');
  assert.equal((await fetch(`${BASE}/api/public/watch/${share.token}`)).status, 404, 'a stopped link shows nothing');
  ok(await owner.post(`/api/trips/${trip._id}/cancel`, { reason: 'test trip finished' }), 'cancel');
  const devs = ok(await owner.get('/api/admin/devices'), 'devices').items;
  assert.equal(devs.find((x) => x.code === 'VG-0003').shadow, false, 'the hidden tracker is released with the trip');
  s2.destroy(); hid.destroy();

  // anonymous tip: no sign-in, linked to the truck's trip, seen only by owner and admins
  const tip = await fetch(`${BASE}/api/public/tip`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-vigilode': '1' }, body: JSON.stringify({ text: 'Coal is unloaded behind the dhaba near the bridge every night', plate: 'WB23C7788', place: 'Bridge dhaba' }) });
  assert.equal(tip.status, 200);
  assert.equal((await m.get('/api/tips')).status, 403);
  const tips = ok(await owner.get('/api/tips'), 'tips').items;
  assert.equal(tips.length, 1);
  assert.equal(tips[0].tripNo, trip.tripNo);

  // bring in places from a file
  const imp = ok(await owner.post('/api/admin/import-places', { zones: [{ name: 'Check weighbridge', kind: 'WEIGH', lat: 23.58, lon: 87.2, radiusM: 200 }, { name: 'bad one', kind: 'NOPE', lat: 1, lon: 1 }], routes: [{ name: 'A to B by NH', points: [[A.lat, A.lon], [23.58, 87.2], [B.lat, B.lon]] }] }), 'import');
  assert.equal(imp.zones, 1);
  assert.equal(imp.routes, 1);
  assert.equal(imp.skipped.length, 1);
});

test('two-step login, one login at a time, and phone binding', async () => {
  const made = ok(await owner.post('/api/admin/users', { name: 'Control Two', username: 'control2', role: 'CONTROL' }), 'user');
  const c = client();
  ok(await c.post('/api/auth/login', { username: 'control2', password: made.tempPassword }), 'login');
  ok(await c.post('/api/auth/password', { current: made.tempPassword, next: 'control2-Pass-2026' }), 'password');
  const begin = ok(await c.post('/api/auth/2step/begin'), 'begin');
  assert.ok(begin.svg.includes('<svg') && begin.secret.length >= 32);
  assert.equal((await c.post('/api/auth/2step/confirm', { code: '000000' })).status, 400);
  ok(await c.post('/api/auth/2step/confirm', { code: codeAt(begin.secret, stepOf()) }), 'confirm');
  const again = client();
  const noCode = await again.post('/api/auth/login', { username: 'control2', password: 'control2-Pass-2026' });
  assert.equal(noCode.status, 401);
  assert.equal(noCode.body.twoStep, true);
  assert.equal((await again.post('/api/auth/login', { username: 'control2', password: 'control2-Pass-2026', code: '123456' })).status, 401);
  const code = codeAt(begin.secret, stepOf() + 1);
  ok(await again.post('/api/auth/login', { username: 'control2', password: 'control2-Pass-2026', code }), 'login with the code');
  assert.equal((await client().post('/api/auth/login', { username: 'control2', password: 'control2-Pass-2026', code })).status, 401, 'a code works only once');
  ok(await owner.post(`/api/admin/users/${made.item._id}/sign-out`), 'remote sign-out');
  assert.equal((await again.get('/api/auth/me')).status, 401, 'signed out everywhere by the admin');

  // field logins: a second sign-in ends the first
  const first = client(), second = client();
  ok(await first.post('/api/auth/login', { username: 'loader1', password: 'loader1-Pass-2026' }), 'first');
  ok(await second.post('/api/auth/login', { username: 'loader1', password: 'loader1-Pass-2026' }), 'second');
  assert.equal((await first.get('/api/auth/me')).status, 401);
  assert.equal((await second.get('/api/auth/me')).status, 200);

  // phone binding
  ok(await owner.put('/api/admin/settings', { bindPhones: true }), 'bind phones');
  const login = (device) => fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-vigilode': '1', 'x-device': device }, body: JSON.stringify({ username: 'receiver1', password: 'receiver1-Pass-2026' }) });
  assert.equal((await login('phone-aaaaaaaaaaaaaaaaaaaa')).status, 200, 'the first phone is remembered');
  const other = await login('phone-bbbbbbbbbbbbbbbbbbbb');
  assert.equal(other.status, 403);
  assert.equal((await other.json()).code, 'PHONE');
  const asks = ok(await owner.get('/api/approvals'), 'approvals').phones;
  assert.equal(asks.length, 1);
  ok(await owner.post(`/api/admin/users/${asks[0]._id}/phone`, { action: 'approve' }), 'approve the new phone');
  assert.equal((await login('phone-bbbbbbbbbbbbbbbbbbbb')).status, 200);
  assert.equal((await login('phone-aaaaaaaaaaaaaaaaaaaa')).status, 403, 'the old phone no longer works');
  ok(await owner.put('/api/admin/settings', { bindPhones: false }), 'unbind');
});

test('v4: free-shape zones, saved layouts, getting started, bird’s-eye replay and phone alerts', async () => {
  // A free shape needs at least three corners and must be a sensible size.
  const bad1 = await owner.post('/api/admin/zones', { name: 'Two dots', kind: 'RED', shape: 'POLY', points: [[23.57, 87.23], [23.571, 87.231]] });
  assert.equal(bad1.status, 400);
  const yard = ok(await owner.post('/api/admin/zones', { name: 'Odd-shaped siding', kind: 'RED', shape: 'POLY', points: [[23.5, 87.0], [23.5, 87.004], [23.503, 87.004], [23.503, 87.0]] }), 'poly zone');
  assert.equal(yard.item.points.length, 4);
  assert.ok(yard.item.radiusM >= 50 && yard.item.lat > 23.5 && yard.item.lat < 23.503);
  const round = ok(await owner.put(`/api/admin/zones/${yard.item._id}`, { ...yard.item, shape: 'CIRCLE', points: null, radiusM: 250 }), 'back to round');
  assert.ok(!round.item.points || !round.item.points.length);

  // Each person's screen layout is kept on their login.
  ok(await control.put('/api/me/prefs', { key: 'home', value: { left: ['stats'], right: ['live'], hidden: ['causes'] } }), 'save layout');
  const p = ok(await control.get('/api/me/prefs'), 'read layout');
  assert.deepEqual(p.prefs.home.hidden, ['causes']);
  assert.equal((await control.put('/api/me/prefs', { key: '__proto__', value: 1 })).status, 400);
  assert.equal((await control.put('/api/me/prefs', { key: 'big', value: 'x'.repeat(30000) })).status, 400);

  // Getting started knows what this system already has.
  const st = ok(await owner.get('/api/setup'), 'setup');
  const done = Object.fromEntries(st.steps.map((x) => [x.key, x.done]));
  assert.equal(done.sites, true);
  assert.equal(done.trackers, true);
  assert.equal(done.first, true);
  assert.equal((await control.get('/api/setup')).status, 403);

  // The replay holds today's trucks with their paths, and the alerts where they happened.
  const day = ok(await control.get('/api/birdseye/replay'), 'replay');
  assert.ok(day.trips.length >= 1, 'a trip with a path');
  const t = day.trips[0];
  assert.ok(t.pts.length >= 2 && t.pts[0].length === 4);
  assert.ok(t.pts.every((x, i) => i === 0 || x[0] >= t.pts[i - 1][0]), 'in time order');
  assert.ok(day.alerts.some((a) => a.severity === 'CRITICAL'));
  assert.ok([401, 403].includes((await loader.get('/api/birdseye/replay')).status), 'field staff cannot open the replay');

  // Phone alerts: a key for the browser, a subscription kept, a bad one refused.
  const key = ok(await control.get('/api/push/key'), 'push key');
  assert.match(key.key, /^[A-Za-z0-9_-]{80,}$/);
  assert.equal((await control.post('/api/push/subscribe', { endpoint: 'http://not-https', keys: {} })).status, 400);
  ok(await control.post('/api/push/subscribe', { endpoint: 'https://push.example.invalid/abc1234567', keys: { p256dh: 'BPk', auth: 'xyz' } }), 'subscribe');
  ok(await control.post('/api/push/unsubscribe', { endpoint: 'https://push.example.invalid/abc1234567' }), 'unsubscribe');
  assert.equal((await control.post('/api/push/test')).status, 400, 'no device left to test');
});

test('v4: proof-of-delivery link, add-on hardware, Tally, full export, patterns and reward payouts', async () => {
  // A link the customer can open without signing in, for a completed trip only.
  const pod = ok(await owner.post(`/api/trips/${ctx.tripId}/pod-link`, { days: 30 }), 'pod link');
  assert.match(pod.path, /^\/pod\/[A-Za-z0-9_-]{20,40}$/);
  const pub = await fetch(`${BASE}/api/public/pod/${pod.token}`);
  assert.equal(pub.status, 200);
  const pj = await pub.json();
  assert.match(pj.tripNo, /^VGL-/);
  assert.equal(typeof pj.shortKg, 'number', 'the shortage is shown');
  assert.equal(pj.markChecked, true);
  assert.equal(pj.driverPhone, undefined, 'no phone numbers on the public page');
  assert.equal((await fetch(`${BASE}/api/public/pod/not-a-real-token-123456789`)).status, 404);
  assert.equal((await fetch(`${BASE}/api/public/watch/${pod.token}`)).status, 404, 'a delivery link is not a live link');

  // Add-on hardware: wrong key refused, unknown types refused, an event on the road raises a critical flag.
  const ev = (body, key = 'ingest-key-123456') => fetch(`${BASE}/api/ingest/event?key=${key}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal((await ev({ plate: 'WB23C4567', type: 'BODY_UP' }, 'wrong-key-123456789')).status, 403);
  assert.equal((await ev({ plate: 'WB23C4567', type: 'NONSENSE' })).status, 400);
  assert.equal((await ev({ plate: 'WB23C4567', type: 'BODY_UP' })).status, 404, 'the finished truck has no trip now');
  const running = ok(await owner.get('/api/trips?scope=active'), 'active').items.find((t) => t.status === 'RUNNING' && !t.sim);
  if (running) {
    const r = await ev({ plate: running.plate, type: 'BODY_UP', lat: 23.58, lon: 87.2 });
    const j = await r.json();
    assert.equal(r.status, 200, JSON.stringify(j));
    assert.equal(j.flagged, 'CRITICAL', 'body raised on the road is critical');
    const t = ok(await owner.get(`/api/trips/${running._id}`), 'trip').trip;
    assert.ok(t.flags.some((f) => f.type === 'HW_BODY_UP'));
    assert.ok(t.hw.some((x) => x.type === 'BODY_UP'));
  }

  // Tally debit notes: valid XML with one voucher per recovery.
  const tally = await fetch(`${BASE}/api/reports/tally.xml?days=30`, { headers: { cookie: '' } });
  assert.equal(tally.status, 401, 'needs a login');

  // The owner's export: every collection, no password hashes.
  const exp = await owner.get('/api/admin/export');
  assert.equal(exp.status, 200);
  assert.ok(exp.body.collections.Trip.length >= 1 && exp.body.collections.User.length >= 4);
  assert.ok(exp.body.collections.User.every((u) => u.passHash === undefined && u.totp === undefined), 'no secrets in the export');
  assert.equal((await control.get('/api/admin/export')).status, 403, 'owner only');

  // Patterns across trips.
  const net = ok(await control.get('/api/insight/network?days=30'), 'network');
  assert.ok(net.trips >= 1 && Array.isArray(net.nodes) && Array.isArray(net.pairs));
  const model = ok(await control.get('/api/insight/risk-model'), 'model');
  assert.equal(typeof model.ready, 'boolean');
  ok(await control.get('/api/insight/silent-spots'), 'silent spots');

  // Reward points: nothing to pay out until clean trips are earned, and never more than earned.
  const ph = (await owner.get(`/api/trips/${ctx.tripId}`)).body.trip.driverPhone;
  const pts = ok(await owner.get(`/api/rewards/${ph}`), 'points');
  assert.equal(typeof pts.left, 'number');
  assert.equal((await owner.post(`/api/rewards/${ph}/redeem`, { points: pts.left + 1, name: 'Driver' })).status, 400);
});

test('v5: driver links, phone vs tracker, briefing, outbox, inventory, reports, the AI brain and outside services', async () => {
  // The pass as a link for the driver's own WhatsApp or SMS; opening it needs no login.
  const running = ok(await owner.get('/api/trips?scope=active'), 'active').items.find((t) => t.status === 'RUNNING' && !t.sim);
  const done = ctx.tripId;
  const pass = ok(await owner.post(`/api/trips/${done}/pass-link`, {}), 'pass link');
  assert.match(pass.whatsapp, /^https:\/\/wa\.me\/91\d{10}\?text=/);
  assert.match(pass.sms, /^sms:\+91\d{10}\?body=/);
  const pub = await (await fetch(`${BASE}/api/public/pass/${pass.path.slice(3)}?lang=hi`)).json();
  assert.equal(pub.language, 'hi');
  assert.match(pub.code, /^\d{4}$/);
  assert.equal((await fetch(`${BASE}/api/public/watch/${pass.path.slice(3)}`)).status, 404, 'a pass link is not a live link');

  if (running) {
    // A live photo from the driver's phone, taken far from the tracker, raises an alert.
    const snap = ok(await control.post(`/api/trips/${running._id}/snap-link`, { what: 'the load from the top' }), 'snap link');
    const token = snap.path.slice(3);
    const jpeg = `data:image/jpeg;base64,${Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(400, 7)]).toString('base64')}`;
    const far = await fetch(`${BASE}/api/public/snap/${token}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-vigilode': '1' }, body: JSON.stringify({ data: jpeg, lat: 22.5, lon: 88.3, acc: 20 }) });
    assert.equal(far.status, 200, await far.clone().text());
    assert.equal((await far.json()).far, true);
    // The driver's phone position page: two readings far from the tracker raise an alert.
    const drive = ok(await owner.post(`/api/trips/${running._id}/drive-link`, {}), 'drive link');
    for (let i = 0; i < 2; i++) {
      const r = await fetch(`${BASE}/api/public/drive/${drive.path.slice(3)}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-vigilode': '1' }, body: JSON.stringify({ lat: 22.5, lon: 88.3, acc: 15 }) });
      assert.equal(r.status, 200);
    }
    const t = ok(await owner.get(`/api/trips/${running._id}`), 'trip').trip;
    assert.ok(t.flags.some((f) => f.type === 'PHONE_APART'), 'phone apart from the tracker');
    assert.ok(t.snaps.length >= 1 && t.phonePos.apartM > 50000);
    // Outside services: a toll plaza far from the tracker, an e-lock asked to open on the road, an SMS position.
    const toll = await fetch(`${BASE}/api/ingest/toll?key=ingest-key-123456`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ plate: running.plate, plaza: 'Far Plaza', lat: 22.0, lon: 86.0, at: Date.now() }) });
    assert.equal(toll.status, 200);
    const lock = await (await fetch(`${BASE}/api/ingest/lock-permit?key=ingest-key-123456&plate=${running.plate}&lat=23.58&lon=87.2`)).json();
    assert.equal(lock.allow, false, 'the lock stays shut on the road');
  }
  assert.equal((await fetch(`${BASE}/api/ingest/sms?key=ingest-key-123456`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ from: '9000000000', text: 'hello' }) })).status, 404);
  ok(await fetch(`${BASE}/api/ingest/weight?key=ingest-key-123456`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ bridge: 'WB-1', kg: 40200, stable: true }) }).then(async (r) => ({ status: r.status, body: await r.json() })), 'weight');
  assert.equal(ok(await control.get('/api/weighbridges/live'), 'live weights').items[0].kg, 40200);
  // A missed call to the SOS number from a driver who is not on a trip does nothing; a wrong key is refused.
  assert.equal((await fetch(`${BASE}/api/hooks/missed-call?key=wrong-key-000000`, { method: 'POST' })).status, 403);
  assert.equal((await fetch(`${BASE}/api/hooks/voice/twilio/answer?a=x`, { method: 'POST' })).status, 403, 'unsigned Twilio calls are refused');

  // A change sent twice from a phone's outbox is done once.
  const idem = 'abcdefghijklmnop1234';
  const once = async () => fetch(`${BASE}/api/checkpoint`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-vigilode': '1', 'x-idem': idem, cookie: '' }, body: '{}' });
  assert.equal((await once()).status, 401, 'still needs a login');

  // The recorded briefing.
  const wav = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WAVE'), Buffer.alloc(400, 1)]).toString('base64');
  ok(await owner.post('/api/briefing/hi', { data: `data:audio/wav;base64,${wav}`, seconds: 20 }), 'briefing');
  assert.ok(ok(await owner.get('/api/briefing'), 'briefings').items.hi);
  assert.equal((await owner.post('/api/briefing/hi', { data: `data:audio/wav;base64,${Buffer.alloc(400, 9).toString('base64')}` })).status, 400, 'only sound files');

  // Inventory: received from trips, plus typed entries.
  const inv = ok(await owner.get('/api/inventory'), 'inventory');
  const dest = inv.sites.find((s) => s.materials.some((m) => m.receivedKg > 0));
  assert.ok(dest, 'material received at a site');
  const mat = dest.materials[0];
  ok(await owner.post('/api/inventory/move', { kind: 'ISSUED', siteId: dest.siteId, materialId: mat.materialId, tonnes: 5, note: 'kiln' }), 'issue');
  const after = ok(await owner.get('/api/inventory'), 'inventory again').sites.find((s) => String(s.siteId) === String(dest.siteId)).materials.find((m) => m.materialId === mat.materialId);
  assert.equal(after.balanceKg, mat.balanceKg - 5000);

  // Reports: a vehicle report as data and as a spreadsheet, the proof report, turnaround and freight.
  const plate = (await owner.get(`/api/trips/${done}`)).body.trip.plate;
  const rep = ok(await owner.get(`/api/reports/entity?kind=vehicle&id=${plate}&days=30`), 'vehicle report');
  assert.ok(rep.trips.length >= 1 && rep.summary.trips >= 1);
  const csv = await fetch(`${BASE}/api/reports/entity?kind=vehicle&id=${plate}&days=30&format=csv`, { headers: { cookie: '' } });
  assert.equal(csv.status, 401);
  const proof = ok(await owner.get(`/api/reports/trip/${done}/proof`), 'proof report');
  assert.ok(proof.trip.tripNo && Array.isArray(proof.track) && Array.isArray(proof.log));
  ok(await owner.get('/api/reports/tat?days=30'), 'turnaround');
  ok(await owner.get('/api/reports/freight?days=30'), 'freight');

  // The AI brain: live risk with arrival times, its log, the system check and the owner's view.
  const live = ok(await control.get('/api/brain/live'), 'brain live');
  assert.ok(Array.isArray(live.items));
  ok(await control.get('/api/brain/log'), 'brain log');
  const review = ok(await owner.post(`/api/brain/review/${done}`), 'review');
  assert.ok(['CLEAN', 'REVIEW', 'SUSPICIOUS'].includes(review.review.verdict));
  assert.ok(review.metrics.sop.length >= 5);
  const desk = ok(await owner.get('/api/brain/owner?days=1'), 'owner view');
  assert.ok(desk.total >= 1);
  assert.equal((await loader.get('/api/brain/live')).status === 200, false, 'field staff do not see the brain');
});

test('v5.1: the sidebar summary and the saved look', async () => {
  // The "on the road now" card: counts only, for the control-room roles.
  const sum = ok(await control.get('/api/live/summary'), 'summary');
  for (const k of ['onRoad', 'loading', 'atGate', 'flagged', 'tonnes']) assert.equal(typeof sum[k], 'number', k);
  assert.equal((await loader.get('/api/live/summary')).status === 200, false, 'field staff do not get the summary');
  // Dark glass or the light look travels with the person to a new device.
  ok(await owner.put('/api/me/prefs', { key: 'theme', value: 'light' }), 'save look');
  assert.equal(ok(await owner.get('/api/auth/me'), 'me').config.theme, 'light');
  ok(await owner.put('/api/me/prefs', { key: 'theme', value: 'glass' }), 'save look back');
  assert.equal(ok(await owner.get('/api/auth/me'), 'me').config.theme, 'glass');
});

test('v5.3: blacklist at the gate, people, allowed stops, engine cut-off, dashcam clips, hidden patterns and the full report', async () => {
  // Blacklist: the loading gate refuses the truck, and a one-time pass lets it load once.
  ok(await owner.post('/api/blacklist', { kind: 'VEHICLE', plate: 'WB41H9034', reason: 'Came in 900 kg short twice' }), 'blacklist');
  const dev = ok(await owner.post('/api/admin/devices', { imei: IMEI4 }), 'tracker 4').item;
  const qr = ok(await owner.get('/api/admin/devices/labels'), 'labels').items.find((l) => l.code === dev.code).payload;
  const body = {
    plate: 'WB41H9034', plateMethod: 'SCAN', qr, fromSiteId: ctx.siteA._id, toSiteId: ctx.siteB._id, materialId: ctx.material._id, tareKg: 12000, grossKg: 39000,
    driverName: 'Sunil Das', driverPhone: '9812345670', transporterId: ctx.transporter._id, sealNo: 'S-5301', tarpaulin: true, consentMethod: 'READ_OUT', driverLanguage: 'hi',
  };
  // (The owner stands in for the loading staff here: an earlier test signed loader1 in elsewhere.)
  const refused = await owner.post('/api/trips', body);
  assert.equal(refused.status, 422, JSON.stringify(refused.body));
  assert.match(refused.body.error, /blacklist/i, 'the gate says why');
  ok(await owner.post('/api/blacklist/allow-once', { kind: 'VEHICLE', plate: 'WB41H9034', hours: 2, reason: 'Last load under the old contract' }), 'one-time pass');
  const trip = ok(await owner.post('/api/trips', body), 'loads once with the pass').trip;
  // The tracker on this truck connects and reports from the siding, then the truck starts.
  const s = await tracker();
  s.write(gt06.buildLogin(IMEI4, 1));
  await settle();
  s.write(gt06.buildLocation({ time: Date.now(), lat: A.lat, lon: A.lon, speed: 0, course: 90 }, 2));
  await settle(700);
  ok(await owner.post(`/api/trips/${trip._id}/start`, { loc: { ...A, acc: 12 } }), 'start');
  assert.equal((await owner.post('/api/trips', { ...body, plate: 'WB41H9034', qr: ctx.qr2 })).status >= 400, true, 'the pass works once only');
  const bl = ok(await owner.get('/api/blacklist'), 'blacklist screen');
  assert.ok(bl.log.some((l) => l.action === 'BLOCKED') && bl.log.some((l) => l.action === 'USED_ONCE'), 'the refusal and the pass are both in the history');

  // On the road, standing still.
  s.write(gt06.buildLocation({ time: Date.now() + 1000, lat: 23.59, lon: 87.19, speed: 0, course: 90 }, 3));
  await settle(700);

  // Allowing a stop from the control room.
  ok(await control.post(`/api/trips/${trip._id}/allow-stop`, { minutes: 30, reason: 'FOOD', note: 'Driver asked on the phone' }), 'allow a stop');
  assert.equal(ok(await owner.get(`/api/trips/${trip._id}`), 'trip').trip.allowances.length, 1);
  ok(await control.post(`/api/trips/${trip._id}/allow-stop/end`, {}), 'end the allowed stop');

  // Engine cut-off: off unless the owner switches it on and the tracker is wired; two different people;
  // sent only when the truck stands still; the tracker's answer is recorded.
  const cutBody = { reason: 'Truck is being driven away from the route with the load' };
  assert.equal(ok(await control.get(`/api/trips/${trip._id}/engine`), 'engine').enabled, false);
  assert.equal((await control.post(`/api/trips/${trip._id}/engine/cut`, cutBody)).status, 422, 'switched off');
  assert.notEqual((await control.put('/api/admin/settings', { engineCut: true })).status, 200, 'the control room cannot switch it on');
  ok(await owner.put('/api/admin/settings', { engineCut: true }), 'owner switches it on');
  assert.match((await control.post(`/api/trips/${trip._id}/engine/cut`, cutBody)).body.error, /not marked as wired/);
  ok(await owner.put(`/api/admin/devices/${dev._id}`, { relay: true }), 'tracker wired to the relay');
  const asked = ok(await control.post(`/api/trips/${trip._id}/engine/cut`, cutBody), 'ask').command;
  assert.equal(asked.status, 'WAITING_APPROVAL');
  assert.equal((await control.post(`/api/engine/${asked._id}/agree`, {})).status, 403, 'the control room cannot agree to its own request');
  s.replies.length = 0;
  const agreed = ok(await owner.post(`/api/engine/${asked._id}/agree`, {}), 'a second person agrees').command;
  assert.equal(agreed.status, 'SENT', 'the truck is standing, so it goes at once');
  await settle(300);
  const sent = Buffer.concat(s.replies);
  assert.ok(sent.includes(Buffer.from('RELAY,1#')), 'the tracker got the relay command');
  s.write(gt06.buildReply('Cut off the fuel supply: Success!', 21));
  await settle(600);
  const eng = ok(await control.get(`/api/trips/${trip._id}/engine`), 'engine');
  assert.equal(eng.commands[0].status, 'DONE');
  assert.equal(eng.engineOff, true);
  s.replies.length = 0;
  ok(await control.post(`/api/trips/${trip._id}/engine/restore`, { reason: 'Truck stopped by the patrol' }), 'give the engine back');
  await settle(300);
  assert.ok(Buffer.concat(s.replies).includes(Buffer.from('RELAY,0#')), 'the tracker got the give-back command');
  const own = ok(await owner.post(`/api/trips/${trip._id}/engine/cut`, cutBody), 'owner asks').command;
  assert.match((await owner.post(`/api/engine/${own._id}/agree`, {})).body.error, /different person/, 'nobody agrees to his own request');
  ok(await owner.post(`/api/engine/${own._id}/refuse`, { note: 'Changed my mind' }), 'cancel');
  ok(await owner.put('/api/admin/settings', { engineCut: false }), 'switch it off again');

  // A dashcam clip comes with the alert; only web links are kept.
  const ev = (b) => fetch(`${BASE}/api/ingest/event?key=ingest-key-123456`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
  const cam = await ev({ plate: 'WB41H9034', type: 'CAMERA', text: 'Driver changed', url: 'https://cam.example.com/clip/123.mp4', lat: 23.58, lon: 87.2 });
  assert.equal(cam.status, 200, await cam.text());
  await ev({ plate: 'WB41H9034', type: 'CAMERA', text: 'Camera covered', url: 'javascript:alert(1)' });
  const alerts = ok(await owner.get(`/api/trips/${trip._id}`), 'trip').alerts;
  const clip = alerts.find((a) => a.type === 'HW_CAMERA' && a.media?.length);
  assert.equal(clip?.media[0].url, 'https://cam.example.com/clip/123.mp4');
  assert.ok(!alerts.some((a) => (a.media || []).some((m) => /javascript/i.test(m.url))), 'a script link is never kept');
  s.destroy();

  // People: an account can be made with a chosen password, and removed (but never your own).
  const temp = ok(await owner.post('/api/admin/users', { name: 'Temp Auditor', username: 'temp.auditor', role: 'AUDITOR', password: 'Temp-Pass-2026', mustChange: false }), 'make').item;
  assert.ok([400, 403, 422].includes((await owner.del(`/api/admin/users/${(await owner.get('/api/auth/me')).body.user.id}`)).status), 'not yourself');
  ok(await owner.del(`/api/admin/users/${temp._id}`), 'remove');
  assert.equal((await control.del(`/api/admin/users/${temp._id}`)).status, 403, 'the control room cannot remove people');

  // Hidden patterns and the full report.
  const pat = ok(await owner.get('/api/insight/patterns?days=90'), 'patterns');
  assert.ok(Array.isArray(pat.items));
  assert.equal((await client().get('/api/insight/patterns')).status, 401, 'no session, no patterns');
  const rep = ok(await owner.get('/api/reports/full?kind=vehicle&id=WB23C4567&days=30'), 'full report');
  assert.ok(rep.trips.length >= 1 && rep.kpi.trips >= 1 && Array.isArray(rep.say) && rep.weighments.length >= 1);
  const x = await owner.raw('/api/reports/full.xlsx?kind=vehicle&id=WB23C4567&days=30');
  assert.equal(x.status, 200);
  assert.match(x.headers.get('content-type'), /spreadsheetml/);
  const book = Buffer.from(await x.arrayBuffer());
  assert.equal(book.subarray(0, 2).toString(), 'PK', 'a real Excel file');
});

test('v5.6: a 365GPS magnetic tracker (G50M-L, Topin protocol) connects, is answered, and shows up', async () => {
  const IMEI5 = luhnImei('86124567894561');
  const made = ok(await owner.post('/api/admin/devices', { imei: IMEI5, model: 'G50M-L' }), 'G50M-L').item;
  const s = await tracker();
  const next = async (what) => {
    await settle();
    assert.ok(s.replies.length, `no answer to ${what}`);
    return Buffer.concat(s.replies.splice(0)).toString('hex');
  };
  s.write(topin.buildLogin(IMEI5));
  assert.match(await next('login'), /^78780d01010d0a78780730[0-9a-f]{14}0d0a$/, 'login accepted the way a G50M-L takes it (78 78 0D 01 01 0D 0A), then the time');
  s.write(topin.buildTimeRequest());
  assert.match(await next('time request'), /^78780730[0-9a-f]{14}0d0a$/, 'time sent back');
  const at = Date.now() - 20000;
  const P = { lat: 23.5871, lon: 87.1854 };
  const g = topin.buildGps({ time: at, ...P, speed: 42, course: 120 });
  s.write(g);
  assert.equal(await next('GPS'), `7878${g.subarray(2, 10).toString('hex')}0d0a`, 'GPS answered with its length byte and its own time');
  const st = topin.buildStatus({ battery: 77, signal: 90 });
  s.write(st);
  assert.equal(await next('status'), st.toString('hex'), 'status answered with the same packet');
  s.write(topin.buildLbs({ cells: [{ lac: 2001, cell: 30021 }, { lac: 2001, cell: 30022 }], fourG: true }));
  assert.match(await next('cell-tower position'), /^78780018[0-9a-f]{12}0d0a$/);
  s.write(topin.buildHeartbeat());
  await settle();
  assert.equal(s.replies.length, 0, 'heartbeats get no answer');
  const d = ok(await owner.get('/api/admin/devices'), 'devices').items.find((x) => x.code === made.code);
  assert.equal(d.protocol, 'topin');
  assert.ok(Math.abs(d.lastPos.lat - P.lat) < 1e-4 && Math.abs(d.lastPos.lon - P.lon) < 1e-4, 'position on the map');
  assert.equal(d.battery, 77);
  const pk = ok(await owner.get(`/api/admin/packets?key=${IMEI5}`), 'packets');
  assert.ok(pk.live.some((p) => /^login type 0x1\b/.test(p.note)) && pk.live.some((p) => /^position type 0x10\b/.test(p.note)), 'raw packets readable on the Check screen');
  s.destroy();
});

test('v5.7: a tracker page (map, trips, history), a new SIM number, remove and add back, and optional photos', async () => {
  const IMEI7 = luhnImei('86124567894577');
  const made = ok(await owner.post('/api/admin/devices', { imei: IMEI7, model: 'G50M-L', simNumber: '9000000001' }), 'tracker').item;
  const twice = await owner.post('/api/admin/devices', { imei: IMEI7 });
  assert.equal(twice.status, 409, 'the same IMEI twice is refused');
  assert.match(twice.body.error, new RegExp(made.code));
  const s = await tracker();
  s.write(topin.buildLogin(IMEI7));
  await settle();
  const t0 = Date.now() - 10 * 60000;
  s.write(topin.buildGps({ time: t0, lat: A.lat, lon: A.lon, speed: 30, course: 90 }));
  await settle();
  s.write(topin.buildGps({ time: t0 + 60000, lat: A.lat, lon: A.lon + 0.004, speed: 32, course: 90 }));
  await settle();
  const h = ok(await owner.get(`/api/admin/devices/${made._id}/history?hours=24`), 'tracker page');
  assert.equal(h.device.code, made.code);
  assert.ok(h.track.length >= 2, 'its track is there');
  assert.ok(h.km > 0.2 && h.km < 1, `distance worked out (${h.km} km)`);
  assert.equal(h.device.connected, true, 'connected now');
  assert.ok(h.gateway.port, 'the address for the text commands');
  assert.deepEqual(h.trips, [], 'no trips yet');
  assert.equal((await control.get(`/api/admin/devices/${made._id}/history`)).status, 200, 'the control room can see it');

  const ed = ok(await owner.put(`/api/admin/devices/${made._id}`, { simNumber: '9000000002' }), 'new SIM number').item;
  assert.equal(ed.simNumber, '9000000002');

  ok(await owner.del(`/api/admin/devices/${made._id}`, { reason: 'test' }), 'remove');
  let list = ok(await owner.get('/api/admin/devices'), 'trackers');
  assert.ok(!list.items.some((x) => x._id === made._id), 'off the list');
  assert.equal((await owner.del(`/api/admin/devices/${made._id}`)).status, 404, 'removed once only');
  s.write(topin.buildGps({ time: Date.now() - 5000, lat: A.lat, lon: A.lon + 0.005, speed: 0, course: 0 }));
  await settle();
  list = ok(await owner.get('/api/admin/devices'), 'trackers');
  assert.ok(list.unknown.some((u) => u.key === IMEI7), 'when it reports it is a new tracker heard');
  const back = ok(await owner.post('/api/admin/devices', { imei: IMEI7, model: 'G50M-L' }), 'add it back');
  assert.equal(back.back, true);
  assert.equal(back.item.code, made.code, 'the same code');
  assert.equal(back.item.simNumber, '9000000002', 'its SIM number kept');
  list = ok(await owner.get('/api/admin/devices'), 'trackers');
  assert.ok(list.items.some((x) => x.code === made.code) && !list.unknown.some((u) => u.key === IMEI7), 'on the list again, off the heard list');
  const h2 = ok(await owner.get(`/api/admin/devices/${made._id}/history`), 'tracker page again');
  assert.deepEqual(h2.custody.slice(0, 2).map((c) => c.action), ['ADDED_BACK', 'REMOVED']);
  assert.ok(h2.track.length >= 2, 'the old track is kept');

  // Photos: compulsory here (the tests switched them on), optional out of the box.
  const ore = ok(await owner.post('/api/admin/materials', { name: 'Iron ore', tolerancePct: 0.5, photoSlots: ['TOP'] }), 'iron ore').item;
  ok(await owner.put('/api/admin/settings', { walkaround: 'required' }), 'every 360° photo asked for');
  const body = { plate: 'WB11S3448', plateMethod: 'TYPED', code: made.code, fromSiteId: ctx.siteA._id, toSiteId: ctx.siteB._id, materialId: ore._id, tareKg: 9500, grossKg: 34500, driverName: 'Test Driver', driverPhone: '9876500077', consentMethod: 'READ_OUT' };
  const typed = await owner.post('/api/trips', body);
  assert.equal(typed.status, 400, `a typed plate needs its photo when photos are compulsory: ${JSON.stringify(typed.body)}`);
  const noPhotos = await owner.post('/api/trips', { ...body, plateMethod: 'SCAN' });
  assert.equal(noPhotos.status, 422, 'and the load photos too');
  assert.equal(noPhotos.body.code, 'PHOTOS');
  ok(await owner.put('/api/admin/settings', { photosOptional: true }), 'photos optional');
  assert.equal(ok(await owner.get('/api/auth/me'), 'me').config.photosOptional, true, 'the screens are told');
  const trip = ok(await owner.post('/api/trips', body), 'a trip with no photos at all').trip;
  const seen = ok(await owner.get(`/api/trips/${trip._id}`), 'trip sheet').trip;
  assert.ok(seen.checks.some((c) => /typed by hand at loading \(no photo of the plate\)/.test(c.text)), 'the typed plate is noted');
  assert.ok(seen.checks.some((c) => /^Photos not taken at loading: .*Top of the load.*360° 1 front/.test(c.text)), 'the skipped photos are listed on the trip');
  const h3 = ok(await owner.get(`/api/admin/devices/${made._id}/history`), 'tracker page with a trip');
  assert.equal(h3.trip?.tripNo, trip.tripNo, 'its current trip');
  assert.equal(h3.trips[0].tripNo, trip.tripNo, 'and in its trip list');
  assert.equal((await owner.del(`/api/admin/devices/${made._id}`)).status, 409, 'a tracker on a trip cannot be removed');
  ok(await owner.post(`/api/trips/${trip._id}/cancel`, { reason: 'test trip only' }), 'cancel');
  ok(await owner.put('/api/admin/settings', { walkaround: 'high-risk', photosOptional: false }), 'rules back');
  s.destroy();
});

test('v5.8: a truck can be loaded at any place found by search or pinned on the map', async () => {
  const sim = ok(await owner.post('/api/admin/devices', { simulated: true }), 'practice tracker').item;
  const material = ok(await owner.get('/api/trips/base'), 'base').materials[0];
  const pinned = { lat: A.lat + 0.05, lon: A.lon + 0.05, name: 'Barbil Mine Gate 1', address: 'Barbil, Odisha' };
  const body = { plate: 'OD09AB1234', plateMethod: 'SCAN', code: sim.code, from: pinned, to: { lat: A.lat + 0.12, lon: A.lon + 0.12, name: 'Test Plant', radiusM: 300 }, materialId: material._id, tareKg: 9500, grossKg: 34500, driverName: 'Test Driver', driverPhone: '9876500088', consentMethod: 'READ_OUT' };
  ok(await owner.put('/api/admin/settings', { allowCustomStart: false }), 'only saved loading places');
  const refused = await owner.post('/api/trips', body);
  assert.equal(refused.status, 400, 'a pinned loading place is refused when the rule is off');
  assert.match(refused.body.error, /loading place/);
  ok(await owner.put('/api/admin/settings', { allowCustomStart: true }), 'any place');
  assert.equal(ok(await owner.get('/api/auth/me'), 'me').config.allowCustomStart, true, 'the screens are told');
  const t1 = ok(await owner.post('/api/trips', body), 'loaded at a pinned place').trip;
  assert.equal(t1.fromName, 'Barbil Mine Gate 1');
  const places = () => owner.get('/api/admin/sites').then((r) => ok(r, 'places').items);
  const made = (await places()).find((s) => s.name === 'Barbil Mine Gate 1');
  assert.ok(made, 'saved as a place');
  assert.equal(made.kind, 'LOADING');
  assert.equal(made.addedFrom, 'trip');
  assert.equal(String(t1.fromSiteId), String(made._id), 'the trip starts there');
  assert.ok(Math.abs(t1.from.lat - pinned.lat) < 1e-6 && t1.from.radiusM === 300, 'with the pinned point and a 300 m circle');
  ok(await owner.post(`/api/trips/${t1._id}/cancel`, { reason: 'test only' }), 'cancel');
  // A pin about 80 m away is the same place, not a new one.
  const t2 = ok(await owner.post('/api/trips', { ...body, from: { lat: pinned.lat + 0.0007, lon: pinned.lon, name: 'Another name' } }), 'a second truck there').trip;
  assert.equal(String(t2.fromSiteId), String(made._id), 'the saved place is used again');
  assert.equal((await places()).filter((s) => s.addedFrom === 'trip').length, 1, 'no second copy');
  ok(await owner.post(`/api/trips/${t2._id}/cancel`, { reason: 'test only' }), 'cancel');
  const noName = await owner.post('/api/trips', { ...body, from: { lat: pinned.lat + 0.03, lon: pinned.lon, name: '' } });
  assert.equal(noName.status, 400, 'a new loading place needs a name');
});

test('v5.8.1: a tracker whose clock is behind stays current, and its page knows why a position is old', async () => {
  const IMEI8 = luhnImei('86124567894588');
  const made = ok(await owner.post('/api/admin/devices', { imei: IMEI8, model: 'G50M-L' }), 'tracker').item;
  const s = await tracker();
  s.write(topin.buildLogin(IMEI8));
  await settle();
  // Its clock runs 3 hours behind: a live point takes the time it arrived.
  s.write(topin.buildGps({ time: Date.now() - 3 * 3600e3, lat: A.lat, lon: A.lon, speed: 20, course: 90 }));
  await settle();
  let h = ok(await owner.get(`/api/admin/devices/${made._id}/history?hours=2`), 'tracker page');
  assert.ok(Date.now() - +new Date(h.device.lastPos.t) < 60000, 'a live point from a clock 3 h behind is not shown as 3 h old');
  assert.ok(h.device.gps.clockMin <= -170 && h.device.gps.clockMin >= -190, `the wrong clock is noted (${h.device.gps.clockMin} min)`);
  assert.ok(h.track.length >= 1, 'it is on the track');
  // A point saved while it had no network keeps its own time and does not move the position back.
  s.write(topin.buildGps({ time: Date.now() - 2 * 3600e3, lat: A.lat + 0.01, lon: A.lon, speed: 0 }, { offline: true }));
  await settle();
  h = ok(await owner.get(`/api/admin/devices/${made._id}/history?hours=24`), 'tracker page');
  assert.ok(Math.abs(h.device.lastPos.lat - A.lat) < 1e-4, 'the last position stays the newest one');
  assert.ok(h.track.some((p) => Math.abs(p[0] - (A.lat + 0.01)) < 1e-4 && Date.now() - p[2] > 1.9 * 3600e3), 'the saved point is on the track at its own time');
  assert.ok(h.device.gps.savedAt, 'saved points are noted');
  // Indoors: a point without a fix, cell towers and a check-in are each noted for the page.
  s.write(topin.buildGps({ time: Date.now(), lat: A.lat, lon: A.lon, valid: false }));
  s.write(topin.buildLbs({ cells: [{ lac: 2001, cell: 30021 }], fourG: true }));
  s.write(topin.buildStatus({ battery: 60, signal: 80 }));
  await settle();
  h = ok(await owner.get(`/api/admin/devices/${made._id}/history`), 'tracker page');
  const g = h.device.gps;
  assert.ok(g.noFixAt >= g.fixAt && g.cellAt && g.checkAt, `what it sent lately: ${JSON.stringify(g)}`);
  assert.ok(Date.now() - +new Date(h.device.lastPos.t) < 120000, 'a point without a fix does not move the position');
  s.destroy();
});

test('v5.9: Google map pictures, and a rough position from phone towers when the tracker cannot see the sky', async () => {
  const me = ok(await owner.get('/api/auth/me'), 'me');
  assert.equal(me.config.googleMapsKey, 'test-browser-key', 'the maps get the browser key for Google map pictures');
  const IMEI9 = luhnImei('86124567894596');
  const made = ok(await owner.post('/api/admin/devices', { imei: IMEI9, model: 'G50M-L' }), 'tracker').item;
  const s = await tracker();
  s.write(topin.buildLogin(IMEI9));
  await settle();
  const page = () => owner.get(`/api/admin/devices/${made._id}/history`).then((r) => ok(r, 'tracker page'));
  const waitFor = async (test) => {
    for (let i = 0; i < 40; i++) {
      const h = await page();
      if (test(h)) return h;
      await sleep(100);
    }
    return page();
  };
  const lbs = (cells) => s.write(topin.buildLbs({ cells, mcc: 405, mnc: 51, fourG: true }));
  const T1 = [{ lac: 849, cell: 16273923, signal: 100 }, { lac: 849, cell: 16274023, signal: 108 }, { lac: 65534, cell: 4294967295, signal: 52 }];
  const n0 = google.calls.length;

  lbs(T1);
  let h = await waitFor((x) => x.device.cellPos?.lat != null);
  assert.deepEqual([h.device.cellPos.lat, h.device.cellPos.lon, h.device.cellPos.accM, h.device.cellPos.via], [23.6512, 87.1402, 1250, 'cells'], 'rough position from the towers');
  assert.equal(google.calls.length, n0 + 1, 'Google asked once');
  const sent = google.calls.at(-1);
  assert.match(sent.url, /key=test-geo-key/);
  assert.equal(sent.body.radioType, 'lte');
  assert.equal(sent.body.considerIp, false, 'never a guess from the internet address');
  assert.deepEqual(sent.body.cellTowers.map((c) => [c.mobileCountryCode, c.mobileNetworkCode, c.locationAreaCode, c.cellId, c.signalStrength]), [[405, 51, 849, 16273923, -100], [405, 51, 849, 16274023, -108]], 'the empty tower slot is left out');
  assert.equal(h.cellFix.on, true);
  assert.ok(!h.device.lastPos?.t, 'a rough position is never taken as a GPS position');

  // The same towers again: the kept answer is used and Google is not asked.
  const t1 = +new Date(h.device.cellPos.t);
  await sleep(20);
  lbs(T1);
  h = await waitFor((x) => +new Date(x.device.cellPos.t) > t1);
  assert.ok(+new Date(h.device.cellPos.t) > t1, 'refreshed from the kept answer');
  assert.equal(google.calls.length, n0 + 1, 'towers do not move: no second lookup');

  // Towers Google does not know: asked once, then remembered as unknown.
  lbs([{ lac: 1, cell: 404404, signal: 90 }]);
  await waitFor(() => google.calls.length > n0 + 1);
  assert.equal(google.calls.length, n0 + 2);
  lbs([{ lac: 1, cell: 404404, signal: 90 }]);
  await settle();
  await sleep(150);
  assert.equal(google.calls.length, n0 + 2, 'an unknown set is not asked again at once');
  assert.equal((await page()).device.cellPos.lat, 23.6512, 'the last good rough position stays');

  // The daily limit: 0 switches lookups off.
  ok(await owner.put('/api/admin/settings', { cellFixPerDay: 0 }), 'lookups off');
  lbs([{ lac: 849, cell: 16274033, signal: 99 }]);
  await settle();
  await sleep(150);
  assert.equal(google.calls.length, n0 + 2, 'no lookups when switched off');
  ok(await owner.put('/api/admin/settings', { cellFixPerDay: 1000 }), 'lookups on');

  // With a fresh GPS fix there is nothing to work out.
  s.write(topin.buildGps({ time: Date.now(), lat: A.lat, lon: A.lon, speed: 12, course: 90 }));
  await settle();
  lbs([{ lac: 849, cell: 16274055, signal: 95 }]);
  await settle();
  await sleep(150);
  assert.equal(google.calls.length, n0 + 2, 'no lookup while GPS is fresh');
  s.destroy();
});

test('v5.9.2: delete a tracker and add it back with one tap; codes skip the ones in use after a clean-out', async () => {
  const IMEI9 = luhnImei('86124567894612');
  const made = ok(await owner.post('/api/admin/devices', { imei: IMEI9, model: 'G50M-L', simNumber: '9000000099' }), 'tracker').item;
  ok(await owner.del(`/api/admin/devices/${made._id}`, {}), 'delete');
  let list = ok(await owner.get('/api/admin/devices'), 'trackers');
  assert.ok(!list.items.some((x) => x._id === made._id), 'off the list');
  const gone = list.removed.find((x) => x._id === made._id);
  assert.ok(gone, 'under deleted trackers');
  assert.equal(gone.code, made.code);
  assert.equal(gone.simNumber, '9000000099');
  assert.ok(gone.removedAt, 'with the time it was deleted');

  // It reports again: the heard list says which deleted tracker it is.
  const s = await tracker();
  s.write(topin.buildLogin(IMEI9));
  await settle();
  list = ok(await owner.get('/api/admin/devices'), 'trackers');
  assert.equal(list.unknown.find((u) => u.key === IMEI9)?.was?.code, made.code, 'heard, and known as the deleted one');

  assert.equal((await control.post(`/api/admin/devices/${made._id}/back`, {})).status, 403, 'the control room cannot add it back');
  const back = ok(await owner.post(`/api/admin/devices/${made._id}/back`, {}), 'add back');
  assert.equal(back.back, true);
  assert.equal(back.item.code, made.code, 'the same code');
  assert.equal(back.item.active, true);
  assert.equal(back.item.status, 'FREE');
  assert.equal(back.item.simNumber, '9000000099', 'its SIM number kept');
  assert.equal((await owner.post(`/api/admin/devices/${made._id}/back`, {})).status, 409, 'added back once only');
  list = ok(await owner.get('/api/admin/devices'), 'trackers');
  assert.ok(list.items.some((x) => x._id === made._id), 'on the list again');
  assert.ok(!list.removed.some((x) => x._id === made._id), 'off the deleted list');
  assert.ok(!list.unknown.some((u) => u.key === IMEI9), 'off the heard list');
  const h = ok(await owner.get(`/api/admin/devices/${made._id}/history`), 'tracker page');
  assert.deepEqual(h.custody.slice(0, 2).map((c) => c.action), ['ADDED_BACK', 'REMOVED']);

  // After the data is cleared the code counter starts again: codes in use, live or deleted, are skipped.
  ok(await owner.del(`/api/admin/devices/${made._id}`, {}), 'delete again');
  const all = (await db.collection('devices').find({}, { projection: { code: 1 } }).toArray()).map((d) => d.code);
  await db.collection('counters').updateOne({ key: 'device' }, { $set: { seq: 0 } });
  const fresh = ok(await owner.post('/api/admin/devices', { imei: luhnImei('86124567894620') }), 'a new tracker after the counter went back').item;
  assert.ok(!all.includes(fresh.code), `a free code, not a second ${fresh.code}`);
  assert.match(fresh.code, /^VG-\d{4}$/);
  ok(await owner.post(`/api/admin/devices/${made._id}/back`, {}), 'and back again');
  s.destroy();
});

test('v5.5: the Android app keeps its push address, and one phone alerts one person', async () => {
  const token = 'ExponentPushToken[abcdefghij0123456789]';
  assert.equal((await control.post('/api/push/app', { token: 'not-a-push-address' })).status, 400, 'a wrong address is refused');
  assert.equal(ok(await control.post('/api/push/app', { token, device: 'Test phone' }), 'register').phones, 1);
  assert.equal(ok(await control.post('/api/push/app', { token, device: 'Test phone' }), 'register again').phones, 1, 'the same phone is kept once');
  // Someone else signs in on that phone: its alerts go to them from now on.
  assert.equal(ok(await owner.post('/api/push/app', { token, device: 'Test phone' }), 'another person on that phone').phones, 1);
  assert.equal((await control.post('/api/push/test')).status, 400, 'the first person no longer has that phone');
  ok(await owner.post('/api/push/app/remove', { token }), 'signing out removes it');
  const me = await db.collection('users').findOne({ username: 'owner' });
  assert.equal((me?.appTokens || []).length, 0, 'no phone left for the owner');
});

test('the activity log is complete and its chain verifies', async () => {
  const v = ok(await owner.get('/api/admin/audit/verify'), 'verify');
  assert.equal(v.ok, true);
  assert.ok(v.count >= 25, `audit records: ${v.count}`);
  await db.collection('auditlogs').updateOne({ seq: 5 }, { $set: { summary: 'edited by hand' } });
  const broken = ok(await owner.get('/api/admin/audit/verify'), 'verify');
  assert.equal(broken.ok, false);
  assert.equal(broken.brokenAt, 5);
});
