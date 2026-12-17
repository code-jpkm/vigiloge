// npm run demo - try Vigilode with nothing installed: starts a throw-away in-memory database,
// loads the sample data, and opens the app on http://localhost:3000.
// EVERYTHING IS ERASED WHEN YOU STOP IT. Do not use this for real trips.
import crypto from 'node:crypto';
import { createMemDb } from './memdb.mjs';

const PASSWORD = process.env.DEMO_PASSWORD || 'vigilode-demo-2026';
const mem = createMemDb();
const port = await mem.listen(Number(process.env.DEMO_DB_PORT || 27027));
process.env.MONGODB_URI = `mongodb://127.0.0.1:${port}/vigilode_demo`;
process.env.OWNER_PASSWORD = PASSWORD;
process.env.AUTH_SECRET = process.env.AUTH_SECRET || crypto.randomBytes(32).toString('hex');
// The demo runs the finished (fast) build. The first start prepares it, which takes about half a minute.
if (process.env.DEMO_DEV === '1') process.env.NODE_ENV = 'development';
else {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { spawnSync } = await import('node:child_process');
  const root = path.join(path.dirname(new URL(import.meta.url).pathname), '..');
  const newest = (dir) => fs.readdirSync(path.join(root, dir), { withFileTypes: true }).reduce((m, e) => Math.max(m, e.isDirectory() ? newest(path.join(dir, e.name)) : fs.statSync(path.join(root, dir, e.name)).mtimeMs), 0);
  const stamp = path.join(root, '.next', 'BUILD_ID');
  const built = fs.existsSync(stamp) ? fs.statSync(stamp).mtimeMs : 0;
  if (built < Math.max(newest('app'), newest('components'), newest('lib'))) {
    console.log('Preparing the screens (first start only, about half a minute)...');
    const r = spawnSync(process.execPath, [path.join(root, 'node_modules', 'next', 'dist', 'bin', 'next'), 'build'], { cwd: root, stdio: 'inherit' });
    if (r.status !== 0) process.exit(r.status || 1);
  }
  process.env.NODE_ENV = 'production';
}

await import('../server.js');
const { loadSampleData } = await import('./sample-data.mjs');
await loadSampleData({ demoPassword: PASSWORD });
const { loadDemoHistory } = await import('./demo-data.mjs');
await loadDemoHistory();
const { getSettings, updateSettings } = await import('../server/settings.js');
await updateSettings({ sampleTrucks: true }, true);
await (await import('../server/sample.js')).syncSampleTrucks(await getSettings());

console.log(`
==============================================================
  VIGILODE DEMO  -  data lives in memory and is erased on exit
  Open  http://localhost:${process.env.PORT || 3000}
  Sign in with password  ${PASSWORD}  as:
    owner         everything            manager1      reports, blacklists
    supervisor1   one site's numbers    control1      control room
    loader1       loading point         receiver1     unloading point
    patrol1       patrol tasks          transporter1  own trucks only
    auditor1      read-only
  Four sample trucks are moving on the map. One has been standing at
  the lay-by past Andal: its alert comes up within about two minutes.
  The company, people and phone numbers are made up; nothing is sent.
==============================================================
`);
