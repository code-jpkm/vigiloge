import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { scoreTrip, etaOf, reviewOf } from '../server/brain.js';
import { readSmsPosition } from '../server/adapters.js';
import { readTomtom } from '../server/traffic.js';

const S = { stopLimitMin: 15, signalLostMin: 15, nightFrom: '23:00', nightTo: '05:00', tzOffsetMin: 330, avgSpeedKmh: 30 };
const noon = Date.UTC(2026, 11, 9, 6, 30);

test('brain: risk rises with open alerts, standing, a silent tracker and the trained model', () => {
  const calm = scoreTrip({ trip: { status: 'RUNNING', lastPos: { t: new Date(noon - 60000) }, engine: {} }, alerts: [], model: { p: 0.05 }, eta: { lateMin: 0 }, S, now: noon });
  assert.equal(calm.level, 'LOW');
  const bad = scoreTrip({
    trip: { status: 'RUNNING', lastPos: { t: new Date(noon - 25 * 60000) }, engine: { anchor: { t: new Date(noon - 40 * 60000) }, limit: 15 } },
    alerts: [{ status: 'OPEN', severity: 'CRITICAL', title: 'Unexplained stop - 40 min', call: { mismatch: 'reason does not fit' } }],
    model: { p: 0.7, why: ['Night start'] }, eta: { lateMin: 90 }, S, now: noon,
  });
  assert.equal(bad.level, 'CRITICAL');
  assert.equal(bad.score, 100);
  assert.ok(bad.reasons.some((r) => /standing 40 min/.test(r)));
  assert.ok(bad.reasons.some((r) => /tracker silent 25 min/.test(r)));
});

test('brain: arrival time from the distance still to go and the speed learnt on that way', () => {
  const trip = { lastPos: { lat: 23.6, lon: 87.1 }, to: { lat: 23.6, lon: 87.4 }, fromSiteId: 'a', toSiteId: 'b' };
  const L = { ways: new Map([['a>b', { n: 10, kmh: 25 }]]) };
  const e = etaOf(trip, S, null, L);
  assert.ok(e.remainingKm > 35 && e.remainingKm < 45, `${e.remainingKm}`);
  assert.equal(e.kmh, 25);
  assert.equal(e.learnt, true);
  assert.ok(Math.abs(e.minutesLeft - (e.remainingKm / 25) * 60) < 1);
  const plain = etaOf(trip, S, null, { ways: new Map() });
  assert.equal(plain.kmh, 30);
  assert.equal(plain.learnt, false);
});

test('brain: a finished trip is inspected as clean, review or suspicious', () => {
  const L = { ways: new Map([['a>b', { n: 20, p50: 120, p90: 150 }]]), transporters: new Map([['T1', { n: 30, mean: 0.2, sd: 0.1 }]]) };
  const m = { gpsKm: 60, transitMin: 125, unexplainedMin: 0, sopPct: 100 };
  const clean = reviewOf({ fromSiteId: 'a', toSiteId: 'b', distanceKm: 58, transporterName: 'T1', tolerancePct: 0.5, unload: { shortPct: 0.25, shortKg: 70, withinTolerance: true } }, m, L, []);
  assert.equal(clean.verdict, 'CLEAN');
  const sus = reviewOf({ fromSiteId: 'a', toSiteId: 'b', distanceKm: 58, transporterName: 'T1', tolerancePct: 0.5, unload: { shortPct: 2.1, shortKg: 600, withinTolerance: false }, idCheck: { markOk: false } }, { ...m, transitMin: 260, unexplainedMin: 45 }, L, [{ severity: 'CRITICAL' }]);
  assert.equal(sus.verdict, 'SUSPICIOUS');
  assert.ok(sus.reasons.some((r) => /over the 0.5% allowed/.test(r)));
  assert.ok(sus.reasons.some((r) => /took 260 min/.test(r)));
});

test('positions read out of tracker SMS messages', () => {
  assert.deepEqual(readSmsPosition('lat:22.572645 long:88.363892 speed:12.5 T:26/12/09 10:12 http://maps.google.com/maps?q=22.572645,88.363892'), { lat: 22.572645, lon: 88.363892, speed: 12.5, imei: null });
  const b = readSmsPosition('Lat:N23.5212,Lon:E87.3011,Speed:0 IMEI:864205051234567');
  assert.equal(b.lat, 23.5212);
  assert.equal(b.lon, 87.3011);
  assert.equal(b.imei, '864205051234567');
  assert.equal(readSmsPosition('Your balance is Rs 23.50'), null);
});

test('TomTom traffic: a road moving at a third of its usual speed is a jam', () => {
  assert.equal(readTomtom({ flowSegmentData: { currentSpeed: 8, freeFlowSpeed: 50, confidence: 0.9 } }).jam, true);
  assert.equal(readTomtom({ flowSegmentData: { currentSpeed: 42, freeFlowSpeed: 50, confidence: 0.9 } }).jam, false);
  assert.equal(readTomtom({ flowSegmentData: { roadClosure: true, freeFlowSpeed: 50 } }).jam, true);
});

test('Twilio callbacks are accepted only with a valid signature', async () => {
  process.env.TWILIO_AUTH_TOKEN = 'test-token-123';
  process.env.PUBLIC_URL = 'https://vig.example.com';
  const { validTwilio } = await import('../server/telephony.js');
  const body = { CallSid: 'CA1', Digits: '2' };
  const url = 'https://vig.example.com/api/hooks/voice/twilio/answer?a=abc';
  const sig = crypto.createHmac('sha1', 'test-token-123').update(url + 'CallSidCA1' + 'Digits2').digest('base64');
  assert.equal(validTwilio({ headers: { 'x-twilio-signature': sig }, originalUrl: '/api/hooks/voice/twilio/answer?a=abc', body }), true);
  assert.equal(validTwilio({ headers: { 'x-twilio-signature': sig }, originalUrl: '/api/hooks/voice/twilio/answer?a=xyz', body }), false);
  assert.equal(validTwilio({ headers: {}, originalUrl: '/x', body }), false);
});
