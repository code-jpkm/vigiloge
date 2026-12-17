// Two-step login codes (the 6-digit numbers an authenticator app shows). Standard TOTP, RFC 6238.
import crypto from 'node:crypto';

const ALPHA = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function toBase32(buf) {
  let bits = '';
  for (const b of buf) bits += b.toString(2).padStart(8, '0');
  let out = '';
  for (let i = 0; i < bits.length; i += 5) out += ALPHA[parseInt(bits.slice(i, i + 5).padEnd(5, '0'), 2)];
  return out;
}

export function fromBase32(str) {
  let bits = '';
  for (const ch of String(str).toUpperCase().replace(/[^A-Z2-7]/g, '')) bits += ALPHA.indexOf(ch).toString(2).padStart(5, '0');
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}

export const newSecret = () => toBase32(crypto.randomBytes(20));
export const stepOf = (ms = Date.now()) => Math.floor(ms / 30000);

export function codeAt(secret, step, digits = 6) {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(step));
  const mac = crypto.createHmac('sha1', fromBase32(secret)).update(msg).digest();
  const o = mac[mac.length - 1] & 15;
  const n = (((mac[o] & 0x7f) << 24) | (mac[o + 1] << 16) | (mac[o + 2] << 8) | mac[o + 3]) % 10 ** digits;
  return String(n).padStart(digits, '0');
}

/**
 * Returns the time-step the code belongs to, or null when it is wrong. A clock one step early or late is accepted.
 * Pass the last step this user signed in with as `after`, so a code cannot be used twice.
 */
export function checkCode(secret, code, { now = Date.now(), after = 0 } = {}) {
  const c = String(code || '').replace(/\D/g, '');
  if (c.length !== 6 || !secret) return null;
  const s = stepOf(now);
  for (const step of [s, s - 1, s + 1]) {
    if (step <= after) continue;
    const want = codeAt(secret, step);
    if (crypto.timingSafeEqual(Buffer.from(want), Buffer.from(c))) return step;
  }
  return null;
}

export const otpUrl = (secret, account, issuer = 'Vigilode') =>
  `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(account)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
