// "Is this stop a traffic jam?" Two kinds of evidence:
//  1. other tracked trucks standing in a queue around the same place
//  2. live traffic from the Google Routes API (only when GOOGLE_MAPS_API_KEY is set)
import { env } from './env.js';
import { Trip, Position } from './models.js';
import { distM, decodePolyline, pointAlong, nearestOnLine } from '../lib/geo.js';

export const trafficStatus = () => ({ google: !!env('GOOGLE_MAPS_API_KEY'), tomtom: !!env('TOMTOM_API_KEY'), osrm: env('OSRM_URL', 'https://router.project-osrm.org') !== 'off' });

/** TomTom live traffic for the road at one point: a jam when cars move at a third of free-flow speed or less. */
async function tomtomEvidence(point) {
  const key = env('TOMTOM_API_KEY');
  if (!key) return null;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 6000);
  try {
    const r = await fetch(`https://api.tomtom.com/traffic/services/4/flowSegmentData/absolute/10/json?point=${point.lat},${point.lon}&unit=KMPH&key=${encodeURIComponent(key)}`, { signal: ctrl.signal });
    if (!r.ok) return null;
    return readTomtom(await r.json());
  } catch {
    return null;
  } finally { clearTimeout(timer); }
}
/** Exported for the tests. */
export function readTomtom(j) {
  const f = j?.flowSegmentData;
  if (!f || !(f.freeFlowSpeed > 0)) return null;
  if (f.roadClosure) return { jam: true, km: 1, source: 'TomTom live traffic: the road is closed' };
  const ratio = (f.currentSpeed || 0) / f.freeFlowSpeed;
  if (ratio <= 0.35 && (f.confidence ?? 1) >= 0.5) return { jam: true, km: 1, source: `TomTom live traffic: ${Math.round(f.currentSpeed)} km/h where it is usually ${Math.round(f.freeFlowSpeed)}` };
  return { jam: false, source: `TomTom live traffic shows the road moving at ${Math.round(f.currentSpeed)} km/h` };
}

/** How far a point is from the nearest road (OSRM "nearest"). Used where no approved route is drawn. */
export async function offRoadM(point) {
  const base = env('OSRM_URL', 'https://router.project-osrm.org');
  if (base === 'off') return null;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 5000);
  try {
    const r = await fetch(`${base.replace(/\/+$/, '')}/nearest/v1/driving/${point.lon},${point.lat}?number=1`, { signal: ctrl.signal });
    if (!r.ok) return null;
    const j = await r.json();
    const d = j?.waypoints?.[0]?.distance;
    return Number.isFinite(d) ? Math.round(d) : null;
  } catch {
    return null;
  } finally { clearTimeout(timer); }
}

async function fleetEvidence(trip, point, S, refTime) {
  const others = await Trip.find({ status: 'RUNNING', sim: !!trip.sim, _id: { $ne: trip._id } }).select('lastPos plate').lean();
  const near = others.filter((o) => o.lastPos?.t && Math.abs(refTime - +o.lastPos.t) <= 10 * 60000 && (o.lastPos.speed ?? 0) <= 10 && distM(o.lastPos, point) <= S.jamRadiusM);
  if (near.length < 2) return null;
  let spread = 0;
  const pts = [point, ...near.map((o) => o.lastPos)];
  for (const a of pts) for (const b of pts) spread = Math.max(spread, distM(a, b));
  // Trucks bunched at one spot are not a queue: that pattern is itself suspicious.
  if (spread < 250) return null;
  return { jam: true, km: Math.max(0.3, +(spread / 1000).toFixed(1)), source: `${near.length} other tracked trucks are also stuck here` };
}

