// Version 4 additions that sit beside the trip itself:
//  - the identity check at unloading (the random mark painted on the load, the driver's trip code)
//  - a proof-of-delivery link the customer can open without signing in
//  - a full data export for the owner
//  - no-network stretches learnt from where trackers go silent
//  - the network of people, trucks and places that keep turning up in flagged trips
//  - a risk model trained on your own finished trips
//  - Tally export of recovery debit notes
//  - reward points paid out to drivers
import crypto from 'node:crypto';
import express from 'express';
import mongoose from 'mongoose';
import { Trip, Alert, Stop, Share, Zone, Material, Redemption } from '../models.js';
import { h, bad, need, siteAllowed } from '../auth.js';
import { audit } from '../audit.js';
import { getSettings } from '../settings.js';
import { withTrip, raise } from '../engine/rules.js';
import { view } from './trips.js';
import { num, str, needId, phone } from './util.js';
import { distM, windowState } from '../../lib/geo.js';
import { formatPlate } from '../../lib/plates.js';

const router = express.Router();
const WIDE = need('OWNER', 'ADMIN', 'MANAGER', 'CONTROL', 'AUDITOR');
const GATE = need('RECEIVER', 'SUPERVISOR', 'ADMIN');
const OFFICE = need('OWNER', 'ADMIN', 'MANAGER', 'AUDITOR');

// ---- the identity check at unloading --------------------------------------------------------------------
const SHAPES = ['▲', '●', '■', '✚', '★', '◆'];
const COLORS = ['Red', 'Blue', 'Green', 'Yellow', 'White'];
const same = (a, b) => a.shapes === b.shapes && a.num === b.num && a.color === b.color;

/** Four marks to choose from: the real one and three look-alikes, in the same order every time for one trip. */
export function markOptions(trip) {
  const real = { shapes: trip.mark.shapes, num: trip.mark.num, color: trip.mark.color };
  const seed = crypto.createHash('sha256').update(`${trip._id}:${trip.tripNo}`).digest();
  let i = 0;
  const r = (n) => seed[i++ % seed.length] % n;
  const out = [real];
  let guard = 0;
  while (out.length < 4 && guard++ < 60) {
    // Each look-alike differs from the real one in one or two ways, so a glance is not enough.
    const x = { ...real };
    const what = r(4);
    if (what === 0 || what === 3) { const s = [...real.shapes]; s[r(2)] = SHAPES[r(SHAPES.length)]; if (s[0] !== s[1]) x.shapes = s.join(''); }
    if (what === 1 || what === 3) x.num = String(10 + ((+real.num - 10 + 1 + r(88)) % 90));
    if (what === 2) x.color = COLORS[r(COLORS.length)];
    if (!out.some((y) => same(x, y))) out.push(x);
  }
  for (let k = out.length - 1; k > 0; k--) { const j = r(k + 1); [out[k], out[j]] = [out[j], out[k]]; }
  return out;
}

router.get('/trips/:id/marks', GATE, h(async (req, res) => {
  const t = await Trip.findById(needId(req.params.id, 'Trip')).select('tripNo mark toSiteId').lean();
  if (!t) throw bad('Not found.', 404);
  if (!siteAllowed(req.user, t.toSiteId)) throw bad('This truck is not booked for your site.', 403);
  res.json({ options: t.mark?.num ? markOptions(t) : [] });
}));

