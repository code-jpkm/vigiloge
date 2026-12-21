'use client';
// Trackers as cards in the column of where they are. Drag one to record a hand-over: onto a site under
// "Ready" to issue it there, to "Coming back" when it leaves the unloading yard, to "Charging", "Repair" or
// "Lost". Trackers on a trip move by themselves when the trip starts and ends, so they cannot be dragged.
import { useMemo, useState } from 'react';
import Link from 'next/link';
import { DndContext, DragOverlay, PointerSensor, TouchSensor, KeyboardSensor, pointerWithin, rectIntersection, useDraggable, useDroppable, useSensor, useSensors } from '@dnd-kit/core';
import { BatteryLow, GripVertical, MapPin, Satellite, Trash2 } from 'lucide-react';
import { api } from './api';
import { Plate } from './ui';
import { toast, ask, confirmAsk } from './Toaster';
import { ago } from '@/lib/format';

const COLS = [
  ['FREE', 'Ready to use', 'Drop on a site to issue it there'],
  ['ON_TRIP', 'On trips', 'Moves by itself with the trip'],
  ['RETURNING', 'Coming back', 'On the way back to a loading point'],
  ['CHARGING', 'Charging', ''],
  ['FAULTY', 'Repair', 'Faulty or sent for repair'],
  ['LOST', 'Lost', 'Reported missing'],
];
const ACTION_FOR = { RETURNING: 'SENT_BACK', CHARGING: 'CHARGING', FAULTY: 'REPAIR', LOST: 'LOST' };

function Tracker({ d, siteName, can, overlay, onDelete }) {
  const drag = can && d.status !== 'ON_TRIP';
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: d._id, disabled: !drag });
  const stale = d.lastSeenAt && Date.now() - +new Date(d.lastSeenAt) > 15 * 60000;
  return (
    <div ref={setNodeRef} className={`tcard${isDragging ? ' ghosted' : ''}${overlay ? ' overlay' : ''}`} data-tracker={d.code}>
      <div className="row gap-s" style={{ flexWrap: 'nowrap' }}>
        {drag ? <span className="kgrip" {...attributes} {...listeners} aria-label={`Drag ${d.code}`} data-testid={`tdrag-${d.code}`}><GripVertical size={15} /></span> : <Satellite size={15} className="muted" />}
        <Link href={`/admin/trackers/${d._id}`} className="tlink" data-testid={`topen-${d.code}`}><b className="num">{d.code}</b></Link>
        <span className="grow" />
        {d.battery != null ? <small className={`num ${d.battery < 25 ? 'red' : ''}`}>{d.battery < 25 ? <BatteryLow size={13} style={{ verticalAlign: -2 }} /> : null}{d.battery}%</small> : null}
      </div>
      {d.trip ? <div className="row gap-s" style={{ marginTop: 5 }}><Plate value={d.trip.plate} /><small className="muted">{d.trip.tripNo}</small></div> : null}
      <div className="tfoot">
        <small className="muted">
          {siteName ? <><MapPin size={11} style={{ verticalAlign: -1 }} /> {siteName} · </> : null}
          <span style={{ color: stale && d.status === 'ON_TRIP' ? 'var(--red)' : undefined }}>{d.lastSeenAt ? `heard ${ago(d.lastSeenAt)}` : 'never heard'}</span>
        </small>
        {onDelete && !overlay && d.status !== 'ON_TRIP' ? <button type="button" className="tdel" title={`Delete ${d.code}`} aria-label={`Delete ${d.code}`} onClick={() => onDelete(d)} data-testid={`tdel-${d.code}`}><Trash2 size={14} /></button> : null}
      </div>
    </div>
  );
}

function Drop({ id, className, children, data }) {
  const { setNodeRef, isOver } = useDroppable({ id, data });
  return <div ref={setNodeRef} className={`${className}${isOver ? ' over' : ''}`} data-drop={id}>{children}</div>;
}

