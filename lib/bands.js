// Small rule tables written as plain text in Rules, read the same way on the server and in the screens.
//   time bands:  "06:00-10:00=20, 17:00-21:00=15"      -> own stop limit (minutes) for those hours
//   km bands:    "0-50=0.5, 50-150=0.8, 150-2000=1.0"  -> shortage allowed (%) by trip length
import { windowState } from './geo.js';

export function parseTimeBands(text) {
  const out = [];
  for (const part of String(text || '').split(/[,;\n]+/)) {
    const m = part.trim().match(/^(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})\s*=\s*(\d+(?:\.\d+)?)$/);
    if (m) out.push({ from: m[1], to: m[2], v: +m[3] });
  }
  return out;
}

/** The value of the first band the time falls in, or null. */
export function timeBandAt(bands, t, tzOffsetMin = 330) {
  for (const b of bands) if (windowState(t, [{ from: b.from, to: b.to }], tzOffsetMin).active) return b.v;
  return null;
}

export function parseKmBands(text) {
  const out = [];
  for (const part of String(text || '').split(/[,;\n]+/)) {
    const m = part.trim().match(/^(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)\s*=\s*(\d+(?:\.\d+)?)$/);
    if (m) out.push({ a: +m[1], b: +m[2], v: +m[3] });
  }
  return out;
}

export function kmBandAt(bands, km) {
  const b = bands.find((x) => km >= x.a && km < x.b);
  return b ? b.v : null;
}

/** Shortage allowed for a trip: the material's own, or the distance band if larger, plus the rainy-month extra. */
export function toleranceFor({ materialPct, km, at, S }) {
  let tol = materialPct ?? S.defaultTolerancePct;
  const band = kmBandAt(parseKmBands(S.toleranceBands), km || 0);
  if (band != null && band > tol) tol = band;
  const month = new Date(+new Date(at || Date.now()) + (S.tzOffsetMin || 330) * 60000).getUTCMonth();
  if (S.monsoonExtraPct > 0 && month >= 5 && month <= 8) tol += S.monsoonExtraPct;
  return +tol.toFixed(2);
}
