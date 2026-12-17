// Sample history for showing the app ("npm run demo" and "npm run seed"): three months of coal trips on the two
// routes of scripts/sample-world.mjs, written the way the app itself writes them, so every screen, report and
// Hidden patterns card has something believable to show: trip numbers, challans, e-way bills, seals and
// weighbridge slips in sequence, the people on duty in each shift, the tracker's trace of every trip, its stops,
// the alerts with what the control room found, cases, debit notes and stock. And four trucks that really move on
// the map while you watch: one has been standing at the lay-by past Andal for eight minutes, so an alert comes up
// within a couple of minutes. Everything is marked sample: true; "npm run seed -- --remove" takes it all away,
// and nothing marked sample ever rings or messages a phone.
import mongoose from 'mongoose';
import { Trip, Alert, Stop, Device, Vehicle, Transporter, Material, Site, Route, Zone, Driver, Case, Correction, Handover, Tip, User, Position, BrainLog, StockMove, Share, Counter, BlacklistLog } from '../server/models.js';
import { getSettings, updateSettings } from '../server/settings.js';
import { ingest, forgetCache } from '../server/engine/ingest.js';
import { learn, metricsOf, reviewOf } from '../server/brain.js';
import { drivingPenalty } from '../lib/driving.js';
import { riskFor } from '../server/api/util.js';
import { pointAlong, lineLengthM, offset } from '../lib/geo.js';
import { COMPANY, SITES, ROUTES, ALONG, ZONES, TRANSPORTERS, TRUCKS, DRIVERS, STAFF, BRIDGES, BLACKLISTED, placeOnRoad, headingAt } from './sample-world.mjs';

// A small, well-mixed random generator (mulberry32) with a fixed start, so the sample is the same every time.
const BASE_SEED = Number(process.env.SAMPLE_SEED) || 6;
const mix = (a) => { let t = Math.imul((a + 0x6d2b79f5) ^ ((a + 0x6d2b79f5) >>> 15), 1 | (a + 0x6d2b79f5)); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return (t ^ (t >>> 14)) >>> 0; };
let seed = mix(BASE_SEED);
const rnd = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const between = (a, b) => a + rnd() * (b - a);
const rint = (a, b) => Math.round(between(a, b));
const pick = (list) => list[Math.floor(rnd() * list.length)];
const chance = (p) => rnd() < p;
const oid = () => new mongoose.Types.ObjectId();
const r10 = (kg) => Math.round(kg / 10) * 10;
const near = (p, m) => offset(p, between(0, m), between(0, 360));
const fix = (p) => ({ lat: +p.lat.toFixed(6), lon: +p.lon.toFixed(6) });

// Time in India: the trips, shifts and slips all follow the clock at the works.
const MIN = 60000, HOUR = 3600000, DAY = 86400000, IST = 330 * MIN;
const ist = (ms) => new Date(ms + IST);
const hourOf = (ms) => { const d = ist(ms); return d.getUTCHours() + d.getUTCMinutes() / 60; };
const ymd = (ms) => ist(ms).toISOString().slice(2, 10).replace(/-/g, '');
const midnight = (ms) => { const d = ist(ms); d.setUTCHours(0, 0, 0, 0); return +d - IST; };
const finYear = (ms) => { const d = ist(ms); const y = d.getUTCFullYear() % 100; const a = d.getUTCMonth() >= 3 ? y : y - 1; return `${a}-${a + 1}`; };
const nightAt = (ms) => { const h = hourOf(ms); return h >= 22 || h < 5; };
const clock = (ms) => ist(ms).toISOString().slice(11, 16);
const dayLabel = (ms) => ist(ms).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const kgs = (n) => `${Math.round(n).toLocaleString('en-IN')} kg`;

// Who is on duty: the works runs three shifts (06-14, 14-22, 22-06); its receivers take them in turn day by day and
// its weighbridge operators week by week; the depots run two (06-18, 18-06); the control room three.
const shift3 = (ms) => { const h = hourOf(ms); return h >= 6 && h < 14 ? 0 : h >= 14 && h < 22 ? 1 : 2; };
const half = (ms) => { const h = hourOf(ms); return h >= 6 && h < 18 ? 0 : 1; };
const weekOf = (ms) => Math.floor((ms + IST + 3 * DAY) / (7 * DAY));
// Receivers change shifts every day (a shift that starts before midnight belongs to the day it started).
const receiverAt = (ms) => STAFF.receivers[(shift3(ms) + Math.floor((ms + IST - 6 * HOUR) / DAY)) % 3];
const unloadOperatorAt = (ms) => STAFF.unloadingBridge[(shift3(ms) + weekOf(ms)) % 3];
const loaderAt = (site, ms) => STAFF.loading[site][half(ms)];
const loadOperatorAt = (site, ms) => STAFF.loadingBridge[site][half(ms)];
const controlAt = (ms) => STAFF.control[shift3(ms)];

const truckList = TRUCKS.map(([plate, tk, body, tare, cap, runs, regular]) => ({ plate, tk, body, tare, cap, runs, regular }));
const driverList = DRIVERS.map(([name, phone, licence, lang, drivesFor, habit]) => ({ name, phone, licence, lang, drivesFor, habit }));
const driverOf = Object.fromEntries(driverList.map((d) => [d.name, d]));
const poolOf = (tk) => driverList.filter((d) => d.drivesFor.includes(tk));
const HABIT = Object.fromEntries(driverList.map((d) => [d.name, d.habit]));

// The patterns planted in the history, for Hidden patterns to find by itself:
const STEADY = 'JH10BK6612'; // comes in short by 150-210 kg nearly every time, whoever drives it
const STEADY_DRIVERS = ['Sk Rafiq', 'Raju Sharma', 'Pintu Paswan', 'Ajit Paswan', 'Mukesh Turi']; // whoever of them is free
const BABLU = 'Bablu Yadav', SWAPAN = 'Swapan Bag'; // short almost every time Swapan Bag receives Bablu's truck
const LIGHT = 'Subrata Das'; // his readings at the works weighbridge come out 35-65 kg light
// Where loaded trucks halt and then come in short, and how often: the lay-by past Andal (not marked), the culvert,
// the last stretch before the works, and the unlit stretch (marked red).
const HALT_LOSS = { layby: 0.8, culvert: 0.35, unlit: 0.6, gate: 0.6 };

/** The trackers: the four on the moving trucks and six spares, the same ones the past trips used. */
const TRACKERS = [['VG-0101', 'raniganj', 91], ['VG-0102', 'raniganj', 84], ['VG-0103', 'asansol', 77], ['VG-0104', 'asansol', 88],
  ['VG-0201', 'raniganj', 96, 'FREE'], ['VG-0202', 'raniganj', 88, 'FREE'], ['VG-0203', 'asansol', 79, 'FREE'], ['VG-0204', 'raniganj', 34, 'CHARGING'], ['VG-0205', 'works', 61, 'RETURNING'], ['VG-0206', 'raniganj', 12, 'FAULTY']];
const imeiOf = (i) => {
  const body = `86420505${String(311200 + i * 37)}`;
  let sum = 0;
  for (let k = 0; k < 14; k++) { let d = +body[13 - k]; if (k % 2 === 0) { d *= 2; if (d > 9) d -= 9; } sum += d; }
  return body + ((10 - (sum % 10)) % 10);
};
async function sampleTrackers(site, now) {
  const out = {};
  for (const [i, [code, at, battery, status]] of TRACKERS.entries()) {
    const s = site[at];
    let d = await Device.findOne({ code }).lean();
    if (!d) {
      const st = status || 'FREE';
      d = (await Device.create({
        code, imei: imeiOf(i), model: 'A50L 4G', protocol: 'gt06', status: st, siteId: s._id, battery, charging: st === 'CHARGING', sample: true,
        lastSeenAt: new Date(now - (st === 'FAULTY' ? 3 * DAY : rint(2, 25) * MIN)), statusAt: new Date(now - (st === 'FAULTY' ? 3 * DAY : rint(1, 5) * HOUR)),
        custody: st === 'FREE' && !status ? [] : [{ at: new Date(now - (st === 'FAULTY' ? 3 * DAY : 2 * HOUR)), action: st === 'RETURNING' ? 'SENT_BACK' : st, byName: st === 'RETURNING' ? STAFF.receivers[0] : STAFF.loading.raniganj[0], place: s.name, note: st === 'FAULTY' ? 'Does not charge; sent to the supplier for repair' : st === 'CHARGING' ? 'Put on charge after the night trips' : '' }],
      })).toObject();
    }
    out[code] = d;
  }
  return out;
}

