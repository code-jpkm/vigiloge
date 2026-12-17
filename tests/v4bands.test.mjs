import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTimeBands, timeBandAt, parseKmBands, kmBandAt, toleranceFor } from '../lib/bands.js';

const ist = (hh, mm, month = 0) => Date.UTC(2026, month, 10, hh, mm) - 330 * 60000;

test('stop limits by hour of day (Indian time)', () => {
  const b = parseTimeBands('06:00-10:00=20, 17:00-21:00=15; junk, 23:00-02:00=5');
  assert.equal(b.length, 3);
  assert.equal(timeBandAt(b, ist(7, 30)), 20);
  assert.equal(timeBandAt(b, ist(18, 0)), 15);
  assert.equal(timeBandAt(b, ist(12, 0)), null);
  assert.equal(timeBandAt(b, ist(1, 0)), 5, 'a band across midnight');
});

test('shortage allowed by distance and in the rainy months', () => {
  const S = { defaultTolerancePct: 0.5, toleranceBands: '0-50=0.5, 50-150=0.8, 150-2000=1.0', monsoonExtraPct: 0.3, tzOffsetMin: 330 };
  assert.deepEqual(parseKmBands(S.toleranceBands).map((x) => x.v), [0.5, 0.8, 1.0]);
  assert.equal(kmBandAt(parseKmBands(S.toleranceBands), 70), 0.8);
  assert.equal(toleranceFor({ materialPct: 0.5, km: 30, at: ist(10, 0, 1), S }), 0.5);
  assert.equal(toleranceFor({ materialPct: 0.5, km: 120, at: ist(10, 0, 1), S }), 0.8, 'longer trip, larger allowance');
  assert.equal(toleranceFor({ materialPct: 1.2, km: 120, at: ist(10, 0, 1), S }), 1.2, 'the material’s own if larger');
  assert.equal(toleranceFor({ materialPct: 0.5, km: 120, at: ist(10, 0, 6), S }), 1.1, 'July adds the rainy-month extra');
});

import { readSlip } from '../lib/slip.js';
test('weights read off weighbridge slip text', () => {
  const a = readSlip('SHREE BALAJI WEIGH BRIDGE\nSLIP NO: 4471\nVEHICLE WB23C4567\nGROSS WT : 40,200 KG\nTARE WT : 12,000 KG\nNET WT : 28,200 KG');
  assert.deepEqual(a, { grossKg: 40200, tareKg: 12000, netKg: 28200, slipNo: '4471' });
  const b = readSlip('Ticket No. RB-22\nGross 39.40 T\nTare 12.00 T');
  assert.equal(b.grossKg, 39400);
  assert.equal(b.tareKg, 12000);
  assert.equal(b.netKg, 27400);
  assert.equal(b.slipNo, 'RB-22');
  assert.equal(readSlip('hello world').grossKg, null);
  assert.equal(readSlip('GROSS 900 TARE 40000').grossKg, null, 'impossible figures are not used');
});
