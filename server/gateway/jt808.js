// JT/T 808 (also called "huabao"): the other protocol common on 4G trackers.
// Frame: 7E | header | body | checksum | 7E, with 7D 02 -> 7E and 7D 01 -> 7D escaping.

export function splitFrames(buf) {
  const frames = [];
  let b = buf;
  for (;;) {
    const s = b.indexOf(0x7e);
    if (s < 0) return { frames, rest: Buffer.alloc(0) };
    const e = b.indexOf(0x7e, s + 1);
    if (e < 0) return { frames, rest: b.subarray(s) };
    if (e - s > 1) frames.push(b.subarray(s, e + 1));
    b = e - s > 1 ? b.subarray(e + 1) : b.subarray(e);
    if (!b.length) return { frames, rest: b };
  }
}

function unescape(raw) {
  const out = [];
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] === 0x7d && i + 1 < raw.length) {
      out.push(raw[i + 1] === 0x02 ? 0x7e : 0x7d);
      i++;
    } else out.push(raw[i]);
  }
  return Buffer.from(out);
}

function escape(data) {
  const out = [];
  for (const v of data) {
    if (v === 0x7e) out.push(0x7d, 0x02);
    else if (v === 0x7d) out.push(0x7d, 0x01);
    else out.push(v);
  }
  return Buffer.from(out);
}

let counter = 0;

function build(msgId, idBytes, v2019, version, body) {
  const head = Buffer.alloc(4 + (v2019 ? 1 : 0) + idBytes.length + 2);
  head.writeUInt16BE(msgId, 0);
  head.writeUInt16BE((body.length & 0x03ff) | (v2019 ? 0x4000 : 0), 2);
  let o = 4;
  if (v2019) head[o++] = version;
  idBytes.copy(head, o);
  o += idBytes.length;
  counter = (counter + 1) & 0xffff;
  head.writeUInt16BE(counter, o);
  const data = Buffer.concat([head, body]);
  let x = 0;
  for (const v of data) x ^= v;
  return Buffer.concat([Buffer.from([0x7e]), escape(Buffer.concat([data, Buffer.from([x])])), Buffer.from([0x7e])]);
}

function bcd(v) {
  return (v >> 4) * 10 + (v & 0x0f);
}

const ALARM_BITS = [[0, 'sos'], [1, 'overspeed'], [7, 'lowBattery'], [18, 'lowBattery'], [8, 'powerOff'], [15, 'vibration'], [16, 'tamper'], [17, 'tamper']];

export function parseLocation(b) {
  if (b.length < 28) return null;
  const alarmBits = b.readUInt32BE(0);
  const status = b.readUInt32BE(4);
  let lat = b.readUInt32BE(8) / 1e6;
  let lon = b.readUInt32BE(12) / 1e6;
  if (lat > 90 || lon > 180) return null;
  if (status & 0x04) lat = -lat;
  if (status & 0x08) lon = -lon;
  const y = 2000 + bcd(b[22]), mo = bcd(b[23]), d = bcd(b[24]), h = bcd(b[25]), mi = bcd(b[26]), s = bcd(b[27]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 59) return null;
  const out = {
    // The clock is read as UTC here; the ingest step works out the tracker's real offset.
    time: Date.UTC(y, mo - 1, d, h, mi, s),
    lat: +lat.toFixed(6),
    lon: +lon.toFixed(6),
    speed: b.readUInt16BE(18) / 10,
    course: b.readUInt16BE(20),
    valid: !!(status & 0x02),
    acc: !!(status & 0x01),
  };
  for (const [bit, name] of ALARM_BITS) {
    if (alarmBits & (1 << bit) || (bit > 30 && false)) {
      out.alarm = name;
      break;
    }
  }
  out.alarmCode = alarmBits;
  let o = 28;
  while (o + 2 <= b.length) {
    const id = b[o];
    const len = b[o + 1];
    const v = b.subarray(o + 2, o + 2 + len);
    o += 2 + len;
    if (v.length < len) break;
    if (id === 0x31 && len >= 1) out.sats = v[0];
    else if (id === 0x30 && len >= 1) out.rssi = v[0];
    else if (id === 0xe4 && len >= 2 && v[1] <= 100) { out.charging = v[0] === 0; out.battery = v[1]; }
    else if ((id === 0xe1 || id === 0xe9) && len === 1 && v[0] <= 100) out.battery = v[0];
    else if (id === 0xe3 && len >= 4 && v[1] <= 100) out.battery = v[1];
    else if (id === 0x56 && len >= 2 && v[1] <= 100) out.battery = v[1];
  }
  return out;
}

