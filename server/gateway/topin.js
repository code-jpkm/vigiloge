// Topin / Zhongxun protocol: the 365GPS family of trackers (the G50M-L magnetic tracker, the A50 and their
// relatives from Shenzhen Zhong Xun Chuangzhi, topin.hk). Its frames start with 78 78 like GT06, but they carry
// no serial number and no checksum, and the length byte cannot be trusted (in Wi-Fi packets it is the number of
// hotspots). So frames are cut by their type and their 0D 0A end, checking that the next frame starts right
// after that end.
//
//   78 78 | len | type | content | 0D 0A
//
// Source: "Zhongxun Locator Communication Protocol" V1.3 (the vendor's "A50 network protocol" sheet).
// The tracker hangs up and reconnects unless the server answers login (01), GPS (10, 11), status (13) and
// Wi-Fi/cell positions (17, 69, and 18, 19, 1A, 1B on 4G models).
import { crcItu } from './crc.js';

const WIFI_2G = new Set([0x17, 0x69]); // cells: lac 2 + cell id 2 + signal 1
const WIFI_4G = new Set([0x18, 0x19, 0x1a, 0x1b]); // cells: lac 4 + cell id 4 + signal 1

// Content sizes (bytes between the type and 0D 0A) each type is known to come with, longest first.
const SIZES = {
  0x01: [10, 9, 8], // login: IMEI (8, BCD) + software version
  0x08: [0], // heartbeat
  0x10: [21, 18], // GPS: 18, or 21 with height and alarm (V1.2)
  0x11: [21, 18], // GPS saved while offline
  0x13: [13, 10, 9, 8, 5, 4], // status: battery, version, time zone, interval [, signal, ..., charging]
  0x14: [0], // going to sleep
  0x15: [0], // factory reset done
  0x30: [0], // asks for the time
  0x41: [1], 0x42: [1], 0x43: [1], // call requests (watch models)
  0x54: [7], // steps (watch models)
  0x56: [1], // worn / taken off (watch models)
  0x57: [0], // asks for its settings
  0x58: [0], // asks for its phone list
  0x64: [3, 1], // recording progress
  0x67: [1], // password reset
  0x72: [1], // attendance (watch models)
  0x80: [1], // why it could not give a position
  0x81: [0], 0x82: [0], 0x83: [0], // charged full, charger in, charger out
  0x86: [1], // over speed
  0x94: [0], // vibration alarm
  0x98: [2], // upload interval changed by SMS
  0x99: [0], // SOS
  0xb3: [20], // SIM card number (ICCID)
};

const endsAt = (b, T) => T >= 6 && b.length >= T && b[T - 2] === 0x0d && b[T - 1] === 0x0a;
// Right after a frame comes the end of what we have, or the start of the next frame.
const nextOk = (b, T) => {
  if (b.length === T) return true;
  if (b.length === T + 1) return b[T] === 0x78 || b[T] === 0x68;
  return (b[T] === 0x78 && b[T + 1] === 0x78) || (b[T] === 0x68 && b[T + 1] === 0x68);
};

function wifiLengths(b) {
  // 78 78 | hotspots | type | time (6) | hotspots x (mac 6 + signal 1) | cells | mcc (2) | mnc (1, or 2) | cells | [alarm] | 0D 0A
  const o = 4 + 6 + 7 * b[2];
  if (b.length < o + 4) return { wait: true };
  const mncLen = b[o + 1] & 0x80 ? 2 : 1;
  const cell = WIFI_4G.has(b[3]) ? 9 : 5;
  const after = o + 1 + 2 + mncLen + b[o] * cell;
  return { lengths: [after + 3, after + 2], min: o };
}

