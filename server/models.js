import mongoose from 'mongoose';

const { Schema } = mongoose;
const Id = Schema.Types.ObjectId;
const Mixed = Schema.Types.Mixed;
const opts = { timestamps: true, versionKey: false, minimize: false };

function make(name, def, indexes = []) {
  if (mongoose.models[name]) return mongoose.models[name];
  const s = new Schema(def, opts);
  for (const [fields, o] of indexes) s.index(fields, o || {});
  return mongoose.model(name, s);
}

export const ROLES = ['OWNER', 'ADMIN', 'MANAGER', 'SUPERVISOR', 'CONTROL', 'LOADER', 'RECEIVER', 'PATROL', 'TRANSPORTER', 'AUDITOR'];
// Roles that see every site and every trip.
export const WIDE = ['OWNER', 'ADMIN', 'MANAGER', 'CONTROL', 'AUDITOR'];
export const SEVERITY = { INFO: 0, WATCH: 1, ALERT: 2, CRITICAL: 3 };
export const ACTIVE_TRIP = ['LOADING', 'RUNNING', 'ARRIVED', 'RECEIVED'];

export const User = make('User', {
  name: { type: String, required: true },
  username: { type: String, required: true, unique: true, lowercase: true, trim: true },
  passHash: { type: String, required: true },
  role: { type: String, enum: ROLES, required: true },
  phone: String,
  siteIds: [Id],
  transporterId: Id,
  notify: { type: Boolean, default: true },
  active: { type: Boolean, default: true },
  mustChangePassword: { type: Boolean, default: false },
  tokenVersion: { type: Number, default: 1 },
  prefs: { type: Mixed, default: {} }, // screen layout and choices that follow the person to any device
  push: [{ _id: false, endpoint: String, keys: { p256dh: String, auth: String }, at: Date, ua: String }],
  appTokens: [{ _id: false, token: String, at: Date, device: String }], // the Vigilode Android app on this person's phones (Expo push)
  failedLogins: { type: Number, default: 0 },
  lockedUntil: Date,
  lastLoginAt: Date,
  totp: { secret: String, enabled: { type: Boolean, default: false }, at: Date, last: Number },
  deviceKey: String, // the one phone this login is tied to (a hash), when phone binding is on
  deviceAsk: { key: String, at: Date, label: String },
  lastPos: { lat: Number, lon: Number, at: Date },
});

export const Transporter = make('Transporter', {
  name: { type: String, required: true },
  contactPerson: String,
  phone: String,
  notes: String,
  active: { type: Boolean, default: true },
  sample: Boolean, // made by "npm run seed" to show the app; "npm run seed -- --remove" takes it away
  blacklisted: { type: Boolean, default: false },
  blacklistReason: String,
  blacklistedAt: Date,
  blacklistedBy: String,
  blacklistUntil: Date, // empty: for good
  blacklistTripNo: String,
  allowOnceUntil: Date, // the office lets it load one more time, until then
  allowOnceBy: String,
  allowOnceReason: String,
});

// Every change to the blacklist, kept for good: who put whom on it, why, until when, and who let them load once.
export const BlacklistLog = make('BlacklistLog', {
  at: { type: Date, default: Date.now },
  kind: { type: String, enum: ['VEHICLE', 'DRIVER', 'TRANSPORTER'] },
  key: String, // plate, mobile number or transporter id
  label: String,
  action: { type: String, enum: ['ADD', 'REMOVE', 'EXPIRED', 'ALLOW_ONCE', 'USED_ONCE', 'BLOCKED'] },
  reason: String,
  byName: String,
  until: Date,
  tripNo: String,
  sample: Boolean, // made by "npm run seed" to show the app
}, [[{ at: -1 }], [{ kind: 1, key: 1, at: -1 }]]);

export const Vehicle = make('Vehicle', {
  plate: { type: String, required: true, unique: true },
  sample: Boolean, // made by "npm run seed" to show the app; "npm run seed -- --remove" takes it away
  transporterId: Id,
  type: String,
  tareKg: Number,
  notes: String,
  capacityKg: Number,
  docs: { insurance: Date, fitness: Date, permit: Date, pollution: Date },
  watch: { type: Boolean, default: false },
  watchReason: String,
  blacklisted: { type: Boolean, default: false },
  blacklistReason: String,
  blacklistedAt: Date,
  blacklistedBy: String,
  blacklistUntil: Date, // empty: for good
  blacklistTripNo: String,
  allowOnceUntil: Date, // the office lets it load one more time, until then
  allowOnceBy: String,
  allowOnceReason: String,
  active: { type: Boolean, default: true },
  stats: { trips: { type: Number, default: 0 }, flagged: { type: Number, default: 0 }, shortKg: { type: Number, default: 0 }, outOfTol: { type: Number, default: 0 } },
});

