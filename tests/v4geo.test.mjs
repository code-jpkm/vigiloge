import test from 'node:test';
import assert from 'node:assert/strict';
import { inPolygon, inZone, polygonCircle, distM } from '../lib/geo.js';

// An L-shaped yard: a plain circle around it would wrongly take in the empty corner.
const L = [[23.60, 87.10], [23.60, 87.12], [23.61, 87.12], [23.61, 87.11], [23.62, 87.11], [23.62, 87.10]];

test('free-shape zones: inside, outside and the empty corner of an L', () => {
  assert.equal(inPolygon({ lat: 23.605, lon: 87.105 }, L), true);
  assert.equal(inPolygon({ lat: 23.615, lon: 87.105 }, L), true);
  assert.equal(inPolygon({ lat: 23.615, lon: 87.115 }, L), false, 'the cut-out corner is outside');
  assert.equal(inPolygon({ lat: 23.63, lon: 87.105 }, L), false);
  const z = { ...polygonCircle(L), points: L };
  assert.equal(inZone({ lat: 23.615, lon: 87.115 }, z), false);
  assert.equal(inZone({ lat: 23.605, lon: 87.115 }, z), true);
});

test('round zones still work, with a margin', () => {
  const z = { lat: 23.6, lon: 87.1, radiusM: 300 };
  const p = { lat: 23.6027, lon: 87.1 };
  assert.ok(distM(p, z) > 290 && distM(p, z) < 310);
  assert.equal(inZone({ lat: 23.601, lon: 87.1 }, z), true);
  assert.equal(inZone({ lat: 23.604, lon: 87.1 }, z), false);
  assert.equal(inZone({ lat: 23.604, lon: 87.1 }, z, 200), true);
});

test('the circle kept with a free shape covers every corner', () => {
  const c = polygonCircle(L);
  for (const [lat, lon] of L) assert.ok(distM({ lat, lon }, c) <= c.radiusM + 1);
  assert.ok(c.radiusM >= 50);
});
