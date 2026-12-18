// Display helpers shared by the screens.
const pad = (n) => String(n).padStart(2, '0');

export function clock(v) {
  if (!v) return '';
  const d = new Date(v);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function dayTime(v) {
  if (!v) return '';
  const d = new Date(v);
  const today = new Date();
  const same = d.toDateString() === today.toDateString();
  return same ? clock(d) : `${pad(d.getDate())} ${d.toLocaleString('en', { month: 'short' })} ${clock(d)}`;
}

export function ago(v, now = Date.now()) {
  if (!v) return 'never';
  const s = Math.max(0, Math.round((now - +new Date(v)) / 1000));
  if (s < 60) return `${s} s ago`;
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}

export function duration(minutes) {
  const m = Math.max(0, Math.round(minutes));
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${pad(m % 60)} min`;
}

export const kg = (n) => (n == null || Number.isNaN(+n) ? '-' : `${Math.round(+n).toLocaleString('en-IN')} kg`);
export const tonnes = (n) => (n == null || Number.isNaN(+n) ? '-' : `${(+n / 1000).toFixed(2)} t`);

export const STATUS = {
  LOADING: ['Being loaded', 'amber'],
  RUNNING: ['On the way', 'blue'],
  ARRIVED: ['Arrived', 'green'],
  RECEIVED: ['Unloading', 'ink'],
  COMPLETED: ['Completed', 'green'],
  CANCELLED: ['Cancelled', ''],
};

export const VERDICT = {
  SHORT: 'Short halt',
  SITE: 'At loading / unloading place',
  REST: 'Authorised rest place',
  OVERSTAY: 'Overstayed at rest place',
  NOENTRY: 'No-entry hours',
  CHECKPOST: 'Check-post',
  JAM: 'Traffic jam',
  UNEXPLAINED: 'Unexplained stop',
  RED: 'Red area stop',
  ALLOWED: 'Allowed by the control room',
};

export const CALL = {
  MANUAL: 'waiting for the control room to phone him',
  QUEUED: 'automatic call is being placed',
  RINGING: 'ringing',
  IN_PROGRESS: 'in progress',
  COMPLETED: 'done',
  NO_ANSWER: 'not answered',
  BUSY: 'line busy',
  FAILED: 'automatic call failed - phone him',
};

export const ZONE = {
  RED: ['Red area (theft-prone)', '#c4311d'],
  REST: ['Driver stop (allowed halt)', '#1c7a4c'],
  NOENTRY: ['No-entry point', '#6b3fa0'],
  CHECKPOST: ['Check-post', '#5d6670'],
  DEADZONE: ['No-network stretch', '#8f6b3a'],
  WEIGH: ['Check weighbridge', '#0f8a8a'],
};

export const ROLE_NAME = { OWNER: 'Owner', ADMIN: 'Administrator', MANAGER: 'Manager', SUPERVISOR: 'Site supervisor', CONTROL: 'Control room', LOADER: 'Loading staff', RECEIVER: 'Unloading staff', PATROL: 'Patrol', TRANSPORTER: 'Transporter', AUDITOR: 'Auditor' };

export const ALERT_NAME = {
  STOP: 'Stops', SHORT_STOPS: 'Repeated short halts', DEVIATION: 'Off route', RED_ZONE: 'Red zone', SIGNAL_LOST: 'Tracker silent', OVERDUE: 'Overdue', TRACKER_REMOVED: 'Tracker removed',
  TRACKER_TAMPER: 'Tracker tampered', TRACKER_OFF: 'Tracker switched off', LOW_BATTERY: 'Low battery', GPS_JUMP: 'Position jump', LEFT_DESTINATION: 'Left destination', PLATE_MISMATCH: 'Plate mismatch',
  TRACKER_MISMATCH: 'Tracker mismatch', TRACKER_NOT_WITH_TRUCK: 'Tracker not with truck', SHORTAGE: 'Shortage', WEIGHT_EXCESS: 'Weight excess', TARE_MISMATCH: 'Empty weight differs', SEAL_MISMATCH: 'Seal mismatch',
  PATROL_REPORT: 'Patrol report', SOS: 'SOS', JAMMER: 'Jammer', CRAWL: 'Crawling', NOT_RECEIVED: 'Waiting at the gate', HABIT_STOP: 'Same spot again', TRACKERS_APART: 'Two trackers apart', BATTERY_DRAIN: 'Battery draining',
  WEIGH_CHECK: 'Surprise weighment', WEIGH_SKIPPED: 'Weighment skipped', MIDWAY_SHORT: 'Short on the way', COVER_OPEN: 'Tarpaulin open', DRIVER_CHANGED: 'Driver changed', DURESS: 'Duress phrase', POLICE_CLAIMS: 'Repeated police claims',
  BREAKDOWN: 'Breakdown reported', MOISTURE_UP: 'Moisture rose',
};

export const CASE_OUTCOME = { THEFT_PROVEN: ['Theft proven', 'red'], THEFT_LIKELY: ['Theft likely', 'amber'], NO_THEFT: ['No theft', 'green'], UNCLEAR: ['Could not be settled', ''] };
export const REASON_NAME = { JAM: 'Traffic jam', POLICE: 'Police or check-post', BREAKDOWN: 'Breakdown', MEAL: 'Food or rest', OTHER: 'Another reason' };
export const CUSTODY = { REGISTERED: 'Added to the system', REMOVED: 'Removed from the system', ADDED_BACK: 'Added back (same code, history kept)', ISSUED: 'Issued to a site', FITTED: 'Fitted on a truck', FITTED_HIDDEN: 'Fitted as the hidden tracker', TAKEN_OFF: 'Taken off at unloading', DAMAGED: 'Came back damaged', MISSING: 'Missing at unloading', SENT_BACK: 'Sent back to the loading point', BACK_IN_STOCK: 'Back in stock', CHARGING: 'Put on charge', REPAIR: 'Sent for repair', LOST: 'Reported lost' };

export const rupees = (n) => `₹${Math.round(n || 0).toLocaleString('en-IN')}`;
