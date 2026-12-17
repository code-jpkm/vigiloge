'use client';
// The 360° walk-around as a turntable: drag across the picture (or use the arrows) to walk round the truck.
// Loading and unloading side by side, at the same angle, so a lowered or reshaped load stands out.
import { useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Rotate3d } from 'lucide-react';

const W = ['W1', 'W2', 'W3', 'W4', 'W5', 'W6', 'W7', 'W8'];
const NAME = ['front', 'front-right', 'right side', 'back-right', 'back', 'back-left', 'left side', 'front-left'];

export default function SpinView({ photos = [] }) {
  const at = (stage) => Object.fromEntries((photos || []).filter((p) => p.stage === stage && W.includes(p.slot)).map((p) => [p.slot, p.id]));
  const load = at('LOAD'), unload = at('UNLOAD');
  const [i, setI] = useState(0);
  const drag = useRef(null);
  if (!Object.keys(load).length && !Object.keys(unload).length) return null;
  const go = (d) => setI((x) => (x + d + 8) % 8);
  const down = (e) => { drag.current = e.clientX; };
  const move = (e) => { if (drag.current == null) return; const dx = e.clientX - drag.current; if (Math.abs(dx) > 40) { go(dx > 0 ? -1 : 1); drag.current = e.clientX; } };
  const pane = (set, label) => (
    <figure className="spin-pane">
      {set[W[i]] ? <img src={`/api/photos/${set[W[i]]}`} alt={`${label} ${NAME[i]}`} draggable={false} /> : <div className="spin-empty">no photo from here</div>}
      <figcaption>{label}</figcaption>
    </figure>
  );
  return (
    <div className="card col gap-s">
      <div className="row"><h2 className="grow"><Rotate3d size={20} style={{ verticalAlign: -3 }} /> 360° walk-around</h2><span className="small muted">{NAME[i]} ({i + 1} of 8)</span></div>
      <div className="spin" onPointerDown={down} onPointerMove={move} onPointerUp={() => { drag.current = null; }} onPointerLeave={() => { drag.current = null; }}>
        {pane(load, 'At loading')}{pane(unload, 'At unloading')}
      </div>
      <div className="row" style={{ justifyContent: 'center' }}>
        <button type="button" className="iconbtn" aria-label="Turn left" onClick={() => go(-1)}><ChevronLeft size={18} /></button>
        <div className="spin-dots">{W.map((w, k) => <button key={w} type="button" className={k === i ? 'on' : ''} aria-label={NAME[k]} onClick={() => setI(k)} />)}</div>
        <button type="button" className="iconbtn" aria-label="Turn right" onClick={() => go(1)}><ChevronRight size={18} /></button>
      </div>
    </div>
  );
}
