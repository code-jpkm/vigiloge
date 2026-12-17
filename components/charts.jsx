'use client';
// Small hand-drawn SVG charts: no chart library, so they stay light and match the design exactly.
import { useId } from 'react';

function smooth(points) {
  if (points.length < 2) return '';
  let d = `M${points[0][0].toFixed(1)},${points[0][1].toFixed(1)}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i - 1] || points[i];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[i + 2] || p2;
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += ` C${c1[0].toFixed(1)},${c1[1].toFixed(1)} ${c2[0].toFixed(1)},${c2[1].toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`;
  }
  return d;
}

const scale = (data, w, h, pad = 3) => {
  const max = Math.max(1, ...data);
  const min = Math.min(0, ...data);
  const n = Math.max(1, data.length - 1);
  return data.map((v, i) => [(i / n) * w, pad + (1 - (v - min) / (max - min || 1)) * (h - pad * 2)]);
};

export function Spark({ data = [], color = 'var(--primary)', width = 120, height = 46 }) {
  const id = useId();
  const safe = data.length > 1 ? data : [0, 0];
  const pts = scale(safe, width, height);
  const line = smooth(pts);
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true" style={{ overflow: 'visible' }}>
      <defs><linearGradient id={id} x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor={color} stopOpacity="0.35" /><stop offset="1" stopColor={color} stopOpacity="0" /></linearGradient></defs>
      <path d={`${line} L${width},${height} L0,${height} Z`} fill={`url(#${id})`} />
      <path d={line} fill="none" stroke={color} strokeWidth="2.2" strokeLinecap="round" />
    </svg>
  );
}

export function Bars({ data = [], color = 'var(--primary)', width = 120, height = 46 }) {
  const safe = data.length ? data : [0];
  const max = Math.max(1, ...safe);
  const bw = Math.max(3, width / safe.length - 3);
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
      {safe.map((v, i) => {
        const h = Math.max(3, (v / max) * (height - 2));
        return <rect key={i} x={i * (width / safe.length)} y={height - h} width={bw} height={h} rx={Math.min(3, bw / 2)} fill={color} opacity={0.3 + 0.7 * ((i + 1) / safe.length)} />;
      })}
    </svg>
  );
}

/** Two-series line chart with a soft area under the first series. */
export function LineChart({ labels = [], series = [], height = 300 }) {
  const id = useId();
  const W = 640, H = height, L = 40, R = 12, T = 14, B = 34;
  const all = series.flatMap((s) => s.data);
  const max = Math.max(4, Math.ceil(Math.max(1, ...all) * 1.15));
  const n = Math.max(1, labels.length - 1);
  const x = (i) => L + (i / n) * (W - L - R);
  const y = (v) => T + (1 - v / max) * (H - T - B);
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((k) => Math.round(max * k));
  const every = Math.max(1, Math.ceil(labels.length / 5));
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="Chart" style={{ display: 'block' }}>
      <defs><linearGradient id={id} x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor={series[0]?.color || 'var(--primary)'} stopOpacity="0.32" /><stop offset="1" stopColor={series[0]?.color || 'var(--primary)'} stopOpacity="0" /></linearGradient></defs>
      {ticks.map((t) => (
        <g key={t}>
          <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} style={{ stroke: 'var(--chart-grid)' }} strokeDasharray="3 5" />
          <text x={L - 8} y={y(t) + 4} textAnchor="end" fontSize="14" style={{ fill: 'var(--chart-text)', fontFamily: 'var(--sans)' }}>{t}</text>
        </g>
      ))}
      {labels.map((l, i) => (i % every === 0 ? <text key={i} x={x(i)} y={H - 8} textAnchor="middle" fontSize="14" style={{ fill: 'var(--chart-text)', fontFamily: 'var(--sans)' }}>{l}</text> : null))}
      {series.map((s, si) => {
        const pts = s.data.map((v, i) => [x(i), y(v)]);
        const line = smooth(pts);
        return (
          <g key={s.name}>
            {si === 0 && pts.length > 1 ? <path d={`${line} L${x(n)},${y(0)} L${x(0)},${y(0)} Z`} fill={`url(#${id})`} /> : null}
            <path d={line} fill="none" stroke={s.color} strokeWidth="2.6" strokeLinecap="round" pathLength="1" strokeDasharray="1" strokeDashoffset="1" style={{ animation: 'sweep 1.4s 0.25s cubic-bezier(0.16, 1, 0.3, 1) forwards', filter: si === 0 ? 'drop-shadow(0 6px 10px rgba(0, 0, 0, 0.25))' : undefined }} />
            {pts.length <= 16 ? pts.map((p, i) => <circle key={i} cx={p[0]} cy={p[1]} r="4" style={{ fill: 'var(--chart-dot)' }} stroke={s.color} strokeWidth="2" />) : null}
          </g>
        );
      })}
    </svg>
  );
}

