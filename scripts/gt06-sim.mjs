// Pretends to be a GPS tracker, to test a Vigilode server before real trackers arrive.
// It connects to the tracker port, logs in with an IMEI and "drives" from one point to another.
//
//   npm run sim:gt06 -- --imei 864205051234563 --from 23.6236,87.1146 --to 23.535,87.292
//   npm run sim:topin -- --imei 861245678945618 --from 23.6236,87.1146 --to 23.535,87.292   (a 365GPS G50M-L)
//   options: --host 127.0.0.1  --port 5023  --speed 40 (km/h)  --every 10 (seconds between points)
//            --stop 15 (stand still for this many minutes halfway)  --fast (send points without waiting)
//            --protocol gt06 | topin
//
// Add a tracker with the same IMEI on the Trackers screen first, and link it to a trip.
import net from 'node:net';
import * as gt06 from '../server/gateway/gt06.js';
import * as topin from '../server/gateway/topin.js';
import { distM } from '../lib/geo.js';

const args = Object.fromEntries(process.argv.slice(2).map((a, i, all) => (a.startsWith('--') ? [a.slice(2), all[i + 1]?.startsWith('--') || all[i + 1] == null ? true : all[i + 1]] : null)).filter(Boolean));
const point = (s) => { const [lat, lon] = String(s || '').split(',').map(Number); return Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : null; };
const from = point(args.from);
const to = point(args.to);
if (!args.imei || !from || !to) {
  console.error('Needed: --imei <15 digits> --from <lat,lon> --to <lat,lon>');
  process.exit(1);
}
const host = args.host || '127.0.0.1';
const port = Number(args.port || 5023);
const speed = Number(args.speed || 40);
const every = Number(args.every || 10);
const stopMin = Number(args.stop || 0);
const fast = !!args.fast;
const isTopin = String(args.protocol || 'gt06').toLowerCase() === 'topin';
// The packets each kind of tracker sends.
const kit = isTopin
  ? {
    login: () => topin.buildLogin(args.imei),
    point: (p) => topin.buildGps(p),
    heartbeat: () => topin.buildHeartbeat(),
    hello: () => [topin.buildTimeRequest(), topin.buildStatus({ battery: 88, signal: 80 })],
  }
  : {
    login: () => gt06.buildLogin(args.imei, serial++),
    point: (p) => gt06.buildLocation(p, serial++),
    heartbeat: () => gt06.buildHeartbeat({ batteryLevel: 5 }, serial++),
    hello: () => [],
  };
const sleep = (ms) => new Promise((r) => setTimeout(r, fast ? 30 : ms));

const total = distM(from, to);
const steps = Math.max(2, Math.round(total / ((speed / 3.6) * every)));
const socket = net.connect(port, host);
let serial = 1;
socket.on('data', (d) => console.log('  server replied:', d.toString('hex')));
socket.on('error', (e) => { console.error('Connection failed:', e.message); process.exit(1); });
socket.on('connect', async () => {
  console.log(`Connected to ${host}:${port} as ${isTopin ? '365GPS (Topin)' : 'GT06'} tracker ${args.imei}. Driving ${(total / 1000).toFixed(1)} km in ${steps} points.`);
  socket.write(kit.login());
  await sleep(1000);
  for (const pkt of kit.hello()) socket.write(pkt);
  // In --fast mode the points carry past timestamps, like a tracker emptying its memory after a dead zone.
  const span = (steps * every + stopMin * 60) * 1000;
  let t = fast ? Date.now() - span : Date.now();
  const send = async (p, v) => {
    socket.write(kit.point({ time: t, lat: p.lat, lon: p.lon, speed: v, course: 90 }));
    t += every * 1000;
    await sleep(every * 1000);
  };
  for (let i = 0; i <= steps; i++) {
    const k = i / steps;
    const p = { lat: from.lat + (to.lat - from.lat) * k, lon: from.lon + (to.lon - from.lon) * k };
    await send(p, i === steps ? 0 : speed);
    if (stopMin && i === Math.floor(steps / 2)) {
      console.log(`Standing still for ${stopMin} minutes...`);
      for (let s = 0; s < (stopMin * 60) / every; s++) await send(p, 0);
      socket.write(kit.heartbeat());
    }
  }
  console.log('Arrived. Closing.');
  setTimeout(() => socket.end(), 500);
});
