// Practice mode: drives a pretend truck along a trip so staff can see how each kind of event looks,
// without any hardware. It only works for trackers marked "simulated", and those trips are marked as
// practice everywhere. Time is sped up, so a 25-minute stop takes seconds.
import { Trip, Device, Route, Zone } from '../models.js';
import { ingest } from './ingest.js';
import { tickTrip, withTrip } from './rules.js';
import { distM, lineLengthM, pointAlong, bearing, offset, nearestOnLine, inZone as inZoneOf } from '../../lib/geo.js';

export const SCENARIOS = {
  normal: 'Clean trip: drives straight to the destination',
  stop: 'Unexplained stop: halts 25 minutes on the open road',
  short: 'Pilferage pattern: five short halts of 3 minutes',
  jam: 'Traffic jam: held 25 minutes in a reported jam, inching forward like the trucks around it',
  stuck: 'False jam claim: a jam is reported, but this truck does not inch forward at all',
  crawl: 'Crawling: rolls at walking pace for 15 minutes with no jam',
  rest: 'Rest place: halts 25 minutes inside an authorised rest place',
  red: 'Red zone: halts inside a red zone',
  deviation: 'Leaves the approved route and stops',
  removed: 'Tracker is pulled off the truck',
  silent: 'Tracker goes silent for an hour',
  leave: 'Reaches the destination, then drives away',
};

const sims = new Map();
const SPEED = 40; // km/h
const STEP = 20; // seconds of pretend time per GPS point

// The first stretch of open road at or after fromM: outside every zone and clear of both sites.
function openRoad(path, lenM, fromM, zones, trip) {
  for (let m = fromM; m < lenM * 0.9; m += 400) {
    const p = pointAlong(path, m);
    const inZone = zones.some((z) => inZoneOf(p, z, 150));
    const atSite = distM(p, trip.from) <= (trip.from.radiusM || 300) + 300 || distM(p, trip.to) <= (trip.to.radiusM || 300) + 300;
    if (!inZone && !atSite) return m;
  }
  return fromM;
}

export const simList = () => [...sims.values()].map((s) => ({ tripId: s.tripId, scenario: s.scenario, factor: s.factor, progress: Math.round((s.posM / s.lenM) * 100), state: s.phase, simNow: s.now }));

export function stopSim(tripId) {
  const s = sims.get(String(tripId));
  if (!s) return false;
  clearInterval(s.timer);
  sims.delete(String(tripId));
  return true;
}

