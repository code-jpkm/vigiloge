// GT06 / "Concox" protocol family: the most common protocol on low-cost trackers.
// Frame: 78 78 | len(1) | type | content | serial(2) | crc(2) | 0D 0A
//    or: 79 79 | len(2) | type | content | serial(2) | crc(2) | 0D 0A
import { crcItu } from './crc.js';

const GPS_TYPES = new Set([
  0x10, 0x12, 0x22, 0x25, 0x37, 0x2d, 0x31, 0x16, 0x26, 0x27, 0x32, 0xa2, 0x1a, 0x1e, 0xa0, 0xa4, 0xa3, 0x39,
]);
const STATUS_AFTER_LBS = new Set([0x16, 0x26, 0x27, 0x32, 0xa4]);
const NO_ACK = new Set([0x15, 0x21, 0x80, 0x81, 0x82, 0x97, 0x17, 0x2a]);

const ALARMS = {
  0x01: 'sos', 0x02: 'powerCut', 0x03: 'vibration', 0x04: 'geofenceEnter', 0x05: 'geofenceExit',
  0x06: 'overspeed', 0x09: 'movement', 0x0c: 'tamper', 0x0e: 'lowBattery', 0x0f: 'lowBattery',
  0x11: 'powerOff', 0x13: 'tamper', 0x14: 'door', 0x18: 'removal', 0x19: 'lowBattery',
  0x23: 'fall', 0x25: 'tamper', 0x30: 'jamming', 0x32: 'tamper',
};
const STATUS_ALARMS = { 1: 'vibration', 2: 'powerCut', 3: 'lowBattery', 4: 'sos', 7: 'removal' };

/** Splits a byte stream into whole frames. Returns { frames, rest }. */
export function splitFrames(buf) {
  const frames = [];
  let b = buf;
  while (b.length >= 5) {
    let total;
    if (b[0] === 0x78 && b[1] === 0x78) total = b[2] + 5;
    else if (b[0] === 0x79 && b[1] === 0x79) total = b.readUInt16BE(2) + 6;
    else {
      let i = 1;
      while (i < b.length - 1 && !((b[i] === 0x78 && b[i + 1] === 0x78) || (b[i] === 0x79 && b[i + 1] === 0x79))) i++;
      b = i < b.length - 1 ? b.subarray(i) : b.subarray(b.length - 1);
      if (b.length < 5) break;
      continue;
    }
    if (total < 10 || total > 2048) {
      b = b.subarray(2);
      continue;
    }
    if (b.length < total) break;
    frames.push(b.subarray(0, total));
    b = b.subarray(total);
  }
  return { frames, rest: b };
}

function ack(type, serial) {
  const out = Buffer.from([0x78, 0x78, 0x05, type, (serial >> 8) & 0xff, serial & 0xff, 0, 0, 0x0d, 0x0a]);
  out.writeUInt16BE(crcItu(out, 2, 6), 6);
  return out;
}

function timeReply(serial) {
  const d = new Date();
  const out = Buffer.from([
    0x78, 0x78, 0x0b, 0x8a,
    d.getUTCFullYear() - 2000, d.getUTCMonth() + 1, d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds(),
    (serial >> 8) & 0xff, serial & 0xff, 0, 0, 0x0d, 0x0a,
  ]);
  out.writeUInt16BE(crcItu(out, 2, 12), 12);
  return out;
}

function parseGps(body) {
  if (body.length < 18) return null;
  const y = 2000 + body[0], mo = body[1], d = body[2], h = body[3], mi = body[4], s = body[5];
  if (y < 2010 || y > 2045 || mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 59) return null;
  let lat = body.readUInt32BE(7) / 1800000;
  let lon = body.readUInt32BE(11) / 1800000;
  if (lat > 90 || lon > 180) return null;
  const flags = body.readUInt16BE(16);
  if (!(flags & 0x0400)) lat = -lat;
  if (flags & 0x0800) lon = -lon;
  return {
    time: Date.UTC(y, mo - 1, d, h, mi, s),
    lat: +lat.toFixed(6),
    lon: +lon.toFixed(6),
    speed: body[15],
    course: flags & 0x03ff,
    valid: !!(flags & 0x1000),
    sats: body[6] & 0x0f,
  };
}

function batteryPct(v) {
  if (v <= 6) return Math.round((v * 100) / 6);
  if (v <= 100) return v;
  return undefined;
}