/** How long the frame at the start of b is: a length, 0 to wait for more bytes, or -1 if it cannot be cut. */
function frameLength(b) {
  if (b.length < 6) return 0;
  const type = b[3];
  let lengths = [];
  let min = 0;
  if (WIFI_2G.has(type) || WIFI_4G.has(type)) {
    const w = wifiLengths(b);
    if (w.wait) return 4 + 6 + 7 * b[2] + 4 > 1200 ? -1 : 0;
    ({ lengths, min } = w);
  } else if (SIZES[type]) {
    lengths = SIZES[type].map((n) => n + 6);
    min = Math.min(...SIZES[type]);
  }
  for (const T of lengths) if (endsAt(b, T) && nextOk(b, T)) return T;
  // Not one of the known sizes: the first 0D 0A after the shortest content that is followed by a new frame.
  const longest = lengths.length ? Math.max(...lengths) : 0;
  for (let p = 4 + min; p + 1 < b.length; p++) {
    if (b[p] === 0x0d && b[p + 1] === 0x0a && nextOk(b, p + 2)) {
      if (b.length < longest && p + 2 < longest) return 0; // may be the longer frame, still arriving
      return p + 2;
    }
  }
  return b.length > 2048 ? -1 : 0;
}

/** Splits a byte stream into whole frames. Returns { frames, rest }. */
export function splitFrames(buf) {
  const frames = [];
  let b = buf;
  while (b.length >= 5) {
    if (b[0] === 0x68 && b[1] === 0x68) {
      // A block of a voice recording (68 68 | count | index | length (2) | data): not used, skipped.
      if (b.length < 6) break;
      const total = 6 + b.readUInt16BE(4);
      if (b.length < total) break;
      b = b.subarray(total);
      continue;
    }
    if (!(b[0] === 0x78 && b[1] === 0x78)) {
      let i = 1;
      while (i < b.length - 1 && !((b[i] === 0x78 && b[i + 1] === 0x78) || (b[i] === 0x68 && b[i + 1] === 0x68))) i++;
      b = b.subarray(i);
      continue;
    }
    const T = frameLength(b);
    if (T === 0) break;
    if (T < 0) {
      b = b.subarray(2);
      continue;
    }
    frames.push(b.subarray(0, T));
    b = b.subarray(T);
  }
  return { frames, rest: b };
}

/**
 * Tells a Topin tracker from a GT06 one by its first bytes (both start with 78 78).
 * Returns 'topin', 'gt06', or null to wait for more bytes.
 */
export function sniff(buf) {
  if (buf.length < 6) return null;
  const len = buf[2];
  const type = buf[3];
  const gt = len + 5;
  // A GT06 frame ends with a checksum that matches (a GT06 login is never shorter than 18 bytes).
  if (gt >= 10 && !(type === 0x01 && len < 0x0d) && buf.length >= gt && buf[gt - 2] === 0x0d && buf[gt - 1] === 0x0a && crcItu(buf, 2, gt - 4) === buf.readUInt16BE(gt - 4)) return 'gt06';
  if (type === 0x01) {
    // Topin login: 78 78 0A 01 + IMEI in 8 BCD bytes + version + 0D 0A, 15 bytes and no checksum.
    if (buf.length < 14) return null;
    const bcd = [...buf.subarray(4, 12)].every((x) => (x >> 4) <= 9 && (x & 15) <= 9);
    for (const end of [13, 12, 14]) if (bcd && buf.length >= end + 2 && buf[end] === 0x0d && buf[end + 1] === 0x0a && nextOk(buf, end + 2)) return 'topin';
    if (len < 0x0d && bcd && buf.length < 17) return null;
    return buf.length >= Math.max(gt, 18) ? 'gt06' : null;
  }
  // Not a login (rare): a frame that cuts cleanly as Topin and has no GT06 checksum.
  const T = frameLength(buf);
  if (T > 0) return 'topin';
  return buf.length >= Math.max(gt, 30) ? 'gt06' : null;
}

const out = (len, type, content = []) => Buffer.concat([Buffer.from([0x78, 0x78, len, type]), Buffer.from(content), Buffer.from([0x0d, 0x0a])]);

function timeReply(now = new Date()) {
  const y = now.getUTCFullYear();
  return out(0x07, 0x30, [y >> 8, y & 0xff, now.getUTCMonth() + 1, now.getUTCDate(), now.getUTCHours(), now.getUTCMinutes(), now.getUTCSeconds()]);
}

