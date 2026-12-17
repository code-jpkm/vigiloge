// Check-posts and weigh points along an approved route: each gets an expected time, worked out from the distance
// along the route and the average speed. A truck that is late at one raises an alert; a truck that is already past
// one without ever having been inside it took a way around it.
import { Trip, Route, Zone } from '../models.js';
import { nearestOnLine } from '../../lib/geo.js';
import { withTrip, raise } from './rules.js';
const clock = (ms, tz) => new Date(ms + tz * 60000).toISOString().slice(11, 16);

const plain = (list) => (list || []).map((x) => (x.toObject ? x.toObject() : x));

/** Called for every position: remembers the check-posts the truck has been inside. */
export function notePassed(trip, p, zones, inZone) {
  const cp = zones.find((z) => (z.kind === 'CHECKPOST' || z.kind === 'WEIGH') && inZone(p, z));
  if (cp && !(trip.passedChecks || []).some((x) => String(x.zoneId) === String(cp._id))) {
    trip.passedChecks = [...plain(trip.passedChecks), { zoneId: cp._id, name: cp.name, at: new Date(p.t) }];
  }
}

/** The check-posts on a route, in order, with their distance along it. */
export function checksOnRoute(route, zones) {
  return zones.filter((z) => z.kind === 'CHECKPOST' || z.kind === 'WEIGH')
    .map((z) => ({ z, near: nearestOnLine(z, route.points) }))
    .filter((x) => x.near.d <= Math.max(400, (x.z.radiusM || 0) + 150))
    .sort((a, b) => a.near.alongM - b.near.alongM)
    .map((x) => ({ id: String(x.z._id), name: x.z.name, alongM: x.near.alongM }));
}

export async function watchCheckpoints(now, S) {
  const trips = await Trip.find({ status: 'RUNNING', sim: { $ne: true }, routeId: { $ne: null }, startedAt: { $ne: null } }).select('routeId startedAt lastPos passedChecks engine.minAlongM').lean();
  if (!trips.length) return;
  const zones = await Zone.find({ active: true, kind: { $in: ['CHECKPOST', 'WEIGH'] } }).lean();
  if (!zones.length) return;
  const routes = new Map((await Route.find({ _id: { $in: [...new Set(trips.map((t) => String(t.routeId)))] } }).select('points').lean()).map((r) => [String(r._id), r]));
  for (const t of trips) {
    const route = routes.get(String(t.routeId));
    if (!route?.points?.length) continue;
    const passed = new Set((t.passedChecks || []).map((x) => String(x.zoneId)));
    const here = t.lastPos?.lat != null ? nearestOnLine(t.lastPos, route.points) : null;
    for (const c of checksOnRoute(route, zones)) {
      if (passed.has(c.id)) continue;
      // Only check-posts still ahead of the truck when it was first seen on the route.
      const seenFrom = t.engine?.minAlongM;
      if (seenFrom == null || seenFrom > c.alongM - 500) continue;
      const due = +new Date(t.startedAt) + ((c.alongM / 1000) / S.avgSpeedKmh) * 3600000;
      const beyond = here && here.d <= 1500 && here.alongM > c.alongM + 1500;
      if (beyond) {
        await withTrip(t._id, async (trip) => { await raise(trip, { type: 'CHECKPOINT_SKIPPED', key: c.id, severity: 'ALERT', title: `Went past "${c.name}" without going through it`, text: 'The truck is already beyond this check-post on the route but was never inside it: it may have taken a way around it.', at: now }); return trip; }).catch(() => {});
      } else if (now > due + S.checkpointLateMin * 60000) {
        await withTrip(t._id, async (trip) => { await raise(trip, { type: 'CHECKPOINT_LATE', key: c.id, severity: 'ALERT', title: `Not yet at "${c.name}" - expected by ${clock(due, S.tzOffsetMin)}`, text: `Worked out from the distance along the route at ${S.avgSpeedKmh} km/h. Check where the truck is and call the driver.`, at: now }); return trip; }).catch(() => {});
      }
    }
  }
}
