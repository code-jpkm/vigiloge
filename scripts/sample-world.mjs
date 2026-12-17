// The world "npm run seed" (and "npm run demo") fills Vigilode with, so the app can be shown with data that
// looks like a real operation: a coal company moving coal by road from its depot at Raniganj and its yard at
// Asansol to its works at Durgapur along the real NH-14 and NH-19, with four transporters, sixteen trucks,
// their drivers and the staff at both ends. The roads are real (OpenStreetMap, through the OSRM router); the
// company, the people, the phone numbers, the trucks and the trips are made up. Everything made from this is
// marked sample: true, never rings or messages anyone, and "npm run seed -- --remove" takes it all away.
import { env } from '../server/env.js';
import { pointAlong, lineLengthM, bearing, offset, simplify } from '../lib/geo.js';

export const COMPANY = 'Rarh Fuels & Minerals Pvt Ltd';

// Road shapes from OSRM (OpenStreetMap data), kept here for when the router cannot be reached. [lat, lon]
const RANIGANJ_ROAD = [
  [23.623624, 87.114313], [23.637901, 87.115729], [23.631065, 87.127304], [23.623203, 87.140005], [23.610579, 87.152124], [23.582964, 87.223946],
  [23.554016, 87.263459], [23.543016, 87.282154], [23.539731, 87.288414], [23.537169, 87.286735], [23.536477, 87.288115], [23.537522, 87.289788],
  [23.53607, 87.292454], [23.535054, 87.291882],
];
const ASANSOL_ROAD = [
  [23.6646, 87.0664], [23.662084, 87.066758], [23.655463, 87.084383], [23.624051, 87.138778], [23.610579, 87.152124], [23.582964, 87.223946],
  [23.554016, 87.263459], [23.543016, 87.282154], [23.539731, 87.288414], [23.537169, 87.286735], [23.536477, 87.288115], [23.537522, 87.289788],
  [23.53607, 87.292454], [23.535054, 87.291882],
];

export const SITES = {
  raniganj: { name: 'Raniganj Coal Depot', kind: 'LOADING', lat: 23.6236, lon: 87.1146, radiusM: 350, address: 'Off NH-14, Raniganj, Paschim Bardhaman, West Bengal' },
  asansol: { name: 'Asansol Coal Yard', kind: 'LOADING', lat: 23.6646, lon: 87.0664, radiusM: 350, address: 'Beside NH-19, Asansol, Paschim Bardhaman, West Bengal' },
  works: { name: 'Durgapur Works – Main Gate', kind: 'UNLOADING', lat: 23.535, lon: 87.292, radiusM: 350, address: 'Durgapur, Paschim Bardhaman, West Bengal' },
};
export const ROUTES = {
  raniganj: { name: 'Raniganj Depot → Durgapur Works (NH-19)', from: 'raniganj', to: 'works', road: RANIGANJ_ROAD, expectedMinutes: 55 },
  asansol: { name: 'Asansol Yard → Durgapur Works (NH-19)', from: 'asansol', to: 'works', road: ASANSOL_ROAD, expectedMinutes: 65 },
};

// Places along the Raniganj route, in km from the depot gate, and metres off the road (+ left, - right of
// the direction of travel). The Asansol route joins it on NH-19 after 6.4 km, so both share these.
export const ALONG = {
  checkpost: { km: 5.2, off: -30 },
  lineHotel: { km: 8.6, off: 45 },
  culvert: { km: 10.0, off: 25 },
  checkWeigh: { km: 11.0, off: -70 },
  silent: { km: 12.3, off: 0 },
  unlit: { km: 13.4, off: 0 },
  detour: { km: 15.4, off: -900 },
  weakNetwork: { km: 17.0, off: 0 },
  layby: { km: 18.2, off: -35 },
  gate: { km: 20.7, off: 40 },
  jam: { km: 21.3, off: 0 },
  cityEntry: { km: 21.6, off: 0 },
};
export const ZONES = [
  { at: 'checkpost', name: 'Company Check-post, NH-19 Raniganj', kind: 'CHECKPOST', radiusM: 200, maxMinutes: 20, note: 'Guard scans the trip pass and checks the seal' },
  { at: 'lineHotel', name: 'Line Hotel Halt, NH-19 (approved)', kind: 'REST', radiusM: 250, maxMinutes: 40, nightMaxMinutes: 20, purpose: 'FOOD', note: 'Approved tea and meal halt for drivers' },
  { at: 'checkWeigh', name: 'Check Weighbridge near Andal', kind: 'WEIGH', radiusM: 200, note: 'Trusted weighbridge for surprise re-weighments' },
  { at: 'unlit', name: 'Unlit Stretch near Andal', kind: 'RED', radiusM: 400, note: 'No street lights and side lanes into the villages; trucks must not stop here' },
  { at: 'weakNetwork', name: 'Weak Network Patch, NH-19', kind: 'DEADZONE', radiusM: 900, maxMinutes: 25, note: 'Trackers often lose the mobile network here' },
  { at: 'cityEntry', name: 'Durgapur City Entry', kind: 'NOENTRY', radiusM: 300, windows: [{ from: '08:00', to: '11:00' }, { from: '17:00', to: '21:00' }], note: 'Heavy vehicles not allowed in these hours' },
];

