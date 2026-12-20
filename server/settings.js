// Rules and switches the admin can change from the Settings screen.
// Each entry: [default, min, max, plain-language label, group, ownerOnly?]
// For a text setting, `max` is the longest text allowed (120 characters when not given).
import crypto from 'node:crypto';
import { Setting } from './models.js';

export const RULES = {
  companyName: ['', null, null, 'Company name shown on screens', 'General'],
  sampleTrucks: [false, null, null, 'Keep four sample trucks moving on the map, for showing the app (switch off before real use)', 'General'],
  tzOffsetMin: [330, -720, 840, 'Local time zone, minutes ahead of UTC (India = 330)', 'General'],
  baselineShortPct: [0, 0, 20, 'Shortage % you were losing before Vigilode (for the before-and-after report)', 'General'],
  rewardClean: [10, 0, 1000, 'Reward points a driver earns for each clean trip', 'General'],

  stopLimitMin: [10, 1, 120, 'A stop longer than this (minutes) outside allowed places raises an alert', 'Stops'],
  stillSpeedKmh: [3, 1, 15, 'Speed at or below this (km/h) counts as standing still', 'Stops'],
  stopRadiusM: [80, 30, 500, 'GPS wobble allowed while standing (metres)', 'Stops'],
  moveRadiusM: [150, 60, 1000, 'Moved this far from the stop point = driving again (metres)', 'Stops'],
  microStopMinSec: [90, 30, 600, 'Ignore halts shorter than this (seconds)', 'Stops'],
  microStopCount: [4, 2, 30, 'This many short stops inside the window raises an alert', 'Stops'],
  microStopWindowMin: [60, 10, 600, 'Window for counting short stops (minutes)', 'Stops'],
  microStopTotalMin: [25, 5, 600, 'Short stops adding up to this many minutes in a trip raise an alert', 'Stops'],
  restDefaultMaxMin: [45, 5, 720, 'Allowed stay at a rest place when the place has no limit of its own (minutes)', 'Stops'],
  checkpostMaxMin: [20, 2, 240, 'Allowed stay at a check-post when it has no limit of its own (minutes)', 'Stops'],
  noEntryGraceMin: [20, 0, 180, 'Minutes allowed to get moving after a no-entry window ends', 'Stops'],
  redZoneMaxMin: [3, 1, 60, 'Minutes a truck may take to pass through a red zone', 'Stops'],
  nightFrom: ['22:00', null, null, 'Night starts at (HH:MM)', 'Night'],
  nightTo: ['05:00', null, null, 'Night ends at (HH:MM)', 'Night'],
  nightStopLimitMin: [5, 1, 60, 'At night, a stop outside allowed places raises an alert after this many minutes', 'Night'],
  crawlSpeedKmh: [8, 4, 25, 'Moving slower than this (km/h) counts as crawling', 'Stops'],
  crawlMin: [6, 2, 60, 'Minutes of crawling with no traffic jam before a warning', 'Stops'],

  jamRadiusM: [1500, 300, 10000, 'Look for other stuck trucks within this distance (metres)', 'Traffic jams'],
  jamMaxMin: [45, 10, 600, 'A stop explained by a jam still becomes an alert after this many minutes', 'Traffic jams'],
  jamStillMin: [15, 5, 120, 'In a jam, a truck that has not inched forward at all for this many minutes is flagged', 'Traffic jams'],

  corridorM: [500, 100, 10000, 'Allowed distance from the approved route (metres)', 'Route'],
  deviationMin: [3, 1, 60, 'Minutes off the route before an alert', 'Route'],
  avgSpeedKmh: [30, 10, 80, 'Average truck speed used for expected arrival time (km/h)', 'Route'],
  etaGraceMin: [45, 5, 600, 'Minutes late before the trip is marked overdue', 'Route'],

  signalLostMin: [15, 3, 240, 'Minutes without any tracker signal before a warning', 'Tracker'],
  signalLostAlertMin: [45, 5, 720, 'Minutes without signal before the trip is flagged', 'Tracker'],
  drainPctPerHour: [12, 3, 60, 'Tracker battery falling faster than this (% an hour) raises a warning', 'Tracker'],
  twoTrackerGapM: [700, 200, 5000, 'When a truck carries two trackers, they may be this far apart before an alert (metres)', 'Tracker'],
  lowBatteryPct: [20, 5, 60, 'Tracker battery warning level (%)', 'Tracker'],
  minStartBatteryPct: [30, 0, 100, 'Do not start a trip with tracker battery below this (%)', 'Tracker'],
  freshFixSec: [600, 60, 3600, 'Tracker must have reported within this many seconds to start a trip', 'Tracker'],
  cellFixPerDay: [1000, 0, 50000, 'Rough positions from phone towers: most Google lookups a day (0 = off)', 'Tracker', true],

  samePlaceM: [500, 50, 5000, 'At Start, the tracker and the loading staff phone must be within this many metres of each other', 'Place lock'],
  photosOptional: [true, null, null, 'Photos are optional: a missing photo never stops a trip (number plate, load, 360°, inspection, selfies). Switch off to make the compulsory-photo rules below apply', 'Place lock', true],
  requireLoadPhotos: [false, null, null, 'All five load photos (front, back, both sides, top) are compulsory at loading', 'Place lock'],
  requireDocs: [false, null, null, 'The challan number is compulsory at loading', 'Place lock'],
  requireConsent: [true, null, null, 'Before a driver’s first trip, his consent to tracking and recorded calls is taken and stored', 'Place lock'],
  requireMountPhoto: [false, null, null, 'A photo of the tracker fixed on the truck is compulsory at loading', 'Place lock'],
  requireDriverPhoto: [false, null, null, 'A photo of the driver is compulsory at loading (shown at unloading to check it is the same man)', 'Place lock'],
  requireSelfie: [false, null, null, 'Staff take a photo of themselves when starting and when completing a trip', 'Place lock', true],
  bindPhones: [false, null, null, 'Loading, unloading and patrol logins work only on the phone they first signed in on', 'Place lock', true],
  cameraOnly: [false, null, null, 'Photos must be taken with the camera inside Vigilode; choosing a saved picture is not offered', 'Place lock', true],
  strictLocation: [true, null, null, 'Staff must be inside the loading/unloading boundary to start or receive a trip', 'Place lock', true],
  strictTracker: [true, null, null, 'Tracker must be reporting from the loading place before a trip can start', 'Place lock', true],
  staffMaxAccuracyM: [150, 20, 2000, 'Phone location must be at least this accurate (metres)', 'Place lock'],
  allowCustomDestination: [true, null, null, 'Loading staff may pick a destination on the map (not only saved sites)', 'Place lock', true],
  allowCustomStart: [true, null, null, 'Loading may start at any place found by search or pinned on the map, not only saved loading places. A new place is saved as a loading place and the person loading is posted there', 'Place lock', true],

  gateWaitMin: [120, 15, 1440, 'A truck that reached the destination but is not received after this many minutes raises a warning', 'Unloading'],
  secondApprover: [true, null, null, 'A trip with a critical flag needs a second person (supervisor, manager or admin) to approve before it is completed', 'Unloading', true],
  auditPct: [0, 0, 100, 'Share (%) of other flagged trips picked at random for the same second check', 'Unloading', true],
  surprisePct: [0, 0, 100, 'Share (%) of trips sent for a surprise weighment at a check weighbridge on the way', 'Unloading', true],
  alwaysInspect: [false, null, null, 'Inspection remarks are compulsory for every truck, not only flagged ones', 'Unloading'],
  requireInspectionPhoto: [true, null, null, 'A flagged truck needs at least one inspection photo', 'Unloading'],
  defaultTolerancePct: [0.5, 0, 10, 'Weight shortage allowed when the material has no tolerance of its own (%)', 'Unloading'],
  tareMismatchPct: [3, 0.5, 30, 'Warn when the empty weight differs from the truck’s usual empty weight by more than this (%)', 'Unloading'],

  controlRoomPhone: ['', null, null, 'Control room phone number, printed on the driver’s trip pass', 'Alerts'],
  duressPhrase: ['', null, null, 'Duress phrase drivers are taught to say when they are being forced (shown to the control room during a call)', 'Alerts', true],
  digest: [false, null, null, 'Send a summary of yesterday every morning on the alert channels', 'Alerts'],
  digestHour: [8, 0, 23, 'Hour of the day (0 to 23) when the daily summary is sent', 'Alerts'],
  escalateMin: [5, 1, 120, 'Alert not accepted in this many minutes goes up to the managers and admins', 'Alerts'],
  escalateMin2: [15, 2, 240, 'Alert still not accepted after this many minutes goes up to the owner', 'Alerts'],
  callRetries: [2, 0, 5, 'Times the automatic call is tried again when the driver does not pick up', 'Alerts'],
  callRetryMin: [3, 1, 30, 'Minutes between two tries of the automatic call', 'Alerts'],
  callProvider: ['none', null, null, 'Automatic call to the driver: none, twilio (keypad answers, any phone), bolna (AI voice) or webhook', 'Alerts', true],
  whatsapp: [false, null, null, 'Send alerts on WhatsApp (needs WhatsApp keys in .env: Meta WhatsApp Cloud API, or Maytapi)', 'Alerts', true],

  singleLogin: [true, null, null, 'Loading, unloading, patrol and supervisor logins: signing in on another phone signs the first one out', 'Security', true],
  requireTwoStep: [false, null, null, 'Owner, admin, manager and control-room logins must also give a code from an authenticator app', 'Security', true],

  passRulesEn: ['Do not stop outside the rest places listed here. If you must stop, call the control room first. Do not open the tarpaulin or the seal. Calls from the control room are recorded.', null, 600, 'Rules printed on the driver’s trip pass (English)', 'Messages'],
  passRulesHi: ['इस सूची में दिए गए विश्राम स्थलों के अलावा कहीं न रुकें। रुकना ज़रूरी हो तो पहले कंट्रोल रूम को फ़ोन करें। तिरपाल या सील न खोलें। कंट्रोल रूम की कॉल रिकॉर्ड होती है।', null, 600, 'Rules printed on the trip pass (Hindi)', 'Messages'],
  passRulesBn: ['এই তালিকার বিশ্রামের জায়গা ছাড়া কোথাও থামবেন না। থামতেই হলে আগে কন্ট্রোল রুমে ফোন করুন। ত্রিপল বা সিল খুলবেন না। কন্ট্রোল রুমের কল রেকর্ড করা হয়।', null, 600, 'Rules printed on the trip pass (Bengali)', 'Messages'],
  callScriptHi: ['आपका ट्रक {plate} रुका हुआ है। जाम हो तो 1 दबाइए, पुलिस या चेक-पोस्ट हो तो 2, गाड़ी खराब हो तो 3, खाना या आराम हो तो 4, मदद चाहिए तो 9, कंट्रोल रूम से बात करनी हो तो 0 दबाइए।', null, 600, 'Call script in Hindi: the question the driver hears, with the keys to press ({plate} is the truck number)', 'Messages'],
  callScriptBn: ['আপনার ট্রাক {plate} থেমে আছে। জ্যাম হলে 1 টিপুন, পুলিশ বা চেক-পোস্ট হলে 2, গাড়ি খারাপ হলে 3, খাওয়া বা বিশ্রাম হলে 4, সাহায্য লাগলে 9, কন্ট্রোল রুমের সঙ্গে কথা বলতে 0 টিপুন।', null, 600, 'Call script in Bengali', 'Messages'],
  callScriptEn: ['Your truck {plate} has stopped. Press 1 for a traffic jam, 2 for police or a check-post, 3 for a breakdown, 4 for food or rest, 9 if you need help, or 0 to talk to the control room.', null, 600, 'Call script in English', 'Messages'],
  sosNumber: ['', null, null, 'SOS number for drivers: a missed call to it from a driver on a trip raises a critical alert (printed on the trip pass)', 'Alerts'],
  callOpening: ['This call is from the transport control room and it is being recorded.', null, 300, 'First line of every automatic call to a driver (sent to the calling service)', 'Messages'],

  retainPhotosDays: [0, 0, 3650, 'Delete photos after this many days (0 = keep for ever)', 'Housekeeping', true],
  simTracking: [false, null, null, 'Locate the driver\'s phone through the mobile network during trips (needs SIM_LOCATE_URL and the driver\'s consent)', 'Alerts'],
  simEveryMin: [15, 5, 120, 'How often to locate the driver\'s phone through the network (min)', 'Alerts'],
  simApartKm: [5, 1, 50, 'Alert when the driver\'s phone is this far from the tracker by network location (km)', 'Alerts'],
  brainOn: [true, null, null, 'Let the AI brain act on its own: call the driver and message, e-mail and wake people as the risk of a truck climbs', 'AI brain', true],
  brainCallAt: [55, 20, 100, 'Risk score (0-100) at which the brain calls the driver, if a call is set up', 'AI brain'],
  brainMsgAt: [60, 20, 100, 'Risk score at which the brain messages the control room (WhatsApp or SMS, and phone alerts)', 'AI brain'],
  brainMailAt: [75, 20, 100, 'Risk score at which the brain e-mails (needs SMTP in .env)', 'AI brain'],
  brainOwnerAt: [85, 20, 100, 'Risk score at which the brain wakes the owner and the managers', 'AI brain'],
  brainEmails: ['', null, null, 'E-mail addresses for the brain\'s high-risk mails (comma separated; empty = the daily summary addresses)', 'AI brain'],
  walkaround: ['high-risk', null, null, '360° walk-around photos (eight places round the truck, at loading and again at unloading): off, optional, high-risk (needed on high-risk trips) or required', 'Loading'],
  fuelDropL: [15, 5, 200, 'Fuel taken out of the tank on the way that raises an alert (litres, with a fuel sensor)', 'Route'],
  maxSpeedKmh: [60, 30, 120, 'A loaded truck going faster than this raises a speeding alert (km/h)', 'Route'],
  engineCut: [false, null, null, 'Allow cutting the engine from the control room (only for trackers wired to the engine relay, and only with the truck owner\'s written consent). Two people must agree, and it is sent only when the truck has stopped', 'Security', true],
  engineCutCommand: ['RELAY,1#', null, 40, 'Text command that cuts the engine relay (GT06 family trackers)', 'Security', true],
  engineRestoreCommand: ['RELAY,0#', null, 40, 'Text command that gives the engine back (GT06 family trackers)', 'Security', true],
  offRoadM: [150, 50, 2000, 'A stop this far or more from the nearest road counts as off the road, where no route is drawn (m)', 'Stops'],
  checkpointLateMin: [45, 10, 600, 'A truck not seen at a check-point on its route this long after its expected time raises an alert (min)', 'Stops'],
    breakdownMaxMin: [120, 15, 1440, 'A reported breakdown that nobody has checked becomes an alert after (minutes)', 'Alerts'],
  reportEmails: ['', null, null, 'E-mail the daily summary, with the trips as a spreadsheet file, to these addresses (comma separated; needs SMTP in .env)', 'Alerts'],
  stopBands: ['', null, null, 'Own stop limits for hours of the day, e.g. 06:00-10:00=20, 17:00-21:00=15 (minutes; the night limit still applies at night)', 'Stops'],
  toleranceBands: ['', null, null, 'Shortage allowed by trip length, e.g. 0-50=0.5, 50-150=0.8, 150-2000=1.0 (km=%; used when larger than the material\'s own)', 'Unloading'],
  monsoonExtraPct: [0, 0, 5, 'Extra shortage allowed in the rainy months, June to September (%)', 'Unloading'],
  markLoads: [true, null, null, 'Give every load a random mark to paint on top of the heap; the unloading side must pick the same mark', 'Place lock'],
  driverCodes: [true, null, null, 'Print a 4-digit trip code on the driver\'s pass; the unloading side asks him for it', 'Place lock'],
  retainPositionsDays: [120, 7, 3650, 'Keep GPS points for this many days', 'Housekeeping'],
  retainPacketsDays: [7, 1, 90, 'Keep raw tracker packets for this many days', 'Housekeeping'],
};

