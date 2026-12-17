import crypto from 'node:crypto';
import QRCode from 'qrcode';
import { getQrKey } from './settings.js';

const sign = (code, key) => crypto.createHmac('sha256', key).update(`tracker|${code}`).digest('hex').slice(0, 12);

/** Text stored in a tracker's QR label, e.g. VGL1:VG-0007:9f2c4e1a0b3d */
export async function qrPayload(code) {
  return `VGL1:${code}:${sign(code, await getQrKey())}`;
}

/** Returns the tracker code when the scanned text is a genuine Vigilode label, else null. */
export async function readQr(text) {
  const m = /^VGL1:([A-Z0-9-]{3,20}):([0-9a-f]{12})$/.exec(String(text || '').trim());
  if (!m) return null;
  const want = sign(m[1], await getQrKey());
  return crypto.timingSafeEqual(Buffer.from(want), Buffer.from(m[2])) ? m[1] : null;
}

export const qrSvg = (payload) => QRCode.toString(payload, { type: 'svg', errorCorrectionLevel: 'H', margin: 1 });

/** Luhn check for a 15-digit IMEI, to catch typing mistakes. */
export function imeiOk(imei) {
  if (!/^\d{15}$/.test(imei)) return false;
  let sum = 0;
  for (let i = 0; i < 15; i++) {
    let d = +imei[i];
    if (i % 2 === 1) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
  }
  return sum % 10 === 0;
}