// A hidden-pattern card someone has looked at and put aside, with why and until when.
export const PatternAck = make('PatternAck', { key: { type: String, required: true }, note: String, byName: String, at: Date, until: Date }, [[{ key: 1 }, { unique: true }]]);

// Cutting a truck's engine through a tracker wired to its relay: asked for by one person, agreed by another,
// and sent only once the truck has stopped. Every step is kept.
export const EngineCommand = make('EngineCommand', {
  tripId: Id, tripNo: String, plate: String, deviceId: Id, deviceCode: String,
  action: { type: String, enum: ['CUT', 'RESTORE'], required: true },
  reason: String,
  status: { type: String, enum: ['WAITING_APPROVAL', 'WAITING_STOP', 'SENT', 'DONE', 'FAILED', 'REFUSED', 'EXPIRED', 'CANCELLED'], default: 'WAITING_APPROVAL' },
  requestedBy: Id, requestedByName: String, requestedAt: Date,
  approvedBy: Id, approvedByName: String, approvedAt: Date,
  refusedByName: String, refusedNote: String,
  sentAt: Date, sentHow: String, speedAtSend: Number, answeredAt: Date, answer: String, note: String,
}, [[{ tripId: 1, requestedAt: -1 }], [{ status: 1 }]]);

export const Driver = make('Driver', {
  name: { type: String, required: true },
  phone: { type: String, required: true },
  sample: Boolean, // made by "npm run seed" to show the app; "npm run seed -- --remove" takes it away
  licenseNo: String,
  transporterId: Id,
  photoId: Id,
  language: { type: String, enum: ['en', 'hi', 'bn'], default: 'hi' },
  consent: { at: Date, method: String, byName: String },
  briefedAt: Date,
  watch: { type: Boolean, default: false },
  watchReason: String,
  blacklisted: { type: Boolean, default: false },
  blacklistReason: String,
  blacklistedAt: Date,
  blacklistedBy: String,
  blacklistUntil: Date, // empty: for good
  blacklistTripNo: String,
  allowOnceUntil: Date, // the office lets it load one more time, until then
  allowOnceBy: String,
  allowOnceReason: String,
  active: { type: Boolean, default: true },
  stats: { trips: { type: Number, default: 0 }, flagged: { type: Number, default: 0 } },
}, [[{ phone: 1 }]]);

export const Material = make('Material', {
  name: { type: String, required: true },
  tolerancePct: { type: Number, default: 0.5 },
  ratePerTonne: Number,
  highValue: { type: Boolean, default: false },
  stopLimitMin: Number, // a stricter stop limit for this material, when set
  photoSlots: [String], // load photos that are compulsory for this material
  active: { type: Boolean, default: true },
});

export const Site = make('Site', {
  name: { type: String, required: true },
  kind: { type: String, enum: ['LOADING', 'UNLOADING', 'BOTH'], default: 'BOTH' },
  lat: { type: Number, required: true },
  lon: { type: Number, required: true },
  radiusM: { type: Number, default: 300 },
  address: String,
  active: { type: Boolean, default: true },
  sample: Boolean, // made by "npm run seed" to show the app; "npm run seed -- --remove" takes it away
  addedFrom: String, // 'trip' when someone loaded a truck at a new place picked on the map
  addedByName: String,
});

export const Zone = make('Zone', {
  name: { type: String, required: true },
  kind: { type: String, enum: ['RED', 'REST', 'NOENTRY', 'CHECKPOST', 'DEADZONE', 'WEIGH'], required: true },
  lat: { type: Number, required: true },
  lon: { type: Number, required: true },
  radiusM: { type: Number, default: 300 },
  points: { type: [[Number]], default: undefined }, // a free-shape zone: its corners [[lat, lon]]; lat/lon/radiusM then hold a circle around it
  maxMinutes: Number,
  nightMaxMinutes: Number,
  windows: [{ _id: false, from: String, to: String }],
  note: String,
  purpose: String, // a driver stop: FOOD, FUEL, REST, TOILET, POLICE or OTHER
  active: { type: Boolean, default: true },
  sample: Boolean, // made by "npm run seed" to show the app; "npm run seed -- --remove" takes it away
});

