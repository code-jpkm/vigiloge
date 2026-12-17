// Hidden patterns: what no single trip shows, found across all of them and told in plain words.
// Every finding becomes a card: a headline, what was seen, how likely it is to be luck, the trips behind it
// and what to do about it (mark a red area, blacklist, put on the watch list, open the full report).
// "Came in short" here always means short beyond the allowed limit at the unloading weighbridge.
import { Trip, Stop, Alert, Zone, Site, Material, Vehicle, Driver, Transporter, PatternAck } from './models.js';
import { getSettings } from './settings.js';
import { isLive } from './blacklist.js';
import { distM, inZone, windowState } from '../lib/geo.js';
import { formatPlate } from '../lib/plates.js';

const DAY = 86400000;
const WEEKDAY = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const P = (x) => `${Math.round(x * 100)}%`;
const times = (x) => `${x >= 9.5 ? Math.round(x) : x.toFixed(1).replace(/\.0$/, '')} times`;
const kgs = (n) => `${Math.round(n || 0).toLocaleString('en-IN')} kg`;
const inr = (n) => `₹${Math.round(n || 0).toLocaleString('en-IN')}`;
const dist = (m) => (m < 950 ? `${Math.max(50, Math.round(m / 50) * 50)} m` : `${(m / 1000).toFixed(1)} km`);
const mode = (list) => { const m = new Map(); let best = null, top = 0; for (const x of list) { if (x == null || x === '') continue; const n = (m.get(x) || 0) + 1; m.set(x, n); if (n > top) { top = n; best = x; } } return best; };
const quant = (list, q) => { const v = list.filter(Number.isFinite).sort((a, b) => a - b); if (!v.length) return null; const i = (v.length - 1) * q; const lo = Math.floor(i); return v[lo] + (v[Math.ceil(i)] - v[lo]) * (i - lo); };
const median = (list) => quant(list, 0.5);
const names = (list, n = 3) => { const u = [...new Set(list.filter(Boolean))]; return u.length <= n ? u.join(', ') : `${u.slice(0, n).join(', ')} and ${u.length - n} more`; };

/** The chance of seeing k or more short trips out of n by luck alone, when the usual share is p. */
export function chanceOfLuck(k, n, p) {
  if (k <= 0) return 1;
  if (k > n) return 0;
  const q = Math.min(0.999, Math.max(0.001, p));
  const lp = Math.log(q), lq = Math.log(1 - q);
  let lt = n * lq;
  let top = -Infinity;
  const terms = [];
  for (let i = 1; i <= n; i++) {
    lt += Math.log((n - i + 1) / i) + lp - lq;
    if (i >= k) { terms.push(lt); if (lt > top) top = lt; }
  }
  return Math.min(1, Math.exp(top) * terms.reduce((s, x) => s + Math.exp(x - top), 0));
}
/** How sure we are, in words people use. */
export function luckWords(p) {
  if (p < 1 / 5000) return { text: 'Less than 1 in 5,000', sure: 'Very sure' };
  const n = 1 / Math.max(p, 1e-9);
  const nice = n >= 1000 ? Math.round(n / 100) * 100 : n >= 100 ? Math.round(n / 10) * 10 : Math.max(2, Math.round(n));
  return { text: `About 1 in ${nice.toLocaleString('en-IN')}`, sure: p < 0.002 ? 'Very sure' : p < 0.01 ? 'Sure' : 'Fairly sure' };
}
// One-sided chance that a difference this big in average shortage is luck (normal approximation).
const normTail = (z) => { const t = 1 / (1 + 0.2316419 * Math.abs(z)); const d = 0.3989423 * Math.exp((-z * z) / 2); const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return z >= 0 ? p : 1 - p; };
function welch(a, b) {
  const m = (v) => v.reduce((s, x) => s + x, 0) / v.length;
  const vr = (v, mu) => v.reduce((s, x) => s + (x - mu) ** 2, 0) / Math.max(1, v.length - 1);
  const ma = m(a), mb = m(b);
  const se = Math.sqrt(vr(a, ma) / a.length + vr(b, mb) / b.length) || 1e-9;
  const t = (ma - mb) / se;
  return { ma, mb, t, p: normTail(t) };
}

/** Is this group clearly worse than usual? Returns the numbers when it is, null when it is not. */
function stand(n, k, usual, { minN = 4, minK = 3, lift = 1.6, gap = 0.12, maxP = 0.05 } = {}) {
  if (n < minN || k < minK) return null;
  const rate = k / n;
  if (rate < usual * lift || rate - usual < gap) return null;
  const p = chanceOfLuck(k, n, usual);
  return p <= maxP ? { n, k, rate, usual, lift: rate / Math.max(usual, 0.01), p } : null;
}

// Group points that lie within radiusM of each other (grid-indexed, so thousands of stops stay quick).
function clusters(points, radiusM) {
  const cell = radiusM / 111000;
  const grid = new Map();
  const out = [];
  for (const p of points) {
    const gy = Math.floor(p.lat / cell), gx = Math.floor(p.lon / cell);
    let best = null, bd = Infinity;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -2; dx <= 2; dx++) for (const c of grid.get(`${gy + dy}:${gx + dx}`) || []) { const d = distM(p, c); if (d < bd) { bd = d; best = c; } }
    if (best && bd <= radiusM) { best.items.push(p); const n = best.items.length; best.lat += (p.lat - best.lat) / n; best.lon += (p.lon - best.lon) / n; continue; }
    const c = { lat: p.lat, lon: p.lon, items: [p] };
    out.push(c);
    const key = `${gy}:${gx}`;
    if (!grid.has(key)) grid.set(key, []);
    grid.get(key).push(c);
  }
  return out;
}
function spotOf(items) {
  const lat = items.reduce((s, x) => s + x.lat, 0) / items.length, lon = items.reduce((s, x) => s + x.lon, 0) / items.length;
  const c = { lat: +lat.toFixed(5), lon: +lon.toFixed(5) };
  const r = quant(items.map((x) => distM(c, x)), 0.85) || 0;
  return { ...c, radiusM: Math.min(1500, Math.max(150, Math.round((r + 80) / 50) * 50)), points: items.slice(0, 80).map((x) => [+x.lat.toFixed(5), +x.lon.toFixed(5)]) };
}
const placeHref = (g, kind, name, note) => `/admin/places?lat=${g.lat}&lon=${g.lon}&kind=${kind}&r=${g.radiusM}&name=${encodeURIComponent(name.slice(0, 70))}&note=${encodeURIComponent(note.slice(0, 280))}`;

