// Runs the tracker decoders against real packet samples (tests/samples/*.txt,
// taken from the public Traccar test suite) and against known reference vectors.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { crcItu } from '../server/gateway/crc.js';
import * as gt06 from '../server/gateway/gt06.js';
import * as jt808 from '../server/gateway/jt808.js';
import * as h02 from '../server/gateway/h02.js';
import * as topin from '../server/gateway/topin.js';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'samples');
const lines = (f) => fs.readFileSync(path.join(dir, f), 'utf8').split('\n').map((s) => s.trim()).filter(Boolean);
const okPos = (p) => Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180 && p.time > Date.UTC(2010, 0, 1) && p.time < Date.UTC(2046, 0, 1);

test('CRC matches the GT06 reference vectors', () => {
  assert.equal(crcItu(Buffer.from('05010001', 'hex')), 0xd9dc);
  assert.equal(crcItu(Buffer.from('0d0101234567890123450001', 'hex')), 0x8cdd);
});

test('GT06 login and location from the protocol manual', () => {
  const login = gt06.decodeFrame(Buffer.from('78780d01012345678901234500018cdd0d0a', 'hex'));
  assert.equal(login.kind, 'login');
  assert.equal(login.imei, '123456789012345');
  assert.equal(login.crcOk, true);
  assert.equal(login.reply.toString('hex'), '787805010001d9dc0d0a');
  const loc = gt06.decodeFrame(Buffer.from('78781f120b081d112e10cf027ac7eb0c46584900148f01cc00287d001fb8000380810d0a', 'hex'));
  assert.equal(loc.kind, 'position');
  assert.ok(Math.abs(loc.lat - 23.111682) < 0.001, 'lat ' + loc.lat);
  assert.ok(Math.abs(loc.lon - 114.409285) < 0.001, 'lon ' + loc.lon);
  assert.equal(loc.valid, true);
  assert.equal(loc.time, Date.UTC(2011, 7, 29, 17, 46, 16));
});

test('GT06 real-world samples decode without errors', () => {
  const stats = { frames: 0, crcOk: 0, login: 0, position: 0, status: 0, other: 0, alarms: 0 };
  for (const hex of lines('gt06.txt')) {
    const { frames } = gt06.splitFrames(Buffer.from(hex, 'hex'));
    for (const f of frames) {
      const m = gt06.decodeFrame(f);
      stats.frames++;
      if (m.crcOk) stats.crcOk++;
      stats[m.kind] = (stats[m.kind] || 0) + 1;
      if (m.alarm) stats.alarms++;
      if (m.kind === 'position') assert.ok(okPos(m), 'implausible position in ' + hex);
      if (m.kind === 'login') assert.match(m.imei, /^\d{14,16}$/);
    }
  }
  console.log('gt06', JSON.stringify(stats));
  assert.ok(stats.frames >= 150);
  assert.ok(stats.position >= 50, 'positions decoded: ' + stats.position);
  assert.ok(stats.login >= 3);
});

test('GT06 round trip with the built-in tracker imitator', () => {
  const t = Date.UTC(2026, 11, 8, 6, 30, 0);
  const stream = Buffer.concat([
    gt06.buildLogin('864205051234567', 1),
    gt06.buildLocation({ time: t, lat: 23.5421, lon: 87.3012, speed: 42, course: 271 }, 2),
    gt06.buildHeartbeat({ batteryLevel: 3 }, 3),
    gt06.buildAlarm({ time: t, lat: 23.5421, lon: 87.3012, alarmCode: 0x18 }, 4),
  ]);
  const { frames, rest } = gt06.splitFrames(stream);
  assert.equal(frames.length, 4);
  assert.equal(rest.length, 0);
  const [a, b, c, d] = frames.map(gt06.decodeFrame);
  assert.equal(a.imei, '864205051234567');
  assert.ok(b.crcOk && Math.abs(b.lat - 23.5421) < 1e-5 && Math.abs(b.lon - 87.3012) < 1e-5);
  assert.equal(b.speed, 42);
  assert.equal(b.course, 271);
  assert.equal(b.time, t);
  assert.equal(c.kind, 'status');
  assert.equal(c.battery, 50);
  assert.equal(d.kind, 'position');
  assert.equal(d.alarm, 'removal');
});

test('GT06 frames split correctly when they arrive in pieces', () => {
  const a = gt06.buildLogin('864205051234567', 1);
  const b = gt06.buildLocation({ lat: 22.57, lon: 88.36 }, 2);
  const all = Buffer.concat([a, b]);
  const first = gt06.splitFrames(all.subarray(0, a.length + 7));
  assert.equal(first.frames.length, 1);
  const second = gt06.splitFrames(Buffer.concat([first.rest, all.subarray(a.length + 7)]));
  assert.equal(second.frames.length, 1);
  assert.equal(gt06.decodeFrame(second.frames[0]).kind, 'position');
});