export const Route = make('Route', {
  name: { type: String, required: true },
  fromSiteId: Id,
  toSiteId: Id,
  points: { type: [[Number]], default: [] },
  corridorM: { type: Number, default: 500 },
  distanceKm: Number,
  expectedMinutes: Number,
  active: { type: Boolean, default: true },
  sample: Boolean, // made by "npm run seed" to show the app; "npm run seed -- --remove" takes it away
});

export const Device = make('Device', {
  code: { type: String, required: true, unique: true },
  sample: Boolean, // a tracker made by "npm run seed" (the moving sample trucks and the spares)
  imei: { type: String, unique: true, sparse: true },
  altId: String,
  model: { type: String, default: 'A50L' },
  simNumber: String,
  protocol: String,
  status: { type: String, enum: ['FREE', 'ON_TRIP', 'RETURNING', 'CHARGING', 'FAULTY', 'LOST'], default: 'FREE' },
  simulated: { type: Boolean, default: false },
  battery: Number,
  charging: Boolean,
  tzOffsetMin: { type: Number, default: 0 },
  lastSeenAt: Date,
  lastPos: { lat: Number, lon: Number, speed: Number, course: Number, t: Date },
  // Rough position worked out from the phone towers (and Wi-Fi) it hears, for when GPS cannot see the sky.
  cellPos: { lat: Number, lon: Number, accM: Number, t: Date, via: String },
  currentTripId: Id,
  siteId: Id,
  statusAt: Date,
  capture: { type: Boolean, default: false },
  relay: { type: Boolean, default: false }, // wired to the truck's fuel/power relay, so the engine can be cut
  shadow: { type: Boolean, default: false }, // riding as the hidden second tracker on its current trip
  custody: [{ _id: false, at: Date, action: String, byName: String, place: String, tripNo: String, note: String }],
  lastCheckin: { at: Date, byName: String, battery: Number, state: String, note: String },
  notes: String,
  active: { type: Boolean, default: true },
}, [[{ altId: 1 }]]);

