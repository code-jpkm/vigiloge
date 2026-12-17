// The places, transporters, logins and practice trackers "npm run seed" and "npm run demo" start from, so
// the app can be shown straight away: a depot at Raniganj and a yard at Asansol that load coal, the works at
// Durgapur that receive it, the two routes on the real NH-19, six kinds of zone along it, four transporters
// and a login for every kind of user (see scripts/sample-world.mjs for the made-up world itself).
// Everything made here is marked sample: true; "npm run seed -- --remove" takes it all away again.
import crypto from 'node:crypto';
import { User, Site, Zone, Route, Material, Transporter, Device, nextSeq } from '../server/models.js';
import { hashPassword } from '../server/auth.js';
import { lineLengthM } from '../lib/geo.js';
import { SITES, ROUTES, ZONES, ALONG, TRANSPORTERS, placeOnRoad, sampleRoads } from './sample-world.mjs';

export const SAMPLE_SITES = Object.fromEntries(Object.entries(SITES).map(([k, s]) => [k, s.name]));
export const SAMPLE_TRANSPORTERS = Object.values(TRANSPORTERS).map((t) => t.name);
// What versions 5.2 and 5.3 called their sample, so "npm run seed" can replace it with this one.
export const OLD_SAMPLE = {
  sites: ['Sample siding (Raniganj)', 'Sample plant (Durgapur)'],
  transporters: ['Sample Roadlines', 'Durga Carriers', 'Eastern Bulk Movers'],
  names: ['Office Admin', 'Sample Manager', 'Sample Control Room', 'Sample Auditor', 'Siding Supervisor', 'Plant Supervisor', 'Sample Loading Staff', 'Sample Unloading Staff', 'Sample Patrol', 'Sample Roadlines (owner)', 'Sample Site Supervisor'],
};

// The logins "npm run seed" makes: one for every kind of person who uses Vigilode.
// [username, name shown on screens, role, which sites, what the login is for]
export const SEED_LOGINS = [
  ['admin@example.com', 'Admin', 'OWNER', [], 'everything (top login)'],
  ['office.admin@example.com', 'Sanjay Chatterjee', 'ADMIN', [], 'office admin: places, trackers, people, rules'],
  ['manager@example.com', 'Arindam Ghosh', 'MANAGER', [], 'logistics manager: reports, approvals, recoveries, blacklist'],
  ['control@example.com', 'Subhankar Pal', 'CONTROL', [], 'control room: live map, alerts, calls'],
  ['auditor@example.com', 'Neha Saraf', 'AUDITOR', [], 'internal audit: sees everything, changes nothing'],
  ['loading.supervisor@example.com', 'Debasish Banerjee', 'SUPERVISOR', ['raniganj', 'asansol'], `supervisor where trucks load (${SITES.raniganj.name}, ${SITES.asansol.name})`],
  ['unloading.supervisor@example.com', 'Amitava Sen', 'SUPERVISOR', ['works'], `supervisor where trucks unload (${SITES.works.name})`],
  ['loader@example.com', 'Sukumar Hansda', 'LOADER', ['raniganj'], `loading gate at ${SITES.raniganj.name}: new truck, weights, photos, seal`],
  ['receiver@example.com', 'Bikash Karmakar', 'RECEIVER', ['works'], `unloading gate at ${SITES.works.name}: checks, weights, photos`],
  ['patrol@example.com', 'Patrol Team 1 (Tanmoy Sarkar)', 'PATROL', [], 'patrol tasks and checkpoint scans'],
  ['transporter@example.com', 'Prasanta Bhowmick', 'TRANSPORTER', [], `${TRANSPORTERS.bhowmick.name}: sees only its own trucks`],
];
const DEMO_LOGINS = [['manager1', 'Arindam Ghosh', 'MANAGER', []], ['supervisor1', 'Debasish Banerjee', 'SUPERVISOR', ['raniganj', 'asansol', 'works']], ['control1', 'Subhankar Pal', 'CONTROL', []],
  ['loader1', 'Sukumar Hansda', 'LOADER', ['raniganj']], ['receiver1', 'Bikash Karmakar', 'RECEIVER', ['works']], ['patrol1', 'Patrol Team 1 (Tanmoy Sarkar)', 'PATROL', []],
  ['transporter1', 'Prasanta Bhowmick', 'TRANSPORTER', []], ['auditor1', 'Neha Saraf', 'AUDITOR', []]];

/**
 * demoPassword: the throw-away demo's one password for its logins (they need no change).
 * seedPassword: "npm run seed" makes the e-mail logins above with this password instead.
 * resetPasswords: give logins that are already there the seed password again.
 * fetchRoads: ask the OSRM router for the exact road shape (needs the internet; "npm run seed" does).
 */