/** The track of one trip as its tracker would have sent it: a point a minute while moving, every few minutes standing. */
function traceOf(pl, path, topKmh) {
  const pts = [];
  const L = lineLengthM(path);
  let m = 0, t = pl.startedAt, batt = rint(82, 98);
  const put = (p, time, speed, course) => { pts.push({ t: new Date(Math.round(time)), lat: +p.lat.toFixed(6), lon: +p.lon.toFixed(6), speed: Math.max(0, Math.round(speed)), course: Math.round(course), battery: Math.max(20, Math.round(batt)) }); batt -= 0.06; };
  // at the loading gate, from the time the tracker was fitted
  const start = pointAlong(path, 0);
  for (let s = pl.createdAt + 4 * MIN; s < pl.startedAt; s += 5 * MIN) put(near(start, 25), s, 0, 0);
  const drive = (toM, until) => {
    if (toM <= m || until <= t) { m = Math.max(m, toM); t = Math.max(t, until); return; }
    const avg = ((toM - m) / ((until - t) / 1000)) * 3.6;
    const n = Math.max(1, Math.round((until - t) / MIN));
    const m0 = m, t0 = t;
    for (let i = 1; i <= n; i++) {
      const mm = m0 + ((toM - m0) * i) / n;
      put(pointAlong(path, mm), t0 + ((until - t0) * i) / n, Math.min(topKmh, avg * between(0.65, 1.3)), headingAt(path, mm));
    }
    m = toM; t = until;
  };
  const stand = (p, from, to) => { for (let s = from; s < to; s += 3 * MIN) put(near(p, 4), s, 0, 0); };
  for (const e of pl.events) {
    drive(e.km * 1000, e.startAt);
    if (e.kind === 'stop') stand(e.place, e.startAt, e.endAt);
    else if (e.kind === 'gap') { m = (e.km + e.advanceKm) * 1000; t = e.endAt; } // the tracker sent nothing
    else if (e.kind === 'detour') {
      // off the highway down a village road, a halt there, and back to the highway further on
      const out = pointAlong(path, e.km * 1000), back = pointAlong(path, (e.km + 0.8) * 1000);
      const legs = 6, stay = e.halt * MIN, ride = (e.endAt - e.startAt - stay) / 2;
      for (let i = 1; i <= legs; i++) put({ lat: out.lat + ((e.place.lat - out.lat) * i) / legs, lon: out.lon + ((e.place.lon - out.lon) * i) / legs }, e.startAt + (ride * i) / legs, between(14, 26), 200);
      stand(e.place, e.startAt + ride, e.startAt + ride + stay);
      for (let i = 1; i <= legs; i++) put({ lat: e.place.lat + ((back.lat - e.place.lat) * i) / legs, lon: e.place.lon + ((back.lon - e.place.lon) * i) / legs }, e.startAt + ride + stay + (ride * i) / legs, between(14, 26), 20);
      m = (e.km + 0.8) * 1000; t = e.endAt;
    }
  }
  drive(L, pl.arrivalAt);
  // the fastest moment of the trip, as the driving summary says
  const moving = pts.filter((p) => p.speed > 20);
  if (moving.length) moving[Math.floor(moving.length / 2)].speed = topKmh;
  const end = pointAlong(path, L);
  stand(end, pl.arrivalAt + 2 * MIN, pl.receiveAt);
  return pts;
}

// What the people on the phone and in the control room wrote, so the closed alerts read like real ones.
const SAID_OK = [
  ['BREAKDOWN', 'The tarpaulin rope had come loose; he tied it again and moved on.'],
  ['BREAKDOWN', 'Puncture on the rear left tyre. He sent a photo of the changed wheel.'],
  ['OTHER', 'Stopped to answer nature\'s call.'],
  ['POLICE', 'Traffic police stopped the truck to check the papers.'],
  ['BREAKDOWN', 'The engine was heating up; he let it cool for a few minutes.'],
  ['OTHER', 'Took a call from the transporter about the next load.'],
];
const SAID_BAD = [
  ['JAM', 'Said he was stuck in a traffic jam.', 'Driver says traffic jam, but no jam is seen at that place.'],
  ['MEAL', 'Said he stopped for tea.', 'Driver says food or rest, but there is no tea stall or line hotel at that place.'],
  ['BREAKDOWN', 'Said the truck was overheating.', 'The works mechanic checked the truck on arrival and found nothing wrong.'],
  [null, null, null],
];
const CLOSE = {
  STOP: { ok: ['Driver explained the halt and moved on. Load fine at the works.', 'Checked on the map: the truck moved off within a few minutes of the call.', 'Reason is believable; nothing short at the works.'],
    bad: ['Load came in short at the works. Debit note raised to the transporter.', 'Driver did not answer the first two calls. Load short at the works.', 'Patrol reached after the truck had left; fresh coal dust on the roadside at the spot.', 'Second halt at this spot this month. Driver put on the watch list.'] },
  RED: { ok: ['Hot tyre; told him never to stop inside the unlit stretch.', 'He stopped behind a broken-down truck. Load fine at the works.'], bad: ['Stood with lights off inside the unlit stretch. Load short at the works.', 'Patrol informed; truck had left before it reached. Load short at the works.'] },
  OVERSTAY: { ok: ['Driver was eating; told him the limit is 40 minutes.', 'Driver was sleeping after a double shift; transporter told to rest its drivers.'], bad: ['Phone busy for 20 minutes during the halt. Load short at the works.', 'Long halt at night and the load came in short. Transporter informed.'] },
  SIGNAL_LOST: { ok: ['Tracker came back on its own. Seal and cable checked at the gate: fine.', 'Network gap; the truck kept moving at normal speed.'], bad: ['Tracker cable found loose at the gate. Load short. Re-fitted and noted.', 'Tracker silent for most of the halt. Load short at the works; case opened with the transporter.'] },
  DEVIATION: { ok: ['NH-19 was blocked after an accident near Andal; he went round by the village road.', 'Driver went to his village to drop his helper; warned.'], bad: ['No reason given for the village road. Load short at the works.', 'Took the village road and stood there 20 minutes. Load short; transporter told.'] },
  SHORTAGE: { bad: ['Debit note raised to the transporter.', 'Shortage recovered from the transporter\'s bill.', 'Re-weighed on the check weighbridge: matches the works reading. Debit note raised.'] },
  SEAL_MISMATCH: { bad: ['Seal number on the truck did not match the challan. Photos taken; transporter called.'] },
  WEIGH_CHECK: { ok: ['Driver went to the check weighbridge; weight noted on the trip.'] },
};

/**
 * Three months of past trips, with everything that belongs to them. Runs once: when sample trips are there,
 * it adds nothing.
 */