/** Decodes one frame. Returns { kind, id, replies: [Buffer], positions? }. */
export function decodeFrame(frame) {
  const d = unescape(frame.subarray(1, frame.length - 1));
  if (d.length < 13) return { protocol: 'jt808', kind: 'bad' };
  let x = 0;
  for (let i = 0; i < d.length - 1; i++) x ^= d[i];
  const crcOk = x === d[d.length - 1];
  const msgId = d.readUInt16BE(0);
  const attrs = d.readUInt16BE(2);
  const bodyLen = attrs & 0x03ff;
  const v2019 = !!(attrs & 0x4000);
  let o = 4;
  let version = 0;
  if (v2019) version = d[o++];
  const idLen = v2019 ? 10 : 6;
  const idBytes = d.subarray(o, o + idLen);
  o += idLen;
  const serial = d.readUInt16BE(o);
  o += 2;
  if (attrs & 0x2000) o += 4;
  const body = d.subarray(o, Math.min(o + bodyLen, d.length - 1));
  const id = idBytes.toString('hex').replace(/^0+(?=\d)/, '');
  const base = { protocol: 'jt808', type: msgId, id, crcOk, serial, addr: { idHex: idBytes.toString('hex'), v2019, version } };

  const general = () => {
    const r = Buffer.alloc(5);
    r.writeUInt16BE(serial, 0);
    r.writeUInt16BE(msgId, 2);
    r[4] = 0;
    return build(0x8001, idBytes, v2019, version, r);
  };

  if (msgId === 0x0100) {
    const auth = Buffer.from('VIGILODE');
    const r = Buffer.alloc(3 + auth.length);
    r.writeUInt16BE(serial, 0);
    r[2] = 0;
    auth.copy(r, 3);
    return { ...base, kind: 'login', replies: [build(0x8100, idBytes, v2019, version, r)] };
  }
  if (msgId === 0x0102) return { ...base, kind: 'login', replies: [general()] };
  // The tracker's general answer: which of our messages it answers, and 0 for done.
  if (msgId === 0x0001 && body.length >= 5) return { ...base, kind: 'ack', replyTo: body.readUInt16BE(2), result: body[4], replies: [] };
  if (msgId === 0x0002) return { ...base, kind: 'heartbeat', replies: [general()] };
  if (msgId === 0x0200) {
    const p = parseLocation(body);
    return { ...base, kind: p ? 'position' : 'other', positions: p ? [p] : [], replies: [general()] };
  }
  if (msgId === 0x0704 && body.length >= 3) {
    const positions = [];
    const count = body.readUInt16BE(0);
    let q = 3;
    for (let i = 0; i < count && q + 2 <= body.length; i++) {
      const len = body.readUInt16BE(q);
      q += 2;
      const p = parseLocation(body.subarray(q, q + len));
      if (p) positions.push(p);
      q += len;
    }
    return { ...base, kind: positions.length ? 'position' : 'other', positions, replies: [general()] };
  }
  return { ...base, kind: 'other', replies: [general()] };
}

/** Terminal control (0x8105). Command word 0x64 cuts the fuel and power relay, 0x65 restores it, on the
 *  many JT808 trackers that follow the common extension of the standard. */
export function buildControl(addr, word) {
  return build(0x8105, Buffer.from(addr.idHex, 'hex'), addr.v2019, addr.version, Buffer.from([word & 0xff]));
}

/** Test helper: builds a location report as a tracker would send it. */
export function buildLocationFrame(idDigits, { time = Date.now(), lat, lon, speed = 0, course = 0, valid = true, tzOffsetMin = 0 }) {
  const idBytes = Buffer.from(String(idDigits).padStart(12, '0'), 'hex');
  const b = Buffer.alloc(28);
  let status = valid ? 0x02 : 0;
  if (lat < 0) status |= 0x04;
  if (lon < 0) status |= 0x08;
  b.writeUInt32BE(status, 4);
  b.writeUInt32BE(Math.round(Math.abs(lat) * 1e6), 8);
  b.writeUInt32BE(Math.round(Math.abs(lon) * 1e6), 12);
  b.writeUInt16BE(Math.round(speed * 10), 18);
  b.writeUInt16BE(Math.round(course), 20);
  const d = new Date(time + tzOffsetMin * 60000);
  const toBcd = (n) => ((Math.floor(n / 10) % 10) << 4) | (n % 10);
  [d.getUTCFullYear() - 2000, d.getUTCMonth() + 1, d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds()].forEach((v, i) => {
    b[22 + i] = toBcd(v);
  });
  return build(0x0200, idBytes, false, 0, b);
}