export async function loadSampleData({ demoPassword = null, seedPassword = null, resetPasswords = false, fetchRoads = false } = {}) {
  const made = [];
  const once = async (Model, where, doc) => {
    const found = await Model.findOne(where);
    if (found) return found;
    made.push(`${Model.modelName}: ${doc.name || doc.code || doc.username}`);
    return Model.create(doc);
  };

  await once(Material, { name: 'Coal' }, { name: 'Coal', tolerancePct: 0.5, ratePerTonne: 6800 });
  await once(Material, { name: 'Iron ore' }, { name: 'Iron ore', tolerancePct: 0.5, ratePerTonne: 9000, highValue: true, stopLimitMin: 8, photoSlots: ['TOP'] });
  const tr = {};
  for (const [k, t] of Object.entries(TRANSPORTERS)) tr[k] = await once(Transporter, { name: t.name }, { ...t, sample: true });
  const site = {};
  for (const [k, s] of Object.entries(SITES)) site[k] = await once(Site, { name: s.name }, { ...s, sample: true });

  // The roads: the router's exact shape when it answers, else the shape kept in sample-world.mjs.
  const roads = await sampleRoads({ fetchRoads });
  const routeOf = {};
  for (const [k, r] of Object.entries(ROUTES)) {
    const points = roads[k].points;
    routeOf[k] = await once(Route, { name: r.name }, {
      name: r.name, fromSiteId: site[r.from]._id, toSiteId: site[r.to]._id, points, corridorM: 500,
      distanceKm: +(lineLengthM(points) / 1000).toFixed(1), expectedMinutes: r.expectedMinutes, sample: true,
    });
  }
  if (Object.values(roads).some((x) => x.fromRouter)) made.push('Roads: the exact NH-14 and NH-19 road shapes from OpenStreetMap');
  // Zones sit on the Raniganj road as it is stored, so they line up with the route on the map.
  const trunk = routeOf.raniganj.points?.length ? routeOf.raniganj.points : roads.raniganj.points;
  for (const z of ZONES) {
    const { at, ...rest } = z;
    const p = placeOnRoad(trunk, ALONG[at].km, ALONG[at].off);
    await once(Zone, { name: z.name }, { ...rest, lat: p.lat, lon: p.lon, sample: true });
  }

  const logins = [];
  const list = seedPassword ? SEED_LOGINS : DEMO_LOGINS;
  for (const [username, name, role, where, purpose] of list) {
    const siteIds = where.map((w) => site[w]._id);
    const extra = { transporterId: role === 'TRANSPORTER' ? tr.bhowmick._id : undefined };
    const found = await User.findOne({ username });
    if (found) {
      // A login from an older sample: the new name, the new sites and transporter when its old ones are gone,
      // and no made-up phone number (the old patrol login had one).
      const set = {}, unset = {};
      if (OLD_SAMPLE.names.includes(found.name)) set.name = name;
      if (found.phone === '9800000009') unset.phone = 1;
      if (siteIds.length && !(await Site.exists({ _id: { $in: found.siteIds || [] } }))) set.siteIds = siteIds;
      if (role === 'TRANSPORTER') {
        const t = found.transporterId ? await Transporter.findById(found.transporterId).select('name').lean() : null;
        if (!t || OLD_SAMPLE.transporters.includes(t.name)) set.transporterId = tr.bhowmick._id;
      }
      if (seedPassword && resetPasswords) {
        await User.updateOne({ _id: found._id }, { $set: { ...set, role, siteIds, ...extra, passHash: hashPassword(seedPassword), mustChangePassword: false, active: true }, $unset: { lockedUntil: 1, ...unset } });
        logins.push({ username, role, purpose, password: seedPassword, state: 'password set again' });
        continue;
      }
      if (Object.keys(set).length || Object.keys(unset).length) await User.updateOne({ _id: found._id }, { ...(Object.keys(set).length ? { $set: set } : {}), ...(Object.keys(unset).length ? { $unset: unset } : {}) });
      if (seedPassword) logins.push({ username, role, purpose, password: '(unchanged)', state: 'already there' });
      continue;
    }
    const password = seedPassword || demoPassword || `${crypto.randomBytes(5).toString('base64url')}${crypto.randomInt(10, 99)}a`;
    await User.create({ name, username, role, siteIds, ...extra, passHash: hashPassword(password), mustChangePassword: !(seedPassword || demoPassword) });
    logins.push({ username, role, purpose, password, state: 'made' });
    made.push(`User: ${username}`);
  }

  for (let i = (await Device.countDocuments({ simulated: true })); i < 2; i++) {
    const code = `VG-${String(await nextSeq('device')).padStart(4, '0')}`;
    await Device.create({ code, imei: `99${String(Date.now()).slice(-9)}${crypto.randomInt(1000, 9999)}`, simulated: true, model: 'Practice tracker', battery: 90 });
    made.push(`Device: ${code} (practice)`);
  }
  return { made, logins, roadsFromRouter: Object.values(roads).some((x) => x.fromRouter) };
}
