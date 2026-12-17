'use client';
// People, trucks and places that keep turning up together in flagged trips, laid out so that the ones
// tied together sit close. Drag any circle to pull the web apart; tap one to light up who it is linked to.
import { useEffect, useMemo, useRef, useState } from 'react';

export const KIND = {
  driver: ['Driver', '#ff7a2f'], truck: ['Truck', '#e0b100'], transporter: ['Transporter', '#8a5cf6'],
  loader: ['Loading staff', '#2f7df6'], receiver: ['Unloading staff', '#10b385'], place: ['Stop place', '#ee3f58'],
};

function layout(nodes, links, W, H) {
  // Fruchterman-Reingold: every circle pushes the others away, every link pulls its two ends together,
  // and the moves get smaller as it settles. Same input, same picture.
  const n = Math.max(1, nodes.length);
  const k = 1.05 * Math.sqrt((W * H) / n);
  const pos = new Map(nodes.map((nd, i) => {
    const a = (i / n) * Math.PI * 2;
    const r = 0.38 * Math.min(W, H) * (0.6 + 0.4 * ((i * 7919) % 13) / 13);
    return [nd.id, { x: W / 2 + Math.cos(a) * r * 1.4, y: H / 2 + Math.sin(a) * r }];
  }));
  const ids = nodes.map((nd) => nd.id);
  let temp = W / 8;
  for (let it = 0; it < 360; it++) {
    const disp = new Map(ids.map((id) => [id, { x: 0, y: 0 }]));
    for (let i = 0; i < ids.length; i++) {
      const p = pos.get(ids[i]);
      for (let j = i + 1; j < ids.length; j++) {
        const q = pos.get(ids[j]);
        let dx = p.x - q.x, dy = p.y - q.y;
        let d = Math.hypot(dx, dy);
        if (d < 0.01) { dx = (i - j) * 0.1; dy = 0.1; d = 0.15; }
        const f = (k * k) / d;
        const a = disp.get(ids[i]), b = disp.get(ids[j]);
        a.x += (dx / d) * f; a.y += (dy / d) * f; b.x -= (dx / d) * f; b.y -= (dy / d) * f;
      }
    }
    for (const l of links) {
      const p = pos.get(l.a), q = pos.get(l.b);
      if (!p || !q) continue;
      const dx = p.x - q.x, dy = p.y - q.y;
      const d = Math.max(0.01, Math.hypot(dx, dy));
      const f = ((d * d) / k) * Math.min(0.9, 0.22 + Math.sqrt(l.n) * 0.08);
      const a = disp.get(l.a), b = disp.get(l.b);
      a.x -= (dx / d) * f; a.y -= (dy / d) * f; b.x += (dx / d) * f; b.y += (dy / d) * f;
    }
    for (const id of ids) {
      const p = pos.get(id), v = disp.get(id);
      v.x += (W / 2 - p.x) * 0.12; v.y += (H / 2 - p.y) * 0.2;
      const len = Math.max(0.01, Math.hypot(v.x, v.y));
      p.x = Math.max(40, Math.min(W - 40, p.x + (v.x / len) * Math.min(len, temp)));
      p.y = Math.max(30, Math.min(H - 36, p.y + (v.y / len) * Math.min(len, temp)));
    }
    temp = Math.max(1.5, temp * 0.975);
  }
  return Object.fromEntries([...pos.entries()].map(([id, p]) => [id, { x: p.x, y: p.y }]));
}

export default function NetworkGraph({ nodes, links, onPick }) {
  const W = 960, H = 560;
  const [pos, setPos] = useState({});
  const [sel, setSel] = useState(null);
  const [hover, setHover] = useState(null);
  const drag = useRef(null);
  const svg = useRef(null);
  useEffect(() => { setPos(layout(nodes, links, W, H)); }, [nodes, links]);
  const near = useMemo(() => {
    const focus = hover || sel;
    if (!focus) return null;
    const s = new Set([focus]);
    for (const l of links) { if (l.a === focus) s.add(l.b); if (l.b === focus) s.add(l.a); }
    return s;
  }, [hover, sel, links]);
  const maxBad = Math.max(1, ...nodes.map((n) => n.bad));
  const at = (e) => {
    const r = svg.current.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * W, y: ((e.clientY - r.top) / r.height) * H };
  };
  const down = (e, id) => { e.preventDefault(); e.currentTarget.setPointerCapture?.(e.pointerId); drag.current = { id, moved: false }; };
  const move = (e) => {
    if (!drag.current) return;
    const p = at(e);
    drag.current.moved = true;
    setPos((x) => ({ ...x, [drag.current.id]: { x: Math.max(20, Math.min(W - 20, p.x)), y: Math.max(20, Math.min(H - 20, p.y)) } }));
  };
  const up = () => {
    const d = drag.current;
    drag.current = null;
    if (d && !d.moved) { setSel((s) => (s === d.id ? null : d.id)); onPick?.(nodes.find((n) => n.id === d.id)); }
  };
  if (!nodes.length) return <p className="empty">Not enough flagged trips yet to see who keeps turning up together.</p>;
  return (
    <div className="netwrap">
      <svg ref={svg} viewBox={`0 0 ${W} ${H}`} className="net" onPointerMove={move} onPointerUp={up} onPointerLeave={up} role="img" aria-label="Network of flagged trips">
        <defs><radialGradient id="netglow"><stop offset="0%" stopColor="#fff" stopOpacity="0.55" /><stop offset="100%" stopColor="#fff" stopOpacity="0" /></radialGradient></defs>
        {links.map((l) => {
          const p = pos[l.a], q = pos[l.b];
          if (!p || !q) return null;
          const lit = near && near.has(l.a) && near.has(l.b);
          return <line key={`${l.a}|${l.b}`} x1={p.x} y1={p.y} x2={q.x} y2={q.y} stroke={lit ? '#ffd24a' : '#8f9bd6'} strokeOpacity={near ? (lit ? 0.95 : 0.08) : 0.35} strokeWidth={Math.min(9, 1 + l.n * 0.9)} strokeLinecap="round" />;
        })}
        {nodes.map((n) => {
          const p = pos[n.id];
          if (!p) return null;
          const r = 7 + (n.bad / maxBad) * 16;
          const [, color] = KIND[n.kind] || ['', '#999'];
          const dim = near && !near.has(n.id);
          return (
            <g key={n.id} transform={`translate(${p.x},${p.y})`} opacity={dim ? 0.18 : 1} style={{ cursor: 'grab' }} onPointerDown={(e) => down(e, n.id)} onPointerEnter={() => setHover(n.id)} onPointerLeave={() => setHover(null)} data-node={n.kind}>
              {sel === n.id ? <circle r={r + 12} fill="url(#netglow)" /> : null}
              <circle r={r} fill={color} stroke="#fff" strokeWidth={2.5} />
              <text y={r + 14} textAnchor="middle" className="netlabel">{n.label.length > 22 ? `${n.label.slice(0, 21)}…` : n.label}</text>
              <title>{`${KIND[n.kind]?.[0] || n.kind}: ${n.label}\n${n.bad} flagged of ${n.trips} trips`}</title>
            </g>
          );
        })}
      </svg>
      <div className="netlegend">{Object.entries(KIND).map(([k, [label, color]]) => <span key={k}><i style={{ background: color }} />{label}</span>)}<span className="muted">Bigger circle: more flagged trips · thicker line: more flagged trips together</span></div>
    </div>
  );
}