export const Trip = make('Trip', {
  tripNo: { type: String, required: true, unique: true },
  status: { type: String, enum: ['LOADING', 'RUNNING', 'ARRIVED', 'RECEIVED', 'COMPLETED', 'CANCELLED'], default: 'LOADING' },
  sim: { type: Boolean, default: false },
  sample: { type: Boolean, index: true }, // made by "npm run seed" to show the app; "npm run seed -- --remove" takes it away
  sampleLive: Boolean, // one of the sample trucks moving on the map right now
  allowances: [{ _id: false, at: Date, until: Date, lat: Number, lon: Number, radiusM: Number, minutes: Number, reason: String, byName: String }], // stops the control room allowed
  vehicleId: Id,
  plate: String,
  plateScan: { method: String, rawText: String, photoId: Id },
  transporterId: Id,
  transporterName: String,
  driverName: String,
  driverPhone: String,
  deviceId: Id,
  deviceCode: String,
  deviceScan: { method: String },
  materialId: Id,
  materialName: String,
  tolerancePct: Number,
  fromSiteId: Id,
  fromName: String,
  from: { lat: Number, lon: Number, radiusM: Number },
  toSiteId: Id,
  toName: String,
  to: { lat: Number, lon: Number, radiusM: Number },
  routeId: Id,
  routeName: String,
  weights: { tareKg: Number, grossKg: Number, netKg: Number, slipNo: String },
  sealNo: String,
  tarpaulin: Boolean,
  loadPhotoIds: [Id],
  docs: { challanNo: String, transitPassNo: String, transitValidTill: Date, ewayNo: String, ewayValidTill: Date },
  photos: [{ _id: false, slot: String, id: Id, stage: String, at: Date }],
  risk: { level: String, reasons: [String] },
  rule: { stopLimitMin: Number },
  deviceId2: Id,
  deviceCode2: String,
  pos2: { lat: Number, lon: Number, t: Date },
  loadMoisturePct: Number,
  surprise: { zoneId: Id, zoneName: String, toldAt: Date, doneAt: Date },
  sightings: [{ _id: false, at: Date, byName: String, lat: Number, lon: Number, place: String, note: String, photoId: Id, sealOk: Boolean, tarpaulinOk: Boolean, grossKg: Number, trackerDistM: Number }],
  driverMatch: { same: Boolean, at: Date, byName: String },
  quality: { grade: String, moisturePct: Number, sampleNo: String, note: String },
  approval: { required: { type: Boolean, default: false }, reason: String, at: Date, by: Id, byName: String, remarks: String },
  checkin: { at: Date, byName: String, battery: Number, state: String, note: String },
  recovery: { status: String, kg: Number, amount: Number, noteNo: String, note: String, at: Date, byName: String },
  hold: { released: Boolean, at: Date, byName: String, reason: String },
  dispute: { at: Date, byName: String, text: String, status: String, reply: String, decidedBy: String, decidedAt: Date },
  caseId: Id,
  selfies: { start: Id, end: Id },
  passSentAt: Date,
  createdBy: Id,
  createdByName: String,
  startedAt: Date,
  startedBy: Id,
  startLoc: { lat: Number, lon: Number, acc: Number },
  distanceKm: Number,
  expectedMinutes: Number,
  etaAt: Date,
  flagged: { type: Boolean, default: false },
  flagLevel: String,
  flags: [{ _id: false, at: Date, raisedAt: Date, type: { type: String }, severity: String, text: String, alertId: Id, void: Boolean }],
  checks: [{ _id: false, level: String, text: String }],
  counts: {
    stops: { type: Number, default: 0 },
    microStops: { type: Number, default: 0 },
    alerts: { type: Number, default: 0 },
    stoppedMin: { type: Number, default: 0 },
    km: { type: Number, default: 0 },
  },
  lastPos: { lat: Number, lon: Number, speed: Number, course: Number, t: Date },
  progressPct: Number,
  engine: { type: Mixed, default: {} },
  arrival: { at: Date, by: String },
  receive: {
    at: Date, by: Id, byName: String, plateMethod: String, platePhotoId: Id, deviceMethod: String,
    loc: { lat: Number, lon: Number, acc: Number }, trackerWithTruck: Boolean,
  },
  inspection: {
    required: { type: Boolean, default: false },
    done: { type: Boolean, default: false },
    at: Date, by: Id, byName: String, remarks: String, verdict: String,
    sealOk: Boolean, tarpaulinOk: Boolean, trackerOk: Boolean, loadLevelOk: Boolean,
    photoIds: [Id],
  },
  unload: {
    at: Date, by: Id, byName: String, grossKg: Number, tareKg: Number, netKg: Number, slipNo: String,
    shortKg: Number, shortPct: Number, withinTolerance: Boolean,
  },
  seal: { seen: String, ok: Boolean, at: Date, byName: String },
  notes: [{ _id: false, at: Date, by: String, text: String }],
  completedAt: Date,
  completedBy: Id,
  cancelled: { at: Date, by: String, reason: String },
  mark: { shapes: String, num: String, color: String },
  driverCode: String,
  idCheck: { at: Date, byName: String, markOk: Boolean, markIntact: Boolean, codeOk: Boolean, tries: Number },
  bridge: { load: String, loadOperator: String, unload: String, unloadOperator: String },
  nfc: { load: String, unload: String, ok: Boolean },
  hw: [{ _id: false, at: Date, type: { type: String }, value: Number, text: String, lat: Number, lon: Number, url: String }],
  snaps: [{ _id: false, at: Date, photoId: Id, lat: Number, lon: Number, acc: Number, apartM: Number, askedBy: String }],
  phonePos: { type: mongoose.Schema.Types.Mixed, default: undefined },
  briefing: { at: Date, byName: String, lang: String, heard: Boolean },
  tolls: [{ _id: false, at: Date, plaza: String, lat: Number, lon: Number, apartM: Number, source: String }],
  ewb: { type: mongoose.Schema.Types.Mixed, default: undefined },
  faceMatch: { score: Number, same: Boolean, at: Date, byName: String },
  aiCompare: { type: mongoose.Schema.Types.Mixed, default: undefined },
  passedChecks: [{ _id: false, zoneId: Id, name: String, at: Date }],
  eta: { type: Mixed, default: undefined }, // live arrival estimate from the AI brain
  liveRisk: { type: Mixed, default: undefined }, // { score, level, reasons, at }
  brain: { type: Mixed, default: undefined }, // when the brain last acted, per action
  review: { type: Mixed, default: undefined }, // the AI inspection of a finished trip
  metrics: { type: Mixed, default: undefined }, // km driven, time taken, stops, SOP steps done
}, [[{ status: 1, toSiteId: 1 }], [{ plate: 1, status: 1 }], [{ deviceId: 1, status: 1 }], [{ createdAt: -1 }]]);