test('JT808 real-world samples decode without errors', () => {
  const stats = { frames: 0, crcOk: 0, position: 0, positions: 0, login: 0, heartbeat: 0, other: 0, bad: 0 };
  for (const hex of lines('jt808.txt')) {
    if (!/^7e/i.test(hex)) continue;
    const { frames } = jt808.splitFrames(Buffer.from(hex, 'hex'));
    for (const f of frames) {
      const m = jt808.decodeFrame(f);
      stats.frames++;
      if (m.crcOk) stats.crcOk++;
      stats[m.kind] = (stats[m.kind] || 0) + 1;
      for (const p of m.positions || []) {
        stats.positions++;
        assert.ok(Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180);
      }
    }
  }
  console.log('jt808', JSON.stringify(stats));
  assert.ok(stats.frames >= 40);
  assert.ok(stats.positions >= 25, 'positions decoded: ' + stats.positions);
});

test('JT808 round trip and reply', () => {
  const t = Date.UTC(2026, 11, 8, 6, 30, 0);
  const f = jt808.buildLocationFrame('13800138000', { time: t, lat: 23.5421, lon: 87.3012, speed: 37.5, course: 90, tzOffsetMin: 480 });
  const { frames } = jt808.splitFrames(f);
  const m = jt808.decodeFrame(frames[0]);
  assert.equal(m.kind, 'position');
  assert.equal(m.id, '13800138000');
  assert.ok(m.crcOk);
  assert.equal(m.positions[0].speed, 37.5);
  assert.equal(m.positions[0].time, t + 480 * 60000);
  const reply = jt808.decodeFrame(jt808.splitFrames(m.replies[0]).frames[0]);
  assert.equal(reply.type, 0x8001);
  assert.ok(reply.crcOk);
});

test('H02 text samples decode without errors', () => {
  let positions = 0;
  for (const s of lines('h02.txt')) {
    if (!s.startsWith('*')) continue;
    const { frames } = h02.splitFrames(Buffer.from(s, 'latin1'));
    for (const f of frames) {
      const m = h02.decodeFrame(f);
      for (const p of m.positions || []) {
        positions++;
        assert.ok(Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180, s);
      }
    }
  }
  console.log('h02 positions', positions);
  assert.ok(positions >= 20);
  const m = h02.decodeFrame(Buffer.from('*HQ,353505910449999,V1,052825,A,2239.4210,N,11400.8825,E,0.00,348,180814,FFFFFBFF#'));
  assert.equal(m.kind, 'position');
  assert.ok(Math.abs(m.positions[0].lat - 22.657017) < 1e-4);
  assert.equal(m.positions[0].time, Date.UTC(2014, 7, 18, 5, 28, 25));
});

// ---- Topin / 365GPS (G50M-L magnetic tracker, A50): examples from the vendor's protocol sheet ------------
const H = (hex) => Buffer.from(hex.replace(/\s+/g, ''), 'hex');
const one = (hex) => {
  const { frames, rest } = topin.splitFrames(H(hex));
  assert.equal(frames.length, 1, hex);
  assert.equal(rest.length, 0, hex);
  return topin.decodeFrame(frames[0]);
};

