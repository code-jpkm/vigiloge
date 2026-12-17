import test from 'node:test';
import assert from 'node:assert/strict';
import { distM, segDist, nearestOnLine, pointAlong, lineLengthM, simplify, decodePolyline, windowState, offset, bearing } from '../lib/geo.js';
import { readGoogleRoute } from '../server/traffic.js';

const A = { lat: 23.6236, lon: 87.1146 };
const B = { lat: 23.535, lon: 87.292 };

test('distances', () => {
  const d = distM(A, B);
  assert.ok(d > 20000 && d < 21500, `A-B ${d}`);
  assert.ok(Math.abs(distM({ lat: 0, lon: 0 }, { lat: 0, lon: 1 }) - 111195) < 200);
  const mid = { lat: (A.lat + B.lat) / 2 + 0.01, lon: (A.lon + B.lon) / 2 };
  const s = segDist(mid, A, B);
  assert.ok(s.d > 800 && s.d < 1200 && s.t > 0.4 && s.t < 0.6, JSON.stringify(s));
});

test('lines: nearest point, walking along, thinning', () => {
  const line = [[A.lat, A.lon], [23.58, 87.2], [B.lat, B.lon]];
  const len = lineLengthM(line);
  const half = pointAlong(line, len / 2);
  const n = nearestOnLine(half, line);
  assert.ok(n.d < 5 && Math.abs(n.alongM - len / 2) < 20);
  const off = offset(half, 700, (bearing(A, B) + 90) % 360);
  assert.ok(Math.abs(nearestOnLine(off, line).d - 700) < 60);
  const dense = Array.from({ length: 200 }, (_, i) => [A.lat + ((B.lat - A.lat) * i) / 199, A.lon + ((B.lon - A.lon) * i) / 199]);
  assert.equal(simplify(dense, 20).length, 2);
});

test('Google encoded line and traffic reading', () => {
  const pts = decodePolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@');
  assert.deepEqual(pts.map((p) => p.map((v) => +v.toFixed(3))), [[38.5, -120.2], [40.7, -120.95], [43.252, -126.453]]);
  const jam = readGoogleRoute({ polyline: { encodedPolyline: '_p~iF~ps|U_ulLnnqC_mqNvxq`@' }, duration: '900s', staticDuration: '300s', travelAdvisory: { speedReadingIntervals: [{ startPolylinePointIndex: 0, endPolylinePointIndex: 1, speed: 'TRAFFIC_JAM' }, { startPolylinePointIndex: 1, endPolylinePointIndex: 2, speed: 'NORMAL' }] } });
  assert.equal(jam.jam, true);
  assert.ok(jam.km > 200);
  const clear = readGoogleRoute({ polyline: { encodedPolyline: '_p~iF~ps|U_ulLnnqC_mqNvxq`@' }, duration: '300s', staticDuration: '300s', travelAdvisory: { speedReadingIntervals: [{ startPolylinePointIndex: 0, endPolylinePointIndex: 2, speed: 'NORMAL' }] } });
  assert.equal(clear.jam, false);
});

test('no-entry hours, including windows that cross midnight (Indian time)', () => {
  const ist = 330;
  const at = (h, m) => Date.UTC(2026, 11, 8, h, m) - ist * 60000;
  const w = [{ from: '08:00', to: '11:00' }, { from: '22:00', to: '05:00' }];
  assert.equal(windowState(at(9, 30), w, ist).active, true);
  assert.equal(windowState(at(9, 30), w, ist).endsInMin, 90);
  assert.equal(windowState(at(23, 15), w, ist).active, true);
  assert.equal(windowState(at(3, 0), w, ist).active, true);
  const after = windowState(at(11, 12), w, ist);
  assert.equal(after.active, false);
  assert.equal(after.sinceEndMin, 12);
});
