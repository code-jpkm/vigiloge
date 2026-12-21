// Google map pictures for every map in Vigilode, through Google's official Map Tiles API.
// A "session" names the style (road map, satellite with names, terrain with names); Google keeps a session
// for about two weeks and it is kept for this browser tab. Tiles come from tile.googleapis.com, and the
// copyright line for what is on screen comes from the viewport call (Google's rules). The key is the
// browser key the server hands to signed-in screens (GOOGLE_MAPS_BROWSER_KEY), never the server key.
export const GTILE = 'https://tile.googleapis.com';

// What each map choice asks Google for. Satellite carries the road and place names, like the Satellite
// view of the Google Maps app; "satplain" is the bare photo, for the 3D view's "Satellite" button only.
export const GKIND = {
  roadmap: { mapType: 'roadmap' },
  satellite: { mapType: 'satellite', layerTypes: ['layerRoadmap'] },
  satplain: { mapType: 'satellite' },
  terrain: { mapType: 'terrain', layerTypes: ['layerRoadmap'] },
};

const memo = {};
let refused = false;

/** True once Google has refused this key in this tab; the maps then use the free pictures. */
export const googleRefused = () => refused;
export const markGoogleRefused = () => { refused = true; };

export async function googleSession(key, kind) {
  if (!key || !GKIND[kind]) throw new Error('No Google map key');
  const id = `vgl_g2_${kind}_${key.slice(-8)}`;
  const now = Date.now() / 1000;
  let hit = memo[id];
  if (!hit) { try { hit = JSON.parse(window.sessionStorage.getItem(id) || 'null'); } catch { hit = null; } }
  if (hit?.session && Number(hit.expiry) - 3600 > now) return (memo[id] = hit);
  const res = await fetch(`${GTILE}/v1/createSession?key=${encodeURIComponent(key)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...GKIND[kind], language: 'en-US', region: 'IN' }),
  });
  if (!res.ok) throw new Error(`Google map session ${res.status}`);
  const s = await res.json();
  if (!s?.session) throw new Error('Google map session missing');
  hit = { session: s.session, expiry: Number(s.expiry) || now + 86400 };
  memo[id] = hit;
  try { window.sessionStorage.setItem(id, JSON.stringify(hit)); } catch { /* storage off */ }
  return hit;
}

export const googleTileUrl = (key, session) => `${GTILE}/v1/2dtiles/{z}/{x}/{y}?session=${encodeURIComponent(session)}&key=${encodeURIComponent(key)}`;

const clamp = (v, lim) => Math.max(-lim + 1e-6, Math.min(lim - 1e-6, v)).toFixed(6);

/** The copyright words Google wants shown for this part of the map, e.g. "Map data ©2026 Google". */
export async function googleCopyright(key, session, { north, south, east, west }, zoom) {
  const q = new URLSearchParams({ session, key, zoom: String(Math.max(0, Math.round(zoom))), north: clamp(north, 90), south: clamp(south, 90), east: clamp(east, 180), west: clamp(west, 180) });
  const j = await fetch(`${GTILE}/tile/v1/viewport?${q}`).then((r) => r.json());
  return String(j?.copyright || '');
}

export const escapeHtml = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
