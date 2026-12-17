// Weighbridge agent: runs on the computer wired to the weighbridge indicator (serial port / USB-serial) and sends
// each steady reading to Vigilode, so the gate screens can use it with one tap instead of typing.
//
//   npm install serialport            (on that computer only)
//   VIGILODE_URL=https://your-server INGEST_KEY=... BRIDGE="Raniganj WB-1" PORT=COM3 BAUD=2400 node tools/weighbridge-agent.mjs
//
// Most indicators print lines like "ST,GS,+0040200kg" or "   40200 KG". The weight is the first number on the line;
// a line marked US (unsteady) is sent as not steady. A reading is sent when it changes, or every 5 seconds.
const URL_ = process.env.VIGILODE_URL;
const KEY = process.env.INGEST_KEY;
const BRIDGE = process.env.BRIDGE || 'Weighbridge';
if (!URL_ || !KEY) { console.error('Set VIGILODE_URL and INGEST_KEY.'); process.exit(1); }

let SerialPort, ReadlineParser;
try {
  ({ SerialPort } = await import('serialport'));
  ({ ReadlineParser } = await import('@serialport/parser-readline'));
} catch {
  console.error('Install the serial port library on this computer first: npm install serialport');
  process.exit(1);
}

const port = new SerialPort({ path: process.env.PORT || 'COM1', baudRate: Number(process.env.BAUD || 2400), dataBits: 8, parity: 'none', stopBits: 1 });
const lines = port.pipe(new ReadlineParser({ delimiter: /\r\n|\r|\n/ }));
let last = { kg: null, at: 0 };

export function readLine(line) {
  const m = String(line).match(/([+-]?\s*\d{2,6}(?:\.\d+)?)\s*(kg|t)?/i);
  if (!m) return null;
  let kg = Number(m[1].replace(/\s/g, ''));
  if (/^t$/i.test(m[2] || '') || (String(m[1]).includes('.') && kg < 200)) kg = Math.round(kg * 1000);
  return { kg: Math.round(kg), stable: !/\bUS\b|unstable|motion/i.test(line) };
}

lines.on('data', async (line) => {
  const r = readLine(line);
  if (!r || r.kg < 0) return;
  if (r.kg === last.kg && Date.now() - last.at < 5000) return;
  last = { kg: r.kg, at: Date.now() };
  try {
    const res = await fetch(`${URL_.replace(/\/+$/, '')}/api/ingest/weight?key=${encodeURIComponent(KEY)}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ bridge: BRIDGE, ...r }) });
    if (!res.ok) console.error('Vigilode answered', res.status);
  } catch (e) { console.error('Could not reach Vigilode:', e.message); }
});
port.on('error', (e) => console.error('Serial port:', e.message));
console.log(`Sending ${BRIDGE} readings to ${URL_}`);