async function googleEvidence(point, ahead) {
  const key = env('GOOGLE_MAPS_API_KEY');
  if (!key || !ahead) return null;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 6000);
  try {
    const ll = (p) => ({ location: { latLng: { latitude: p.lat, longitude: p.lon } } });
    const r = await fetch('https://routes.googleapis.com/directions/v2:computeRoutes', {
      method: 'POST',
      signal: ctrl.signal,
      headers: {
        'content-type': 'application/json',
        'X-Goog-Api-Key': key,
        'X-Goog-FieldMask': 'routes.duration,routes.staticDuration,routes.distanceMeters,routes.polyline.encodedPolyline,routes.travelAdvisory.speedReadingIntervals',
      },
      body: JSON.stringify({ origin: ll(point), destination: ll(ahead), travelMode: 'DRIVE', routingPreference: 'TRAFFIC_AWARE', extraComputations: ['TRAFFIC_ON_POLYLINE'] }),
    });
    if (!r.ok) return null;
    const route = (await r.json())?.routes?.[0];
    if (!route) return null;
    return readGoogleRoute(route);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Measures the slow stretch that starts at the truck. Exported for the tests. */
export function readGoogleRoute(route) {
  const pts = decodePolyline(route.polyline?.encodedPolyline || '');
  const intervals = route.travelAdvisory?.speedReadingIntervals || [];
  let jamM = 0;
  let sawJam = false;
  let covered = 0;
  for (const iv of intervals) {
    const s = iv.startPolylinePointIndex || 0;
    const e = iv.endPolylinePointIndex ?? s;
    let len = 0;
    for (let i = s + 1; i <= e && i < pts.length; i++) len += distM({ lat: pts[i - 1][0], lon: pts[i - 1][1] }, { lat: pts[i][0], lon: pts[i][1] });
    if (iv.speed === 'TRAFFIC_JAM' || iv.speed === 'SLOW') {
      jamM += len;
      if (iv.speed === 'TRAFFIC_JAM') sawJam = true;
    } else if (covered + len > 400 || jamM > 0) break; // normal traffic again: the slow stretch has ended
    covered += len;
  }
  const dur = parseFloat(route.duration) || 0;
  const free = parseFloat(route.staticDuration) || 0;
  const slowRatio = free > 0 ? dur / free : 1;
  if ((sawJam && jamM >= 200) || (jamM >= 500 && slowRatio >= 1.8)) {
    return { jam: true, km: +(jamM / 1000).toFixed(1), source: 'Google live traffic' };
  }
  return { jam: false, source: 'Google live traffic shows the road moving' };
}

/** How many other tracked trucks drove past this spot at normal speed in the 20 minutes before refTime. */
async function passedHere(trip, point, refTime) {
  const box = 0.002; // about 200 m
  const rows = await Position.find({
    t: { $gte: new Date(refTime - 20 * 60000), $lte: new Date(refTime) }, speed: { $gte: 20 },
    lat: { $gte: point.lat - box, $lte: point.lat + box }, lon: { $gte: point.lon - box, $lte: point.lon + box },
  }).select('tripId lat lon').limit(2000).lean();
  return new Set(rows.filter((r) => r.tripId && String(r.tripId) !== String(trip._id) && distM(r, point) <= 200).map((r) => String(r.tripId))).size;
}

/**
 * Looks for jam evidence around a stopped truck. `route` is the approved route (or null).
 * A truck parked away from its route is never treated as "in a jam".
 */
export async function jamEvidence({ trip, point, route, S, refTime }) {
  if (trip.sim && trip.engine?.simJam) return { jam: true, km: trip.engine.simJam, source: 'practice traffic data' };
  let ahead = null;
  if (route?.points?.length > 1) {
    const near = nearestOnLine(point, route.points);
    if (near.d > (route.corridorM || S.corridorM)) return { jam: false, source: 'truck is off the approved route' };
    ahead = pointAlong(route.points, near.alongM + 3000);
  } else if (trip.to?.lat != null) ahead = { lat: trip.to.lat, lon: trip.to.lon };
  const fleet = await fleetEvidence(trip, point, S, refTime);
  if (fleet) return fleet;
  const passed = trip.sim ? 0 : await passedHere(trip, point, refTime).catch(() => 0);
  const moving = passed ? `${passed} other tracked truck${passed > 1 ? 's' : ''} passed this spot at normal speed in the last 20 minutes` : '';
  if (!trip.sim) {
    const g = (await googleEvidence(point, ahead)) || (await tomtomEvidence(point));
    if (g) return g.jam || !moving ? g : { ...g, source: `${g.source}; ${moving}` };
  }
  return { jam: false, source: moving || (trafficStatus().google || trafficStatus().tomtom ? 'no traffic data' : 'live traffic is not connected') };
}
