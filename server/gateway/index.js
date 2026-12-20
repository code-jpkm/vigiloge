// The tracker gateway: one TCP port that GPS trackers connect to. It works out which protocol a
// tracker speaks from its first bytes (GT06 family, Topin/365GPS, JT/T808, or H02), answers it the way
// that protocol expects, and passes positions on to the rules. Anything it cannot read is kept as raw
// hex so a new model can be diagnosed from the Trackers screen.
import net from 'node:net';
import { EventEmitter } from 'node:events';
import * as gt06 from './gt06.js';
import * as topin from './topin.js';
import * as jt808 from './jt808.js';
import * as h02 from './h02.js';
import { ingest, logPacket, findDevice } from '../engine/ingest.js';

const state = { port: 0, listening: false, connections: 0, total: 0, startedAt: null, lastPacketAt: null, byProtocol: {}, error: null };
let unknownBudget = { at: 0, n: 0 };

export const gatewayStatus = () => ({ ...state });

// Trackers connected right now, so a command (the engine relay) can be sent back down the same line.
// Answers from trackers are passed on as events; the engine cut-off listens for them.
const live = new Map();
export const trackerEvents = new EventEmitter();
export const trackerConnected = (...keys) => keys.some((k) => k && live.has(String(k)));
export function sendToTracker(keys, { text, word }) {
  const key = (Array.isArray(keys) ? keys : [keys]).map(String).find((k) => live.has(k));
  const c = key ? live.get(key) : null;
  if (!c) return { ok: false, error: 'The tracker is not connected right now, so nothing was sent. Try again when it is back online.' };
  if (c.protocol === 'gt06' && text) {
    c.serial = (c.serial + 1) & 0xffff;
    c.send(gt06.buildCommand(text, c.serial), `command ${text}`);
    return { ok: true, key, protocol: 'gt06', how: text };
  }
  if (c.protocol === 'jt808' && word != null && c.addr) {
    c.send(jt808.buildControl(c.addr, word), `terminal control 0x${word.toString(16)}`);
    return { ok: true, key, protocol: 'jt808', how: `terminal control 0x${word.toString(16)}` };
  }
  return { ok: false, error: `This tracker speaks ${String(c.protocol).toUpperCase()}, which cannot take an engine command from here.` };
}

function detect(buf) {
  if (buf.length < 2) return null;
  // GT06 and Topin (365GPS) both start with 78 78: the checksum and the login's shape tell them apart.
  if (buf[0] === 0x78 && buf[1] === 0x78) return topin.sniff(buf);
  if (buf[0] === 0x79 && buf[1] === 0x79) return 'gt06';
  if (buf[0] === 0x7e) return 'jt808';
  if (buf[0] === 0x2a && buf[1] === 0x48) return 'h02';
  return 'unknown';
}