function parseStatus(body, o) {
  if (o < 0 || body.length < o + 4) return {};
  const info = body[o];
  const out = { charging: !!(info & 0x04), acc: !!(info & 0x02), battery: batteryPct(body[o + 1]), rssi: body[o + 2] };
  const code = body[o + 3];
  out.alarmCode = code;
  out.alarm = ALARMS[code] || STATUS_ALARMS[(info >> 3) & 0x07] || undefined;
  return out;
}

/** Decodes one frame. Returns { kind, type, crcOk, reply, ... }. */
export function decodeFrame(frame) {
  const long = frame[0] === 0x79;
  const ls = long ? 2 : 1;
  const type = frame[2 + ls];
  const body = frame.subarray(3 + ls, frame.length - 6);
  const serial = frame.readUInt16BE(frame.length - 6);
  const crcOk = crcItu(frame, 2, frame.length - 4) === frame.readUInt16BE(frame.length - 4);
  const base = { protocol: 'gt06', type, serial, crcOk, reply: NO_ACK.has(type) ? null : ack(type, serial) };

  if (type === 0x01 && body.length >= 8) {
    const imei = body.subarray(0, 8).toString('hex').replace(/^0/, '');
    return { ...base, kind: 'login', imei };
  }
  if (type === 0x8a) return { ...base, kind: 'time', reply: timeReply(serial) };
  // The tracker's answer to a command we sent (0x15 standard, 0x21 extended): plain text such as "Success!".
  if (type === 0x15 && body.length >= 5) return { ...base, kind: 'reply', text: body.subarray(5, 5 + Math.max(0, body[0] - 4)).toString('latin1').replace(/[^\x20-\x7e]/g, '').trim() };
  if (type === 0x21 && body.length >= 5) return { ...base, kind: 'reply', text: body.subarray(5).toString('latin1').replace(/[^\x20-\x7e]/g, '').trim() };

  if (type === 0x13 || type === 0x36) {
    return { ...base, kind: 'status', ...parseStatus(body, 0) };
  }
  if (type === 0x23 && body.length >= 5) {
    const volts = body.readUInt16BE(1) / 100;
    const pct = volts >= 3 && volts <= 4.4 ? Math.max(0, Math.min(100, Math.round(((volts - 3.4) / 0.8) * 100))) : undefined;
    const info = body[0];
    return {
      ...base, kind: 'status', battery: pct, rssi: body[3], charging: !!(info & 0x04),
      alarmCode: body[4], alarm: ALARMS[body[4]] || STATUS_ALARMS[(info >> 3) & 0x07] || undefined,
    };
  }

  // "Modular" message used by newer 4G models: a list of type(2) + length(2) + data blocks.
  if (type === 0x70) {
    const out = {};
    let o = 0;
    while (o + 4 <= body.length) {
      const mt = body.readUInt16BE(o);
      const ml = body.readUInt16BE(o + 2);
      const v = body.subarray(o + 4, o + 4 + ml);
      o += 4 + ml;
      if (v.length < ml) break;
      if (mt === 0x33 && ml >= 18) {
        let lat = v.readUInt32BE(7) / 1800000;
        let lon = v.readUInt32BE(11) / 1800000;
        const flags = v.readUInt16BE(16);
        if (!(flags & 0x0400)) lat = -lat;
        if (flags & 0x0800) lon = -lon;
        if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && v.readUInt32BE(0) > 1.2e9 && (lat !== 0 || lon !== 0)) {
          Object.assign(out, {
            time: v.readUInt32BE(0) * 1000, absoluteTime: true, sats: v[4],
            lat: +lat.toFixed(6), lon: +lon.toFixed(6), speed: v[15], course: flags & 0x03ff, valid: !!(flags & 0x1000),
          });
        }
      } else if (mt === 0x18 && ml >= 2) {
        const volts = v.readUInt16BE(0) / 100;
        if (volts >= 3 && volts <= 4.4) out.battery = Math.max(0, Math.min(100, Math.round(((volts - 3.4) / 0.8) * 100)));
      } else if (mt === 0x34 && ml >= 1) {
        out.alarmCode = v[0];
        out.alarm = { 0x12: 'removal', 0x23: 'tamper', 0x1a: 'lowBattery', 0x1d: 'powerOff', 0x21: 'powerCut' }[v[0]];
      } else if (mt === 0x2a && ml >= 1 && v[0] >> 4 > 0) {
        out.alarm = out.alarm || 'tamper';
      }
    }
    if (out.lat != null) return { ...base, kind: 'position', ...out };
    if (out.battery != null || out.alarm) return { ...base, kind: 'status', ...out };
    return { ...base, kind: 'other' };
  }

  if (GPS_TYPES.has(type) && !(long && type === 0x32)) {
    const gps = parseGps(body);
    if (gps) {
      let status = {};
      if (STATUS_AFTER_LBS.has(type) && body.length > 19) {
        const lbsLen = body[18];
        if (lbsLen >= 9 && lbsLen <= 24) status = parseStatus(body, 18 + lbsLen);
      } else if (type === 0xa2 && body.length > 40) {
        status = {};
      }
      return { ...base, kind: 'position', ...gps, ...status };
    }
  }
  return { ...base, kind: 'other' };
}