router.post('/trips/:id/identity', GATE, h(async (req, res) => {
  const S = await getSettings();
  const b = req.body || {};
  let wrongCode = null;
  const trip = await withTrip(needId(req.params.id, 'Trip'), async (t) => {
    if (t.status !== 'RECEIVED') throw bad('Scan the number plate and the tracker first.', 409);
    if (!siteAllowed(req.user, t.toSiteId)) throw bad('This truck is not booked for your site.', 403);
    if (t.idCheck?.at) throw bad('The mark and the code were already checked for this truck.', 409);
    const check = { at: new Date(), byName: req.user.name, tries: (t.idCheck?.tries || 0) };
    if (t.driverCode) {
      const noCode = b.noCode === true;
      const given = String(b.code || '').replace(/\D/g, '');
      if (!noCode && given.length !== 4) throw bad('Type the 4 digits the driver tells you, or tick that he cannot give a code.');
      check.codeOk = !noCode && given === t.driverCode;
      check.tries += noCode ? 0 : 1;
      if (!check.codeOk && !noCode && check.tries < 3) {
        t.idCheck = { tries: check.tries };
        wrongCode = 3 - check.tries;
        return t;
      }
      if (!check.codeOk) {
        await raise(t, { type: 'DRIVER_CODE', key: 'code', severity: 'ALERT', title: noCode ? 'Driver could not give the trip code from his pass' : 'Driver gave the wrong trip code three times', text: 'The man who brought the truck may not be the driver who left with it, or the pass changed hands on the way.', at: Date.now() });
      }
    }
    if (t.mark?.num) {
      const opts = markOptions(t);
      const pick = Number(b.pick);
      if (!(pick >= 0 && pick < opts.length) && b.noMark !== true) throw bad('Tap the mark you see on top of the load, or tick that there is no mark.');
      check.markOk = b.noMark === true ? false : same(opts[pick], t.mark);
      check.markIntact = b.noMark === true ? false : b.intact === true;
      if (!check.markOk || !check.markIntact) {
        const what = b.noMark === true ? 'No mark is left on top of the load' : !check.markOk ? 'The mark on top of the load is not the one painted at loading' : 'The mark on top of the load is broken or disturbed';
        await raise(t, { type: 'MARK_MISMATCH', key: 'mark', severity: 'CRITICAL', title: what, text: 'Material may have been taken off the top and the heap reshaped. Inspect deeply and weigh carefully.', at: Date.now() });
      }
    }
    t.idCheck = check;
    return t;
  });
  if (wrongCode != null) throw bad(`That code is not right. Ask him to read it from his pass again. ${wrongCode} ${wrongCode === 1 ? 'try' : 'tries'} left.`, 400, { triesLeft: wrongCode });
  const c = trip.idCheck;
  audit(req, 'IDENTITY_CHECK', 'Trip', trip._id, `${trip.tripNo}: trip code ${c.codeOk == null ? 'not used' : c.codeOk ? 'right' : 'WRONG'}, load mark ${c.markOk == null ? 'not used' : c.markOk && c.markIntact ? 'matches' : 'DOES NOT MATCH'}`);
  res.json({ trip: view(trip, req.user, S) });
}));

router.post('/trips/:id/nfc', GATE, h(async (req, res) => {
  const S = await getSettings();
  const serial = str(req.body?.serial, 'Seal', { min: 4, max: 40 }).toUpperCase();
  const trip = await withTrip(needId(req.params.id, 'Trip'), async (t) => {
    if (t.status !== 'RECEIVED') throw bad('Scan the number plate and the tracker first.', 409);
    if (!siteAllowed(req.user, t.toSiteId)) throw bad('This truck is not booked for your site.', 403);
    if (!t.nfc?.load) throw bad('No NFC seal was fitted on this truck at loading.', 409);
    const ok = serial === t.nfc.load;
    t.nfc = { load: t.nfc.load, unload: serial, ok };
    if (!ok) await raise(t, { type: 'NFC_SEAL', key: 'nfc', severity: 'CRITICAL', title: 'The NFC seal on the truck is not the one fitted at loading', text: 'The seal was swapped on the way: the load may have been opened.', at: Date.now() });
    return t;
  });
  audit(req, 'NFC_SEAL', 'Trip', trip._id, `${trip.tripNo}: NFC seal ${trip.nfc.ok ? 'matches' : 'DOES NOT MATCH'}`);
  res.json({ trip: view(trip, req.user, S) });
}));