export const TRANSPORTERS = {
  bhowmick: { name: 'Bhowmick Roadlines', contactPerson: 'Prasanta Bhowmick', phone: '9832047715', notes: 'Main contractor on this work since 2019' },
  maatara: { name: 'Maa Tara Carriers', contactPerson: 'Sk Habibur Rahaman', phone: '9734106628', notes: 'Second contractor; trucks also run nights' },
  purbanchal: { name: 'Purbanchal Transport Co.', contactPerson: 'Ranjit Dutta', phone: '9474318804', notes: 'Took over two routes in September' },
  shivam: { name: 'Shivam Bulk Movers', contactPerson: 'Rakesh Kedia', phone: '8945126637', notes: 'Small fleet, day trips only' },
};

// [plate, transporter, body, usual empty weight kg, carrying capacity kg, how often it runs (1 = usual), its regular driver]
// Maa Tara's drivers are not tied to a truck: whoever is free takes the next load. Bablu Yadav drives for Maa Tara
// and, when one of its drivers is off, for Bhowmick.
export const TRUCKS = [
  ['WB37E4521', 'bhowmick', '12-wheel tipper', 11420, 26000, 1, 'Ramesh Yadav'], ['WB39B7714', 'bhowmick', '12-wheel tipper', 11380, 26000, 1, 'Tapan Mondal'],
  ['WB38C2290', 'bhowmick', '14-wheel tipper', 13240, 30500, 1, 'Sujit Bauri'], ['WB41F0938', 'bhowmick', '12-wheel tipper', 11510, 26000, 1, 'Kartik Majhi'],
  ['WB37D1187', 'bhowmick', '10-wheel tipper', 9260, 20000, 0.8, 'Md Ismail Ansari'], ['WB44C5506', 'bhowmick', '14-wheel tipper', 13180, 30500, 1, 'Gopal Das'],
  ['JH10BK6612', 'maatara', '14-wheel tipper', 13090, 30500, 0.4, null], ['JH10AS3367', 'maatara', '12-wheel tipper', 11460, 26000, 1, null],
  ['WB39C8842', 'maatara', '14-wheel tipper', 13320, 30500, 1, null], ['WB38D0414', 'maatara', '12-wheel tipper', 11290, 26000, 1, null],
  ['WB37F6625', 'purbanchal', '12-wheel tipper', 11440, 26000, 1, 'Manoj Singh'], ['JH10BP2278', 'purbanchal', '14-wheel tipper', 13150, 30500, 1, 'Suresh Mahato'],
  ['WB41G3150', 'purbanchal', '12-wheel tipper', 11360, 26000, 1, 'Dilip Kumar Rajak'], ['BR01GD4473', 'purbanchal', '12-wheel tipper', 11590, 26000, 0.8, 'Ajit Paswan'],
  ['WB39A9561', 'shivam', '10-wheel tipper', 9180, 20000, 0.7, 'Santosh Gupta'], ['WB44D2096', 'shivam', '12-wheel tipper', 11470, 26000, 0.7, 'Ravi Kumar Turi'],
];

// [name, mobile, licence, language, drives for, how roughly he drives (1 = usual)]
export const DRIVERS = [
  ['Ramesh Yadav', '9734418820', 'WB37 20140012873', 'hi', ['bhowmick'], 0.6], ['Tapan Mondal', '9800276154', 'WB38 20110034562', 'bn', ['bhowmick'], 0.4],
  ['Sujit Bauri', '7908341266', 'WB37 20160021930', 'bn', ['bhowmick'], 0.8], ['Kartik Majhi', '8016725349', 'WB41 20130008817', 'bn', ['bhowmick'], 0.5],
  ['Md Ismail Ansari', '9123864407', 'JH10 20120045531', 'hi', ['bhowmick', 'shivam'], 0.9], ['Gopal Das', '9775230918', 'WB44 20150017702', 'bn', ['bhowmick'], 0.5],
  ['Bablu Yadav', '9641873305', 'JH10 20100039915', 'hi', ['maatara', 'bhowmick'], 2.6], ['Sk Rafiq', '8250631947', 'WB39 20120026644', 'bn', ['maatara'], 1.8],
  ['Pintu Paswan', '9308417762', 'BR01 20170055218', 'hi', ['maatara'], 1.2], ['Raju Sharma', '9006532814', 'JH10 20140019057', 'hi', ['maatara'], 1.0],
  ['Manoj Singh', '9934760152', 'BR01 20130061174', 'hi', ['purbanchal'], 0.7], ['Ajit Paswan', '9572318406', 'JH10 20160027365', 'hi', ['purbanchal', 'maatara'], 1.1],
  ['Suresh Mahato', '7004625193', 'JH10 20110058821', 'hi', ['purbanchal'], 0.8], ['Dilip Kumar Rajak', '6201847735', 'WB38 20180012240', 'hi', ['purbanchal'], 0.6],
  ['Santosh Gupta', '9064178825', 'WB37 20150043378', 'hi', ['shivam'], 0.5], ['Ravi Kumar Turi', '7319465028', 'JH10 20190008163', 'hi', ['shivam'], 0.7],
  ['Mukesh Turi', '7366218054', 'JH10 20160044127', 'hi', ['maatara'], 0.9],
];