/** Builders used by the test tools to imitate a tracker. */
export function buildFrame(type, content, serial) {
  const len = 1 + content.length + 2 + 2;
  const out = Buffer.alloc(len + 5);
  out[0] = 0x78; out[1] = 0x78; out[2] = len; out[3] = type;
  Buffer.from(content).copy(out, 4);
  out.writeUInt16BE(serial & 0xffff, 4 + content.length);
  out.writeUInt16BE(crcItu(out, 2, 6 + content.length), 6 + content.length);
  out[len + 3] = 0x0d; out[len + 4] = 0x0a;
  return out;
}

/** A text command to the tracker (protocol 0x80), for example RELAY,1# to cut the engine relay. */
export function buildCommand(text, serial = 1, flag = 0) {
  const ascii = Buffer.from(String(text), 'latin1');
  const c = Buffer.alloc(1 + 4 + ascii.length + 2);
  c[0] = 4 + ascii.length;
  c.writeUInt32BE(flag >>> 0, 1);
  ascii.copy(c, 5);
  c.writeUInt16BE(0x0002, 5 + ascii.length); // answer in English
  return buildFrame(0x80, c, serial);
}

/** What a tracker sends back after a command (protocol 0x15), for the test tools. */
export function buildReply(text, serial = 9, flag = 0) {
  const ascii = Buffer.from(String(text), 'latin1');
  const c = Buffer.alloc(1 + 4 + ascii.length + 2);
  c[0] = 4 + ascii.length;
  c.writeUInt32BE(flag >>> 0, 1);
  ascii.copy(c, 5);
  c.writeUInt16BE(0x0002, 5 + ascii.length);
  return buildFrame(0x15, c, serial);
}

export function buildLogin(imei, serial = 1) {
  return buildFrame(0x01, Buffer.from(String(imei).padStart(16, '0'), 'hex'), serial);
}

export function buildLocation({ time = Date.now(), lat, lon, speed = 0, course = 0, valid = true }, serial = 2) {
  const d = new Date(time);
  const c = Buffer.alloc(26);
  c[0] = d.getUTCFullYear() - 2000; c[1] = d.getUTCMonth() + 1; c[2] = d.getUTCDate();
  c[3] = d.getUTCHours(); c[4] = d.getUTCMinutes(); c[5] = d.getUTCSeconds();
  c[6] = 0xc9;
  c.writeUInt32BE(Math.round(Math.abs(lat) * 1800000), 7);
  c.writeUInt32BE(Math.round(Math.abs(lon) * 1800000), 11);
  c[15] = Math.min(255, Math.round(speed));
  let flags = Math.round(course) & 0x03ff;
  if (valid) flags |= 0x1000;
  if (lat >= 0) flags |= 0x0400;
  if (lon < 0) flags |= 0x0800;
  c.writeUInt16BE(flags, 16);
  c.writeUInt16BE(404, 18); c[20] = 0x0a; c.writeUInt16BE(0x1234, 21); c[23] = 0; c.writeUInt16BE(0x5678, 24);
  return buildFrame(0x12, c, serial);
}

export function buildHeartbeat({ batteryLevel = 5, alarmCode = 0 } = {}, serial = 3) {
  return buildFrame(0x13, Buffer.from([0x40, batteryLevel, 4, alarmCode, 2]), serial);
}

export function buildAlarm({ time = Date.now(), lat, lon, alarmCode = 0x18, batteryLevel = 5 }, serial = 4) {
  const loc = buildLocation({ time, lat, lon }, 0);
  const gps = loc.subarray(4, 22);
  const c = Buffer.concat([gps, Buffer.from([9, 0x01, 0x94, 0x0a, 0x12, 0x34, 0x00, 0x56, 0x78]), Buffer.from([0x40, batteryLevel, 4, alarmCode, 2])]);
  return buildFrame(0x16, c, serial);
}