// ---- proof of delivery that opens without signing in -------------------------------------------------------
router.post('/trips/:id/pod-link', need('RECEIVER', 'SUPERVISOR', 'ADMIN', 'MANAGER', 'CONTROL'), h(async (req, res) => {
  const t = await Trip.findById(needId(req.params.id, 'Trip')).select('tripNo plate status toSiteId').lean();
  if (!t) throw bad('Not found.', 404);
  if (t.status !== 'COMPLETED') throw bad('A proof of delivery can be shared once the trip is completed.', 409);
  if (!siteAllowed(req.user, t.toSiteId)) throw bad('This trip does not belong to your site.', 403);
  const days = num(req.body?.days ?? 90, 'Days', { min: 1, max: 365 });
  const s = await Share.create({ kind: 'POD', token: crypto.randomBytes(18).toString('base64url'), tripId: t._id, tripNo: t.tripNo, plate: t.plate, expiresAt: new Date(Date.now() + days * 86400000), createdByName: req.user.name, note: str(req.body?.note || 'Proof of delivery', 'For whom', { max: 80 }) });
  audit(req, 'POD_LINK', 'Trip', t._id, `${t.tripNo}: proof-of-delivery link made, valid ${days} days`);
  res.json({ token: s.token, path: `/pod/${s.token}`, expiresAt: s.expiresAt });
}));

