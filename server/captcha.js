// Picture captcha for the sign-in screen: five digits drawn as dots (no text in the image),
// with a signed token so the server keeps no state apart from "already used" markers.
import crypto from 'node:crypto';
import { hmac } from './auth.js';
import { env, isProd } from './env.js';

const FONT = {
  0: '01110,10001,10011,10101,11001,10001,01110',
  1: '00100,01100,00100,00100,00100,00100,01110',
  2: '01110,10001,00001,00010,00100,01000,11111',
  3: '11110,00001,00001,01110,00001,00001,11110',
  4: '00010,00110,01010,10010,11111,00010,00010',
  5: '11111,10000,11110,00001,00001,10001,01110',
  6: '00110,01000,10000,11110,10001,10001,01110',
  7: '11111,00001,00010,00100,01000,01000,01000',
  8: '01110,10001,10001,01110,10001,10001,01110',
  9: '01110,10001,10001,01111,00001,00010,01100',
};
const TTL_MS = 5 * 60 * 1000;
const used = new Map();
const rnd = (a, b) => a + Math.random() * (b - a);

export const captchaOff = () => !isProd && env('CAPTCHA_DISABLED') === '1';

export function newCaptcha() {
  const code = Array.from({ length: 5 }, () => crypto.randomInt(0, 10)).join('');
  const exp = Date.now() + TTL_MS;
  const nonce = crypto.randomBytes(8).toString('hex');
  const token = `${exp}.${nonce}.${hmac(`captcha|${code}|${exp}|${nonce}`)}`;
  let dots = '';
  [...code].forEach((ch, i) => {
    const ox = 14 + i * 37 + rnd(-3, 3);
    const oy = 12 + rnd(-4, 5);
    const skew = rnd(-0.25, 0.25);
    FONT[ch].split(',').forEach((row, y) => {
      [...row].forEach((bit, x) => {
        if (bit !== '1') return;
        const cx = ox + x * 5.6 + (y - 3) * skew * 5.6 + rnd(-0.6, 0.6);
        const cy = oy + y * 5.6 + rnd(-0.6, 0.6);
        dots += `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${rnd(2.2, 3).toFixed(1)}"/>`;
      });
    });
  });
  let noise = '';
  for (let i = 0; i < 5; i++) {
    noise += `<path d="M${rnd(0, 60).toFixed(0)} ${rnd(5, 55).toFixed(0)} Q${rnd(60, 140).toFixed(0)} ${rnd(-10, 70).toFixed(0)} ${rnd(140, 200).toFixed(0)} ${rnd(5, 55).toFixed(0)}" fill="none" stroke="#1d2125" stroke-opacity=".35" stroke-width="${rnd(1, 2).toFixed(1)}"/>`;
  }
  for (let i = 0; i < 28; i++) noise += `<circle cx="${rnd(0, 200).toFixed(0)}" cy="${rnd(0, 60).toFixed(0)}" r="${rnd(0.8, 2).toFixed(1)}" fill="#1d2125" fill-opacity=".3"/>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 60" width="200" height="60" role="img" aria-label="Number check"><rect width="200" height="60" rx="6" fill="#f4efe4"/>${noise}<g fill="#1d2125">${dots}</g></svg>`;
  return { svg, token };
}

export function checkCaptcha(answer, token) {
  if (captchaOff()) return true;
  const [exp, nonce, sig] = String(token || '').split('.');
  if (!exp || !nonce || !sig || Number(exp) < Date.now()) return false;
  if (used.has(nonce)) return false;
  const code = String(answer || '').replace(/\D/g, '');
  const want = hmac(`captcha|${code}|${exp}|${nonce}`);
  const ok = want.length === sig.length && crypto.timingSafeEqual(Buffer.from(want), Buffer.from(sig));
  used.set(nonce, Number(exp));
  if (used.size > 5000) for (const [k, v] of used) if (v < Date.now()) used.delete(k);
  return ok;
}