export async function loadDemoHistory() {
  if (await Trip.exists({ sample: true, status: 'COMPLETED' })) return false;
  const now = Date.now();
  // The sample price of coal, unless someone has already put their own price on it.
  await Material.updateOne({ name: 'Coal', $or: [{ ratePerTonne: { $in: [6500, 8000, null, 0] } }] }, { $set: { ratePerTonne: 7200 } });
  const coal = await Material.findOne({ name: 'Coal' }).lean();
  const site = {}, route = {};
  for (const [k, s] of Object.entries(SITES)) site[k] = await Site.findOne({ name: s.name }).lean();
  for (const [k, r] of Object.entries(ROUTES)) route[k] = await Route.findOne({ name: r.name }).lean();
  if (!coal || Object.values(site).some((x) => !x) || Object.values(route).some((x) => !x?.points?.length)) {
    console.log('[sample] the sample places are not there ("npm run seed" puts them in)');
    return false;
  }
  const tr = {};
  for (const [k, t] of Object.entries(TRANSPORTERS)) tr[k] = (await Transporter.findOne({ name: t.name }).lean()) || (await Transporter.create({ ...t, sample: true })).toObject();
  const zoneOf = {};
  for (const z of ZONES) zoneOf[z.at] = await Zone.findOne({ name: z.name }).lean();
  const trunk = route.raniganj.points;
  const trunkKm = lineLengthM(trunk) / 1000;
  const P = Object.fromEntries(Object.entries(ALONG).map(([k, a]) => [k, placeOnRoad(trunk, a.km, a.off)]));
  const devices = await sampleTrackers(site, now);
  const deviceFree = new Map(Object.keys(devices).map((c) => [c, 0]));

  // 1. Plan the trips day by day: which truck and driver, when, and what happens on the road.
  const plans = [];
  for (let day = 90; day >= 0; day--) {
    // Each day draws from its own starting point, so the story comes out the same whatever the date of the seeding.
    seed = mix(BASE_SEED ^ mix(day + 1));
    const d0 = midnight(now) - day * DAY;
    const sunday = ist(d0).getUTCDay() === 0;
    const n = sunday ? rint(3, 5) : rint(7, 10);
    const usedTrucks = new Set(), usedDrivers = new Set();
    const today = [];
    for (let i = 0; i < n; i++) {
      const left = truckList.filter((t) => !usedTrucks.has(t.plate));
      let w = rnd() * left.reduce((s, t) => s + t.runs, 0);
      const truck = left.find((t) => (w -= t.runs) <= 0) || left[0];
      usedTrucks.add(truck.plate);
      today.push(truck);
    }
    // Trucks with a regular driver first, then Maa Tara's trucks with whoever of its drivers is free.
    const order = (t) => (t.regular ? 0 : t.plate === STEADY ? 1 : 2);
    today.sort((a, b) => order(a) - order(b));
    for (const truck of today) {
      const tk = truck.tk;
      const pool = (truck.plate === STEADY ? STEADY_DRIVERS.map((x) => driverOf[x]) : poolOf(tk)).filter((d) => d.name !== truck.regular && !usedDrivers.has(d.name));
      // A relief driver when the regular one is off or busy: Bablu Yadav asks for every extra trip he can get.
      const wOf = (d) => (d.name === BABLU ? 3 : 1);
      const relief = () => { let w = rnd() * pool.reduce((s, d) => s + wOf(d), 0); return pool.find((d) => (w -= wOf(d)) <= 0) || pool[0]; };
      let driver = truck.regular && chance(tk === 'maatara' || tk === 'bhowmick' ? 0.8 : 0.88) && !usedDrivers.has(truck.regular) ? driverOf[truck.regular] : relief();
      if ((!driver || usedDrivers.has(driver.name)) && truck.plate !== STEADY) driver = poolOf(tk).find((d) => !usedDrivers.has(d.name));
      if (!driver || usedDrivers.has(driver.name)) continue;
      usedDrivers.add(driver.name);
      const siteKey = tk === 'shivam' ? 'raniganj' : chance(tk === 'purbanchal' ? 0.3 : 0.72) ? 'raniganj' : 'asansol';
      // Trucks leave in three waves, timed around the city's no-entry hours (08-11 and 17-21).
      const noNight = tk === 'shivam' || (sunday && chance(0.5));
      const x = rnd(), pMid = 0.42;
      const h = x < 0.3 ? between(5.0, 6.75) : x < 0.3 + pMid || noNight ? between(11.0, 15.5) : between(21.0, 25.5);
      const startedAt = Math.round(d0 + h * HOUR);
      if (startedAt + 4 * HOUR > now - 10 * MIN) continue; // only trips that are over
      const createdAt = startedAt - rint(18, 42) * MIN;
      const path = route[siteKey].points;
      const Lkm = lineLengthM(path) / 1000;
      const along = (k) => ALONG[k].km + (Lkm - trunkKm);
      const night = nightAt(startedAt + 25 * MIN);
      const recent = day <= 25;

      // What happens on the road, and how likely each thing makes a loss.
      let lossP = { bhowmick: 0.01, maatara: 0.015, purbanchal: recent ? 0.25 : 0.015, shivam: 0.008 }[tk];
      let haltP = { bhowmick: 0.025, maatara: 0.045, purbanchal: recent ? 0.17 : 0.03, shivam: 0.015 }[tk] + (night ? 0.04 : 0);
      if (driver.name === BABLU) { haltP = Math.max(haltP, 0.15); lossP = Math.max(lossP, 0.06); }
      const ev = [];
      if (chance(0.3)) ev.push({ km: along('checkpost'), kind: 'stop', key: 'checkpost', place: near(P.checkpost, 30), minutes: rint(4, 14) });
      const tea = chance(night ? 0.4 : 0.3);
      const longTea = tea && chance(driver.name === BABLU ? 0.2 : tk === 'maatara' ? 0.12 : 0.06);
      if (tea) ev.push({ km: along('lineHotel'), kind: 'stop', key: 'lineHotel', place: near(P.lineHotel, 45), minutes: longTea ? (night ? rint(28, 62) : rint(48, 85)) : night ? rint(10, 19) : rint(12, 36), long: longTea });
      let halt = null;
      if (chance(haltP)) { const y = rnd(); halt = night ? (y < 0.55 ? 'layby' : y < 0.68 ? 'culvert' : y < 0.82 ? 'unlit' : 'gate') : (y < 0.45 ? 'layby' : y < 0.65 ? 'culvert' : y < 0.78 ? 'unlit' : 'gate'); }
      if (halt) ev.push({ km: along(halt), kind: 'stop', key: halt, place: near(P[halt], halt === 'unlit' ? 160 : halt === 'gate' ? 60 : 40), minutes: rint(12, 38), theft: true });
      const surprise = chance(0.04);
      if (surprise) ev.push({ km: along('checkWeigh'), kind: 'stop', key: 'checkWeigh', place: near(P.checkWeigh, 25), minutes: rint(9, 16) });
      const silent = chance(tk === 'maatara' ? 0.05 : 0.015);
      if (silent) ev.push({ km: along('silent') - 0.2, kind: 'gap', key: 'silent', place: near(P.silent, 250), minutes: rint(18, 55), advanceKm: 0.4 });
      const detour = chance(0.03);
      if (detour) { const halt2 = rint(8, 20); ev.push({ km: along('detour') - 0.4, kind: 'detour', key: 'detour', place: near(P.detour, 120), minutes: halt2 + rint(10, 16), halt: halt2, extraKm: between(1.6, 2.4) }); }
      const weak = chance(0.12);
      if (weak) { const long = chance(0.15); ev.push({ km: along('weakNetwork') - 0.6, kind: 'gap', key: 'weakNetwork', place: near(P.weakNetwork, 400), minutes: long ? rint(27, 40) : rint(8, 20), advanceKm: between(1.0, 1.6), long }); }
      if (chance(0.07)) { const k = between(3.5, Lkm - 3.5); ev.push({ km: k, kind: 'stop', key: 'roadside', place: fix(offset(pointAlong(path, k * 1000), between(8, 25), between(0, 360))), minutes: rint(11, 22) }); }
      if (driver.name === 'Raju Sharma' && truck.plate === 'WB38D0414' && day >= 24 && day <= 28 && !plans.some((p) => p.sealCut)) ev.sealCut = true;
      ev.push({ km: along('cityEntry'), kind: 'noentry', key: 'cityEntry', place: near(P.cityEntry, 60) });
      ev.sort((a, b) => a.km - b.km);

      // Drive it: times along the road, the no-entry wait at the city, arrival at the works.
      const v0 = between(26, 34) + (night ? 4 : 0);
      let t = startedAt, km = 0, extraKm = 0;
      const events = [];
      for (const e of ev) {
        t += ((Math.max(e.km, km) - km) / (v0 * between(0.85, 1.15))) * HOUR;
        km = Math.max(e.km, km);
        if (e.kind === 'noentry') {
          const hh = hourOf(t);
          const opens = hh >= 8 && hh < 11 ? 11 : hh >= 17 && hh < 21 ? 21 : null;
          if (opens == null) continue;
          const until = midnight(t) + opens * HOUR + rint(2, 9) * MIN;
          const wait = Math.round((until - t) / MIN);
          if (wait < 5) { t = until; continue; }
          Object.assign(e, { kind: 'stop', minutes: wait, opens });
        }
        e.startAt = Math.round(t);
        if (e.kind === 'stop' || e.kind === 'detour') t += e.minutes * MIN;
        if (e.kind === 'gap') { t += e.minutes * MIN; km += e.advanceKm; }
        if (e.kind === 'detour') extraKm += e.extraKm;
        e.endAt = Math.round(t);
        events.push(e);
      }
      t += ((Lkm - km) / v0) * HOUR;
      const arrivalAt = Math.round(t);
      const receiveAt = arrivalAt + rint(4, nightAt(arrivalAt) ? 18 : 12) * MIN;
      const unloadAt = receiveAt + rint(18, 40) * MIN;
      const completedAt = unloadAt + rint(4, 12) * MIN;
      const receiver = receiverAt(receiveAt);
      const unloadOp = unloadOperatorAt(unloadAt);

      // Was material taken? The halts, the long tea, a silent tracker and a detour each make it likelier.
      if (halt) lossP = Math.max(lossP, HALT_LOSS[halt]);
      if (longTea) lossP = Math.max(lossP, 0.6);
      if (silent) lossP = Math.max(lossP, 0.7);
      if (detour) lossP = Math.max(lossP, 0.5);
      if (driver.name === BABLU) lossP = Math.max(lossP, receiver === SWAPAN ? 0.88 : 0.08);
      const lost = chance(lossP);
      const tare = r10(truck.tare + between(-60, 60)); // diesel, the helper, tools and mud on the body
      const net = r10(truck.cap === 30500 ? between(28000, 31800) : truck.cap === 20000 ? between(18400, 21200) : between(24200, 27600));
      let shortKg;
      if (truck.plate === STEADY && chance(0.75)) shortKg = r10(between(150, 210));
      else if (!lost && chance(0.03)) shortKg = -r10(between(10, 40)); // the works weighbridge read a little more
      // What goes missing varies a lot from trip to trip (a few sacks to a dozen); weighbridges differ a little always.
      else shortKg = r10((net * (lost ? 0.7 * Math.exp(rnd() * Math.log(3.0 / 0.7)) : between(0.03, 0.27))) / 100);
      if (unloadOp === LIGHT && truck.plate !== STEADY) shortKg += r10(between(35, 65));
      const dev = [...deviceFree.entries()].filter(([c, free]) => free <= createdAt && !(c === 'VG-0206' && createdAt > now - 3 * DAY)).map(([c]) => c);
      const deviceCode = dev.length ? pick(dev) : pick([...deviceFree.keys()]);
      deviceFree.set(deviceCode, completedAt + rint(60, 120) * MIN); // the tracker goes back to a depot
      plans.push({
        _id: oid(), day, truck, driver, tk, siteKey, path, Lkm, createdAt, startedAt, arrivalAt, receiveAt, unloadAt, completedAt, events, receiver, unloadOp,
        km: +(Lkm + extraKm + between(-0.2, 0.3)).toFixed(1), tare, net, shortKg, lost, surprise, sealCut: !!ev.sealCut, deviceCode, night, lossy: lost,
        loader: loaderAt(siteKey, createdAt), loadOp: loadOperatorAt(siteKey, createdAt - 5 * MIN),
      });
    }
  }

  // 2. Numbers in the order things happened: trip numbers per day, challans and seals per depot, e-way bills,
  //    slips per weighbridge, debit notes per month.
  plans.sort((a, b) => a.createdAt - b.createdAt);
  const seqOf = new Map();
  const next = (key, first = 1) => { const n = seqOf.has(key) ? seqOf.get(key) + 1 : first; seqOf.set(key, n); return n; };
  let ewb = 341004582716;
  for (const pl of plans) {
    const d = ymd(pl.createdAt);
    pl.tripNo = `VGL-${d}-${String(next(`trip:${d}`)).padStart(3, '0')}`;
    const fy = finYear(pl.createdAt);
    pl.challanNo = `${pl.siteKey === 'raniganj' ? 'RCD' : 'ACY'}/${fy}/${String(next(`ch:${pl.siteKey}:${fy}`, pl.siteKey === 'raniganj' ? 4318 : 1877)).padStart(5, '0')}`;
    pl.sealNo = `RF${next(`seal:${pl.siteKey}`, pl.siteKey === 'raniganj' ? 2104112 : 3106457)}`;
    pl.loadSlip = String(next(`slip:${pl.siteKey}`, pl.siteKey === 'raniganj' ? 48211 : 21874));
    ewb += rint(3, 60);
    pl.ewayNo = String(ewb);
  }
  for (const pl of [...plans].sort((a, b) => a.unloadAt - b.unloadAt)) pl.unloadSlip = String(next('slip:works', 113402));

  // 3. The records, the way the app writes them.
  const trips = [], alerts = [], stops = [], points = [];
  const rate = coal.ratePerTonne || 7200;
  // Each truck's and driver's record so far, for the risk the loading gate sees before the trip starts.
  const sofar = new Map();
  const statsOf = (k) => { if (!sofar.has(k)) sofar.set(k, { trips: 0, flagged: 0, outOfTol: 0 }); return sofar.get(k); };
  for (const pl of plans) {
    const { _id, truck, driver, tk } = pl;
    const vStats = statsOf(`v:${truck.plate}`), dStats = statsOf(`d:${driver.phone}`);
    const risk = riskFor({ vehicle: { stats: { ...vStats } }, driver: { stats: { ...dStats } }, material: coal, night: nightAt(pl.startedAt), redZones: 1 });
    const from = site[pl.siteKey], to = site.works, rt = route[pl.siteKey];
    const pct = +((pl.shortKg / pl.net) * 100).toFixed(2);
    const within = Math.abs(pct) <= 0.5;
    const flags = [];
    const tripAlerts = [];
    const mk = (type, severity, title, at, extra = {}) => {
      const alertId = oid();
      if (severity === 'ALERT' || severity === 'CRITICAL') flags.push({ at: new Date(at), raisedAt: new Date(at), type, severity, text: title, alertId });
      const who = controlAt(at);
      const accepted = at + rint(1, 6) * MIN;
      const pool = CLOSE[type === 'STOP' && extra.red ? 'RED' : type === 'STOP' && extra.overstay ? 'OVERSTAY' : type] || CLOSE.STOP;
      const bad = !within && type !== 'WEIGH_CHECK';
      const closeNote = (bad ? pool.bad : pool.ok || pool.bad)?.[Math.floor(rnd() * (bad ? pool.bad : pool.ok || pool.bad).length)] || '';
      const { red, overstay, ...rest } = extra;
      tripAlerts.push({ _id: alertId, tripId: _id, plate: truck.plate, dedupe: `${type}:${alertId}`, type, severity, status: 'CLOSED', title, text: rest.text || '', at: new Date(at), createdAt: new Date(at), updatedAt: new Date(accepted + 15 * MIN), sample: true,
        acceptedBy: who, acceptedAt: new Date(accepted), closedBy: who, closedAt: new Date(accepted + rint(6, 25) * MIN), outcome: severity === 'WATCH' || severity === 'INFO' ? 'EXPLAINED' : bad ? 'SUSPICIOUS' : 'EXPLAINED', closeNote, ...rest });
      return alertId;
    };
    const callFor = (at, theft) => {
      const s = theft && !within ? pick(SAID_BAD) : pick(SAID_OK);
      if (!s[0]) return { provider: 'bolna', status: 'NO_ANSWER', answered: false, attempts: 3, startedAt: new Date(at + 30000) };
      return { provider: 'bolna', status: 'COMPLETED', answered: true, attempts: theft && !within ? rint(1, 2) : 1, reason: s[0], summary: s[1], ...(s[2] ? { mismatch: s[2] } : {}), startedAt: new Date(at + 30000), endedAt: new Date(at + rint(70, 160) * 1000) };
    };
    const tripStops = [];
    for (const e of pl.events) {
      if (e.kind === 'stop') {
        const night = nightAt(e.startAt);
        const z = { checkpost: zoneOf.checkpost, lineHotel: zoneOf.lineHotel, unlit: zoneOf.unlit, checkWeigh: zoneOf.checkWeigh, cityEntry: zoneOf.cityEntry }[e.key];
        const s = { _id: oid(), tripId: _id, startAt: new Date(e.startAt), endAt: new Date(e.endAt), open: false, ...fix(e.place), minutes: e.minutes, createdAt: new Date(e.startAt), updatedAt: new Date(e.endAt), zoneId: z?._id, zoneName: z?.name };
        const limit = night ? 5 : 10;
        if (e.key === 'checkpost') Object.assign(s, { verdict: 'CHECKPOST', reason: 'Check-post' });
        else if (e.key === 'lineHotel') {
          const max = night ? 20 : 40;
          if (e.minutes <= max) Object.assign(s, { verdict: 'REST', reason: `Authorised rest place "${z.name}" (up to ${max} min)` });
          else {
            Object.assign(s, { verdict: 'OVERSTAY' });
            s.alertId = mk('STOP', 'ALERT', `Overstayed at rest place "${z.name}" - ${e.minutes} min (allowed ${max})`, e.startAt + max * MIN, { ...fix(e.place), stopId: s._id, overstay: true, call: callFor(e.startAt + max * MIN, true) });
          }
        } else if (e.key === 'checkWeigh') {
          Object.assign(s, { verdict: 'ALLOWED', reason: `Surprise weighment at "${z.name}"` });
          mk('WEIGH_CHECK', 'WATCH', `Surprise weighment due at "${z.name}"`, e.startAt - 6 * MIN, { ...fix(e.place) });
        } else if (e.key === 'cityEntry') {
          Object.assign(s, { verdict: 'NOENTRY', reason: 'No-entry hours' });
        } else if (e.key === 'unlit') {
          Object.assign(s, { verdict: 'RED' });
          s.alertId = mk('STOP', 'CRITICAL', `Stopped inside red zone "${z.name}" - ${e.minutes} min`, e.startAt + Math.min(e.minutes, 3) * MIN, { ...fix(e.place), stopId: s._id, red: true, call: callFor(e.startAt + 3 * MIN, true) });
        } else {
          // the lay-by, the culvert, the last stretch, or anywhere on the open road
          Object.assign(s, { verdict: 'UNEXPLAINED', reason: 'No jam seen on the map at that time' });
          const sev = e.minutes >= limit * 2 ? 'CRITICAL' : 'ALERT';
          s.alertId = mk('STOP', sev, `Unexplained stop${night ? ' at night' : ''} - ${e.minutes} min`, e.startAt + limit * MIN, { ...fix(e.place), stopId: s._id, call: callFor(e.startAt + limit * MIN, !!e.theft) });
        }
        tripStops.push(s);
      } else if (e.kind === 'gap' && (e.key === 'silent' || e.long)) {
        const p = fix(e.place);
        mk('SIGNAL_LOST', 'ALERT', `No signal from the tracker for ${e.minutes} min`, e.startAt + 15 * MIN, { ...p, text: `Last heard at ${clock(e.startAt)}. Could be a dead zone, a flat battery, or the tracker switched off or shielded.` });
      } else if (e.kind === 'detour') {
        mk('DEVIATION', 'ALERT', `Off the approved route by ${(e.extraKm / 2.2).toFixed(1)} km`, e.startAt + 6 * MIN, { ...fix(e.place), text: `Left "${rt.name}" at ${clock(e.startAt)}.` });
      }
    }
    if (pl.sealCut) mk('SEAL_MISMATCH', 'CRITICAL', 'Seal on the truck is not the seal fitted at loading', pl.receiveAt + 2 * MIN, { text: `Fitted ${pl.sealNo} at loading; the receiver found a different seal.` });
    const netU = pl.net - pl.shortKg;
    const tareU = r10(pl.tare + between(-30, 10));
    if (pct > 0.5) mk('SHORTAGE', 'ALERT', `Short by ${kgs(pl.shortKg)} (${pct}%) - allowed 0.5%`, pl.unloadAt, { text: `Loaded ${kgs(pl.net)}, received ${kgs(netU)}.` });
    tripAlerts.sort((a, b) => a.at - b.at);
    alerts.push(...tripAlerts.map((a) => ({ ...a, tripNo: pl.tripNo })));
    stops.push(...tripStops);
    const flagged = flags.length > 0;
    const stoppedMin = tripStops.reduce((s, x) => s + x.minutes, 0);
    const sus = !within;
    const inspected = flagged || risk.level === 'HIGH'; // as the receiving gate does
    const day = pl.day;
    const moistL = +between(6.2, 9.4).toFixed(1);
    trips.push({
      _id, tripNo: pl.tripNo, status: 'COMPLETED', sim: false, sample: true, vehicleId: undefined, plate: truck.plate,
      plateScan: { method: chance(0.12) ? 'TYPED' : 'SCAN' }, deviceScan: { method: 'SCAN' },
      transporterId: tr[tk]._id, transporterName: tr[tk].name, driverName: pl.driver.name, driverPhone: driver.phone,
      deviceId: devices[pl.deviceCode]._id, deviceCode: pl.deviceCode, materialId: coal._id, materialName: coal.name, tolerancePct: 0.5,
      fromSiteId: from._id, fromName: from.name, from: { lat: from.lat, lon: from.lon, radiusM: from.radiusM }, toSiteId: to._id, toName: to.name, to: { lat: to.lat, lon: to.lon, radiusM: to.radiusM },
      routeId: rt._id, routeName: rt.name,
      weights: { tareKg: pl.tare, grossKg: pl.tare + pl.net, netKg: pl.net, slipNo: pl.loadSlip }, sealNo: pl.sealNo, tarpaulin: true,
      docs: { challanNo: pl.challanNo, ewayNo: pl.ewayNo, ewayValidTill: new Date(midnight(pl.createdAt) + 2 * DAY - 1000) },
      bridge: { load: BRIDGES[pl.siteKey], loadOperator: pl.loadOp, unload: BRIDGES.works, unloadOperator: pl.unloadOp },
      createdByName: pl.loader, startedAt: new Date(pl.startedAt), distanceKm: rt.distanceKm, expectedMinutes: rt.expectedMinutes,
      etaAt: new Date(pl.startedAt + rt.expectedMinutes * MIN), flagged, flagLevel: flags.some((f) => f.severity === 'CRITICAL') ? 'CRITICAL' : flagged ? 'ALERT' : undefined, flags, checks: [],
      counts: { stops: tripStops.length, microStops: rint(0, 3), alerts: flags.length, stoppedMin, km: pl.km }, progressPct: 100, engine: {},
      lastPos: { lat: to.lat, lon: to.lon, speed: 0, course: 0, t: new Date(pl.receiveAt) },
      arrival: { at: new Date(pl.arrivalAt), by: 'GEOFENCE' },
      receive: { at: new Date(pl.receiveAt), byName: pl.receiver, plateMethod: chance(0.1) ? 'TYPED' : 'SCAN', deviceMethod: 'SCAN', trackerWithTruck: true },
      seal: { seen: pl.sealCut ? `RF${String(+pl.sealNo.slice(2) + 731)}` : pl.sealNo, ok: !pl.sealCut, at: new Date(pl.receiveAt + 2 * MIN), byName: pl.receiver },
      inspection: inspected
        ? { required: true, done: true, at: new Date(pl.receiveAt + rint(6, 15) * MIN), byName: pl.receiver, verdict: sus ? 'SUSPECT' : 'CLEAR', sealOk: !pl.sealCut, tarpaulinOk: !sus || chance(0.5), trackerOk: true, loadLevelOk: !sus, photoIds: [],
          remarks: sus ? pick(['Load level low at the back corner; fresh marks on the tarpaulin ropes.', 'Seal intact, but the load is lower on the left side than the photo at loading.', 'Tarpaulin retied with a different knot; load uneven at the back.']) : pick(['Seal intact, tarpaulin tied, load level even.', 'Seal and tarpaulin fine; load matches the loading photo.', 'Checked the body and the seal; nothing wrong.']) }
        : { required: false, done: false, photoIds: [] },
      unload: { at: new Date(pl.unloadAt), byName: pl.receiver, grossKg: tareU + netU, tareKg: tareU, netKg: netU, slipNo: pl.unloadSlip, shortKg: pl.shortKg, shortPct: pct, withinTolerance: within },
      quality: chance(0.6) ? { grade: 'G10', moisturePct: +(moistL - between(0.1, 0.6)).toFixed(1), sampleNo: `QC/${finYear(pl.unloadAt)}/${String(2000 + trips.length)}`, note: '' } : undefined,
      loadMoisturePct: moistL,
      surprise: pl.surprise ? { zoneId: zoneOf.checkWeigh._id, zoneName: zoneOf.checkWeigh.name, toldAt: new Date(pl.events.find((e) => e.key === 'checkWeigh').startAt - 6 * MIN), doneAt: new Date(pl.events.find((e) => e.key === 'checkWeigh').endAt) } : undefined,
      sightings: pl.surprise ? [{ at: new Date(pl.events.find((e) => e.key === 'checkWeigh').startAt + 5 * MIN), byName: 'Check weighbridge, Andal', place: zoneOf.checkWeigh.name, grossKg: pl.tare + pl.net - (pl.lost && pl.events.findIndex((e) => e.key === 'checkWeigh') > pl.events.findIndex((e) => e.theft) && pl.events.some((e) => e.theft) ? pl.shortKg : r10(between(0, 40))), sealOk: true, tarpaulinOk: true }] : [],
      notes: [], loadPhotoIds: [], completedAt: new Date(pl.completedAt), createdAt: new Date(pl.createdAt), updatedAt: new Date(pl.completedAt),
      risk,
      hold: flagged && day > 14 ? { released: true, at: new Date(pl.completedAt + rint(2, 6) * DAY), byName: STAFF.manager, reason: sus ? 'Recovered through the debit note; payment released' : 'Checked the stop and the photos; payment released' } : undefined,
      recovery: within || pct < 0 ? undefined : (() => {
        const over = Math.max(0, pl.shortKg - pl.net * 0.005);
        const st = day > 14 ? (chance(0.9) ? 'SETTLED' : 'WAIVED') : day > 4 ? 'RAISED' : 'DRAFT';
        return { status: st, kg: Math.round(over), amount: Math.round((over / 1000) * rate), at: new Date(pl.completedAt + rint(30, 240) * MIN), byName: STAFF.manager, note: st === 'WAIVED' ? 'Waived: first shortage of this truck this quarter' : '' };
      })(),
    });
    pl.trip = trips[trips.length - 1];
    for (const st of [vStats, dStats]) { st.trips++; if (flagged) st.flagged++; if (!within) st.outOfTol++; }
  }
  // Debit note numbers per month, in the order they were raised.
  for (const t of trips.filter((x) => x.recovery && x.recovery.status !== 'DRAFT').sort((a, b) => a.recovery.at - b.recovery.at)) {
    const ym = ymd(+t.recovery.at).slice(0, 4);
    t.recovery.noteNo = `DN-${ym}-${String(next(`dn:${ym}`)).padStart(3, '0')}`;
  }
  // A few notes people wrote on trips.
  const noteOn = (t, by, text, at) => t.notes.push({ at: new Date(at), by, text });
  for (const t of trips) {
    if (t.plateScan.method === 'TYPED' && chance(0.4)) noteOn(t, t.createdByName, 'Number plate muddy; typed in by hand.', +t.createdAt + 3 * MIN);
    else if (chance(0.015)) noteOn(t, t.createdByName, `Driver changed at loading: ${t.driverName} came in place of the regular driver.`, +t.createdAt + 5 * MIN);
    else if (chance(0.01)) noteOn(t, t.receive.byName, 'Truck waited at the works gate: tippler under repair.', +t.receive.at + 10 * MIN);
  }

  // The tracker traces, made after the numbers so each trip's top speed matches its driving summary.
  for (const pl of plans) {
    const drv = sampleDriving(pl.trip);
    for (const p of traceOf(pl, pl.path, drv.topKmh)) points.push({ _id: oid(), deviceId: devices[pl.deviceCode]._id, tripId: pl._id, ...p });
  }

  await Trip.insertMany(trips, { timestamps: false });
  await Alert.insertMany(alerts, { timestamps: false });
  await Stop.insertMany(stops, { timestamps: false });
  for (let i = 0; i < points.length; i += 5000) await Position.collection.insertMany(points.slice(i, i + 5000), { ordered: false });

  // Trucks and drivers with their papers and their totals.
  const vehicleOf = {};
  for (const tk of truckList) {
    const mine = trips.filter((t) => t.plate === tk.plate);
    const stats = { trips: mine.length, flagged: mine.filter((t) => t.flagged).length, shortKg: mine.reduce((s, t) => s + Math.max(0, t.unload.shortKg), 0), outOfTol: mine.filter((t) => !t.unload.withinTolerance).length };
    const found = await Vehicle.findOne({ plate: tk.plate }).lean();
    if (found && !found.sample) { vehicleOf[tk.plate] = found; continue; } // a real truck with this number: left alone
    const exp = (a, b) => new Date(now + rint(a, b) * DAY);
    const docs = { insurance: exp(40, 320), fitness: exp(60, 400), permit: exp(90, 700), pollution: exp(20, 170) };
    if (tk.plate === 'WB41F0938') docs.pollution = exp(-6, -4); // pollution certificate ran out last week
    if (tk.plate === 'JH10BP2278') docs.insurance = exp(5, 9); // insurance due next week
    vehicleOf[tk.plate] = await Vehicle.findOneAndUpdate({ plate: tk.plate }, { $set: { transporterId: tr[tk.tk]._id, type: tk.body, tareKg: tk.tare, capacityKg: tk.cap, docs, stats, sample: true, active: true } }, { upsert: true, returnDocument: 'after' }).lean();
  }
  await Trip.bulkWrite(trips.map((t) => ({ updateOne: { filter: { _id: t._id }, update: { $set: { vehicleId: vehicleOf[t.plate]?._id } } } })));
  await Vehicle.updateOne({ plate: 'WB38D0414', sample: true }, { $set: { watch: true, watchReason: 'Seal on the truck did not match the challan at the works gate last month' } });
  for (const d of driverList) {
    const mine = trips.filter((t) => t.driverPhone === d.phone);
    const found = await Driver.findOne({ phone: d.phone }).lean();
    if (found && !found.sample) continue;
    await Driver.findOneAndUpdate({ phone: d.phone }, { $set: {
      name: d.name, licenseNo: d.licence, language: d.lang, transporterId: tr[d.drivesFor[0]]._id, sample: true, active: true,
      consent: { at: new Date(now - rint(95, 140) * DAY), method: 'SIGNED', byName: STAFF.loading.raniganj[0] }, briefedAt: new Date(now - rint(92, 130) * DAY),
      stats: { trips: mine.length, flagged: mine.filter((t) => t.flagged).length },
    } }, { upsert: true });
  }
  // One driver who is no longer allowed to load.
  const bl = BLACKLISTED, blAt = now - bl.daysAgo * DAY;
  if (!(await Driver.exists({ phone: bl.phone }))) {
    const reason = `Seen unloading coal into a pickup van near Andal on ${dayLabel(blAt - 2 * DAY)}; transporter informed, police complaint lodged`;
    await Driver.create({ name: bl.name, phone: bl.phone, licenseNo: bl.licenseNo, language: bl.language, transporterId: tr[bl.transporter]._id, sample: true, blacklisted: true, blacklistReason: reason, blacklistedAt: new Date(blAt), blacklistedBy: bl.byName, active: false });
    await BlacklistLog.insertMany([
      { at: new Date(blAt), kind: 'DRIVER', key: bl.phone, label: bl.name, action: 'ADD', reason, byName: bl.byName, sample: true },
      { at: new Date(now - 9 * DAY + 7 * HOUR), kind: 'DRIVER', key: bl.phone, label: bl.name, action: 'BLOCKED', reason: `Came to load at ${SITES.asansol.name} with ${TRANSPORTERS.maatara.name}; turned back at the gate`, byName: STAFF.loading.asansol[0], sample: true },
    ]);
  }

  // Counters, so the next real trip, case and debit note get the next number after the sample ones.
  for (const [key, seq] of seqOf) if (/^(trip|dn):/.test(key)) await Counter.updateOne({ key }, { $max: { seq } }, { upsert: true });

  // Settings that only the sample fills, and only where nothing is set yet.
  const S = await getSettings();
  const fill = {};
  if (!S.companyName || S.companyName === 'Sample Minerals Pvt Ltd') fill.companyName = COMPANY;
  if (!S.baselineShortPct) fill.baselineShortPct = 1.1;
  if (S.controlRoomPhone === '033 4000 1234') fill.controlRoomPhone = ''; // the old sample's made-up number
  if (Object.keys(fill).length) await updateSettings(fill, true);

  // A dispute, cases, a correction waiting for approval, a shift handover and a tip from the public.
  const byTime = (list) => [...list].sort((a, b) => +b.completedAt - +a.completedAt);
  const shortTrips = byTime(trips.filter((t) => t.unload.withinTolerance === false));
  const disputed = shortTrips.find((t) => t.transporterName === TRANSPORTERS.bhowmick.name && now - +t.completedAt < 6 * DAY) || shortTrips[0];
  if (disputed) await Trip.updateOne({ _id: disputed._id }, { $set: { dispute: { at: new Date(+disputed.completedAt + 20 * HOUR), byName: `${TRANSPORTERS.bhowmick.contactPerson} (${TRANSPORTERS.bhowmick.name})`, text: `Our driver says the load was level to the top at ${disputed.fromName} and the seal was intact on arrival. Please check your weighbridge: our trucks weigh ${rint(60, 110)} kg more at the Andal check weighbridge.`, status: 'OPEN' } } });
  const manager = await User.findOne({ role: 'MANAGER' }).lean();
  const control = await User.findOne({ role: 'CONTROL' }).lean();
  const caseFor = async (t, title, notes, closed) => {
    const at = +t.completedAt + rint(1, 3) * HOUR;
    const ym = ymd(at).slice(0, 4);
    const caseNo = `CASE-${ym}-${String(next(`case:${ym}`)).padStart(3, '0')}`;
    await Counter.updateOne({ key: `case:${ym}` }, { $max: { seq: seqOf.get(`case:${ym}`) } }, { upsert: true });
    const c = await Case.create({ caseNo, tripId: t._id, tripNo: t.tripNo, plate: t.plate, title, openedBy: control?._id, openedByName: STAFF.control[0], openedAt: new Date(at), alertIds: t.flags.map((f) => f.alertId),
      notes: notes.map((x, i) => ({ at: new Date(at + (i + 1) * rint(2, 20) * HOUR), by: x[0], text: x[1] })),
      ...(closed ? { status: 'CLOSED', outcome: 'Recovered', lossKg: Math.max(0, t.unload.shortKg), lossRs: Math.round((Math.max(0, t.unload.shortKg) / 1000) * rate), closedAt: new Date(at + 6 * DAY), closedByName: STAFF.manager } : {}) });
    await Trip.updateOne({ _id: t._id }, { $set: { caseId: c._id } });
  };
  const laybyTrips = byTime(trips.filter((t) => !t.unload.withinTolerance && t.flags.some((f) => f.type === 'STOP') && stops.some((s) => String(s.tripId) === String(t._id) && s.verdict === 'UNEXPLAINED' && Math.abs(s.lat - P.layby.lat) < 0.002 && Math.abs(s.lon - P.layby.lon) < 0.002)));
  if (laybyTrips[3]) await caseFor(laybyTrips[3], `Load short by ${kgs(laybyTrips[3].unload.shortKg)} after a ${stops.find((s) => String(s.tripId) === String(laybyTrips[3]._id) && s.verdict === 'UNEXPLAINED')?.minutes || 20} min halt at the lay-by past Andal`, [
    [STAFF.control[0], `${laybyTrips[3].driverName} says the engine was overheating. No mechanic was called.`],
    [STAFF.worksSupervisor, 'Load level was low at the back; photos attached to the trip.'],
    [STAFF.manager, `${laybyTrips[3].transporterName} informed; debit note raised.`],
  ], true);
  const silentTrip = byTime(trips.filter((t) => !t.unload.withinTolerance && t.flags.some((f) => f.type === 'SIGNAL_LOST')))[0];
  if (silentTrip) await caseFor(silentTrip, `Tracker silent near Andal and the load ${kgs(silentTrip.unload.shortKg)} short`, [
    [STAFF.control[1], 'Tracker went quiet 1 km before the unlit stretch and came back 2 km later. Driver did not pick up during the gap.'],
    [STAFF.receivers[0], 'Tracker cable loose at the connector when checked at the gate.'],
  ], false);
  const last = byTime(trips)[0];
  if (last) await Correction.create({ tripId: last._id, tripNo: last.tripNo, plate: last.plate, askedBy: manager?._id, askedByName: last.receive.byName, askedAt: new Date(now - 2 * HOUR), reason: 'Typed the gross weight 20 kg short; the weighbridge slip shows 20 kg more', changes: { unloadGrossKg: { label: 'Loaded weight at unloading (kg)', from: last.unload.grossKg, to: last.unload.grossKg + 20 } } });
  const watchTrip = byTime(trips.filter((t) => t.tripNo && nightAt(+t.startedAt) && t.flagged))[0];
  await Handover.create({ at: new Date(midnight(now) + 6 * HOUR + 5 * MIN > now ? midnight(now) - 18 * HOUR + 5 * MIN : midnight(now) + 6 * HOUR + 5 * MIN), byName: STAFF.control[2], sample: true,
    text: `Night was quiet, ${trips.filter((t) => now - +t.startedAt < DAY && nightAt(+t.startedAt)).length || 3} trucks ran.${watchTrip ? ` Keep an eye on ${watchTrip.plate}: it halted on its last night trip.` : ''} Tracker VG-0204 is not holding charge, put it on the charger. Patrol bike 2 needs fuel.`,
    openAlerts: 0, flaggedTrips: 0, watch: watchTrip ? [watchTrip.plate] : [], readBy: [] });
  await Tip.create({ at: new Date(now - 26 * HOUR), sample: true, status: 'NEW', place: 'Behind the closed dhaba past Andal, NH-19 towards Durgapur',
    text: 'Two men with a pickup van wait behind the closed dhaba past Andal more after 11 at night. Coal trucks stop there for 10-15 minutes and the men fill sacks from the back.' });
  return true;
}