export const Stop = make('Stop', {
  tripId: { type: Id, required: true },
  startAt: Date,
  endAt: Date,
  open: { type: Boolean, default: true },
  lat: Number,
  lon: Number,
  minutes: Number,
  verdict: String, // SHORT, SITE, REST, OVERSTAY, NOENTRY, CHECKPOST, JAM, UNEXPLAINED, RED, ALLOWED
  reason: String,
  zoneId: Id,
  zoneName: String,
  jamKm: Number,
  late: Boolean,
  alertId: Id,
}, [[{ tripId: 1, startAt: 1 }]]);

export const Position = make('Position', {
  deviceId: { type: Id, required: true },
  tripId: Id,
  t: { type: Date, required: true },
  rt: Date,
  lat: Number,
  lon: Number,
  speed: Number,
  course: Number,
  battery: Number,
}, [[{ tripId: 1, t: 1 }], [{ deviceId: 1, t: -1 }], [{ t: 1 }]]);

export const Alert = make('Alert', {
  tripId: Id,
  sample: Boolean, // raised on a sample trip: shown in the app, never sent to a phone, WhatsApp, SMS or e-mail
  tripNo: String,
  plate: String,
  deviceId: Id,
  dedupe: String,
  type: { type: String, required: true },
  severity: { type: String, enum: Object.keys(SEVERITY), required: true },
  status: { type: String, enum: ['OPEN', 'ACCEPTED', 'CLOSED'], default: 'OPEN' },
  title: String,
  text: String,
  lat: Number,
  lon: Number,
  stopId: Id,
  at: Date,
  sim: Boolean,
  acceptedBy: String,
  acceptedAt: Date,
  closedBy: String,
  closedAt: Date,
  outcome: String,
  closeNote: String,
  escalatedAt: Date,
  escalatedAt2: Date,
  level: { type: Number, default: 0 }, // 0 control room, 1 managers and admins, 2 owner
  patrol: { userId: Id, name: String, by: String, assignedAt: Date, status: String, found: String, remarks: String, photoIds: [Id], reportedAt: Date, distM: Number, responseMin: Number },
  call: {
    provider: String, status: String, executionId: String, phone: String, startedAt: Date, endedAt: Date,
    answered: Boolean, transcript: String, summary: String, recordingUrl: String, note: String, attempts: { type: Number, default: 0 },
    reason: String, mismatch: String, ladderAt: Date, keypad: String,
  },
  bridges: [{ _id: false, sid: String, by: String, at: Date, status: String, recordingUrl: String, endedAt: Date }],
  media: [{ _id: false, kind: String, url: String, at: Date, source: String }], // dashcam clips and camera snapshots
}, [[{ tripId: 1, dedupe: 1 }], [{ status: 1, at: -1 }], [{ 'call.executionId': 1 }], [{ 'bridges.sid': 1 }]]);

export const AuditLog = make('AuditLog', {
  seq: { type: Number, required: true, unique: true },
  at: Date,
  userId: String,
  userName: String,
  role: String,
  action: String,
  entity: String,
  entityId: String,
  summary: String,
  dataJson: String,
  ip: String,
  prevHash: String,
  hash: String,
});

// Where a set of phone towers (and Wi-Fi) is, as Google answered. Towers do not move, so one answer serves
// every tracker that hears the same set, and a parked truck costs one lookup.
export const CellFix = make('CellFix', {
  key: { type: String, required: true, unique: true },
  lat: Number,
  lon: Number,
  accM: Number,
  found: { type: Boolean, default: true },
  at: { type: Date, default: Date.now },
}, [[{ at: 1 }, { expireAfterSeconds: 60 * 24 * 3600 }]]);

export const PacketLog = make('PacketLog', {
  at: Date,
  remote: String,
  protocol: String,
  key: String,
  dir: String,
  hex: String,
  note: String,
}, [[{ key: 1, at: -1 }], [{ at: 1 }]]);

export const Photo = make('Photo', {
  kind: String,
  tripId: Id,
  by: Id,
  mime: String,
  size: Number,
  sha256: String,
  lat: Number,
  lon: Number,
  live: Boolean, // taken with the in-app camera, not picked from files
  slot: String,
  data: Buffer,
}, [[{ createdAt: 1 }]]);

export const Outbox = make('Outbox', {
  at: Date,
  channel: String,
  to: String,
  text: String,
  ok: Boolean,
  error: String,
  alertId: Id,
}, [[{ at: -1 }]]);