function onSocket(socket) {
  const remote = `${socket.remoteAddress}:${socket.remotePort}`;
  const s = { protocol: null, key: null, buf: Buffer.alloc(0), frames: 0, known: null, unknownChunks: 0 };
  state.connections++;
  state.total++;
  socket.setTimeout(20 * 60 * 1000);
  socket.setNoDelay(true);

  const send = (buf, note) => {
    if (socket.destroyed) return;
    socket.write(buf);
    logPacket({ key: s.key, remote, protocol: s.protocol, dir: 'OUT', hex: buf.toString('hex'), note, persist: s.frames <= 6 && s.known === false });
  };
  // Raw packets are saved to the database for trackers that are not registered yet, for the first
  // packets after each connect, and for registered trackers with "capture" switched on.
  const record = (frame, note, force) => {
    logPacket({ key: s.key, remote, protocol: s.protocol, dir: 'IN', hex: frame.toString('hex'), note, persist: force || s.frames <= 6 || s.known === false || s.capture });
  };
  const learn = async (key) => {
    if (s.key && live.get(s.key)?.send === send) live.delete(s.key);
    s.key = key;
    live.set(String(key), { protocol: s.protocol, send, addr: s.addr || null, serial: 100 });
    const dev = await findDevice(key);
    s.known = !!dev;
    s.capture = !!dev?.capture;
  };

  let chain = Promise.resolve();
  socket.on('data', (chunk) => {
    state.lastPacketAt = new Date();
    chain = chain.then(() => onData(chunk)).catch((e) => console.error('[gateway]', remote, e.message));
  });

  async function onData(chunk) {
    s.buf = Buffer.concat([s.buf, chunk]);
    if (s.buf.length > 65536) s.buf = s.buf.subarray(s.buf.length - 4096);
    if (!s.protocol || s.protocol === 'unknown') {
      s.protocol = detect(s.buf);
      if (s.protocol) state.byProtocol[s.protocol] = (state.byProtocol[s.protocol] || 0) + 1;
    }
    if (!s.protocol) return;

    if (s.protocol === 'unknown') {
      // Not a protocol we read. Keep a sample (limited, so port scanners cannot flood the log) and hang up.
      const now = Date.now();
      if (now - unknownBudget.at > 3600000) unknownBudget = { at: now, n: 0 };
      const text = s.buf.subarray(0, 24).toString('latin1');
      const looksHuman = /^(GET|POST|HEAD|OPTIONS|CONNECT|SSH-|\x16\x03)/.test(text);
      if (!looksHuman && unknownBudget.n++ < 60) {
        logPacket({ key: '', remote, protocol: 'unknown', dir: 'IN', hex: s.buf.subarray(0, 512).toString('hex'), note: 'Unrecognised data - not GT06, Topin, JT808 or H02', persist: true });
      }
      s.buf = Buffer.alloc(0);
      if (++s.unknownChunks >= 3 || looksHuman) socket.destroy();
      return;
    }

    if (s.protocol === 'gt06') {
      const { frames, rest } = gt06.splitFrames(s.buf);
      s.buf = rest;
      for (const f of frames) {
        s.frames++;
        const m = gt06.decodeFrame(f);
        if (m.kind === 'login') await learn(m.imei);
        record(f, `${m.kind}${m.crcOk ? '' : ' (checksum mismatch)'} type 0x${m.type.toString(16)}`, !m.crcOk || m.kind === 'login' || m.kind === 'reply');
        if (m.kind === 'reply' && s.key) trackerEvents.emit('reply', { key: s.key, protocol: 'gt06', ok: /success|succeed|ok\b|done|cut|restor/i.test(m.text) && !/fail|error|invalid/i.test(m.text), text: m.text });
        if (m.reply) send(m.reply, 'reply');
        if (!s.key) continue; // nothing is trusted before the tracker has said who it is
        if (m.kind === 'login') await ingest({ key: s.key, protocol: 'gt06', remote, kind: 'login' });
        else if (m.kind === 'position') await ingest({ key: s.key, protocol: 'gt06', remote, ...m, kind: 'position' });
        else if (m.kind === 'status') await ingest({ key: s.key, protocol: 'gt06', remote, kind: 'status', battery: m.battery, charging: m.charging, alarm: m.alarm });
      }
    } else if (s.protocol === 'topin') {
      // 365GPS trackers (G50M-L, A50 ...): no checksum, and each packet type has its own answer.
      const { frames, rest } = topin.splitFrames(s.buf);
      s.buf = rest;
      for (const f of frames) {
        s.frames++;
        const m = topin.decodeFrame(f);
        if (m.kind === 'login') await learn(m.imei);
        const extra = [m.note, m.offline ? 'saved while offline' : '', m.kind === 'position' && !m.valid ? 'no GPS fix' : '', m.alarms?.length ? `alarm: ${m.alarms.join(', ')}` : '', m.battery != null ? `battery ${m.battery}%` : '', m.kind === 'lbs' ? `${m.cells.length} cell towers, ${m.wifi.length} Wi-Fi` : ''].filter(Boolean).join(' · ');
        record(f, `${m.kind} type 0x${m.type.toString(16)}${extra ? ` - ${extra}` : ''}`, m.kind === 'login' || m.kind === 'other' || m.kind === 'info');
        for (const r of [].concat(m.reply || [])) send(r, r[3] === 0x30 && m.type !== 0x30 ? 'time' : 'reply');
        if (!s.key) continue; // nothing is trusted before the tracker has said who it is
        const said = { key: s.key, protocol: 'topin', remote };
        if (m.kind === 'login') await ingest({ ...said, kind: 'login' });
        // 0x10 is a live point, 0x11 one saved while it had no network: only a live one may take the arrival time.
        else if (m.kind === 'position') await ingest({ ...said, kind: 'position', time: m.time, lat: m.lat, lon: m.lon, speed: m.speed, course: m.course, valid: m.valid, alarm: m.alarm, live: !m.offline, offline: !!m.offline });
        // A cell-tower or Wi-Fi report has no GPS point, but it shows the tracker is alive and awake.
        else if (m.kind === 'lbs') await ingest({ ...said, kind: 'status', battery: m.battery, charging: m.charging, alarm: m.alarm, via: 'cells', cells: m.cells, wifi: m.wifi, radio: m.type >= 0x18 && m.type <= 0x1b ? 'lte' : 'gsm', offline: !!m.offline });
        else if (m.kind !== 'other') await ingest({ ...said, kind: 'status', battery: m.battery, charging: m.charging, alarm: m.alarm });
      }
    } else if (s.protocol === 'jt808') {
      const { frames, rest } = jt808.splitFrames(s.buf);
      s.buf = rest;
      for (const f of frames) {
        s.frames++;
        const m = jt808.decodeFrame(f);
        if (m.kind === 'bad') { record(f, 'unreadable frame', true); continue; }
        if (m.addr) { s.addr = m.addr; }
        if (m.id && m.id !== s.key) await learn(m.id);
        if (s.key && live.get(s.key)?.send === send) live.get(s.key).addr = s.addr;
        record(f, `${m.kind}${m.crcOk ? '' : ' (checksum mismatch)'} msg 0x${m.type.toString(16)}`, !m.crcOk || m.kind === 'login' || m.kind === 'ack');
        if (m.kind === 'ack' && m.replyTo === 0x8105 && s.key) trackerEvents.emit('reply', { key: s.key, protocol: 'jt808', ok: m.result === 0, text: m.result === 0 ? 'Done' : `Refused (code ${m.result})` });
        for (const r of m.replies || []) send(r, 'reply');
        if (m.kind === 'position') for (const p of m.positions) await ingest({ key: s.key, protocol: 'jt808', remote, ...p, kind: 'position' });
        else await ingest({ key: s.key, protocol: 'jt808', remote, kind: m.kind === 'login' ? 'login' : 'status' });
      }
    } else if (s.protocol === 'h02') {
      const { frames, rest } = h02.splitFrames(s.buf);
      s.buf = rest;
      for (const f of frames) {
        s.frames++;
        const m = h02.decodeFrame(f);
        if (m.kind === 'bad') { record(f, 'unreadable frame', true); continue; }
        if (m.id && m.id !== s.key) await learn(m.id);
        record(f, `${m.kind} ${m.type}`);
        if (m.kind === 'position') for (const p of m.positions) await ingest({ key: s.key, protocol: 'h02', remote, ...p, kind: 'position' });
        else await ingest({ key: s.key, protocol: 'h02', remote, kind: 'status' });
      }
    }
  }

  socket.on('timeout', () => socket.destroy());
  socket.on('error', () => {});
  socket.on('close', () => { state.connections--; if (s.key && live.get(s.key)?.send === send) live.delete(s.key); });
}

export function startGateway(port, host = '0.0.0.0') {
  return new Promise((resolve) => {
    const server = net.createServer(onSocket);
    server.on('error', (e) => {
      state.error = e.code === 'EADDRINUSE' ? `Port ${port} is already in use by another program.` : e.message;
      console.error('[gateway] not listening:', state.error);
      resolve(null);
    });
    server.listen(port, host, () => {
      Object.assign(state, { port: server.address().port, listening: true, startedAt: new Date(), error: null });
      console.log(`[gateway] trackers can connect on TCP port ${state.port} (GT06, Topin/365GPS, JT/T808 and H02 are auto-detected)`);
      resolve(server);
    });
  });
}
