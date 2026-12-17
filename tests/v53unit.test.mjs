// v5.3 pieces that need no server: the driving score, "could it be luck", the tracker's engine command
// and its answer, and Hidden patterns finding an unmarked place where trucks stand and come in short.
import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { drivingOf, drivingTotal } from '../lib/driving.js';
import * as gt06 from '../server/gateway/gt06.js';
import * as jt808 from '../server/gateway/jt808.js';
import { createMemDb } from '../scripts/memdb.mjs';

test('driving score: smooth driving scores high, hard brakes and speeding pull it down', () => {
  const run = (shape) => {
    const pts = [];
    let t = Date.parse('2026-12-01T10:00:00Z'), lon = 87.1;
    for (let i = 0; i < 180; i++) {
      t += 10000;
      const { speed, course = 90 } = shape(i);
      lon += ((speed / 3.6) * 10) / 101000;
      pts.push({ t: new Date(t), lat: 23.6, lon, speed, course });
    }
    return drivingOf(pts, { limitKmh: 60 });
  };
  const smooth = run((i) => ({ speed: Math.min(45, i * 3) }));
  assert.ok(smooth.score >= 95, `smooth ${smooth.score}`);
  assert.equal(smooth.brakes, 0);
  const rough = run((i) => ({ speed: i % 20 === 10 ? 5 : i > 120 ? 75 : 55, course: i % 30 === 15 ? 160 : 90 }));
  assert.ok(rough.brakes >= 3, `brakes ${rough.brakes}`);
  assert.ok(rough.turns >= 1, `turns ${rough.turns}`);
  assert.ok(rough.overMin >= 5, `over ${rough.overMin}`);
  assert.ok(rough.score < smooth.score - 20, `rough ${rough.score}`);
  assert.equal(drivingOf([{ t: new Date(), lat: 1, lon: 1, speed: 0 }]), null, 'too few points to judge');
  const all = drivingTotal([smooth, rough]);
  assert.ok(all.score < smooth.score && all.score > rough.score);
});

test('engine command frames: GT06 text command and its answer, JT808 terminal control', () => {
  const f = gt06.buildCommand('RELAY,1#', 7);
  assert.equal(f[0], 0x78);
  assert.equal(f[3], 0x80);
  assert.ok(f.includes(Buffer.from('RELAY,1#')));
  const { frames } = gt06.splitFrames(gt06.buildReply('Cut off the fuel supply: Success!', 8));
  const m = gt06.decodeFrame(frames[0]);
  assert.equal(m.kind, 'reply');
  assert.equal(m.text, 'Cut off the fuel supply: Success!');
  assert.equal(m.crcOk, true);
  const c = jt808.buildControl({ idHex: '013912345678', v2019: false, version: 0 }, 0x64);
  assert.equal(c[0], 0x7e);
  assert.equal(c.readUInt16BE(1), 0x8105);
});

test('hidden patterns: an unmarked place where trucks stand and come in short is found, with a red-area button', async () => {
  const mem = createMemDb();
  const port = await mem.listen(0);
  await mongoose.connect(`mongodb://127.0.0.1:${port}/patterns`);
  try {
    const { Trip, Stop, Site, Zone } = await import('../server/models.js');
    const { findPatterns, chanceOfLuck } = await import('../server/patterns.js');
    assert.equal(+chanceOfLuck(3, 3, 0.5).toFixed(4), 0.125);
    assert.equal(chanceOfLuck(0, 10, 0.2), 1);
    const a = await Site.create({ name: 'Siding', kind: 'LOADING', lat: 23.6236, lon: 87.1146, radiusM: 300 });
    const b = await Site.create({ name: 'Plant', kind: 'UNLOADING', lat: 23.535, lon: 87.292, radiusM: 300 });
    await Zone.create({ name: 'Known red', kind: 'RED', lat: 23.6, lon: 87.15, radiusM: 300 });
    const spot = { lat: 23.5655, lon: 87.2441 };
    const now = Date.now();
    const trips = [], stops = [];
    for (let i = 0; i < 60; i++) {
      const stood = i % 5 === 0; // 12 trucks stand at the spot
      const short = stood ? i !== 15 && i !== 35 : i % 9 === 0; // 10 of the 12 come in short; few others do
      const id = new mongoose.Types.ObjectId();
      const at = new Date(now - (i + 1) * 3600000 * 20);
      trips.push({ _id: id, tripNo: `T-${i}`, status: 'COMPLETED', plate: `WB0${i % 6}A1234`, driverName: `D${i % 7}`, driverPhone: `98000000${String(i % 7).padStart(2, '0')}`, transporterName: 'X', fromSiteId: a._id, toSiteId: b._id, fromName: 'Siding', toName: 'Plant', weights: { netKg: 28000, grossKg: 40000, tareKg: 12000 }, unload: { at, netKg: short ? 27500 : 27950, shortKg: short ? 500 : 50, shortPct: short ? 1.79 : 0.18, withinTolerance: !short }, startedAt: at, createdAt: at });
      if (stood) stops.push({ tripId: id, startAt: at, endAt: new Date(+at + 20 * 60000), open: false, lat: spot.lat + (i % 3) * 0.0004, lon: spot.lon - (i % 2) * 0.0003, minutes: 20, verdict: 'UNEXPLAINED' });
    }
    await Trip.insertMany(trips);
    await Stop.insertMany(stops);
    const r = await findPatterns({ days: 90 });
    const card = r.items.find((c) => c.kind === 'SPOT');
    assert.ok(card, `cards: ${r.items.map((c) => c.kind).join(', ')}`);
    assert.match(card.title, /not marked as a red area/);
    assert.ok(card.k === 10 && card.n === 12, `${card.k} of ${card.n}`);
    assert.ok(card.actions.some((x) => x.label === 'Mark as red area' && x.href.startsWith('/admin/places?lat=')));
    assert.ok(card.luck.text.length > 5);
  } finally {
    await mongoose.disconnect();
    await mem.close();
  }
});