const cache = new Map();
export const forgetPatterns = () => cache.clear();
export async function cachedPatterns(days, fresh = false) {
  const hit = cache.get(days);
  if (!fresh && hit && Date.now() - hit.at < 10 * 60000) return hit.data;
  const data = await findPatterns({ days });
  cache.set(days, { at: Date.now(), data });
  return data;
}

export async function findPatterns({ days = 90, now = Date.now() } = {}) {
  const S = await getSettings();
  const all = await Trip.find({ sim: { $ne: true }, createdAt: { $gte: new Date(now - days * DAY) } })
    .select('tripNo status plate driverName driverPhone transporterId transporterName fromSiteId toSiteId fromName toName createdByName receive.byName bridge weights unload startedAt createdAt arrival.at materialId')
    .sort({ createdAt: -1 }).limit(30000).lean();
  const done = all.filter((t) => t.status === 'COMPLETED' && t.unload?.at && t.weights?.netKg > 0);
  const out = { days, at: new Date(now), trips: all.length, done: done.length, base: null, items: [], dismissed: [], pins: [] };
  if (done.length < 20) return { ...out, note: `Hidden patterns need at least 20 finished trips with both weighments. There are ${done.length} so far.` };

  const isShort = (t) => t.unload?.withinTolerance === false;
  const base = done.filter(isShort).length / done.length;
  out.base = base;
  const byId = new Map(done.map((t) => [String(t._id), t]));
  const ids = done.map((t) => t._id);
  const [stops, trackerAlerts, zones, sites, materials, acks] = await Promise.all([
    Stop.find({ tripId: { $in: ids }, verdict: { $nin: ['SITE', 'SHORT'] }, lat: { $ne: null } }).select('tripId lat lon minutes verdict startAt zoneName').lean(),
    Alert.find({ tripId: { $in: ids }, type: { $in: ['SIGNAL_LOST', 'TAMPER', 'DEVIATION'] }, lat: { $ne: null } }).select('tripId type lat lon at').lean(),
    Zone.find({ active: true }).select('name kind lat lon radiusM points maxMinutes nightMaxMinutes').lean(),
    Site.find().select('name lat lon radiusM').lean(),
    Material.find().select('ratePerTonne').lean(),
    PatternAck.find({ until: { $gt: new Date(now) } }).lean(),
  ]);
  const siteById = new Map(sites.map((s) => [String(s._id), s]));
  const rateOf = new Map(materials.map((m) => [String(m._id), m.ratePerTonne || 0]));
  const lossOf = (list) => list.filter(isShort).reduce((s, t) => { const kg = Math.max(0, t.unload?.shortKg || 0); s.kg += kg; s.rs += (kg / 1000) * (rateOf.get(String(t.materialId)) || 0); s.ids.push(String(t._id)); return s; }, { kg: 0, rs: 0, ids: [] });
  const night = (d) => windowState(+new Date(d), [{ from: S.nightFrom || '22:00', to: S.nightTo || '05:00' }], S.tzOffsetMin ?? 330).active;
  const atOf = (t) => t.startedAt || t.createdAt;
  const row = (t, extra) => ({ _id: t._id, tripNo: t.tripNo, plate: t.plate, driverName: t.driverName, at: atOf(t), shortKg: t.unload?.shortKg ?? null, shortPct: t.unload?.shortPct ?? null, short: isShort(t), ...(extra ? extra(t) : {}) });
  const rows = (list, extra) => [...list].sort((a, b) => (isShort(b) - isShort(a)) || (+new Date(atOf(b)) - +new Date(atOf(a)))).slice(0, 10).map((t) => row(t, extra));
  const red = zones.filter((z) => z.kind === 'RED');
  const rest = zones.filter((z) => z.kind === 'REST');
  // Places where trucks are told to wait: check-posts, check weighbridges, and the hold points of no-entry hours.
  const quiet = zones.filter((z) => z.kind === 'CHECKPOST' || z.kind === 'WEIGH' || z.kind === 'NOENTRY');
  const allowedHalt = (s) => ['REST', 'CHECKPOST', 'NOENTRY', 'ALLOWED'].includes(s.verdict);
  const dead = zones.filter((z) => z.kind === 'DEADZONE');
  const nearSite = (p) => sites.some((s) => distM(p, s) <= (s.radiusM || 300) + 500);
  const placeWords = (p, tripsHere) => {
    const to = siteById.get(mode(tripsHere.map((t) => String(t.toSiteId || ''))));
    const from = siteById.get(mode(tripsHere.map((t) => String(t.fromSiteId || ''))));
    const dTo = to ? distM(p, to) : Infinity, dFrom = from ? distM(p, from) : Infinity;
    const short = dTo === Infinity && dFrom === Infinity ? `near ${p.lat.toFixed(4)}, ${p.lon.toFixed(4)}` : dTo <= dFrom ? `${dist(dTo)} before ${to.name}` : `${dist(dFrom)} after ${from.name}`;
    const z = zones.filter((x) => !inZone(p, x)).map((x) => ({ x, d: distM(p, x) })).filter((x) => x.d <= 2500).sort((a, b) => a.d - b.d)[0];
    return { short, long: z ? `${short}, ${dist(z.d)} from ${z.x.name}` : short, dTo, to };
  };
  const tripsOf = (items) => [...new Set(items.map((s) => String(s.tripId)))].map((id) => byId.get(id)).filter(Boolean);

  const cards = [];
  const card = (c) => {
    const level = c.level || ((c.p ?? 1) < 0.005 && ((c.lift || 1) >= 2.2 || (c.loss?.rs || 0) >= 50000) ? 'high' : 'medium');
    const weight = { high: 300, medium: 200, low: 100 }[level];
    // Within a level, the findings you can act on at once come first: an unmarked theft spot before a weighbridge.
    const first = { SPOT: 40, LAST_STRETCH: 30, PAIR: 20, TRUCK_STEADY: 18, TRANSPORTER_WORSE: 16, DRIVER: 12, TRUCK: 12, REST: 10, WEIGHBRIDGE: 8, SILENT: 8, DETOUR: 8, TRANSPORTER: 6 }[c.kind] || 0;
    cards.push({ ...c, level, luck: c.p != null ? luckWords(c.p) : null, score: weight + first + Math.min(40, -Math.log10(Math.max(c.p ?? 0.5, 1e-12)) * 5) + Math.min(30, (c.lift || 1) * 4) + Math.min(20, (c.loss?.rs || 0) / 20000) });
  };
  const shortBars = (hereLabel, rate, usualLabel = 'All your trips', usual = base) => ({ what: 'Came in short beyond the limit', here: [hereLabel, rate], usual: [usualLabel, usual] });

  // 1. Places on the road where trucks stand and then come in short, that nobody has marked.
  const known = (s) => red.some((z) => inZone(s, z, 50)) || rest.some((z) => inZone(s, z, 50)) || quiet.some((z) => inZone(s, z, 50));
  const road = stops.filter((s) => !allowedHalt(s) && (s.minutes || 0) >= 5 && !nearSite(s) && !known(s));
  const spotCards = [];
  for (const c of clusters(road, 350)) {
    const here = tripsOf(c.items);
    const r = stand(here.length, here.filter(isShort).length, base, { maxP: 0.01 });
    if (!r) continue;
    const g = spotOf(c.items);
    const pw = placeWords(g, here);
    const mins = Math.round(median(c.items.map((s) => s.minutes || 0)) || 0);
    const atNight = c.items.filter((s) => night(s.startAt)).length;
    const loss = lossOf(here);
    const trucks = new Set(here.map((t) => t.plate)).size;
    const lastChance = pw.dTo <= 12000;
    spotCards.push(g);
    card({
      key: `SPOT:${g.lat.toFixed(3)},${g.lon.toFixed(3)}`, kind: 'SPOT', group: 'place', ...r, loss, spot: g,
      title: `Trucks that stand ${pw.short} come in short, and the spot is not marked as a red area`,
      story: `${here.length} loaded trucks stood here in the last ${days} days, usually for ${mins} minutes${atNight ? ` (${atNight} of the halts at night)` : ''}. ${r.k} of them reached the weighbridge short beyond the limit. That is ${P(r.rate)}, against ${P(base)} for all your trips.`,
      meaning: `A place where loaded trucks halt and then come in short is usually where material is taken off and sold.${lastChance && pw.to ? ` This one is the last place to do it before the weighbridge at ${pw.to.name}.` : ''} Mark it as a red area: the control room is told the moment a truck stops here, and the driver gets a call.`,
      bars: shortBars('Trucks that stood here', r.rate),
      facts: [['Where', pw.long], ['Trucks that stood here', `${here.length} trips · ${trucks} different trucks`], ['Usual halt', `${mins} min${atNight ? ` · ${atNight} at night` : ''}`], ['Short on those trips', `${kgs(loss.kg)}${loss.rs ? ` ≈ ${inr(loss.rs)}` : ''}`], ['Mostly', mode(here.map((t) => t.transporterName)) || '—']],
      trips: rows(here),
      actions: [
        { type: 'link', primary: true, label: 'Mark as red area', href: placeHref(g, 'RED', `Stop spot ${pw.short}`, `Found by Hidden patterns: ${r.k} of ${here.length} trucks that stood here came in short`) },
        { type: 'out', label: 'Open in Google Maps', href: `https://www.google.com/maps?q=${g.lat},${g.lon}` },
      ],
    });
  }

  // 2. Red areas that are already marked: are they in the right place?
  for (const z of red) {
    const inside = stops.filter((s) => inZone(s, z, 50));
    const here = tripsOf(inside);
    const r = stand(here.length, here.filter(isShort).length, base, { lift: 1.4, gap: 0.08, maxP: 0.05 });
    if (!r) continue;
    card({
      key: `REDOK:${z._id}`, kind: 'RED_OK', group: 'place', level: 'low', ...r, spot: { lat: z.lat, lon: z.lon, radiusM: z.radiusM || 300, points: inside.slice(0, 60).map((s) => [s.lat, s.lon]) },
      title: `Your red area "${z.name}" is in the right place`,
      story: `${here.length} trucks stopped inside it in the last ${days} days and ${r.k} of them came in short beyond the limit (${P(r.rate)}, against ${P(base)} for all trips).`,
      meaning: 'Keep it. Every stop here already raises an alert and a call to the driver.',
      bars: shortBars('Trucks that stopped here', r.rate), facts: [['Stops inside', String(inside.length)], ['Short on those trips', kgs(lossOf(here).kg)]], trips: rows(here), actions: [],
    });
  }

  // 3. Driver stops that are being misused.
  for (const z of rest) {
    const inside = stops.filter((s) => inZone(s, z, 50));
    if (inside.length < 4) continue;
    const allowed = (s) => (night(s.startAt) && z.nightMaxMinutes ? z.nightMaxMinutes : z.maxMinutes || 40);
    const over = inside.filter((s) => s.verdict === 'OVERSTAY' || (s.minutes || 0) > allowed(s));
    const overTrips = tripsOf(over), allTrips = tripsOf(inside);
    const ro = stand(overTrips.length, overTrips.filter(isShort).length, base, { minN: 3, minK: 2, maxP: 0.02 });
    const ra = ro ? null : stand(allTrips.length, allTrips.filter(isShort).length, base, { maxP: 0.01 });
    const g = { lat: z.lat, lon: z.lon, radiusM: z.radiusM || 250, points: inside.slice(0, 60).map((s) => [s.lat, s.lon]) };
    if (ro) {
      card({
        key: `REST:${z._id}`, kind: 'REST', group: 'place', ...ro, loss: lossOf(overTrips), spot: g,
        title: `Trucks that stay too long at the driver stop "${z.name}" come in short`,
        story: `${over.length} times a truck stayed longer than the ${z.maxMinutes || 40} minutes allowed${z.nightMaxMinutes ? ` (${z.nightMaxMinutes} at night)` : ''}, for ${Math.round(median(over.map((s) => s.minutes || 0)))} minutes on the usual day. ${ro.k} of those ${ro.n} trucks came in short beyond the limit: ${P(ro.rate)}, against ${P(base)} for all trips.`,
        meaning: 'A short meal stop is fine; a long one is time to unload material. Cut the allowed time, ask the control room to call at the first overstay, or make it a red area if it keeps happening.',
        bars: shortBars('Trucks that overstayed', ro.rate),
        facts: [['Overstays', `${over.length} (of ${inside.length} stops here)`], ['Usual overstay', `${Math.round(median(over.map((s) => s.minutes || 0)))} min`], ['At night', `${over.filter((s) => night(s.startAt)).length}`], ['Mostly', mode(overTrips.map((t) => t.transporterName)) || '—']],
        trips: rows(overTrips),
        actions: [{ type: 'link', primary: true, label: 'Change the allowed time', href: '/admin/places' }, { type: 'link', label: 'Make it a red area', href: placeHref(g, 'RED', `${z.name} (red)`, `Found by Hidden patterns: overstays here come in short ${P(ro.rate)} of the time`) }],
      });
    } else if (ra) {
      card({
        key: `REST:${z._id}`, kind: 'REST', group: 'place', ...ra, loss: lossOf(allTrips), spot: g,
        title: `Trucks that take their break at "${z.name}" come in short more than others`,
        story: `${ra.k} of the ${ra.n} trucks that halted here came in short beyond the limit (${P(ra.rate)}, against ${P(base)} for all trips), even when they kept to the allowed time.`,
        meaning: 'The halt itself may be where material is sold. Move the driver stop to a place your staff can see, or make this a red area.',
        bars: shortBars('Trucks that halted here', ra.rate), facts: [['Stops here', String(inside.length)], ['Usual halt', `${Math.round(median(inside.map((s) => s.minutes || 0)))} min`]], trips: rows(allTrips),
        actions: [{ type: 'link', primary: true, label: 'Make it a red area', href: placeHref(g, 'RED', `${z.name} (red)`, `Found by Hidden patterns: trucks that halt here come in short ${P(ra.rate)} of the time`) }],
      });
    }
  }

  // 4. Halts in the last stretch before the unloading site (when no single spot already explains them).
  for (const s of sites) {
    if (spotCards.some((g) => distM(g, s) <= 12000)) continue;
    const toHere = done.filter((t) => String(t.toSiteId) === String(s._id));
    if (toHere.length < 15) continue;
    const late = stops.filter((x) => { const t = byId.get(String(x.tripId)); if (!t || String(t.toSiteId) !== String(s._id)) return false; const d = distM(x, s); return d > (s.radiusM || 300) + 300 && d <= 10000 && !allowedHalt(x) && (x.minutes || 0) >= 5; });
    const lt = tripsOf(late);
    const ltSet = new Set(lt);
    const others = toHere.filter((t) => !ltSet.has(t));
    const usual = others.length ? others.filter(isShort).length / others.length : base;
    const r = stand(lt.length, lt.filter(isShort).length, usual, { maxP: 0.01 });
    if (!r) continue;
    const g = spotOf(late);
    card({
      key: `LAST:${s._id}`, kind: 'LAST_STRETCH', group: 'place', ...r, loss: lossOf(lt), spot: g,
      title: `Trucks that halt in the last 10 km before ${s.name} come in short ${times(r.lift)} as often`,
      story: `${r.n} trucks halted somewhere in the last 10 km before ${s.name} and ${r.k} of them came in short beyond the limit (${P(r.rate)}). Trucks that drove straight in came in short ${P(usual)} of the time.`,
      meaning: 'The last stretch before the weighbridge is the last chance to take material off. Ask the control room to call any truck that halts there, or mark the stretch as a red area.',
      bars: shortBars('Halted before arriving', r.rate, 'Drove straight in', usual), facts: [['Halts', String(late.length)], ['Usual halt', `${Math.round(median(late.map((x) => x.minutes || 0)))} min`]], trips: rows(lt),
      actions: [{ type: 'link', primary: true, label: 'Mark the stretch as red area', href: placeHref({ ...g, radiusM: Math.max(g.radiusM, 600) }, 'RED', `Last stretch before ${s.name}`, `Found by Hidden patterns: halts here come in short ${P(r.rate)} of the time`) }],
    });
  }

  // 5. Trucks, drivers and transporters that keep coming in short.
  const groupBy = (keyOf) => { const m = new Map(); for (const t of done) { const k = keyOf(t); if (!k) continue; if (!m.has(k)) m.set(k, []); m.get(k).push(t); } return m; };
  // The more trucks, drivers or pairs are looked at, the likelier one of them looks bad by plain chance, so the bar
  // rises with their number (a Bonferroni correction): a card needs to be that much less likely to be luck.
  const bar = (n) => Math.min(0.01, 0.05 / Math.max(1, n));
  const byPlate = groupBy((t) => t.plate), byPhone = groupBy((t) => t.driverPhone);
  const plateBar = bar([...byPlate.values()].filter((l) => l.length >= 4).length), phoneBar = bar([...byPhone.values()].filter((l) => l.length >= 4).length);
  for (const [plate, list] of byPlate) {
    const shortOnes = list.filter(isShort);
    const r = stand(list.length, shortOnes.length, base, { lift: 1.8, maxP: plateBar });
    if (!r) continue;
    const kg = shortOnes.map((t) => t.unload?.shortKg || 0);
    const p25 = quant(kg, 0.25), p75 = quant(kg, 0.75), med = median(kg);
    const steady = shortOnes.length >= 4 && med >= 80 && (p75 - p25) / med <= 0.4;
    const drivers = [...new Set(shortOnes.map((t) => t.driverName))];
    const who = mode(list.map((t) => t.transporterName));
    card({
      key: `TRUCK:${plate}`, kind: steady ? 'TRUCK_STEADY' : 'TRUCK', group: 'truck', ...r, loss: lossOf(list), subject: { kind: 'vehicle', id: plate },
      title: steady ? `${formatPlate(plate)} comes in short by about the same weight every time` : `${formatPlate(plate)} came in short on ${r.k} of its ${r.n} trips`,
      story: steady
        ? `On ${r.k} of its ${r.n} trips it was short beyond the limit, and most of those times by ${Math.round(p25)} to ${Math.round(p75)} kg, whoever drove it (${names(drivers)}). Your other trucks come in short ${P(base)} of the time, by amounts that change from trip to trip.`
        : `That is ${P(r.rate)} of its trips, against ${P(base)} for your whole fleet.${drivers.length >= 2 ? ` It happened with ${drivers.length} different drivers (${names(drivers)}), so the trouble follows the truck, not the driver.` : ` Every short trip had the same driver: ${drivers[0]}.`}`,
      meaning: steady
        ? 'A steady loss like this usually comes from the truck itself, not from roadside selling: water in the load, a false floor or a hidden tank, or an empty weight that has been changed. Weigh it empty on a trusted weighbridge and look under the body.'
        : 'Watch this truck closely: check its seal and photos at every gate, and weigh it empty now and then.',
      bars: shortBars('Its trips', r.rate),
      facts: [['Owner', who || '—'], ['Short trips', `${r.k} of ${r.n}`], [steady ? 'Usually short by' : 'Short on those trips', steady ? `${Math.round(p25)}–${Math.round(p75)} kg` : kgs(lossOf(list).kg)], ['Drivers on the short trips', names(drivers)]],
      trips: rows(list),
      actions: [{ type: 'report', label: 'Full report', href: `/reports/detail?kind=vehicle&id=${encodeURIComponent(plate)}&days=${days}` }, { type: 'watch', kind: 'vehicle', key: plate, label: 'Put on the watch list', reason: steady ? `Short by about the same weight every time (${Math.round(p25)}-${Math.round(p75)} kg)` : `Short on ${r.k} of ${r.n} trips` }, { type: 'blacklist', kind: 'VEHICLE', label: 'Blacklist', preset: { plate, reason: `Hidden patterns: short beyond the limit on ${r.k} of ${r.n} trips in ${days} days` } }],
    });
  }
  for (const [phone, list] of byPhone) {
    const shortOnes = list.filter(isShort);
    const r = stand(list.length, shortOnes.length, base, { lift: 1.8, maxP: phoneBar });
    if (!r) continue;
    const trucks = [...new Set(shortOnes.map((t) => formatPlate(t.plate)))];
    const name = mode(list.map((t) => t.driverName)) || phone;
    card({
      key: `DRIVER:${phone}`, kind: 'DRIVER', group: 'truck', ...r, loss: lossOf(list), subject: { kind: 'driver', id: phone },
      title: trucks.length >= 2 ? `${name} comes in short whichever truck he drives` : `${name} came in short on ${r.k} of his ${r.n} trips`,
      story: `${r.k} of his ${r.n} trips were short beyond the limit (${P(r.rate)}, against ${P(base)} for all drivers).${trucks.length >= 2 ? ` It happened with ${trucks.length} different trucks (${names(trucks)}), so the trouble follows the driver, not the truck.` : ''}`,
      meaning: trucks.length >= 2 ? 'When the loss moves with the driver from truck to truck, the driver is the one to look at. Talk to his transporter, keep him on the watch list, or blacklist him.' : 'Put him on the watch list so every one of his trips is checked closely at both gates.',
      bars: shortBars('His trips', r.rate, 'All drivers'),
      facts: [['Mobile', phone], ['Short trips', `${r.k} of ${r.n}`], ['Trucks on the short trips', names(trucks)], ['Short on those trips', kgs(lossOf(list).kg)]],
      trips: rows(list),
      actions: [{ type: 'report', label: 'Full report', href: `/reports/detail?kind=driver&id=${phone}&days=${days}` }, { type: 'watch', kind: 'driver', key: phone, label: 'Put on the watch list', reason: `Short on ${r.k} of ${r.n} trips${trucks.length >= 2 ? ' with different trucks' : ''}` }, { type: 'blacklist', kind: 'DRIVER', label: 'Blacklist', preset: { phone, name, reason: `Hidden patterns: short beyond the limit on ${r.k} of ${r.n} trips in ${days} days` } }],
    });
  }
  const cutAt = now - Math.min(30, Math.round(days / 3)) * DAY;
  for (const [name, list] of groupBy((t) => t.transporterName)) {
    const recent = list.filter((t) => +new Date(atOf(t)) >= cutAt), before = list.filter((t) => +new Date(atOf(t)) < cutAt);
    const kr = recent.filter(isShort).length, kb = before.filter(isShort).length;
    const rateB = before.length ? kb / before.length : null;
    const tid = list.find((t) => t.transporterId)?.transporterId;
    const acts = [{ type: 'report', label: 'Full report', href: `/reports/detail?kind=transporter&id=${tid || encodeURIComponent(name)}&days=${days}` }, ...(tid ? [{ type: 'blacklist', kind: 'TRANSPORTER', label: 'Blacklist', preset: { transporterId: String(tid), reason: '' } }] : [])];
    const recentDays = Math.round((now - cutAt) / DAY);
    if (before.length >= 8 && rateB != null) {
      const usual = Math.max(rateB, 0.02);
      const r = stand(recent.length, kr, usual, { minN: 5, lift: 1.8, gap: 0.12, maxP: 0.05 });
      if (r && r.rate >= base) {
        if (acts[1]) acts[1].preset.reason = `Hidden patterns: short on ${P(r.rate)} of trips in the last ${recentDays} days, up from ${P(rateB)}`;
        card({
          key: `TRANSPORTER_WORSE:${name}`, kind: 'TRANSPORTER_WORSE', group: 'truck', ...r, loss: lossOf(recent), subject: { kind: 'transporter', id: String(tid || name) },
          title: `${name} is getting worse: short on ${P(r.rate)} of trips lately, up from ${P(rateB)}`,
          story: `In the last ${recentDays} days ${r.k} of its ${r.n} trips came in short beyond the limit. Before that it was ${kb} of ${before.length}.`,
          meaning: 'A sudden rise often means a new driver, a new buyer on the road or a new trick. Talk to the transporter now, raise debit notes for every short trip, and look at which trucks and drivers it comes from (the full report shows them).',
          bars: shortBars(`Last ${recentDays} days`, r.rate, 'Before', rateB),
          facts: [['Trips lately', `${recent.length}`], ['Short lately', `${kr}`], ['Trips before', `${before.length}`], ['Short before', `${kb}`]],
          trips: rows(recent), actions: acts,
        });
        continue;
      }
    }
    const rest2 = done.filter((t) => t.transporterName !== name);
    const usual = rest2.length ? rest2.filter(isShort).length / rest2.length : base;
    const r = stand(list.length, list.filter(isShort).length, usual, { minN: 8, lift: 1.6, maxP: 0.005 });
    if (!r) continue;
    if (acts[1]) acts[1].preset.reason = `Hidden patterns: short on ${P(r.rate)} of trips, ${times(r.lift)} your other transporters`;
    card({
      key: `TRANSPORTER:${name}`, kind: 'TRANSPORTER', group: 'truck', ...r, loss: lossOf(list), subject: { kind: 'transporter', id: String(tid || name) },
      title: `${name} loses material ${times(r.lift)} as often as your other transporters`,
      story: `${r.k} of its ${r.n} trips came in short beyond the limit (${P(r.rate)}). Your other transporters: ${P(usual)}.`,
      meaning: 'Recover every short trip from its bills, send it fewer loads until it improves, and check its worst trucks and drivers in the full report.',
      bars: shortBars('Its trips', r.rate, 'Other transporters', usual),
      facts: [['Trips', String(r.n)], ['Short trips', String(r.k)], ['Short on those trips', `${kgs(lossOf(list).kg)} ≈ ${inr(lossOf(list).rs)}`], ['Trucks', String(new Set(list.map((t) => t.plate)).size)]],
      trips: rows(list), actions: acts,
    });
  }

  // 6. People who turn up together on short trips more than either does alone.
  for (const [roleWord, keyOf, label] of [['received by', (t) => t.receive?.byName, 'receiver'], ['loaded by', (t) => t.createdByName, 'loader']]) {
    const byPerson = groupBy(keyOf), byDriver = groupBy((t) => t.driverPhone);
    const pairs = groupBy((t) => (t.driverPhone && keyOf(t) ? `${t.driverPhone}|${keyOf(t)}` : null));
    const pairBar = bar([...pairs.values()].filter((l) => l.length >= 5).length);
    for (const [pk, list] of pairs) {
      const [phone, person] = pk.split('|');
      const k = list.filter(isShort).length;
      if (list.length < 5 || k < 4) continue; // three or four trips together prove nothing
      const dAll = byDriver.get(phone) || [], pAll = byPerson.get(person) || [];
      const together = new Set(list);
      const dOthers = dAll.filter((t) => !together.has(t)), pOthers = pAll.filter((t) => !together.has(t));
      const dRate = dOthers.length >= 3 ? dOthers.filter(isShort).length / dOthers.length : base;
      const pRate = pOthers.length >= 3 ? pOthers.filter(isShort).length / pOthers.length : base;
      const usual = Math.max(dRate, pRate, base);
      const r = stand(list.length, k, usual, { minN: 5, minK: 4, lift: 1.6, gap: 0.3, maxP: pairBar });
      if (!r || r.rate < 0.5) continue;
      const driver = mode(list.map((t) => t.driverName)) || phone;
      card({
        key: `PAIR:${phone}|${person}`, kind: 'PAIR', group: 'people', ...r, loss: lossOf(list),
        title: `When ${driver}'s truck is ${roleWord} ${person}, it comes in short ${r.k} times out of ${r.n}`,
        story: `With other ${label}s, ${driver} comes in short ${P(dRate)} of the time. ${person} finds other drivers short ${P(pRate)} of the time. Together it is ${P(r.rate)}.`,
        meaning: `This does not prove anything by itself, but it is the pattern you see when a driver and a ${label} work together. Check the ${label === 'receiver' ? 'unloading' : 'loading'} photos and weighbridge slips of these trips, and send ${driver}'s next trucks to someone else.`,
        bars: shortBars('These two together', r.rate, `Higher of the two apart`, usual),
        facts: [['Driver', `${driver} (${phone})`], [label === 'receiver' ? 'Received by' : 'Loaded by', person], ['Trips together', String(r.n)], ['Short together', String(r.k)]],
        trips: rows(list),
        actions: [{ type: 'report', label: `${driver}'s report`, href: `/reports/detail?kind=driver&id=${phone}&days=${days}` }, { type: 'watch', kind: 'driver', key: phone, label: 'Watch the driver', reason: `Short ${r.k} of ${r.n} times when ${roleWord} ${person}` }],
      });
    }
  }

  // 7. Weighbridge operators whose weighments come out different from the others at the same weighbridge.
  for (const [side, bridgeOf, opOf] of [['unloading', (t) => t.bridge?.unload, (t) => t.bridge?.unloadOperator], ['loading', (t) => t.bridge?.load, (t) => t.bridge?.loadOperator]]) {
    for (const [bridge, list] of groupBy((t) => (bridgeOf(t) && opOf(t) ? bridgeOf(t) : null))) {
      const ops = groupBy((t) => (bridgeOf(t) === bridge ? opOf(t) : null));
      if (ops.size < 2) continue;
      for (const [op, mine] of ops) {
        const others = list.filter((t) => opOf(t) !== op);
        if (mine.length < 6 || others.length < 6) continue;
        // Trips with a big loss (over 1%) are left out: they are counted by the other cards, and one of them
        // would hide the small, steady difference a weighbridge makes.
        const small = (list2) => list2.map((t) => t.unload?.shortPct || 0).filter((x) => x <= 1);
        const sm = small(mine), so = small(others);
        if (sm.length < 6 || so.length < 6) continue;
        const w = welch(sm, so);
        if (w.p > 0.005 || w.ma - w.mb < 0.1 || w.ma < w.mb * 1.5) continue;
        const ratio = w.ma / Math.max(w.mb, 0.01);
        const km = mine.filter(isShort).length / mine.length, ko = others.filter(isShort).length / others.length;
        card({
          key: `BRIDGE:${side}:${bridge}|${op}`, kind: 'WEIGHBRIDGE', group: 'weighing', p: w.p, lift: ratio, n: mine.length, k: mine.filter(isShort).length, rate: km, usual: ko, loss: lossOf(mine),
          title: `Trips weighed by ${op} at the ${bridge} come out ${times(ratio)} as short`,
          story: `Same trucks, same road: the difference is who did the ${side} weighment. Leaving out the trips with a big loss, the trucks ${op} weighed were short by ${w.ma.toFixed(2)}% of the load on average; with the other operators (${names([...ops.keys()].filter((x) => x !== op))}) by ${w.mb.toFixed(2)}%.`,
          meaning: `${side === 'unloading' ? 'Readings that come out light at unloading' : 'Readings that come out heavy at loading'} make every truck look short, and can hide a cut for someone. Re-weigh a few of ${op}'s trucks on a trusted weighbridge, check the weighbridge's last calibration, and change the operator's shift.`,
          bars: { what: 'Average shortage, % of the load (big losses left out)', unit: 'pctOfLoad', here: [`Weighed by ${op}`, w.ma], usual: ['Other operators', w.mb] },
          facts: [['Weighbridge', `${bridge} (${side})`], [`Trips weighed by ${op}`, String(mine.length)], ['Average shortage', `${w.ma.toFixed(2)}% against ${w.mb.toFixed(2)}%`], ['Short beyond the limit', `${P(km)} against ${P(ko)}`]],
          trips: rows(mine), actions: [{ type: 'link', label: 'Weighbridge readings', href: '/weighbridge' }],
        });
      }
    }
  }
  // The same gross and empty weight on three or more trips: real weighments change by a few kilos every time.
  for (const [plate, list] of groupBy((t) => t.plate)) {
    for (const [word, pairOf] of [['at loading', (t) => (t.weights?.grossKg && t.weights?.tareKg ? `${t.weights.grossKg}/${t.weights.tareKg}` : null)], ['at unloading', (t) => (t.unload?.grossKg && t.unload?.tareKg ? `${t.unload.grossKg}/${t.unload.tareKg}` : null)]]) {
      const same = new Map();
      for (const t of list) { const k = pairOf(t); if (k) { if (!same.has(k)) same.set(k, []); same.get(k).push(t); } }
      for (const [k, group] of same) {
        if (group.length < 3) continue;
        const [gross, tare] = k.split('/').map(Number);
        card({
          key: `SAME:${plate}:${word}:${k}`, kind: 'SAME_WEIGHT', group: 'weighing', level: 'medium', n: group.length, loss: lossOf(group),
          title: `${formatPlate(plate)} shows exactly the same weighment ${word} on ${group.length} different trips`,
          story: `Trips ${names(group.map((t) => t.tripNo), 4)} all show a gross weight of ${gross.toLocaleString('en-IN')} kg and an empty weight of ${tare.toLocaleString('en-IN')} kg ${word}.`,
          meaning: 'Real weighments change by at least a few kilos from trip to trip, in both the gross and the empty weight. The same pair again and again usually means a slip is being copied, or figures typed in instead of read from the weighbridge.',
          facts: [['Gross', `${gross.toLocaleString('en-IN')} kg`], ['Empty', `${tare.toLocaleString('en-IN')} kg`], ['Times', String(group.length)]], trips: rows(group),
          actions: [{ type: 'report', label: 'Full report', href: `/reports/detail?kind=vehicle&id=${encodeURIComponent(plate)}&days=${days}` }],
        });
      }
    }
  }

  // 8. Places where trackers go quiet or trucks leave the route.
  for (const [type, radius, word] of [['SILENT', 1500, 'trackers go silent'], ['DEVIATION', 1000, 'trucks leave the approved route']]) {
    const pts = trackerAlerts.filter((a) => (type === 'SILENT' ? a.type !== 'DEVIATION' : a.type === 'DEVIATION') && !(type === 'SILENT' && dead.some((z) => inZone(a, z, 300))));
    for (const c of clusters(pts, radius)) {
      const here = tripsOf(c.items);
      if (here.length < 3) continue;
      const g = spotOf(c.items);
      const pw = placeWords(g, here);
      const k = here.filter(isShort).length;
      const r = stand(here.length, k, base, { minN: 3, lift: 1.5, maxP: 0.02 });
      const silent = type === 'SILENT';
      const unsure = !r && k >= 3 && k / here.length >= base * 1.4;
      card({
        key: `${type}:${g.lat.toFixed(3)},${g.lon.toFixed(3)}`, kind: silent ? 'SILENT' : 'DETOUR', group: 'tracker', ...(r || { n: here.length, k, rate: k / here.length, usual: base }), level: r ? undefined : unsure ? 'medium' : 'low', loss: lossOf(here), spot: g,
        title: r ? `${pw.short[0].toUpperCase()}${pw.short.slice(1)}, ${word}, and ${r.k} of those ${r.n} trucks came in short` : unsure ? `${silent ? 'Trackers keep going silent' : 'Trucks keep leaving the approved route'} ${pw.short}, and more of them come in short than usual` : `${silent ? 'Trackers keep going silent' : 'Trucks keep leaving the approved route'} ${pw.short}`,
        story: `It happened on ${here.length} different trips in the last ${days} days${silent ? ', outside any place you have marked as having no network' : ''}. ${k} of those trucks came in short beyond the limit (${P(k / here.length)}, against ${P(base)} for all trips).`,
        meaning: unsure
          ? `There are too few trips to be sure yet. ${silent ? 'Check the tracker cable and seal on these trucks at the next gate.' : 'Ask the drivers why they turn off there.'} If it keeps happening, mark the place as a red area.`
          : r
          ? (silent ? 'A tracker that goes quiet at the same place where trucks then come in short is often being covered or unplugged on purpose. Mark the place as a red area, check the tracker\'s cable and seal at the next gate, and switch on the backup tracker on these trucks.' : 'Trucks leaving the route at the same place and then coming in short are probably driving to a buyer. Mark the place as a red area and ask the control room to call at the first turn-off.')
          : (silent ? 'The shortage on these trips is normal, so this is probably a real mobile-network gap. Mark it as a no-network area so the control room is not disturbed by it.' : 'If the road there is closed or there is a better road, draw it into the approved route. If not, ask the drivers why they turn off there.'),
        bars: shortBars(silent ? 'Trucks that went silent here' : 'Trucks that left the route here', k / here.length),
        facts: [['Where', pw.long], ['Trips', String(here.length)], ['Times', String(c.items.length)], ['Came in short', String(k)], ['Mostly', mode(here.map((t) => t.transporterName)) || '—']],
        trips: rows(here),
        actions: r || unsure
          ? [{ type: 'link', primary: true, label: 'Mark as red area', href: placeHref(g, 'RED', `${silent ? 'Silent' : 'Turn-off'} spot ${pw.short}`, `Found by Hidden patterns: ${word} here; ${k} of ${here.length} trucks came in short`) }, ...(unsure && silent ? [{ type: 'link', label: 'It is a network gap', href: placeHref({ ...g, radiusM: Math.max(g.radiusM, 800) }, 'DEADZONE', `No network ${pw.short}`, `Trackers went silent here on ${here.length} trips`) }] : []), { type: 'out', label: 'Open in Google Maps', href: `https://www.google.com/maps?q=${g.lat},${g.lon}` }]
          : [{ type: 'link', primary: true, label: silent ? 'Mark as no-network area' : 'Edit the route', href: silent ? placeHref({ ...g, radiusM: Math.max(g.radiusM, 800) }, 'DEADZONE', `No network ${pw.short}`, `Trackers went silent here on ${here.length} trips`) : '/admin/places' }, { type: 'out', label: 'Open in Google Maps', href: `https://www.google.com/maps?q=${g.lat},${g.lon}` }],
      });
    }
  }

  // 9. Time: night halts, slow trips and days of the week.
  const halted = new Map();
  for (const s of stops) if (!allowedHalt(s) && (s.minutes || 0) >= 10 && !nearSite(s)) { const t = byId.get(String(s.tripId)); if (t) halted.set(String(t._id), (halted.get(String(t._id)) || false) || night(s.startAt)); }
  {
    const nightT = [...halted].filter(([, n]) => n).map(([id]) => byId.get(id)), dayT = [...halted].filter(([, n]) => !n).map(([id]) => byId.get(id));
    const usual = dayT.length >= 5 ? dayT.filter(isShort).length / dayT.length : base;
    const r = stand(nightT.length, nightT.filter(isShort).length, usual, { minN: 5, lift: 1.5, maxP: 0.01 });
    if (r) {
      card({
        key: 'NIGHT_HALTS', kind: 'NIGHT', group: 'time', ...r, loss: lossOf(nightT),
        title: `Trucks that halt at night come in short ${times(r.lift)} as often as trucks that halt in the day`,
        story: `${r.k} of the ${r.n} trucks that halted somewhere on the road between ${S.nightFrom || '22:00'} and ${S.nightTo || '05:00'} came in short beyond the limit (${P(r.rate)}). Trucks that halted in the day: ${P(usual)}.`,
        meaning: 'Darkness makes unloading easy to hide. Shorten the allowed halt at night (Rules → Night), have the control room call every night halt at once, and send the patrol to the places on this page.',
        bars: shortBars('Halted at night', r.rate, 'Halted in the day', usual), facts: [['Night halts', String(r.n)], ['Short after a night halt', String(r.k)], ['Day halts', String(dayT.length)]],
        trips: rows(nightT), actions: [{ type: 'link', primary: true, label: 'Night rules', href: '/admin/settings' }],
      });
    }
  }
  for (const [route, list] of groupBy((t) => (t.fromSiteId && t.toSiteId ? `${t.fromSiteId}>${t.toSiteId}` : null))) {
    const timed = list.filter((t) => t.startedAt && t.arrival?.at).map((t) => ({ t, m: (+new Date(t.arrival.at) - +new Date(t.startedAt)) / 60000 })).filter((x) => x.m > 0 && x.m < 48 * 60);
    if (timed.length < 15) continue;
    const med = median(timed.map((x) => x.m));
    const extra = Math.max(20, med * 0.35);
    const slow = timed.filter((x) => x.m > med + extra).map((x) => x.t), fast = timed.filter((x) => x.m <= med + extra).map((x) => x.t);
    const usual = fast.length ? fast.filter(isShort).length / fast.length : base;
    const r = stand(slow.length, slow.filter(isShort).length, usual, { minN: 4, lift: 1.6, maxP: 0.01 });
    if (!r) continue;
    const a = list[0];
    card({
      key: `SLOW:${route}`, kind: 'SLOW', group: 'time', ...r, loss: lossOf(slow),
      title: `Trips that reach ${a.toName} ${Math.round(extra)}+ minutes late come in short ${times(r.lift)} as often`,
      story: `From ${a.fromName} the usual trip takes ${Math.round(med)} minutes. ${r.n} trips took more than ${Math.round(med + extra)} minutes and ${r.k} of them came in short beyond the limit (${P(r.rate)}); trips on time: ${P(usual)}.`,
      meaning: 'Lost time on the road is usually time spent unloading. Set the expected time on this route so a late truck raises an alert while it is still on the road.',
      bars: shortBars('Late trips', r.rate, 'Trips on time', usual), facts: [['Usual time', `${Math.round(med)} min`], ['Late trips', String(r.n)], ['Short late trips', String(r.k)]],
      trips: rows(slow, (t) => ({ minutes: Math.round((+new Date(t.arrival.at) - +new Date(t.startedAt)) / 60000) })), actions: [{ type: 'link', label: 'Routes and expected times', href: '/admin/places' }],
    });
  }
  {
    const tz = (S.tzOffsetMin ?? 330) * 60000;
    const byDay = groupBy((t) => WEEKDAY[new Date(+new Date(atOf(t)) + tz).getUTCDay()]);
    for (const [dayName, list] of byDay) {
      const mine = new Set(list);
      const others = done.filter((t) => !mine.has(t));
      const usual = others.filter(isShort).length / Math.max(1, others.length);
      const r = stand(list.length, list.filter(isShort).length, usual, { minN: 8, lift: 1.7, maxP: 0.005 });
      if (!r) continue;
      card({
        key: `WEEKDAY:${dayName}`, kind: 'WEEKDAY', group: 'time', level: 'low', ...r, loss: lossOf(list),
        title: `${dayName} trips come in short ${times(r.lift)} as often as other days`,
        story: `${r.k} of ${r.n} trips that left on a ${dayName} came in short beyond the limit (${P(r.rate)}); other days: ${P(usual)}.`,
        meaning: `Look at who is on duty on ${dayName}s at both gates and in the control room, and send the patrol out more on that day.`,
        bars: shortBars(`${dayName} trips`, r.rate, 'Other days', usual), facts: [['Trips', String(r.n)], ['Short', String(r.k)]], trips: rows(list), actions: [],
      });
    }
  }

  // What is already done about the trucks and drivers on these cards, so the buttons say so.
  const plates = cards.flatMap((c) => c.actions.filter((a) => a.kind === 'vehicle' || a.kind === 'VEHICLE').map((a) => a.key || a.preset?.plate)).filter(Boolean);
  const phones = cards.flatMap((c) => c.actions.filter((a) => a.kind === 'driver' || a.kind === 'DRIVER').map((a) => a.key || a.preset?.phone)).filter(Boolean);
  const tids = cards.flatMap((c) => c.actions.filter((a) => a.kind === 'TRANSPORTER').map((a) => a.preset?.transporterId)).filter(Boolean);
  const [vs, ds, ts] = await Promise.all([
    plates.length ? Vehicle.find({ plate: { $in: plates } }).select('plate watch blacklisted blacklistUntil allowOnceUntil').lean() : [],
    phones.length ? Driver.find({ phone: { $in: phones } }).select('phone watch blacklisted blacklistUntil allowOnceUntil').lean() : [],
    tids.length ? Transporter.find({ _id: { $in: tids } }).select('blacklisted blacklistUntil allowOnceUntil').lean() : [],
  ]);
  const vOf = new Map(vs.map((v) => [v.plate, v])), dOf = new Map(ds.map((d) => [d.phone, d])), tOf = new Map(ts.map((t) => [String(t._id), t]));
  for (const c of cards) for (const a of c.actions) {
    const doc = a.kind === 'vehicle' || a.kind === 'VEHICLE' ? vOf.get(a.key || a.preset?.plate) : a.kind === 'driver' || a.kind === 'DRIVER' ? dOf.get(a.key || a.preset?.phone) : a.kind === 'TRANSPORTER' ? tOf.get(a.preset?.transporterId) : null;
    if (a.type === 'watch' && doc?.watch) a.done = 'On the watch list';
    if (a.type === 'blacklist' && isLive(doc)) a.done = 'On the blacklist';
  }

  const ackOf = new Map(acks.map((a) => [a.key, a]));
  const live = [], dismissed = [];
  for (const c of cards.sort((a, b) => b.score - a.score)) {
    const a = ackOf.get(c.key);
    if (a) dismissed.push({ ...c, ack: { note: a.note, byName: a.byName, at: a.at, until: a.until } });
    else live.push(c);
  }
  const items = live.slice(0, 40);
  const atStake = new Set();
  for (const c of items) if (c.level !== 'low') for (const id of c.loss?.ids || []) atStake.add(id);
  let stakeKg = 0, stakeRs = 0;
  for (const id of atStake) { const trip = byId.get(id); const kg = Math.max(0, trip?.unload?.shortKg || 0); stakeKg += kg; stakeRs += (kg / 1000) * (rateOf.get(String(trip?.materialId)) || 0); }
  for (const c of [...items, ...dismissed]) if (c.loss) { c.loss = { kg: Math.round(c.loss.kg), rs: Math.round(c.loss.rs), trips: c.loss.ids.length }; }
  return {
    ...out, items, dismissed,
    counts: { high: items.filter((c) => c.level === 'high').length, medium: items.filter((c) => c.level === 'medium').length, low: items.filter((c) => c.level === 'low').length },
    stake: { kg: Math.round(stakeKg), rs: Math.round(stakeRs), trips: atStake.size },
    pins: items.map((c, i) => (c.spot ? { n: i + 1, key: c.key, lat: c.spot.lat, lon: c.spot.lon, radiusM: c.spot.radiusM, level: c.level, kind: c.kind } : null)).filter(Boolean),
  };
}