// Alarm bits sent with positions (V1.2).
const ALARM_BITS = [[0x01, 'vibration'], [0x02, 'overspeed'], [0x04, 'wifiIn'], [0x08, 'wifiOut'], [0x10, 'lowBattery']];
const alarmsOf = (x) => ALARM_BITS.filter(([bit]) => x & bit).map(([, name]) => name);
// The ones Vigilode acts on (the rest is kept in the packet log).
const actOn = (names) => (names.includes('lowBattery') ? 'lowBattery' : undefined);

function parseGps(c) {
  if (c.length < 18) return null;
  const y = 2000 + c[0], mo = c[1], d = c[2], h = c[3], mi = c[4], s = c[5];
  const dateOk = y >= 2010 && y <= 2045 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31 && h <= 23 && mi <= 59 && s <= 59;
  let lat = c.readUInt32BE(7) / 1800000;
  let lon = c.readUInt32BE(11) / 1800000;
  if (lat > 90 || lon > 180) return null;
  const flags = c.readUInt16BE(16);
  if (!(flags & 0x0400)) lat = -lat;
  if (flags & 0x0800) lon = -lon;
  const p = {
    time: dateOk ? Date.UTC(y, mo - 1, d, h, mi, s) : undefined,
    lat: +lat.toFixed(6), lon: +lon.toFixed(6), speed: c[15], course: flags & 0x03ff, valid: !!(flags & 0x1000) && dateOk, sats: c[6] & 0x0f,
  };
  if (c.length >= 21) {
    p.altitude = c.readInt16BE(18);
    p.alarms = alarmsOf(c[20]);
    p.alarm = actOn(p.alarms);
  }
  return p;
}

const bcd2 = (x) => (x >> 4) * 10 + (x & 15);
function bcdTime(c) {
  const [y, mo, d, h, mi, s] = [...c.subarray(0, 6)].map(bcd2);
  return mo >= 1 && mo <= 12 && d >= 1 && d <= 31 ? Date.UTC(2000 + y, mo - 1, d, h, mi, s) : undefined;
}

function parseWifi(f) {
  const type = f[3];
  const c = f.subarray(4, f.length - 2);
  const wifi = [];
  const cells = [];
  let o = 6;
  for (let i = 0; i < f[2] && o + 7 <= c.length; i++, o += 7) {
    wifi.push({ mac: [...c.subarray(o, o + 6)].map((x) => x.toString(16).padStart(2, '0')).join(':'), signal: -c[o + 6] });
  }
  let alarmByte;
  if (o + 4 <= c.length) {
    const count = c[o];
    let mcc = c.readUInt16BE(o + 1);
    let p = o + 3;
    let mnc;
    if (mcc & 0x8000) {
      mcc &= 0x7fff;
      mnc = p + 2 <= c.length ? c.readUInt16BE(p) : 0;
      p += 2;
    } else {
      mnc = c[p];
      p += 1;
    }
    const four = WIFI_4G.has(type);
    for (let i = 0; i < count; i++) {
      if (four) {
        if (p + 9 > c.length) break;
        cells.push({ mcc, mnc, lac: c.readUInt32BE(p), cell: c.readUInt32BE(p + 4), signal: -c[p + 8] });
        p += 9;
      } else {
        if (p + 5 > c.length) break;
        cells.push({ mcc, mnc, lac: c.readUInt16BE(p), cell: c.readUInt16BE(p + 2), signal: -c[p + 4] });
        p += 5;
      }
    }
    if (p < c.length) alarmByte = c[p];
  }
  const alarms = alarmByte != null ? alarmsOf(alarmByte) : [];
  return { time: bcdTime(c), wifi, cells, alarms, alarm: actOn(alarms) };
}

const REASONS = { 1: 'its clock is wrong', 2: 'too few cell towers', 3: 'too few Wi-Fi hotspots', 4: 'cell position asked more than 3 times', 5: 'same cells and Wi-Fi as before', 6: 'cell positions are switched off and there is no Wi-Fi', 7: 'it moved less than 50 m' };