export const DEFAULTS = Object.fromEntries(Object.entries(RULES).map(([k, v]) => [k, v[0]]));

let cache = null;
let cacheAt = 0;

export async function getSettings() {
  if (cache && Date.now() - cacheAt < 10000) return cache;
  const doc = await Setting.findOne({ key: 'main' }).lean();
  cache = { ...DEFAULTS, ...(doc?.values || {}) };
  cacheAt = Date.now();
  return cache;
}

/** Applies a patch after checking types and limits. Returns { values, changed, errors }. */
export async function updateSettings(patch, isOwner) {
  const current = await getSettings();
  const next = { ...current };
  const changed = {};
  const errors = [];
  for (const [k, raw] of Object.entries(patch || {})) {
    const rule = RULES[k];
    if (!rule) continue;
    const [def, min, max, label, , ownerOnly] = rule;
    if (ownerOnly && !isOwner) { if (raw !== current[k]) errors.push(`Only the owner can change: ${label}`); continue; }
    let v = raw;
    if (typeof def === 'number') {
      v = Number(raw);
      if (!Number.isFinite(v) || v < min || v > max) { errors.push(`${label}: enter a number from ${min} to ${max}.`); continue; }
    } else if (typeof def === 'boolean') v = raw === true || raw === 'true';
    else {
      v = String(raw ?? '').trim().slice(0, max || 120);
      if (['nightFrom', 'nightTo'].includes(k) && !/^([01]?\d|2[0-3]):[0-5]\d$/.test(v)) { errors.push(`${label}: write the time as HH:MM, for example 22:00.`); continue; }
      if (k === 'callProvider' && !['none', 'twilio', 'bolna', 'webhook'].includes(v)) { errors.push('Call provider must be none, twilio, bolna or webhook.'); continue; }
      if (k === 'walkaround' && !['off', 'optional', 'high-risk', 'required'].includes(v)) { errors.push('360° walk-around must be off, optional, high-risk or required.'); continue; }
    }
    if (v !== current[k]) { next[k] = v; changed[k] = { from: current[k], to: v }; }
  }
  if (!errors.length && Object.keys(changed).length) {
    await Setting.findOneAndUpdate({ key: 'main' }, { $set: { values: next } }, { upsert: true });
    cache = next;
    cacheAt = Date.now();
  }
  return { values: errors.length ? current : next, changed, errors };
}

/** A random key generated once and kept in the database (used when AUTH_SECRET is not set). */
export async function getStoredKey(name) {
  let doc = await Setting.findOne({ key: 'keys' }).lean();
  if (!doc?.values?.[name]) {
    await Setting.findOneAndUpdate({ key: 'keys' }, { $set: { [`values.${name}`]: crypto.randomBytes(32).toString('hex') } }, { upsert: true });
    doc = await Setting.findOne({ key: 'keys' }).lean();
  }
  return doc.values[name];
}

let qrKey = null;
/** A random key kept in the database, used to sign tracker QR labels so they cannot be forged. */
export async function getQrKey() {
  if (qrKey) return qrKey;
  let doc = await Setting.findOne({ key: 'keys' }).lean();
  if (!doc?.values?.qr) {
    try {
      await Setting.create({ key: 'keys', values: { qr: crypto.randomBytes(32).toString('hex') } });
    } catch {
      // another start-up wrote it first
    }
    doc = await Setting.findOne({ key: 'keys' }).lean();
  }
  qrKey = doc.values.qr;
  return qrKey;
}