// The people on duty, as their names appear on trips, slips and notes.
export const STAFF = {
  loading: { raniganj: ['Sukumar Hansda', 'Niranjan Mahato'], asansol: ['Arup Ghosal', 'Bapi Mondal'] }, // day, night
  loadingBridge: { raniganj: ['Gopal Bauri', 'Haren Majhi'], asansol: ['Sanjib Kundu', 'Rintu Sk'] },
  receivers: ['Bikash Karmakar', 'Swapan Bag', 'Nirmal Hazra'], // 06-14, 14-22, 22-06
  unloadingBridge: ['Prakash Roy', 'Nitai Ghosh', 'Subrata Das'], // the three shifts, turn by turn each week
  control: ['Subhankar Pal', 'Moumita Dey', 'Rahul Dutta'],
  manager: 'Arindam Ghosh',
  depotSupervisor: 'Debasish Banerjee',
  worksSupervisor: 'Amitava Sen',
};
// A driver the company stopped using, on the blacklist since October.
export const BLACKLISTED = { name: 'Rajesh Turi', phone: '7091338246', licenseNo: 'JH10 20150031476', language: 'hi', transporter: 'maatara', daysAgo: 62, byName: 'Arindam Ghosh' };
export const BRIDGES = { raniganj: 'Raniganj Depot Weighbridge', asansol: 'Asansol Yard Weighbridge', works: 'Durgapur Works Weighbridge No. 1' };

/** A point on a road some km from its start, moved off the road to one side. */
export function placeOnRoad(road, km, off = 0) {
  const m = km * 1000;
  const p = pointAlong(road, m);
  if (!off) return { lat: +p.lat.toFixed(6), lon: +p.lon.toFixed(6) };
  const br = bearing(pointAlong(road, Math.max(0, m - 40)), pointAlong(road, m + 40));
  const q = offset(p, Math.abs(off), (br + (off > 0 ? 270 : 90)) % 360);
  return { lat: +q.lat.toFixed(6), lon: +q.lon.toFixed(6) };
}
/** Which way a truck faces at some metres along a road. */
export const headingAt = (road, m) => Math.round(bearing(pointAlong(road, Math.max(0, m - 30)), pointAlong(road, m + 30)));

/** The road from one site to another as the OSRM router sees it, or null when it cannot be reached. */
async function roadFromRouter(a, b, keep) {
  const base = env('OSRM_URL', 'https://router.project-osrm.org');
  if (!base || base === 'off') return null;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 7000);
  try {
    const r = await fetch(`${base.replace(/\/$/, '')}/route/v1/driving/${a.lon},${a.lat};${b.lon},${b.lat}?overview=full&geometries=geojson`, { signal: ctrl.signal, headers: { 'user-agent': 'Vigilode sample data' } });
    if (!r.ok) return null;
    const c = (await r.json())?.routes?.[0]?.geometry?.coordinates;
    if (!Array.isArray(c) || c.length < 2) return null;
    const pts = simplify(c.map(([lon, lat]) => [+(+lat).toFixed(6), +(+lon).toFixed(6)]), 6);
    // Only a road close in length to the kept one, so a router answer for another place is never used.
    const len = lineLengthM(pts), want = lineLengthM(keep);
    return pts.length >= 2 && pts.length <= 4000 && Math.abs(len - want) / want < 0.25 ? pts : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** The two roads, from the router when it answers (on "npm run seed"), else the shapes kept above. */
export async function sampleRoads({ fetchRoads = false } = {}) {
  const out = {};
  for (const [key, r] of Object.entries(ROUTES)) {
    const from = SITES[r.from], to = SITES[r.to];
    const fetched = fetchRoads ? await roadFromRouter(from, to, r.road) : null;
    out[key] = { points: fetched || r.road, fromRouter: !!fetched };
  }
  return out;
}
