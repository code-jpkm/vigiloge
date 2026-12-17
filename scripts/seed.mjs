// npm run seed - puts sample data into the database named in MONGODB_URI, so the app can be shown:
//   a login for every kind of user (admin@example.com and the rest), a coal depot at Raniganj and a yard at
//   Asansol sending coal to a works at Durgapur on the real NH-19, zones along the road, four transporters with
//   sixteen trucks and their drivers, three months of past trips with their tracker traces, alerts, cases and
//   debit notes, stock, spare trackers, the AI brain's inspection of every trip, and four trucks that keep
//   moving on the map while the server runs. The company, people, phone numbers and trucks are made up, and
//   nothing in the sample ever rings or messages a phone.
// Safe to run twice: it only adds what is missing. A sample from an older version is replaced.
//
//   npm run seed                              add the sample data and logins
//   npm run seed -- --reset-passwords         also give the sample logins the sample password again
//   npm run seed -- --remove                  take the sample data away (keeps the logins)
//   npm run seed -- --remove --remove-logins  take the sample logins away too
//
// The sample password is admin@123 unless SEED_PASSWORD is set. Change it before real use.
import '../server/env.js';
import mongoose from 'mongoose';
import { env } from '../server/env.js';
import { loadSampleData, SEED_LOGINS, SAMPLE_TRANSPORTERS, SAMPLE_SITES, OLD_SAMPLE } from './sample-data.mjs';
import { COMPANY } from './sample-world.mjs';

const args = new Set(process.argv.slice(2));
const password = env('SEED_PASSWORD', 'admin@123');
const uri = env('MONGODB_URI', 'mongodb://127.0.0.1:27017/vigilode');
try {
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 10000 });
} catch (e) {
  console.error(`Could not reach the database: ${e.message}\nCheck MONGODB_URI in your .env file.`);
  process.exit(1);
}
const { loadDemoHistory, loadShowcaseExtras, clearLiveSample, sampleHistoryIsOld } = await import('./demo-data.mjs');
const { getSettings, updateSettings } = await import('../server/settings.js');
const M = await import('../server/models.js');

if (args.has('--remove')) await remove();
else await add();
await mongoose.connection.close();

async function add() {
  console.log('Putting the sample data in. This takes a few seconds (up to two minutes on a cloud database)...\n');
  // A sample from an older version (the "Sample siding" and "Sample plant") is taken away first; its logins stay.
  const old = (await M.Site.exists({ name: { $in: OLD_SAMPLE.sites } })) || (await sampleHistoryIsOld());
  const replaced = old ? await removeSample() : null;
  const { made, logins, roadsFromRouter } = await loadSampleData({ seedPassword: password, resetPasswords: args.has('--reset-passwords'), fetchRoads: true });
  if (old) await dropOldTransporters();
  const history = await loadDemoHistory();
  const extras = await loadShowcaseExtras();
  await updateSettings({ sampleTrucks: true }, true);
  const trips = await M.Trip.countDocuments({ sample: true, status: 'COMPLETED', sampleLive: { $ne: true } });
  console.log('Added:');
  if (replaced) console.log(`  (the sample of an older version was replaced: ${replaced.trips} old sample trips taken away)`);
  for (const m of made) console.log(`  ${m}`);
  if (!roadsFromRouter && made.some((m) => m.startsWith('Route'))) console.log('  (the road shapes kept in the app were used: the OpenStreetMap router could not be reached)');
  console.log(history ? `  ${trips} past trips over 3 months, with their tracker traces, alerts, stops, weighbridge slips, debit notes, cases, a dispute, a correction, a handover note and a tip` : `  (the ${trips} sample past trips were already there)`);
  for (const e of extras) console.log(`  ${e}`);
  console.log('  Four sample trucks that keep moving on the map while the server runs (switch off: Rules → General)');

  const w = Math.max(...logins.map((l) => l.username.length));
  const pw = Math.max(11, password.length);
  console.log(`\nLogins (open the app, then sign in with these):\n`);
  console.log(`  ${'Username'.padEnd(w)}  ${'Password'.padEnd(pw)}  Who`);
  for (const l of logins) console.log(`  ${l.username.padEnd(w)}  ${String(l.password).padEnd(pw)}  ${l.purpose}${l.state === 'already there' ? '  (already there)' : ''}`);
  const S = await getSettings();
  if (S.requireTwoStep) console.log('\nNote: two-step login is switched on (Rules → Security), so the owner, admin, manager and control-room logins will be asked to set it up.');
  if (S.bindPhones) console.log('\nNote: phone lock is switched on (Rules → Place lock), so each gate and patrol login works only on the first phone it signs in on.');
  console.log(`
The company, people, phone numbers and trucks in the sample are made up. Sample trucks never ring or message
anyone, even with the WhatsApp, SMS and calling keys in .env. Put your own company name in Rules → General.

Next:  npm run build   then   npm start      and open http://localhost:${env('PORT', '3000')}
The password ${password} is only for showing the app: it is shorter than the app's own rule (10 characters with
letters and numbers). Change the passwords before real use, and take the sample away with:
  npm run seed -- --remove
`);
}