// A change asked for after an entry was submitted. Nothing changes until a second person approves; both versions stay.
export const Correction = make('Correction', {
  tripId: { type: Id, required: true }, tripNo: String, plate: String,
  askedBy: Id, askedByName: String, askedAt: Date, reason: String,
  changes: { type: Mixed, default: {} }, // { field: { label, from, to } }
  status: { type: String, enum: ['PENDING', 'APPROVED', 'REJECTED'], default: 'PENDING' },
  decidedBy: Id, decidedByName: String, decidedAt: Date, decisionNote: String,
}, [[{ status: 1, askedAt: -1 }], [{ tripId: 1 }]]);

// A serious event kept as one file: timeline, map, calls, photos, what was lost and what was done about it.
export const Case = make('Case', {
  caseNo: { type: String, unique: true }, tripId: Id, tripNo: String, plate: String, title: String,
  status: { type: String, enum: ['OPEN', 'CLOSED'], default: 'OPEN' },
  openedBy: Id, openedByName: String, openedAt: Date, alertIds: [Id],
  notes: [{ _id: false, at: Date, by: String, text: String }],
  outcome: String, lossKg: Number, lossRs: Number, firNo: String, closedAt: Date, closedByName: String,
}, [[{ status: 1, openedAt: -1 }], [{ tripId: 1 }]]);

// Anonymous reports from the public form.
export const Tip = make('Tip', {
  at: Date, text: String, plate: String, place: String, contact: String,
  tripId: Id, tripNo: String, status: { type: String, enum: ['NEW', 'SEEN', 'CLOSED'], default: 'NEW' }, note: String, sample: Boolean,
}, [[{ at: -1 }]]);

// A time-limited link that shows one truck's live position to someone outside (police, a customer).
export const Share = make('Share', {
  token: { type: String, unique: true }, tripId: Id, tripNo: String, plate: String,
  expiresAt: Date, createdByName: String, note: String, hits: { type: Number, default: 0 }, stopped: Boolean, kind: { type: String, default: 'LIVE' },
}, [[{ tripId: 1 }]]);

// Reward points turned into money or gifts for drivers and transporters.
export const Redemption = make('Redemption', {
  at: Date, who: String, whoKind: String, phone: String, transporterId: Id, points: Number, amount: Number, note: String, byName: String,
}, [[{ at: -1 }], [{ phone: 1 }]]);

// What one control-room shift passes to the next.
export const Handover = make('Handover', {
  at: Date, by: Id, byName: String, text: String, openAlerts: Number, flaggedTrips: Number, watch: [String],
  readBy: [{ _id: false, name: String, at: Date }], sample: Boolean,
}, [[{ at: -1 }]]);

// Every decision of the AI brain: what it saw, how it scored the risk, what it did. Kept 120 days.
export const BrainLog = make('BrainLog', {
  at: { type: Date, default: Date.now }, tripId: Id, tripNo: String, plate: String, score: Number, level: String, reasons: [String], actions: [String], kind: String,
}, [[{ at: -1 }], [{ tripId: 1, at: -1 }], [{ at: 1 }, { expireAfterSeconds: 120 * 86400 }]]);

// Stock entries typed by people: opening stock, material issued or used, corrections. Receipts come from the trips.
export const StockMove = make('StockMove', {
  at: Date, siteId: Id, siteName: String, materialId: Id, materialName: String, kind: String, qtyKg: Number, note: String, byName: String, sample: Boolean,
}, [[{ siteId: 1, materialId: 1, at: -1 }]]);

// Answers to changes sent from a phone's outbox: a change sent twice (the signal dropped after it arrived) is done once.
export const Idem = make('Idem', { key: { type: String, unique: true }, userId: Id, status: Number, body: Mixed, at: { type: Date, default: Date.now } }, [[{ at: 1 }, { expireAfterSeconds: 172800 }]]);

export const Setting = make('Setting', { key: { type: String, unique: true }, values: { type: Mixed, default: {} } });
export const Counter = make('Counter', { key: { type: String, unique: true }, seq: { type: Number, default: 0 } });

export async function nextSeq(key) {
  const c = await Counter.findOneAndUpdate({ key }, { $inc: { seq: 1 } }, { upsert: true, returnDocument: 'after' });
  return c.seq;
}

export const isId = (v) => typeof v === 'string' && /^[0-9a-f]{24}$/i.test(v);