/** A smooth dial: a faint ring and a glowing arc filled up to value (0-100), with the number in the middle. */
export function Gauge({ value = 0, label, sub, color = 'var(--primary)', size = 210 }) {
  const v = Math.max(0, Math.min(100, value));
  const r = size / 2 - 16;
  const C = 2 * Math.PI * r;
  const arc = C * 0.75; // the dial opens at the bottom
  return (
    <div style={{ position: 'relative', width: size, height: size * 0.86, margin: '0 auto' }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true" style={{ transform: 'rotate(135deg)' }}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" style={{ stroke: 'var(--chart-track)' }} strokeWidth="13" strokeLinecap="round" strokeDasharray={`${arc} ${C}`} />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth="13" strokeLinecap="round" strokeDasharray={`${(arc * v) / 100} ${C}`}
          style={{ filter: `drop-shadow(0 0 10px ${color})`, opacity: 0.95, animation: 'dial 1.2s 0.2s cubic-bezier(0.16, 1, 0.3, 1) both', ['--dial-from']: `0 ${C}`, ['--dial-to']: `${(arc * v) / 100} ${C}` }} />
      </svg>
      <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', paddingBottom: size * 0.06, textAlign: 'center' }}>
        <div>
          <div className="gauge-num">{label}</div>
          {sub ? <div className="muted small" style={{ marginTop: 4 }}>{sub}</div> : null}
        </div>
      </div>
    </div>
  );
}

export function Donut({ parts = [], size = 132, thickness = 16, center }) {
  const total = parts.reduce((s, p) => s + p.value, 0) || 1;
  const r = (size - thickness) / 2;
  const C = 2 * Math.PI * r;
  let off = 0;
  return (
    <div style={{ position: 'relative', width: size, height: size, flex: 'none' }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} style={{ transform: 'rotate(-90deg)' }} aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" style={{ stroke: 'var(--chart-track)' }} strokeWidth={thickness} />
        {parts.filter((p) => p.value > 0).map((p) => {
          const len = (p.value / total) * C;
          const el = <circle key={p.label} cx={size / 2} cy={size / 2} r={r} fill="none" stroke={p.color} strokeWidth={thickness} strokeDasharray={`${Math.max(0, len - 3)} ${C}`} strokeDashoffset={-off} strokeLinecap="round" />;
          off += len;
          return el;
        })}
      </svg>
      <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', textAlign: 'center' }}>{center}</div>
    </div>
  );
}

/** Glowing line for the dark "live" card. */
export function Trace({ data = [], color = '#3df0a6', height = 64 }) {
  const W = 320;
  const safe = data.length > 1 ? data : [0, 0];
  const line = smooth(scale(safe, W, height, 6));
  return (
    <svg viewBox={`0 0 ${W} ${height}`} width="100%" height={height} preserveAspectRatio="none" aria-hidden="true">
      <path d={line} fill="none" stroke={color} strokeWidth="6" strokeLinecap="round" opacity="0.18" />
      <path d={line} fill="none" stroke={color} strokeWidth="2.2" strokeLinecap="round" />
    </svg>
  );
}