test('Topin (365GPS) packets from the protocol sheet decode, and get the answers the tracker waits for', () => {
  const login = one('7878 0A 01 0123456789012345 01 0D0A');
  assert.equal(login.kind, 'login');
  assert.equal(login.imei, '123456789012345');
  const [ack, clock] = login.reply;
  assert.equal(ack.toString('hex'), '78780a01010d0a', 'login accepted, with its own length byte');
  assert.match(clock.toString('hex'), /^78780730[0-9a-f]{14}0d0a$/, 'and the time sent straight after');

  const gps = one('7878 12 10 0A03170F3217 9C 026B3F3E 0C22AD65 1F 3460 0D0A');
  assert.equal(gps.kind, 'position');
  assert.ok(Math.abs(gps.lat - (22 + 32.7658 / 60)) < 1e-5, 'lat ' + gps.lat); // 22 degrees 32.7658 minutes north
  assert.ok(gps.lon > 113 && gps.lon < 114, 'lon ' + gps.lon); // east
  assert.equal(gps.speed, 31);
  assert.equal(gps.course, 96);
  assert.equal(gps.valid, true);
  assert.equal(gps.sats, 12);
  assert.equal(gps.time, Date.UTC(2010, 2, 23, 15, 50, 23));
  assert.equal(gps.reply.toString('hex'), '787812100a03170f32170d0a', 'answer: its length byte, protocol number and packet time');
  assert.equal(one('7878 12 11 0A03170F3217 9C 026B3F3E 0C22AD65 1F 3460 0D0A').reply.toString('hex'), '787812110a03170f32170d0a', 'saved-offline GPS answered too');

  const high = one('7878 15 10 120B05030D24 98 03807720 0BE2078F 00 3400 0064 10 0D0A');
  assert.equal(high.altitude, 100);
  assert.deepEqual(high.alarms, ['lowBattery']);
  assert.equal(high.alarm, 'lowBattery');

  const status = one('7878 06 13 55 23 08 03 0D0A');
  assert.equal(status.kind, 'status');
  assert.equal(status.battery, 85);
  assert.equal(status.reply.toString('hex'), '78780613552308030d0a', 'status is answered with the same packet');
  assert.equal(one('7878 07 13 55 23 08 03 64 0D0A').signal, 100);
  assert.equal(one('7878 0A13 424008196400041F 01 0D0A').charging, true);
  assert.equal(one('7878 0A13 424008196400041F 00 0D0A').charging, false);

  const wifi = one('7878 03 69 160413031849 1475905BD30E25 001E10BBF7635D 14759006E62656 05 01CC00 28660F2132 28660F1F28 28660EA81E 2866107314 28660F2014 0D0A');
  assert.equal(wifi.kind, 'lbs');
  assert.equal(wifi.wifi.length, 3);
  assert.equal(wifi.wifi[0].mac, '14:75:90:5b:d3:0e');
  assert.deepEqual(wifi.cells[0], { mcc: 460, mnc: 0, lac: 10342, cell: 3873, signal: -50 });
  assert.equal(wifi.cells.length, 5);
  assert.equal(wifi.reply.toString('hex'), '787803691604130318490d0a');
  const lte = one('7878 03 18 160413031849 1475905BD30E25 001E10BBF7635D 14759006E62656 04 01CC00 000028660090DF425F 000028660090DF576C 000028660094875667 00002866009CA15667 00 0D0A');
  assert.deepEqual(lte.cells[0], { mcc: 460, mnc: 0, lac: 10342, cell: 9494338, signal: -95 });
  assert.equal(lte.reply.toString('hex'), '787803181604130318490d0a');
  const offline = one('7878 00 17 170622123031 07 01cc00 11aeaad432 11aeaad432 11aeaad432 11aeaad432 11aeaad432 11aeaad432 11aeaad432 0d0a');
  assert.equal(offline.cells.length, 7);
  assert.equal(offline.reply.toString('hex'), '787800171706221230310d0a');

  const time = one('7878 01 30 0D0A');
  assert.equal(time.kind, 'time');
  assert.equal(time.reply.length, 13);
  assert.equal(time.reply.subarray(0, 4).toString('hex'), '78780730');
  assert.equal(time.reply.readUInt16BE(4), new Date().getUTCFullYear());

  assert.equal(one('7878 01 08 0D0A').reply, null, 'heartbeat needs no answer');
  assert.equal(one('7878 15 B3 3132333435363738393031323334353637383930 0D0A').iccid, '12345678901234567890');
  assert.equal(one('7878 01 99 0D0A').alarm, 'sos');
  assert.equal(one('7878 03 98 0050 0D0A').reply.toString('hex'), '7878039800500d0a');
});

test('Topin: a real 365GPS login is answered the way these trackers accept it', () => {
  // Login as real trackers send it (length byte 0D; sample from Traccar's tests). Traccar answers
  // 78780d01010d0a and then the time, and the tracker goes on to send its SIM number and status.
  const login = one('78780d0103593390754169634d0d0a');
  assert.equal(login.kind, 'login');
  assert.equal(login.imei, '359339075416963');
  assert.equal(login.reply.length, 2);
  assert.equal(login.reply[0].toString('hex'), '78780d01010d0a');
  const t = login.reply[1];
  assert.equal(t.subarray(0, 4).toString('hex'), '78780730');
  const sent = Date.UTC(t.readUInt16BE(4), t[6] - 1, t[7], t[8], t[9], t[10]);
  assert.ok(Math.abs(sent - Date.now()) < 5000, 'the time is now, in UTC');
  assert.equal(topin.sniff(H('78780d0108612456789456120c0d0a')), 'topin', 'a G50M-L login is told apart from GT06');
});