export default function TrackerBoard({ items, sites, can, onChanged, onDelete }) {
  const [active, setActive] = useState(null);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 150, tolerance: 8 } }),
    useSensor(KeyboardSensor),
  );
  const siteName = useMemo(() => new Map(sites.map((s) => [s._id, s.name])), [sites]);
  const by = useMemo(() => {
    const m = Object.fromEntries(COLS.map(([k]) => [k, []]));
    for (const d of items) (m[d.status] || m.FAULTY).push(d);
    return m;
  }, [items]);
  const ready = useMemo(() => {
    const g = new Map(sites.map((s) => [s._id, []]));
    const none = [];
    for (const d of by.FREE) (d.siteId && g.has(d.siteId) ? g.get(d.siteId) : none).push(d);
    return { g, none };
  }, [by, sites]);

  const move = async ({ active: a, over }) => {
    setActive(null);
    if (!over || !can) return;
    const d = items.find((x) => x._id === a.id);
    if (!d) return;
    const to = String(over.id);
    let body = null;
    if (to.startsWith('site:')) {
      const siteId = to.slice(5);
      if (d.status === 'FREE' && d.siteId === siteId) return;
      body = { action: d.status === 'FREE' || d.status === 'CHARGING' || d.status === 'RETURNING' ? 'ISSUED' : 'BACK_IN_STOCK', siteId };
    } else if (to === 'col:FREE') {
      if (d.status === 'FREE') return;
      body = { action: 'BACK_IN_STOCK' };
    } else if (to === 'col:ON_TRIP') {
      toast('A tracker goes on a trip when the loader scans it at the loading point.', 'warn');
      return;
    } else {
      const status = to.slice(4);
      if (status === d.status) return;
      body = { action: ACTION_FOR[status] };
      if (status === 'LOST') {
        if (!(await confirmAsk(`Report ${d.code} as lost? It will not be offered for new trips until it is found.`, 'Report lost', true))) return;
      }
      if (status === 'FAULTY') {
        const note = await ask({ title: `What is wrong with ${d.code}?`, label: 'A short note for the repair shop', min: 3, okText: 'Send for repair' });
        if (note === null) return;
        body.note = note;
      }
      if (status === 'RETURNING') {
        const loading = sites.filter((s) => s.kind !== 'UNLOADING');
        if (loading.length === 1) body.siteId = loading[0]._id;
      }
    }
    if (!body?.action) return;
    try {
      await api(`/api/admin/devices/${d._id}/custody`, { method: 'POST', body });
      toast(`${d.code}: hand-over saved`);
      onChanged();
    } catch (e) { toast(e.message, 'error'); }
  };

  const dragged = active ? items.find((x) => x._id === active) : null;
  return (
    <DndContext sensors={sensors} collisionDetection={(args) => { const p = pointerWithin(args); return p.length ? p : rectIntersection(args); }} onDragStart={(e) => setActive(e.active.id)} onDragEnd={move} onDragCancel={() => setActive(null)}>
      <p className="small muted" style={{ margin: '0 0 10px' }}>{can ? 'Drag a tracker by its handle to record where it went. Every move is written to the tracker’s hand-over log with your name.' : 'Only owners, admins, managers and supervisors can move trackers.'}</p>
      <div className="kcols tcols">
        {COLS.map(([k, title, hint]) => (
          <Drop key={k} id={`col:${k}`} className={`kcol t-${k}`}>
            <header><b>{title}</b><span className="chip">{by[k].length}</span></header>
            {hint ? <p className="small muted">{hint}</p> : null}
            <div className="kcol-list">
              {k === 'FREE' ? (
                <>
                  {sites.map((s) => (
                    <Drop key={s._id} id={`site:${s._id}`} className="tsite">
                      <div className="tsite-h"><MapPin size={13} /><b>{s.name}</b><small>{ready.g.get(s._id)?.length || 0}</small></div>
                      {(ready.g.get(s._id) || []).map((d) => <Tracker key={d._id} d={d} can={can} onDelete={onDelete} />)}
                    </Drop>
                  ))}
                  {ready.none.length ? <div className="tsite"><div className="tsite-h"><b>No site set</b><small>{ready.none.length}</small></div>{ready.none.map((d) => <Tracker key={d._id} d={d} can={can} onDelete={onDelete} />)}</div> : null}
                </>
              ) : by[k].map((d) => <Tracker key={d._id} d={d} siteName={siteName.get(d.siteId)} can={can} onDelete={onDelete} />)}
              {k !== 'FREE' && !by[k].length ? <p className="kempty">None</p> : null}
            </div>
          </Drop>
        ))}
      </div>
      <DragOverlay dropAnimation={null}>{dragged ? <Tracker d={dragged} siteName={siteName.get(dragged.siteId)} can overlay /> : null}</DragOverlay>
    </DndContext>
  );
}