/** The driving summary of a sample trip: steady from its trip number, roughest for the drivers with bad habits. */
function sampleDriving(t) {
  let h = 0;
  for (const c of String(t.tripNo)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const r = () => { h = (h * 1103515245 + 12345) >>> 0; return h / 4294967296; };
  const habit = (HABIT[t.driverName] ?? 1) * (r() < 0.1 ? 2 : 1);
  const km = +(t.counts?.km || 24).toFixed(1);
  const brakes = Math.round(r() * 2.2 * habit), speedUps = Math.round(r() * 1.6 * habit), turns = Math.round(r() * 1.2 * habit);
  const topKmh = Math.round(46 + r() * 12 + habit * 4);
  const overMin = topKmh > 60 ? Math.round(r() * 3 * habit) + 1 : 0, moving = Math.max(30, km * 2.2);
  const overPct = Math.round((overMin / moving) * 100);
  const score = Math.max(0, Math.min(100, Math.round(100 - drivingPenalty({ brakes, speedUps, turns, overPct }, 100 / Math.max(5, km)))));
  return { score, grade: score >= 85 ? 'Smooth' : score >= 70 ? 'Fair' : 'Rough', brakes, speedUps, turns, overMin, overPct, limitKmh: 60, km, topKmh, events: [], sample: true };
}

/** True when the sample past trips came from an older version of the sample, so "npm run seed" makes them again. */
export async function sampleHistoryIsOld() {
  if (!(await Trip.exists({ sample: true, status: 'COMPLETED' }))) return false;
  return !(await Trip.exists({ sample: true, status: 'COMPLETED', routeName: ROUTES.raniganj.name }));
}

/** Takes away the sample past trips and what belongs to them (the moving sample trucks stay). */
export async function clearSampleHistory() {
  const ids = (await Trip.find({ sample: true, status: 'COMPLETED' }).select('_id').lean()).map((t) => t._id);
  for (const Model of [Alert, Stop, Position, BrainLog, Share, Correction, Case]) await Model.deleteMany({ tripId: { $in: ids } });
  await Trip.deleteMany({ _id: { $in: ids } });
  await Handover.deleteMany({ $or: [{ sample: true }, { byName: 'Night Control Room', text: /^Quiet night\. JH10AB7781/ }] });
  await Tip.deleteMany({ $or: [{ sample: true }, { text: /^Coal is taken off trucks behind the closed petrol pump/ }] });
  return ids.length;
}

/**
 * Four trucks on the sample routes, fed through the same door real trackers use. They keep going while the server
 * runs: one stands at the lay-by past Andal and one at the line hotel for a while, then drive on; each truck that
 * reaches the works is received there a few minutes later and comes back with its next load.
 */
export async function startDemoTraffic() {
  const site = {}, route = {};
  for (const [k, s] of Object.entries(SITES)) site[k] = await Site.findOne({ name: s.name }).lean();
  for (const [k, r] of Object.entries(ROUTES)) route[k] = await Route.findOne({ name: r.name }).lean();
  const coal = await Material.findOne({ name: 'Coal' }).lean();
  const tr = {};
  for (const [k, t] of Object.entries(TRANSPORTERS)) tr[k] = await Transporter.findOne({ name: t.name }).lean();
  if (!coal || Object.values(site).some((x) => !x) || Object.values(route).some((x) => !x?.points?.length) || Object.values(tr).some((x) => !x)) {
    console.log('[sample trucks] the sample places are not there any more ("npm run seed" puts them back)');
    return { stop: async () => {} };
  }
  // Each start begins afresh: the trucks of the last run are cleared away.
  await clearLiveSample();
  const devices = await sampleTrackers(site, Date.now());
  const trunk = route.raniganj.points;
  const trunkLen = lineLengthM(trunk);
  const SPEED = Number(process.env.SAMPLE_TRUCK_KMH) || 36; // km/h; a test can speed the trucks up
  // Where each truck is on its road (km from its depot), what it is doing, and for how long it stands.
  const plan = [
    { plate: 'WB37E4521', driver: 'Ramesh Yadav', tk: 'bhowmick', road: 'raniganj', km: 4.4, mode: 'move', device: 'VG-0101', mark: ['▲●', '23', 'Blue'] },
    { plate: 'JH10BK6612', driver: BABLU, tk: 'maatara', road: 'raniganj', km: ALONG.layby.km, mode: 'stop', since: 8.4, standFor: 22, spot: placeOnRoad(trunk, ALONG.layby.km, ALONG.layby.off), device: 'VG-0102', mark: ['■★', '40', 'Red'] },
    { plate: 'WB39C8842', driver: 'Sk Rafiq', tk: 'maatara', road: 'raniganj', km: ALONG.lineHotel.km, mode: 'rest', since: 12, standFor: 32, spot: placeOnRoad(trunk, ALONG.lineHotel.km, ALONG.lineHotel.off), device: 'VG-0103', mark: ['◆✚', '57', 'Green'] },
    { plate: 'WB41G3150', driver: 'Dilip Kumar Rajak', tk: 'purbanchal', road: 'asansol', km: null, mode: 'move', device: 'VG-0104', mark: ['●■', '74', 'Yellow'] },
  ];
  let loads = 0;
  // A new trip for a truck, set up as the loading gate would have: weights, seal, challan, e-way bill.
  const begin = async (p, posM, standingMin) => {
    const now = Date.now();
    const rt = route[p.road], path = rt.points, len = lineLengthM(path);
    const from = site[p.road], to = site.works;
    const dev = devices[p.device];
    const d = driverOf[p.driver];
    const truck = truckList.find((x) => x.plate === p.plate);
    const i = loads++;
    const net = r10(truck.cap === 30500 ? between(28600, 31200) : truck.cap === 20000 ? between(18800, 20900) : between(24800, 27200));
    const tare = r10(truck.tare + between(-40, 40));
    const started = now - Math.round(posM / (SPEED / 3.6)) * 1000 - standingMin * MIN - (posM > 0 ? 4 * MIN : 0);
    const created = started - rint(20, 35) * MIN;
    const day = ymd(created);
    const seq = (await Counter.findOneAndUpdate({ key: `trip:${day}` }, { $inc: { seq: 1 } }, { upsert: true, returnDocument: 'after' })).seq;
    const vehicle = await Vehicle.findOne({ plate: p.plate }).select('_id').lean();
    const trip = await Trip.create({
      mark: { shapes: p.mark[0], num: String(+p.mark[1] + i * 3), color: p.mark[2] }, driverCode: String(4821 + i * 1137),
      tripNo: `VGL-${day}-${String(seq).padStart(3, '0')}`, status: 'RUNNING', sim: false, sample: true, sampleLive: true, vehicleId: vehicle?._id, plate: p.plate, plateScan: { method: 'SCAN' }, deviceScan: { method: 'SCAN' },
      transporterId: tr[p.tk]._id, transporterName: tr[p.tk].name, driverName: d.name, driverPhone: d.phone, deviceId: dev._id, deviceCode: dev.code, materialId: coal._id, materialName: coal.name, tolerancePct: 0.5,
      fromSiteId: from._id, fromName: from.name, from: { lat: from.lat, lon: from.lon, radiusM: from.radiusM }, toSiteId: to._id, toName: to.name, to: { lat: to.lat, lon: to.lon, radiusM: to.radiusM },
      routeId: rt._id, routeName: rt.name, weights: { tareKg: tare, grossKg: tare + net, netKg: net, slipNo: String((p.road === 'raniganj' ? 49020 : 22410) + i) }, sealNo: `RF${(p.road === 'raniganj' ? 2105330 : 3107010) + i}`, tarpaulin: true,
      docs: { challanNo: `${p.road === 'raniganj' ? 'RCD' : 'ACY'}/${finYear(created)}/${String((p.road === 'raniganj' ? 5120 : 2310) + i).padStart(5, '0')}`, ewayNo: String(341004617220 + i * 41), ewayValidTill: new Date(midnight(created) + 2 * DAY - 1000) },
      bridge: { load: BRIDGES[p.road], loadOperator: loadOperatorAt(p.road, created) }, loadMoisturePct: +between(6.8, 8.6).toFixed(1),
      createdByName: loaderAt(p.road, created), createdAt: new Date(created), startedAt: new Date(started), distanceKm: rt.distanceKm, expectedMinutes: rt.expectedMinutes, etaAt: new Date(started + rt.expectedMinutes * MIN), engine: {},
    });
    await Device.updateOne({ _id: dev._id }, { $set: { status: 'ON_TRIP', currentTripId: trip._id, statusAt: new Date(created), battery: rint(70, 96), lastSeenAt: new Date() }, $unset: { siteId: 1 } });
    return { ...p, tripId: trip._id, imei: dev.imei, path, len, posM, standFrom: now - standingMin * MIN, course: headingAt(path, Math.min(Math.max(posM, 60), len - 60)) };
  };
  const trucks = [];
  for (const p of plan) {
    const len = lineLengthM(route[p.road].points);
    const posM = p.km == null ? len - (trunkLen - 15.8 * 1000) : p.km * 1000; // the Asansol truck is just past the detour turning
    trucks.push(await begin(p, posM, p.since || 0));
  }
  forgetCache();
  const send = (t, time, speed) => {
    const pt = t.mode === 'move' || !t.spot ? pointAlong(t.path, t.posM) : t.spot;
    return ingest({ key: t.imei, protocol: 'gt06', kind: 'position', absoluteTime: true, time, lat: pt.lat + (speed ? 0 : (rnd() - 0.5) * 0.00003), lon: pt.lon + (speed ? 0 : (rnd() - 0.5) * 0.00003), speed, course: speed ? headingAt(t.path, Math.min(Math.max(t.posM, 60), t.len - 60)) : t.course, valid: true, battery: 70 });
  };
  // The drive so far: the last few minutes up to where each truck is, then the minutes it has been standing.
  const now = Date.now();
  for (const t of trucks) {
    const standing = (t.since || 0) * MIN;
    const here = t.posM;
    for (let back = 6; back >= 1; back--) { t.posM = Math.max(0, here - back * 600); await send({ ...t, mode: 'move' }, now - standing - back * MIN, SPEED - 4 + Math.round(rnd() * 8)); }
    t.posM = here;
    for (let ms = standing; ms > 0; ms -= 30000) await send(t, now - ms, 0);
  }
  // A truck at the works is received and unloaded a few minutes after it arrives, then comes back with its next load.
  const unloadAndReload = async (t) => {
    const at = Date.now();
    const trip = await Trip.findById(t.tripId).lean();
    if (trip && ['RUNNING', 'ARRIVED'].includes(trip.status)) {
      const short = r10(trip.weights.netKg * between(0.0006, 0.0035));
      const tareU = r10(trip.weights.tareKg + between(-30, 10));
      const netU = trip.weights.netKg - short;
      await Trip.updateOne({ _id: trip._id }, { $set: {
        status: 'COMPLETED', progressPct: 100, arrival: trip.arrival?.at ? trip.arrival : { at: new Date(at - 7 * MIN), by: 'GEOFENCE' },
        receive: { at: new Date(at - 5 * MIN), byName: receiverAt(at), plateMethod: 'SCAN', deviceMethod: 'SCAN', trackerWithTruck: true },
        seal: { seen: trip.sealNo, ok: true, at: new Date(at - 4 * MIN), byName: receiverAt(at) },
        unload: { at: new Date(at), byName: receiverAt(at), grossKg: tareU + netU, tareKg: tareU, netKg: netU, slipNo: String(114900 + loads), shortKg: short, shortPct: +((short / trip.weights.netKg) * 100).toFixed(2), withinTolerance: true },
        'bridge.unload': BRIDGES.works, 'bridge.unloadOperator': unloadOperatorAt(at), completedAt: new Date(at),
      } });
    }
    const road = t.tk === 'shivam' ? 'raniganj' : chance(t.tk === 'purbanchal' ? 0.3 : 0.7) ? 'raniganj' : 'asansol';
    Object.assign(t, await begin({ ...t, road }, 0, 0), { mode: 'move', spot: null, since: 0 });
    forgetCache();
  };
  const timer = setInterval(() => {
    const at = Date.now();
    for (const t of trucks) {
      if (t.busy) continue;
      if ((t.mode === 'stop' || t.mode === 'rest') && at - t.standFrom >= t.standFor * MIN) t.mode = 'move';
      if (t.mode === 'move' && t.posM >= t.len) { t.mode = 'gate'; t.gateFrom = at; }
      if (t.mode === 'gate' && at - t.gateFrom >= 6 * MIN) {
        t.busy = true;
        unloadAndReload(t).catch((e) => console.error('[sample trucks]', e.message)).finally(() => { t.busy = false; });
        continue;
      }
      if (t.mode === 'move') t.posM = Math.min(t.len, t.posM + (SPEED / 3.6) * 5);
      send(t, at, t.mode === 'move' && t.posM < t.len ? Math.round(SPEED - 6 + rnd() * 12) : 0).catch(() => {});
    }
  }, 5000);
  timer.unref();
  return { stop: async () => { clearInterval(timer); await clearLiveSample(); } };
}

/** Takes the moving sample trucks off the map, with everything their trips raised. */
export async function clearLiveSample() {
  const old = await Trip.find({ sample: true, $or: [{ sampleLive: true }, { tripNo: /^VGL-LIVE-/ }] }).select('_id').lean();
  const ids = old.map((t) => t._id);
  if (ids.length) {
    for (const Model of [Alert, Stop, Position, BrainLog, Share]) await Model.deleteMany({ tripId: { $in: ids } });
    await Trip.deleteMany({ _id: { $in: ids } });
  }
  await Device.updateMany({ sample: true, currentTripId: { $in: ids } }, { $set: { status: 'FREE' }, $unset: { currentTripId: 1 } });
  await Device.deleteMany({ model: { $in: ['A50L (sample)', 'A50L (demo)'] } }); // the moving trackers of older versions
  forgetCache();
}

/**
 * For "npm run seed": what a real operation would also have, so every screen has something to show:
 * opening stock and coal used at the works, and the AI brain's inspection of every sample trip (with its notes),
 * so the owner's desk is full from the first minute.
 */
export async function loadShowcaseExtras() {
  const done = [];
  const now = Date.now();
  const site = {};
  for (const [k, s] of Object.entries(SITES)) site[k] = await Site.findOne({ name: s.name }).lean();
  const coal = await Material.findOne({ name: 'Coal' }).lean();
  if (Object.values(site).some((x) => !x) || !coal) return done;
  if (!(await StockMove.exists({ sample: true }))) {
    const first = await Trip.findOne({ sample: true, status: 'COMPLETED' }).sort({ createdAt: 1 }).select('createdAt').lean();
    const open = first ? midnight(+first.createdAt) - 2 * DAY + 9 * HOUR : now - 92 * DAY;
    const base = { materialId: coal._id, materialName: coal.name, sample: true };
    const moves = [
      { ...base, at: new Date(open), siteId: site.raniganj._id, siteName: site.raniganj.name, kind: 'OPENING', qtyKg: 16850000, note: 'Opening stock as per the physical survey', byName: STAFF.depotSupervisor },
      { ...base, at: new Date(open), siteId: site.asansol._id, siteName: site.asansol.name, kind: 'OPENING', qtyKg: 8420000, note: 'Opening stock as per the physical survey', byName: STAFF.depotSupervisor },
      { ...base, at: new Date(open), siteId: site.works._id, siteName: site.works.name, kind: 'OPENING', qtyKg: 1265000, note: 'Opening stock in the coal yard', byName: STAFF.worksSupervisor },
    ];
    // The works burns about what it receives; what is left is what the inventory screen shows.
    const got = await Trip.aggregate([{ $match: { sample: true, status: 'COMPLETED', toSiteId: site.works._id } }, { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$completedAt', timezone: '+05:30' } }, kg: { $sum: '$unload.netKg' } } }]);
    const total = got.reduce((s, x) => s + x.kg, 0);
    const days = Math.max(1, Math.round((now - open) / DAY));
    for (let d = days - 1; d >= 1; d--) {
      const kg = r10((total / days) * between(0.82, 1.12));
      moves.push({ ...base, at: new Date(midnight(now) - d * DAY + 7 * HOUR), siteId: site.works._id, siteName: site.works.name, kind: 'ISSUED', qtyKg: kg, note: chance(0.8) ? 'Issued to the boiler house' : 'Issued to the kiln', byName: STAFF.worksSupervisor });
    }
    moves.push({ ...base, at: new Date(now - 12 * DAY), siteId: site.works._id, siteName: site.works.name, kind: 'ADJUST', qtyKg: -4200, note: 'Correction after the monthly stock survey', byName: STAFF.manager });
    await StockMove.insertMany(moves);
    done.push(`Stock: opening stock at the depots and the works, and ${moves.length - 4} days of coal used at the works`);
  }
  // The AI brain inspects every sample trip now, so its findings are on the owner's desk straight away.
  // Ten at a time and written back in one go, so it is quick on a cloud database too.
  const L = await learn(true);
  const todo = await Trip.find({ sample: true, status: 'COMPLETED', review: null }).lean();
  const alertsOf = new Map();
  for (const a of await Alert.find({ tripId: { $in: todo.map((t) => t._id) } }).select('tripId severity outcome').lean()) {
    const k = String(a.tripId);
    if (!alertsOf.has(k)) alertsOf.set(k, []);
    alertsOf.get(k).push(a);
  }
  const ops = [];
  const logs = [];
  for (let i = 0; i < todo.length; i += 10) {
    await Promise.all(todo.slice(i, i + 10).map(async (t) => {
      const m = await metricsOf(t);
      // Each sample driver has his own habits (Bablu Yadav and Sk Rafiq drive roughly), and one trip in ten is a
      // bad day for anyone; the trace's top speed already matches this.
      m.driving = sampleDriving(t);
      const rv = reviewOf(t, m, L, alertsOf.get(String(t._id)) || []);
      rv.at = new Date(+new Date(t.completedAt) + 20 * 60000);
      ops.push({ updateOne: { filter: { _id: t._id }, update: { $set: { metrics: m, review: rv } } } });
      if (rv.verdict !== 'CLEAN') logs.push({ at: rv.at, tripId: t._id, tripNo: t.tripNo, plate: t.plate, score: rv.score, level: rv.verdict, reasons: rv.reasons, actions: ['inspected the finished trip'], kind: 'REVIEW' });
    }));
  }
  if (ops.length) await Trip.bulkWrite(ops);
  if (logs.length) await BrainLog.insertMany(logs);
  if (todo.length) done.push(`AI brain: inspected ${todo.length} finished trips, ${logs.length} need a look`);
  return done;
}