/**
 * Decodes one frame. Returns { kind, type, reply, ... }; kind is login, position, status, lbs, heartbeat, time or other.
 * reply is null, one Buffer, or a list of Buffers to send in that order.
 *
 * Answers copy the tracker's own length byte, as the 365gps.net server and Traccar do. The protocol sheet
 * shows a fixed 01 (login) or 00 (positions), but a G50M-L (firmware ZX905EU_V2.4.12) does not accept
 * "78 78 01 01 0D 0A": it sends its login again every 10 seconds and never anything else. A login is
 * answered "78 78 <its length> 01 01 0D 0A" and is followed at once by the time (0x30), as Traccar does.
 */
export function decodeFrame(f) {
  const type = f[3];
  const len = f[2];
  const c = f.subarray(4, f.length - 2);
  const base = { protocol: 'topin', type, reply: null };
  switch (type) {
    case 0x01: {
      if (c.length < 8) return { ...base, kind: 'other', note: 'short login' };
      const imei = c.subarray(0, 8).toString('hex').replace(/^0/, '');
      return { ...base, kind: 'login', imei, version: c[8], reply: [out(len, 0x01, [0x01]), timeReply()] };
    }
    case 0x08:
      return { ...base, kind: 'heartbeat' };
    case 0x10:
    case 0x11: {
      const reply = out(len, type, c.subarray(0, 6));
      const p = parseGps(c);
      if (!p) return { ...base, kind: 'other', reply, note: 'unreadable GPS' };
      return { ...base, kind: 'position', reply, offline: type === 0x11, ...p };
    }
    case 0x13: {
      const s = { ...base, kind: 'status', reply: Buffer.from(f) };
      if (c.length >= 1 && c[0] <= 100) s.battery = c[0];
      if (c.length >= 2) s.version = c[1];
      if (c.length >= 4) s.interval = c[3];
      if (c.length >= 5 && c[4] <= 100) s.signal = c[4];
      if (c.length >= 9 && c[8] <= 1) s.charging = c[8] === 1;
      return s;
    }
    case 0x17:
    case 0x69:
    case 0x18:
    case 0x19:
    case 0x1a:
    case 0x1b:
      return { ...base, kind: 'lbs', reply: out(len, type, c.subarray(0, 6)), offline: type === 0x17 || type === 0x19 || type === 0x1b, ...parseWifi(f) };
    case 0x30:
      return { ...base, kind: 'time', reply: timeReply() };
    case 0x98:
      return { ...base, kind: 'status', reply: Buffer.from(f), interval: c.length >= 2 ? c.readUInt16BE(0) : undefined, note: 'upload interval changed by SMS' };
    case 0xb3:
      return { ...base, kind: 'info', iccid: c.toString('latin1').replace(/[^0-9A-Za-z]/g, ''), note: 'SIM card number' };
    case 0x81:
      return f[2] === 0x02 ? { ...base, kind: 'status', alarm: 'lowBattery', note: 'low battery' } : { ...base, kind: 'status', charging: false, note: 'charged full' };
    case 0x82:
      return { ...base, kind: 'status', charging: true, note: 'charger connected' };
    case 0x83:
      return { ...base, kind: 'status', charging: false, note: 'charger removed' };
    case 0x14:
      return { ...base, kind: 'status', note: 'going to sleep' };
    case 0x99:
      return { ...base, kind: 'status', alarm: 'sos', note: 'SOS' };
    case 0x94:
      return { ...base, kind: 'status', alarms: ['vibration'], note: 'vibration alarm' };
    case 0x86:
      return { ...base, kind: 'status', alarms: ['overspeed'], note: `over speed (${c[0] ?? '?'} km/h)` };
    case 0x80:
      return { ...base, kind: 'other', note: `no position: ${REASONS[c[0]] || `reason ${c[0]}`}` };
    case 0x57:
      return { ...base, kind: 'other', note: 'asked for its settings (it keeps the ones set by SMS)' };
    default:
      return { ...base, kind: 'other' };
  }
}