export async function startSim({ tripId, scenario = 'stop', factor = 60 }) {
  if (!SCENARIOS[scenario]) throw new Error('Unknown practice scenario.');
  const trip = await Trip.findById(tripId).lean();
  if (!trip || trip.status !== 'RUNNING') throw new Error('Pick a trip that is on the way.');
  const dev = await Device.findById(trip.deviceId).lean();
  if (!dev?.simulated || !trip.sim) throw new Error('Practice runs only work for trips on a simulated tracker.');
  stopSim(tripId);

  let path = [[trip.from.lat, trip.from.lon], [trip.to.lat, trip.to.lon]];
  const route = trip.routeId ? await Route.findById(trip.routeId).lean() : null;
  if (route?.points?.length > 1) path = [[trip.from.lat, trip.from.lon], ...route.points, [trip.to.lat, trip.to.lon]];
  let lenM = lineLengthM(path);
  const zones = await Zone.find({ active: true }).lean();

  // Where the event happens: by default 40% of the way; for zone scenarios, beside the nearest matching zone.
  let eventM = openRoad(path, lenM, lenM * 0.4, zones, trip);
  let via = null;
  const wantZone = { rest: 'REST', red: 'RED' }[scenario];
  if (wantZone) {
    const z = zones.filter((x) => x.kind === wantZone).map((x) => ({ x, n: nearestOnLine(x, path) })).sort((a, b) => a.n.d - b.n.d)[0];
    if (!z) throw new Error(`Add a ${wantZone === 'REST' ? 'rest place' : 'red zone'} on the Places screen first.`);
    // Go through the middle of the zone so the stop happens inside it.
    const before = path.slice(0, z.n.i + 1);
    const after = path.slice(z.n.i + 1);
    path = [...before, [z.x.lat, z.x.lon], ...after];
    lenM = lineLengthM(path);
    eventM = nearestOnLine(z.x, path).alongM;
    via = z.x.name;
  }
  if (scenario === 'deviation') {
    const at = pointAlong(path, eventM);
    const ahead = pointAlong(path, eventM + 500);
    const side = offset(at, 4000, (bearing(at, ahead) + 90) % 360);
    const n = nearestOnLine(at, path);
    path = [...path.slice(0, n.i + 1), [at.lat, at.lon], [side.lat, side.lon]];
    lenM = lineLengthM(path);
    eventM = lenM;
  }

  const s = {
    tripId: String(tripId), key: dev.imei || dev.altId, scenario, factor: Math.max(1, Math.min(600, Number(factor) || 60)),
    path, lenM, posM: 0, now: Date.now(), phase: 'driving', eventM, via, waitSec: 0, shortLeft: scenario === 'short' ? 5 : 0, done: false, busy: false,
  };
  await withTrip(tripId, (t) => { t.engine.simJam = ['jam', 'stuck'].includes(scenario) ? 1.2 : null; });

  const emit = async (speed, extra = {}) => {
    const p = pointAlong(s.path, s.posM);
    const wobble = speed === 0 ? 0.00003 : 0;
    await ingest({
      key: s.key, protocol: 'simulator', kind: 'position', absoluteTime: true, time: s.now, now: s.now,
      lat: p.lat + (Math.random() - 0.5) * wobble, lon: p.lon + (Math.random() - 0.5) * wobble, speed, course: 0, valid: true, battery: 86, ...extra,
    });
  };

  const step = async () => {
    s.now += STEP * 1000;
    if (s.phase === 'waiting') {
      s.waitSec -= STEP;
      s.creepIn = (s.creepIn ?? 240) - STEP;
      // In a real jam the queue inches forward every few minutes.
      if (s.scenario === 'jam' && s.creepIn <= 0) { s.creepIn = 240; s.posM = Math.min(s.lenM, s.posM + 22); await emit(2); } else if (s.scenario !== 'silent') await emit(0);
      if (s.waitSec <= 0) s.phase = s.scenario === 'deviation' ? 'ended' : 'driving';
    } else if (s.phase === 'crawling') {
      s.waitSec -= STEP;
      s.posM = Math.min(s.lenM, s.posM + (6 / 3.6) * STEP);
      await emit(6);
      if (s.waitSec <= 0) s.phase = 'driving';
    } else if (s.phase === 'driving') {
      s.posM = Math.min(s.lenM, s.posM + (SPEED / 3.6) * STEP);
      const hit = !s.done && s.posM >= s.eventM;
      if (hit && s.scenario === 'short') {
        s.posM = s.eventM;
        s.shortLeft--;
        s.eventM = openRoad(s.path, s.lenM, s.eventM + 2500, zones, trip);
        if (s.shortLeft <= 0) s.done = true;
        s.phase = 'waiting';
        s.waitSec = 180;
        await emit(0);
      } else if (hit && s.scenario === 'crawl') {
        s.done = true;
        s.phase = 'crawling';
        s.waitSec = 900;
        await emit(6);
      } else if (hit && ['stop', 'jam', 'stuck', 'rest', 'red', 'deviation', 'silent'].includes(s.scenario)) {
        s.posM = Math.min(s.eventM, s.lenM);
        s.done = true;
        s.phase = 'waiting';
        s.waitSec = s.scenario === 'silent' ? 3600 : s.scenario === 'red' ? 360 : 1500;
        await emit(0);
      } else if (hit && s.scenario === 'removed') {
        s.done = true;
        await emit(SPEED, { alarm: 'removal' });
      } else await emit(s.posM >= s.lenM ? 0 : SPEED);
      if (s.posM >= s.lenM && s.phase === 'driving') {
        if (s.scenario === 'leave' && !s.left) {
          // sit at the gate for two minutes, then drive back out
          s.left = true;
          for (let i = 0; i < 6; i++) { s.now += STEP * 1000; await emit(0); }
          s.path = [...s.path].reverse();
          s.posM = 0;
          s.lenM = Math.min(s.lenM, 3000);
        } else s.phase = 'ended';
      }
    }
    await tickTrip(s.tripId, s.now);
  };

  s.timer = setInterval(async () => {
    if (s.busy) return;
    s.busy = true;
    try {
      const steps = Math.max(1, Math.round(s.factor / STEP));
      for (let i = 0; i < steps && s.phase !== 'ended'; i++) await step();
      if (s.phase === 'ended') stopSim(s.tripId);
      else {
        const t = await Trip.findById(s.tripId).select('status').lean();
        if (!t || !['RUNNING', 'ARRIVED'].includes(t.status)) stopSim(s.tripId);
      }
    } catch (e) {
      console.error('[simulator]', e.message);
      stopSim(s.tripId);
    } finally {
      s.busy = false;
    }
  }, 1000);
  sims.set(s.tripId, s);
  return { tripId: s.tripId, scenario, via };
}