// ---- the owner's full export ------------------------------------------------------------------------------------
const SKIP = new Set(['Photo', 'PacketLog', 'Counter']);
router.get('/admin/export', need('OWNER'), h(async (req, res) => {
  const withPositions = req.query.positions === '1';
  const day = new Date().toISOString().slice(0, 10);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="vigilode-export-${day}.json"`);
  res.write(`{"exportedAt":${JSON.stringify(new Date())},"by":${JSON.stringify(req.user.name)},"note":"Everything except photos, raw tracker packets, passwords and keys.","collections":{`);
  let first = true;
  for (const [name, model] of Object.entries(mongoose.models)) {
    if (SKIP.has(name) || (name === 'Position' && !withPositions)) continue;
    const q = name === 'Position' ? model.find({ t: { $gte: new Date(Date.now() - 30 * 86400000) } }) : model.find({});
    let docs = await q.lean();
    if (name === 'User') docs = docs.map(({ passHash, totp, push, deviceKey, deviceAsk, tokenVersion, ...u }) => u);
    if (name === 'Setting') docs = docs.filter((d) => !/key|secret|vapid|qr/i.test(d.key));
    res.write(`${first ? '' : ','}${JSON.stringify(name)}:${JSON.stringify(docs)}`);
    first = false;
  }
  res.end('}}');
  audit(req, 'DATA_EXPORT', 'System', null, `Full data export downloaded${withPositions ? ' (with 30 days of positions)' : ''}`);
}));

// ---- no-network stretches learnt from the data ------------------------------------------------------------------
router.get('/insight/silent-spots', WIDE, h(async (req, res) => {
  const days = num(req.query.days ?? 90, 'Days', { min: 7, max: 365 });
  const lost = await Alert.find({ type: 'SIGNAL_LOST', at: { $gte: new Date(Date.now() - days * 86400000) }, lat: { $ne: null } }).select('tripId tripNo lat lon at').limit(5000).lean();
  const dead = await Zone.find({ active: true, kind: 'DEADZONE' }).lean();
  const spots = [];
  for (const a of lost) {
    if (dead.some((z) => distM(a, z) <= (z.radiusM || 300) + 300)) continue;
    let s = spots.find((x) => distM(x, a) <= 1500);
    if (!s) { s = { lat: a.lat, lon: a.lon, n: 0, trips: new Set(), sample: [] }; spots.push(s); }
    s.n++;
    s.lat += (a.lat - s.lat) / s.n;
    s.lon += (a.lon - s.lon) / s.n;
    s.trips.add(String(a.tripId));
    if (s.sample.length < 4) s.sample.push(a.tripNo);
  }
  const items = spots.filter((s) => s.trips.size >= 3).sort((a, b) => b.trips.size - a.trips.size).slice(0, 12)
    .map((s) => ({ lat: +s.lat.toFixed(5), lon: +s.lon.toFixed(5), trips: s.trips.size, times: s.n, sample: s.sample }));
  res.json({ days, items });
}));

// ---- who keeps turning up together in flagged trips --------------------------------------------------------------
router.get('/insight/network', WIDE, h(async (req, res) => {
  const days = num(req.query.days ?? 90, 'Days', { min: 7, max: 365 });
  const trips = await Trip.find({ sim: { $ne: true }, createdAt: { $gte: new Date(Date.now() - days * 86400000) } })
    .select('tripNo plate driverName driverPhone transporterName createdByName receive.byName flagged unload.withinTolerance').limit(6000).lean();
  const badStops = await Stop.find({ tripId: { $in: trips.filter((t) => t.flagged).map((t) => t._id) }, verdict: { $in: ['UNEXPLAINED', 'OVERSTAY', 'RED'] } }).select('tripId lat lon').lean();
  const placeOf = new Map();
  for (const s of badStops) {
    const key = `P:${s.lat.toFixed(2)},${s.lon.toFixed(2)}`;
    const list = placeOf.get(String(s.tripId)) || new Set();
    list.add(key);
    placeOf.set(String(s.tripId), list);
  }
  const nodes = new Map();
  const links = new Map();
  const node = (id, kind, label) => { let n = nodes.get(id); if (!n) { n = { id, kind, label, trips: 0, bad: 0 }; nodes.set(id, n); } return n; };
  for (const t of trips) {
    const isBad = !!t.flagged || t.unload?.withinTolerance === false;
    const ids = [];
    if (t.driverPhone) ids.push(node(`D:${t.driverPhone}`, 'driver', t.driverName || t.driverPhone));
    if (t.plate) ids.push(node(`V:${t.plate}`, 'truck', formatPlate(t.plate)));
    if (t.transporterName) ids.push(node(`T:${t.transporterName}`, 'transporter', t.transporterName));
    if (t.createdByName) ids.push(node(`L:${t.createdByName}`, 'loader', t.createdByName));
    if (t.receive?.byName) ids.push(node(`R:${t.receive.byName}`, 'receiver', t.receive.byName));
    for (const p of placeOf.get(String(t._id)) || []) ids.push(node(p, 'place', `Stop near ${p.slice(2)}`));
    for (const n of ids) { n.trips++; if (isBad) n.bad++; }
    if (!isBad) continue;
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
      const key = ids[i].id < ids[j].id ? `${ids[i].id}|${ids[j].id}` : `${ids[j].id}|${ids[i].id}`;
      links.set(key, (links.get(key) || 0) + 1);
    }
  }
  // Keep the people and things that are in at least two bad trips, and the links between them.
  const keep = new Set([...nodes.values()].filter((n) => n.bad >= 2).sort((a, b) => b.bad - a.bad).slice(0, 70).map((n) => n.id));
  const outLinks = [...links.entries()].map(([k, n]) => { const [a, b] = k.split('|'); return { a, b, n }; }).filter((l) => keep.has(l.a) && keep.has(l.b) && l.n >= 2);
  // Pairs worth a look: two people (not a person and his own truck) who share many bad trips.
  const people = new Set(['driver', 'loader', 'receiver', 'transporter']);
  const pairs = outLinks.filter((l) => people.has(nodes.get(l.a).kind) && people.has(nodes.get(l.b).kind) && nodes.get(l.a).kind !== nodes.get(l.b).kind)
    .sort((x, y) => y.n - x.n).slice(0, 10)
    .map((l) => ({ a: nodes.get(l.a), b: nodes.get(l.b), n: l.n }));
  res.json({ days, trips: trips.length, bad: trips.filter((t) => t.flagged || t.unload?.withinTolerance === false).length, nodes: [...keep].map((id) => nodes.get(id)), links: outLinks, pairs });
}));

// ---- a risk model trained on your own finished trips --------------------------------------------------------------
const FEATURES = ['Night start', 'Early morning start', 'Long trip', 'High-value material', 'Rules said high risk', 'Truck’s past trouble', 'Driver’s past trouble', 'Transporter’s past trouble', 'First trip of this driver', 'No approved route'];
let model = null;
function features(t, S, hist, highValue) {
  const at = +new Date(t.startedAt || t.createdAt);
  const night = windowState(at, [{ from: S.nightFrom, to: S.nightTo }], S.tzOffsetMin).active ? 1 : 0;
  const hour = new Date(at + S.tzOffsetMin * 60000).getUTCHours();
  const rate = (k) => { const x = hist.get(k); return x ? (x.bad + 0.5) / (x.n + 2) : 0.25; };
  return [night, hour >= 4 && hour < 7 ? 1 : 0, Math.min(1, (t.distanceKm || 0) / 200), highValue.has(String(t.materialId)) ? 1 : 0, t.risk?.level === 'HIGH' ? 1 : t.risk?.level === 'MEDIUM' ? 0.5 : 0,
    rate(`V:${t.plate}`), rate(`D:${t.driverPhone}`), rate(`T:${t.transporterName}`), hist.has(`D:${t.driverPhone}`) ? 0 : 1, t.routeId ? 0 : 1];
}
const sig = (z) => 1 / (1 + Math.exp(-z));
function auc(scores, labels) {
  const pos = scores.filter((_, i) => labels[i]), neg = scores.filter((_, i) => !labels[i]);
  if (!pos.length || !neg.length) return null;
  let win = 0;
  for (const p of pos) for (const n of neg) win += p > n ? 1 : p === n ? 0.5 : 0;
  return win / (pos.length * neg.length);
}
async function train() {
  const S = await getSettings();
  const highValue = new Set((await Material.find({ highValue: true }).select('_id').lean()).map((m) => String(m._id)));
  const done = await Trip.find({ status: 'COMPLETED', sim: { $ne: true }, completedAt: { $gte: new Date(Date.now() - 365 * 86400000) } })
    .select('plate driverPhone transporterName materialId distanceKm risk routeId startedAt createdAt flagged unload.withinTolerance').sort({ startedAt: 1 }).limit(8000).lean();
  const hist = new Map();
  const X = [], Y = [];
  for (const t of done) {
    X.push(features(t, S, hist, highValue));
    const y = t.flagged || t.unload?.withinTolerance === false ? 1 : 0;
    Y.push(y);
    for (const k of [`V:${t.plate}`, `D:${t.driverPhone}`, `T:${t.transporterName}`]) { const x = hist.get(k) || { n: 0, bad: 0 }; x.n++; x.bad += y; hist.set(k, x); }
  }
  const base = Y.length ? Y.reduce((a, b) => a + b, 0) / Y.length : 0;
  if (Y.length < 30 || base === 0 || base === 1) return { ready: false, trained: Y.length, base, hist, S, highValue, need: 30 };
  // Logistic regression, trained on the older 80% and tested on the newest 20%.
  const cut = Math.floor(Y.length * 0.8);
  const fit = (n) => {
    let w = new Array(FEATURES.length).fill(0), b = Math.log(base / (1 - base));
    for (let it = 0; it < 400; it++) {
      const g = new Array(FEATURES.length).fill(0);
      let gb = 0;
      for (let i = 0; i < n; i++) { const e = sig(b + X[i].reduce((s, v, k) => s + v * w[k], 0)) - Y[i]; gb += e; for (let k = 0; k < g.length; k++) g[k] += e * X[i][k]; }
      w = w.map((v, k) => v - 0.8 * (g[k] / n + 0.01 * v));
      b -= 0.8 * (gb / n);
    }
    return { w, b };
  };
  const test = fit(cut);
  const tScores = X.slice(cut).map((x) => sig(test.b + x.reduce((s, v, k) => s + v * test.w[k], 0)));
  const full = fit(Y.length);
  return { ready: true, trained: Y.length, base, auc: auc(tScores, Y.slice(cut)), w: full.w, b: full.b, hist, S, highValue, at: Date.now() };
}
async function getModel(force) {
  if (!model || force || Date.now() - model.at > 6 * 3600000) model = { ...(await train()), at: Date.now() };
  return model;
}
export async function riskChance(trip) {
  const m = await getModel();
  if (!m.ready) return null;
  const x = features(trip, m.S, m.hist, m.highValue);
  return { p: sig(m.b + x.reduce((s, v, k) => s + v * m.w[k], 0)), why: x.map((v, k) => ({ name: FEATURES[k], c: v * m.w[k] })).filter((f) => f.c > 0.15).sort((a, b) => b.c - a.c).slice(0, 3).map((f) => f.name) };
}
router.get('/insight/risk-model', WIDE, h(async (req, res) => {
  const m = await getModel(req.query.retrain === '1');
  const active = await Trip.find({ status: { $in: ['LOADING', 'RUNNING', 'ARRIVED', 'RECEIVED'] }, sim: { $ne: true } })
    .select('tripNo plate status driverName driverPhone transporterName materialId distanceKm risk routeId startedAt createdAt fromName toName').limit(300).lean();
  const out = [];
  if (m.ready) for (const t of active) { const r = await riskChance(t); out.push({ _id: t._id, tripNo: t.tripNo, plate: t.plate, status: t.status, driverName: t.driverName, toName: t.toName, p: +r.p.toFixed(3), why: r.why }); }
  res.json({
    ready: !!m.ready, trained: m.trained, need: m.need || 30, base: m.base, auc: m.auc ?? null, trainedAt: m.at,
    weights: m.ready ? FEATURES.map((name, k) => ({ name, w: +m.w[k].toFixed(3) })).sort((a, b) => b.w - a.w) : [],
    active: out.sort((a, b) => b.p - a.p),
  });
}));

// ---- Tally: shortage recoveries as debit notes ------------------------------------------------------------------
const xml = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
router.get('/reports/tally.xml', OFFICE, h(async (req, res) => {
  const S = await getSettings();
  const days = num(req.query.days ?? 30, 'Days', { min: 1, max: 366 });
  const ledger = str(req.query.ledger || 'Transit Shortage Recovery', 'Ledger', { max: 80 });
  const trips = await Trip.find({ 'recovery.amount': { $gt: 0 }, 'recovery.status': { $nin: ['WAIVED'] }, 'recovery.at': { $gte: new Date(Date.now() - days * 86400000) } })
    .select('tripNo plate transporterName recovery materialName unload weights').sort({ 'recovery.at': 1 }).lean();
  const ymd = (d) => new Date(+new Date(d) + S.tzOffsetMin * 60000).toISOString().slice(0, 10).replace(/-/g, '');
  const vouchers = trips.map((t) => {
    const amt = Math.round(t.recovery.amount * 100) / 100;
    const party = t.transporterName || 'Transporter';
    return `<TALLYMESSAGE xmlns:UDF="TallyUDF"><VOUCHER VCHTYPE="Debit Note" ACTION="Create"><DATE>${ymd(t.recovery.at)}</DATE><VOUCHERTYPENAME>Debit Note</VOUCHERTYPENAME><VOUCHERNUMBER>${xml(t.recovery.noteNo || t.tripNo)}</VOUCHERNUMBER><REFERENCE>${xml(t.tripNo)}</REFERENCE><PARTYLEDGERNAME>${xml(party)}</PARTYLEDGERNAME><NARRATION>${xml(`Transit shortage ${t.unload?.shortKg ?? ''} kg of ${t.materialName} on ${formatPlate(t.plate)}, trip ${t.tripNo}`)}</NARRATION><ALLLEDGERENTRIES.LIST><LEDGERNAME>${xml(party)}</LEDGERNAME><ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE><AMOUNT>-${amt.toFixed(2)}</AMOUNT></ALLLEDGERENTRIES.LIST><ALLLEDGERENTRIES.LIST><LEDGERNAME>${xml(ledger)}</LEDGERNAME><ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE><AMOUNT>${amt.toFixed(2)}</AMOUNT></ALLLEDGERENTRIES.LIST></VOUCHER></TALLYMESSAGE>`;
  });
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="vigilode-tally-debit-notes-${new Date().toISOString().slice(0, 10)}.xml"`);
  res.send(`<?xml version="1.0" encoding="UTF-8"?>\n<ENVELOPE><HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER><BODY><IMPORTDATA><REQUESTDESC><REPORTNAME>Vouchers</REPORTNAME><STATICVARIABLES><SVCURRENTCOMPANY>${xml(S.companyName || '')}</SVCURRENTCOMPANY></STATICVARIABLES></REQUESTDESC><REQUESTDATA>${vouchers.join('')}</REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>\n`);
}));

// ---- weighbridges and their operators: whose readings keep giving shortages ------------------------------------
router.get('/reports/weighbridges', OFFICE, h(async (req, res) => {
  const days = num(req.query.days ?? 90, 'Days', { min: 1, max: 366 });
  const trips = await Trip.find({ status: 'COMPLETED', sim: { $ne: true }, completedAt: { $gte: new Date(Date.now() - days * 86400000) }, 'unload.at': { $ne: null } })
    .select('bridge unload.shortPct unload.shortKg unload.withinTolerance').lean();
  const add = (m, key, side, t) => {
    if (!key) return;
    const k = `${side}:${key.trim().toUpperCase()}`;
    const x = m.get(k) || { name: key.trim(), side, trips: 0, sumPct: 0, shortKg: 0, over: 0 };
    x.trips++; x.sumPct += t.unload.shortPct || 0; x.shortKg += Math.max(0, t.unload.shortKg || 0); if (t.unload.withinTolerance === false) x.over++;
    m.set(k, x);
  };
  const bridges = new Map(), operators = new Map();
  for (const t of trips) {
    add(bridges, t.bridge?.load, 'Loading', t); add(bridges, t.bridge?.unload, 'Unloading', t);
    add(operators, t.bridge?.loadOperator, 'Loading', t); add(operators, t.bridge?.unloadOperator, 'Unloading', t);
  }
  const out = (m) => [...m.values()].map((x) => ({ name: x.name, side: x.side, trips: x.trips, avgShortPct: +(x.sumPct / x.trips).toFixed(2), shortKg: Math.round(x.shortKg), over: x.over })).sort((a, b) => b.avgShortPct - a.avgShortPct);
  res.json({ days, trips: trips.length, named: trips.filter((t) => t.bridge?.load || t.bridge?.unload).length, bridges: out(bridges), operators: out(operators) });
}));

// ---- reward points paid out ---------------------------------------------------------------------------------
async function pointsOf(ph) {
  const S = await getSettings();
  const clean = await Trip.countDocuments({ driverPhone: ph, status: 'COMPLETED', flagged: { $ne: true }, 'unload.withinTolerance': { $ne: false }, sim: { $ne: true } });
  const paid = await Redemption.find({ phone: ph }).select('points').lean();
  const used = paid.reduce((s, r) => s + (r.points || 0), 0);
  return { earned: clean * S.rewardClean, used, left: clean * S.rewardClean - used, clean, per: S.rewardClean };
}
router.get('/rewards/:phone', OFFICE, h(async (req, res) => {
  const ph = phone(req.params.phone, 'Phone');
  res.json({ ...(await pointsOf(ph)), items: await Redemption.find({ phone: ph }).sort({ at: -1 }).limit(50).lean() });
}));
router.post('/rewards/:phone/redeem', need('OWNER', 'ADMIN', 'MANAGER'), h(async (req, res) => {
  const ph = phone(req.params.phone, 'Phone');
  const b = req.body || {};
  const points = num(b.points, 'Points', { min: 1, max: 1e6 });
  const p = await pointsOf(ph);
  if (points > p.left) throw bad(`Only ${p.left} points are left to pay out.`);
  const r = await Redemption.create({ at: new Date(), who: str(b.name, 'Name', { max: 80 }), whoKind: 'DRIVER', phone: ph, points, amount: num(b.amount ?? 0, 'Amount', { min: 0, max: 1e7 }), note: str(b.note, 'Note', { max: 200 }), byName: req.user.name });
  audit(req, 'REWARD_PAID', 'Driver', ph, `${points} reward points paid out to ${r.who || ph}${r.amount ? ` as ₹${r.amount}` : ''}`);
  res.json({ item: r, ...(await pointsOf(ph)) });
}));

export default router;