// ---- Commands from the server -------------------------------------------------------------------------
/** Asks the tracker for a fresh position now (it answers within a minute). */
export const buildLocateNow = () => out(0x01, 0x80);
/** Sets how often it sends a position while moving, in seconds (10 to 7200). */
export const buildUploadInterval = (sec) => {
  const s = Math.max(10, Math.min(7200, Math.round(sec)));
  return out(0x03, 0x97, [s >> 8, s & 0xff]);
};
/** Restarts the tracker. */
export const buildRestart = () => out(0x02, 0x48, [0x01]);

// ---- Builders the test tools use to imitate a tracker ----------------------------------------------------
export function buildLogin(imei, version = 1) {
  // A real G50M-L puts 0D in the length byte (the protocol sheet's example has 0A).
  return out(0x0d, 0x01, [...Buffer.from(String(imei).padStart(16, '0'), 'hex'), version]);
}

export function buildGps({ time = Date.now(), lat, lon, speed = 0, course = 0, valid = true, sats = 9, altitude, alarm } = {}, { offline = false } = {}) {
  const d = new Date(time);
  const c = Buffer.alloc(altitude != null || alarm != null ? 21 : 18);
  c[0] = d.getUTCFullYear() - 2000; c[1] = d.getUTCMonth() + 1; c[2] = d.getUTCDate();
  c[3] = d.getUTCHours(); c[4] = d.getUTCMinutes(); c[5] = d.getUTCSeconds();
  c[6] = 0x90 | (sats & 0x0f);
  c.writeUInt32BE(Math.round(Math.abs(lat) * 1800000), 7);
  c.writeUInt32BE(Math.round(Math.abs(lon) * 1800000), 11);
  c[15] = Math.max(0, Math.min(255, Math.round(speed)));
  let flags = Math.round(course) & 0x03ff;
  if (valid) flags |= 0x1000 | 0x2000;
  if (lat >= 0) flags |= 0x0400;
  if (lon < 0) flags |= 0x0800;
  c.writeUInt16BE(flags, 16);
  if (c.length === 21) {
    c.writeInt16BE(Math.round(altitude || 0), 18);
    c[20] = alarm || 0;
  }
  return out(c.length, offline ? 0x11 : 0x10, c);
}

export const buildHeartbeat = () => out(0x01, 0x08);
export const buildTimeRequest = () => out(0x01, 0x30);

export function buildStatus({ battery = 85, version = 0x23, zone = 8, interval = 3, signal = 80, charging } = {}) {
  const c = [battery, version, zone, interval, signal];
  if (charging != null) c.push(0x00, 0x04, 0x1f, charging ? 1 : 0);
  return out(c.length + 1, 0x13, c);
}

/** Cell-tower (and Wi-Fi) position, as sent when there is no GPS fix. cells: [{ lac, cell, signal }] */
export function buildLbs({ time = Date.now(), cells = [], wifi = [], mcc = 404, mnc = 45, fourG = false } = {}) {
  const d = new Date(time);
  const bcd = (n) => ((Math.floor(n / 10) % 10) << 4) | (n % 10);
  const parts = [Buffer.from([d.getUTCFullYear() % 100, d.getUTCMonth() + 1, d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds()].map(bcd))];
  for (const w of wifi) parts.push(Buffer.concat([Buffer.from(w.mac.replace(/:/g, ''), 'hex'), Buffer.from([Math.abs(w.signal || 60)])]));
  const head = Buffer.alloc(4);
  head[0] = cells.length; head.writeUInt16BE(mcc, 1); head[3] = mnc;
  parts.push(head);
  for (const x of cells) {
    const b = Buffer.alloc(fourG ? 9 : 5);
    if (fourG) { b.writeUInt32BE(x.lac, 0); b.writeUInt32BE(x.cell, 4); b[8] = Math.abs(x.signal || 70); } else { b.writeUInt16BE(x.lac, 0); b.writeUInt16BE(x.cell, 2); b[4] = Math.abs(x.signal || 70); }
    parts.push(b);
  }
  return out(wifi.length, fourG ? 0x18 : 0x69, Buffer.concat(parts));
}
