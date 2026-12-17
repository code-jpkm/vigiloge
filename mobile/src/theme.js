// The look of the app: the same dark glass, orange and Poppins as the Vigilode web app.
export const C = {
  bg: '#1d1e1a',
  bg2: '#24251f',
  ink: '#f3f0ea',
  ink2: 'rgba(243, 240, 234, 0.84)',
  muted: 'rgba(236, 231, 222, 0.6)',
  faint: 'rgba(236, 231, 222, 0.36)',
  primary: '#ec5a2e',
  primary2: '#f47a45',
  primaryDeep: '#db4520',
  primarySoft: 'rgba(236, 90, 46, 0.16)',
  amber: '#f5a83a',
  amberSoft: 'rgba(245, 168, 58, 0.15)',
  red: '#ff6157',
  redSoft: 'rgba(255, 97, 87, 0.15)',
  green: '#4fd585',
  greenSoft: 'rgba(79, 213, 133, 0.14)',
  blue: '#7aabff',
  blueSoft: 'rgba(122, 171, 255, 0.14)',
  violet: '#b896ff',
  card: 'rgba(58, 58, 52, 0.62)',
  card2: 'rgba(255, 255, 255, 0.06)',
  line: 'rgba(255, 255, 255, 0.09)',
  line2: 'rgba(255, 255, 255, 0.14)',
  tab: 'rgba(36, 37, 32, 0.96)',
};

/** A colour with some see-through: '#ec5a2e' at 0.16 -> 'rgba(236, 90, 46, 0.16)'. */
export function alpha(color, a) {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(String(color));
  if (!m) return `rgba(255, 255, 255, ${Math.min(0.14, a)})`;
  return `rgba(${parseInt(m[1], 16)}, ${parseInt(m[2], 16)}, ${parseInt(m[3], 16)}, ${a})`;
}

export const F = { r: 'Poppins_400Regular', m: 'Poppins_500Medium', s: 'Poppins_600SemiBold', b: 'Poppins_700Bold' };

// Alert levels and trip states, in the words and colours the web app uses.
export const SEV = {
  CRITICAL: { label: 'Critical', color: C.red, soft: C.redSoft },
  ALERT: { label: 'Alert', color: C.amber, soft: C.amberSoft },
  WATCH: { label: 'Watch', color: C.blue, soft: C.blueSoft },
  INFO: { label: 'Info', color: C.muted, soft: C.card2 },
};

export const STATUS = {
  LOADING: { label: 'Loading', color: C.blue },
  RUNNING: { label: 'On the road', color: C.green },
  ARRIVED: { label: 'At the gate', color: C.amber },
  RECEIVED: { label: 'Unloading', color: C.amber },
  COMPLETED: { label: 'Completed', color: C.muted },
  CANCELLED: { label: 'Cancelled', color: C.faint },
};

export const OUTCOME = {
  FALSE_ALARM: 'False alarm',
  EXPLAINED: 'Explained',
  SUSPICIOUS: 'Suspicious',
  THEFT: 'Theft',
};

/** What happened to the automatic call to the driver, in words. */
export const CALL = {
  QUEUED: 'calling the driver', RINGING: 'calling the driver', IN_PROGRESS: 'on the call', CALLING: 'calling the driver',
  ANSWERED: 'driver answered', COMPLETED: 'driver answered', NO_ANSWER: 'driver did not answer', BUSY: 'driver did not answer',
  FAILED: 'call failed, phone him', MANUAL: 'phone the driver yourself',
};

export const ROLE_NAME = {
  OWNER: 'Owner', ADMIN: 'Admin', MANAGER: 'Manager', CONTROL: 'Control room', AUDITOR: 'Auditor', SUPERVISOR: 'Supervisor',
  LOADER: 'Loading gate', RECEIVER: 'Unloading gate', PATROL: 'Patrol', TRANSPORTER: 'Transporter',
};
