'use client';
// Weights straight from the weighbridge machine (sent by tools/weighbridge-agent.mjs on the weighbridge
// computer). Shows only when a machine is sending; one tap puts the reading in, so nobody types it.
import { useEffect, useState } from 'react';
import { Scale } from 'lucide-react';
import { api } from './api';

export default function LiveWeight({ onGross, onTare }) {
  const [items, setItems] = useState([]);
  useEffect(() => {
    let stop = false;
    const tick = () => api('/api/weighbridges/live').then((r) => { if (!stop) setItems(r.items || []); }).catch(() => {});
    tick();
    const t = setInterval(tick, 3000);
    return () => { stop = true; clearInterval(t); };
  }, []);
  if (!items.length) return null;
  return (
    <div className="banner blue col gap-s">
      {items.map((r) => (
        <div key={r.bridge} className="row gap-s" style={{ alignItems: 'center' }}>
          <Scale size={16} /><b>{r.bridge}</b><span className="num" style={{ fontSize: '1.2rem', fontWeight: 800 }}>{r.kg.toLocaleString('en-IN')} kg</span>
          <span className="small muted">{r.stable ? 'steady' : 'still settling'}</span><span className="grow" />
          <button type="button" className="btn sm" disabled={!r.stable} onClick={() => onGross(r)}>Use as loaded weight</button>
          <button type="button" className="btn sm ghost" disabled={!r.stable} onClick={() => onTare(r)}>Use as empty weight</button>
        </div>
      ))}
    </div>
  );
}
