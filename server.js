// Vigilode: one process that serves the screens (Next.js), the API, the tracker gateway and the watch rules.
import './server/env.js';
import http from 'node:http';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import mongoose from 'mongoose';
import { env, isProd } from './server/env.js';
import { hashPassword, passwordProblem, initAuthSecret } from './server/auth.js';
import { User } from './server/models.js';
import { getQrKey, getStoredKey, getSettings } from './server/settings.js';
import { buildApi } from './server/api/index.js';
import { startGateway } from './server/gateway/index.js';
import { startWatchdog } from './server/engine/watchdog.js';

const dir = path.dirname(fileURLToPath(import.meta.url));
const port = Number(env('PORT', '3000'));
const uri = env('MONGODB_URI', 'mongodb://127.0.0.1:27017/vigilode');

mongoose.set('strictQuery', true);
try {
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 10000 });
} catch (e) {
  console.error(`\n[vigilode] Could not reach the database.\n  ${e.message}\n  Check MONGODB_URI in your .env file (or run "npm run demo" to try the app without a database).\n`);
  process.exit(1);
}

// First start on an empty database: make the owner account.
if (!(await User.exists({}))) {
  const given = env('OWNER_PASSWORD');
  const usable = given && !passwordProblem(given);
  const password = usable ? given : `${crypto.randomBytes(6).toString('base64url')}7k`;
  await User.create({ name: 'Owner', username: 'owner', role: 'OWNER', passHash: hashPassword(password), mustChangePassword: !usable });
  console.log(`\n==============================================================\n  First start: the owner account has been created.\n    username: owner\n    password: ${usable ? '(the OWNER_PASSWORD you set)' : password}\n  ${usable ? '' : 'You will be asked to change it when you sign in.'}\n==============================================================\n`);
}
await getQrKey();
await initAuthSecret(() => getStoredKey('auth'));

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  // OpenStreetMap's map tiles are refused (403) unless the browser sends where the request came from.
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(self), geolocation=(self), microphone=(self), screen-wake-lock=(self)');
  next();
});
app.get('/healthz', (req, res) => res.json({ ok: mongoose.connection.readyState === 1 }));
app.use('/api', buildApi());

if (env('API_ONLY') !== '1') {
  const { default: next } = await import('next');
  const web = next({ dev: !isProd, dir });
  await web.prepare();
  const handle = web.getRequestHandler();
  app.use((req, res) => handle(req, res));
}

const server = http.createServer(app);
server.listen(port, () => console.log(`[vigilode] screens and API on http://localhost:${port}`));

const trackerPort = env('TRACKER_PORT', '5023');
if (trackerPort !== 'off') await startGateway(Number(trackerPort));
startWatchdog();
// Sample trucks for showing the app, when "npm run seed" switched them on (Rules → General).
await (await import('./server/sample.js')).syncSampleTrucks(await getSettings());

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    server.close();
    mongoose.connection.close().finally(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  });
}