test('Topin frames are cut right when joined, split in pieces, or with 0D 0A inside the data', () => {
  const parts = [
    topin.buildLogin('861245678945618'),
    topin.buildTimeRequest(),
    // 13 November, 10:13:10 - the date itself holds 0D 0A twice
    topin.buildGps({ time: Date.UTC(2026, 10, 13, 10, 13, 10), lat: 23.6236, lon: 87.1146, speed: 13, course: 10 }),
    topin.buildStatus({ battery: 13, version: 10, zone: 13, interval: 10 }),
    topin.buildLbs({ cells: [{ lac: 0x0d0a, cell: 0x0d0a, signal: 13 }, { lac: 2001, cell: 3002 }], wifi: [{ mac: '0d:0a:0d:0a:0d:0a', signal: 70 }] }),
    topin.buildGps({ time: Date.now(), lat: 23.535, lon: 87.292, altitude: 80, alarm: 0x10 }, { offline: true }),
    topin.buildHeartbeat(),
    topin.buildLbs({ cells: [{ lac: 10342, cell: 9494338 }], fourG: true }),
  ];
  const all = Buffer.concat(parts);
  const whole = topin.splitFrames(all);
  assert.equal(whole.rest.length, 0);
  assert.deepEqual(whole.frames.map((f) => f.toString('hex')), parts.map((p) => p.toString('hex')));
  const gps = topin.decodeFrame(whole.frames[2]);
  assert.equal(gps.time, Date.UTC(2026, 10, 13, 10, 13, 10));
  assert.ok(Math.abs(gps.lat - 23.6236) < 1e-5 && Math.abs(gps.lon - 87.1146) < 1e-5);
  assert.deepEqual(topin.decodeFrame(whole.frames[4]).cells[0], { mcc: 404, mnc: 45, lac: 0x0d0a, cell: 0x0d0a, signal: -13 });
  assert.equal(topin.decodeFrame(whole.frames[5]).offline, true);
  // The same stream cut at every possible place gives the same frames.
  for (let cut = 1; cut < all.length; cut++) {
    const a = topin.splitFrames(all.subarray(0, cut));
    const b = topin.splitFrames(Buffer.concat([a.rest, all.subarray(cut)]));
    assert.deepEqual([...a.frames, ...b.frames].map((f) => f.toString('hex')), parts.map((p) => p.toString('hex')), `cut at ${cut}`);
  }
  // Noise before a frame is skipped.
  const noisy = topin.splitFrames(Buffer.concat([Buffer.from('00ff1234', 'hex'), parts[0]]));
  assert.equal(noisy.frames[0].toString('hex'), parts[0].toString('hex'));
});

test('GT06 and Topin trackers are told apart by their first packet', () => {
  assert.equal(topin.sniff(H('7878 0A 01 0123456789012345 01 0D0A')), 'topin');
  assert.equal(topin.sniff(topin.buildLogin('861245678945618')), 'topin');
  assert.equal(topin.sniff(H('78780d01012345678901234500018cdd0d0a')), 'gt06', 'GT06 login with its checksum');
  assert.equal(topin.sniff(gt06.buildLogin('864205051234563', 1)), 'gt06');
  assert.equal(topin.sniff(H('787805')), null, 'too few bytes yet');
  // Every GT06 login in the real-world samples is still taken as GT06.
  let logins = 0;
  for (const hex of lines('gt06.txt')) {
    const b = Buffer.from(hex, 'hex');
    if (b[0] !== 0x78 || b[3] !== 0x01) continue;
    const { frames } = gt06.splitFrames(b);
    if (!frames[0] || !gt06.decodeFrame(frames[0]).crcOk) continue;
    logins++;
    assert.equal(topin.sniff(b), 'gt06', hex);
  }
  assert.ok(logins >= 3, `GT06 logins checked: ${logins}`);
});

test('Topin round trip with the built-in imitator', () => {
  const t = Date.UTC(2026, 11, 17, 6, 30, 0);
  const m = topin.decodeFrame(topin.buildGps({ time: t, lat: -23.5, lon: -46.6, speed: 54, course: 270 }));
  assert.equal(m.kind, 'position');
  assert.equal(m.time, t);
  assert.ok(Math.abs(m.lat + 23.5) < 1e-5 && Math.abs(m.lon + 46.6) < 1e-5, 'south and west');
  assert.equal(m.speed, 54);
  assert.equal(m.course, 270);
  const nofix = topin.decodeFrame(topin.buildGps({ time: t, lat: 23.5, lon: 87.3, valid: false }));
  assert.equal(nofix.valid, false);
  const st = topin.decodeFrame(topin.buildStatus({ battery: 62, charging: true }));
  assert.equal(st.battery, 62);
  assert.equal(st.charging, true);
  assert.equal(topin.buildLocateNow().toString('hex'), '787801800d0a');
  assert.equal(topin.buildUploadInterval(80).toString('hex'), '7878039700500d0a');
});