/** Takes the sample data away (not the logins). Anything a real trip has used stays. */
async function removeSample() {
  const out = [];
  await clearLiveSample();
  const trips = await M.Trip.find({ sample: true }).select('_id plate driverPhone').lean();
  const ids = trips.map((t) => t._id);
  for (const Model of [M.Alert, M.Stop, M.Position, M.BrainLog, M.Share, M.Correction, M.Case]) await Model.deleteMany({ tripId: { $in: ids } });
  await M.Trip.deleteMany({ _id: { $in: ids } });
  out.push(`${ids.length} sample trips with their tracker traces, alerts, stops, cases and notes`);

  const usedByReal = (q) => M.Trip.exists({ sample: { $ne: true }, ...q });
  let n = 0;
  for (const v of await M.Vehicle.find({ $or: [{ sample: true }, { plate: { $in: [...new Set(trips.map((t) => t.plate))] } }] }).select('plate').lean()) {
    if (!(await usedByReal({ plate: v.plate }))) { await M.Vehicle.deleteOne({ _id: v._id }); n++; }
  }
  if (n) out.push(`${n} sample trucks`);
  n = 0;
  for (const d of await M.Driver.find({ $or: [{ sample: true }, { phone: { $in: [...new Set(trips.map((t) => t.driverPhone).filter(Boolean))] } }] }).select('phone').lean()) {
    if (!(await usedByReal({ driverPhone: d.phone }))) { await M.Driver.deleteOne({ _id: d._id }); n++; }
  }
  if (n) out.push(`${n} sample drivers`);
  n = await dropOldTransporters(true);
  if (n) out.push(`${n} sample transporters`);
  const devices = await M.Device.deleteMany({ $or: [{ sample: true }, { code: { $in: ['VG-0201', 'VG-0202', 'VG-0203', 'VG-0204', 'VG-0205', 'VG-0206'] } }], currentTripId: null });
  if (devices.deletedCount) out.push(`${devices.deletedCount} sample trackers`);
  const stock = await M.StockMove.deleteMany({ $or: [{ sample: true }, { note: /^Sample/ }] });
  if (stock.deletedCount) out.push(`${stock.deletedCount} sample stock entries`);
  await M.Handover.deleteMany({ $or: [{ sample: true }, { byName: 'Night Control Room', text: /^Quiet night\. JH10AB7781/ }] });
  await M.Tip.deleteMany({ $or: [{ sample: true }, { text: /^Coal is taken off trucks behind the closed petrol pump/ }] });
  await M.BlacklistLog.deleteMany({ sample: true });

  // Places: the sample routes, zones and sites, unless real trips use them.
  n = 0;
  for (const r of await M.Route.find({ $or: [{ sample: true }, { name: /^Sample / }] }).select('_id').lean()) if (!(await usedByReal({ routeId: r._id }))) { await M.Route.deleteOne({ _id: r._id }); n++; }
  const zones = await M.Zone.deleteMany({ $or: [{ sample: true }, { name: /^Sample / }] });
  for (const s of await M.Site.find({ $or: [{ sample: true }, { name: { $in: [...OLD_SAMPLE.sites, ...Object.values(SAMPLE_SITES)] } }] }).select('_id').lean()) {
    if (!(await usedByReal({ $or: [{ fromSiteId: s._id }, { toSiteId: s._id }] }))) { await M.Site.deleteOne({ _id: s._id }); n++; }
  }
  out.push(`${n} sample sites and routes, ${zones.deletedCount} sample zones`);

  // Sample settings go back to empty if nobody changed them.
  const S = await getSettings();
  const back = {};
  if ([COMPANY, 'Sample Minerals Pvt Ltd'].includes(S.companyName)) back.companyName = '';
  if (S.controlRoomPhone === '033 4000 1234') back.controlRoomPhone = '';
  if (S.baselineShortPct === 1.1) back.baselineShortPct = 0;
  if (Object.keys(back).length) await updateSettings(back, true);
  return { out, trips: ids.length };
}

/** The sample transporters (and those of older samples) that no real trip uses and no login belongs to. */
async function dropOldTransporters(withLogins = false) {
  let n = 0;
  const list = await M.Transporter.find({ $or: [{ sample: true }, { name: { $in: SAMPLE_TRANSPORTERS } }, { name: { $in: OLD_SAMPLE.transporters }, phone: { $in: ['9800000001', '9800000002', null, ''] } }] }).lean();
  for (const t of list) {
    if (await M.Trip.exists({ sample: { $ne: true }, transporterId: t._id })) continue;
    if (withLogins && args.has('--remove-logins')) await M.User.deleteMany({ transporterId: t._id, username: { $in: SEED_LOGINS.map((l) => l[0]) } });
    if (await M.User.exists({ transporterId: t._id })) continue; // a login still belongs to it
    await M.Transporter.deleteOne({ _id: t._id });
    n++;
  }
  return n;
}

async function remove() {
  await updateSettings({ sampleTrucks: false }, true);
  const { out } = await removeSample();
  if (args.has('--remove-logins')) {
    const names = SEED_LOGINS.map((l) => l[0]);
    // Never remove the last way in: keep admin@example.com if no other owner login exists.
    const otherOwner = await M.User.exists({ role: 'OWNER', active: true, username: { $nin: names } });
    const gone = await M.User.deleteMany({ username: { $in: names.filter((u) => otherOwner || u !== 'admin@example.com') } });
    out.push(`${gone.deletedCount} sample logins${otherOwner ? '' : ' (admin@example.com kept: it is the only owner login)'}`);
    const n = await dropOldTransporters(true);
    if (n) out.push(`${n} more sample transporters (their logins are gone now)`);
  } else out.push('the sample logins are kept (add --remove-logins to take them away too)');
  console.log(`Taken away:\n  ${out.join('\n  ')}`);
}
