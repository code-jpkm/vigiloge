// The four sample trucks that drive on the map while the app is being shown. "npm run seed" switches them
// on (Rules → General → "Keep four sample trucks moving"); switching that off takes them off the map.
// They are made-up trucks: nothing about them ever rings or messages a phone.
// The watchdog calls this every half minute, so a change in Rules takes effect without a restart.
import { Trip } from './models.js';

let traffic = null;
let busy = false;

export async function syncSampleTrucks(S) {
  if (busy || !S) return;
  busy = true;
  try {
    // If the sample trips were taken away under a running server (npm run seed -- --remove, then seed
    // again), start the trucks afresh instead of feeding trips that are gone.
    if (S.sampleTrucks && traffic && !(await Trip.exists({ sample: true, sampleLive: true, status: { $in: ['RUNNING', 'ARRIVED'] } }))) {
      await traffic.stop();
      traffic = null;
    }
    if (S.sampleTrucks && !traffic) {
      const { startDemoTraffic } = await import('../scripts/demo-data.mjs');
      traffic = await startDemoTraffic();
    } else if (!S.sampleTrucks && traffic) {
      await traffic.stop();
      traffic = null;
    }
  } catch (e) {
    console.error('[sample trucks]', e.message);
  } finally {
    busy = false;
  }
}
