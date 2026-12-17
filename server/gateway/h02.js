// H02 text protocol: *HQ,<id>,V1,HHMMSS,A,DDMM.MMMM,N,DDDMM.MMMM,E,knots,course,DDMMYY,flags#

export function splitFrames(buf) {
  const frames = [];
  let b = buf;
  for (;;) {
    const s = b.indexOf(0x2a);
    if (s < 0) return { frames, rest: Buffer.alloc(0) };
    const e = b.indexOf(0x23, s + 1);
    if (e < 0) return { frames, rest: b.subarray(s) };
    frames.push(b.subarray(s, e + 1));
    b = b.subarray(e + 1);
  }
}

function coord(v, hemi) {
  const n = parseFloat(/^\d{7,9}$/.test(v) ? v.slice(0, -4) + '.' + v.slice(-4) : v);
  if (!Number.isFinite(n)) return null;
  const deg = Math.floor(n / 100);
  const out = deg + (n - deg * 100) / 60;
  return hemi === 'S' || hemi === 'W' ? -out : out;
}

export function decodeFrame(frame) {
  const text = frame.toString('latin1').replace(/^\*/, '').replace(/#$/, '');
  const p = text.split(',');
  const base = { protocol: 'h02', id: p[1] || '', type: p[2] || '', replies: [] };
  if (p.length < 3 || !/^\d{6,20}$/.test(base.id)) return { ...base, kind: 'bad' };
  const a = p.findIndex((v, i) => i >= 3 && (v === 'A' || v === 'V') && /^[NS]$/.test(p[i + 2] || ''));
  if (a < 0) return { ...base, kind: /^(XT|HTBT|LINK|NBR)/.test(base.type) ? 'heartbeat' : 'other' };
  const lat = coord(p[a + 1], p[a + 2]);
  const lon = coord(p[a + 3], p[a + 4]);
  const hms = p[a - 1] || '';
  const dmy = p[a + 7] || '';
  if (lat == null || lon == null || !/^\d{6}$/.test(hms) || !/^\d{6}$/.test(dmy)) return { ...base, kind: 'other' };
  const time = Date.UTC(2000 + +dmy.slice(4, 6), +dmy.slice(2, 4) - 1, +dmy.slice(0, 2), +hms.slice(0, 2), +hms.slice(2, 4), +hms.slice(4, 6));
  return {
    ...base,
    kind: 'position',
    positions: [{
      time,
      lat: +lat.toFixed(6),
      lon: +lon.toFixed(6),
      speed: +(parseFloat(p[a + 5] || '0') * 1.852).toFixed(1),
      course: parseFloat(p[a + 6] || '0') || 0,
      valid: p[a] === 'A',
    }],
  };
}
