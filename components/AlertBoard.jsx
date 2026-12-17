'use client';
// The alert board: every open alert as a card in the column of where it stands. Drag a card to move it on:
// to "Being handled" to accept it, onto a patrol person to send them, to "Patrol sent" to choose one,
// to "Closed" to write the finding. Works with a mouse, a finger, or the keyboard.
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { DndContext, DragOverlay, PointerSensor, TouchSensor, KeyboardSensor, pointerWithin, rectIntersection, useDraggable, useDroppable, useSensor, useSensors } from '@dnd-kit/core';
import { GripVertical, Phone, Siren, UserRound } from 'lucide-react';
import { api } from './api';
import { Chip, Plate } from './ui';
import { ago, CALL, REASON_NAME } from '@/lib/format';
import { fmtDist } from '@/lib/geo';

const COLS = [['NEW', 'New', 'Nobody has taken these yet'], ['HANDLING', 'Being handled', 'Accepted: call the driver, check the map'], ['PATROL', 'Patrol sent', 'Someone is going to the truck'], ['CLOSED', 'Closed today', 'Drop here to write the finding']];
export const colOf = (a) => (a.status === 'CLOSED' ? 'CLOSED' : a.patrol?.status ? 'PATROL' : a.status === 'ACCEPTED' ? 'HANDLING' : 'NEW');

function AlertCard({ a, now, drag, overlay, onCall }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: a._id, data: { a }, disabled: !drag });
  return (
    <div ref={setNodeRef} className={`kcard ${a.severity}${isDragging ? ' ghosted' : ''}${overlay ? ' overlay' : ''}`} data-alert={a._id}>
      <div className="row gap-s" style={{ flexWrap: 'nowrap' }}>
        {drag ? <span className="kgrip" {...attributes} {...listeners} aria-label="Drag this alert" data-testid={`drag-${a._id}`}><GripVertical size={16} /></span> : null}
        <Plate value={a.plate} />
        <span className="grow" />
        <Chip kind={a.severity}>{a.severity === 'CRITICAL' ? 'Critical' : a.severity === 'ALERT' ? 'Alert' : 'Watch'}</Chip>
      </div>
      <p className="kt">{a.title}</p>
      <p className="small muted num">{ago(a.at, now)}{a.sim ? ' · practice' : ''}</p>
      {a.level && a.status === 'OPEN' ? <p className="small" style={{ color: 'var(--red)', fontWeight: 700 }}>Gone up to the {a.level === 2 ? 'owner' : 'managers'}</p> : null}
      {a.acceptedBy && a.status !== 'CLOSED' ? <p className="small muted">Taken by {a.acceptedBy}</p> : null}
      {a.call?.status ? <p className="small muted">Call: {CALL[a.call.status] || a.call.status}{a.call.reason ? ` · says ${(REASON_NAME[a.call.reason] || '').toLowerCase()}` : ''}</p> : null}
      {a.call?.mismatch ? <p className="small" style={{ color: 'var(--red)', fontWeight: 700 }}>{a.call.mismatch}</p> : null}
      {a.patrol?.name ? <p className="small"><Siren size={13} style={{ verticalAlign: -2 }} /> {a.patrol.name}: {a.patrol.status === 'DONE' ? `reported "${a.patrol.found}"` : 'on the way'}</p> : null}
      {a.status === 'CLOSED' ? <p className="small muted">{a.outcome} · {a.closedBy}</p> : null}
      {!overlay && a.status !== 'CLOSED' ? (
        <div className="row gap-s" style={{ marginTop: 6 }}>
          {onCall ? <button type="button" className="btn ghost sm" onClick={() => onCall(a)}><Phone size={13} />Call</button> : null}
          {a.tripId ? <Link className="btn ghost sm" href={`/trips/${a.tripId}`}>Trip</Link> : null}
        </div>
      ) : null}
    </div>
  );
}

function Column({ id, title, hint, count, children }) {
  const { setNodeRef, isOver } = useDroppable({ id: `col:${id}` });
  return (
    <section ref={setNodeRef} className={`kcol${isOver ? ' over' : ''}`} data-col={id}>
      <header><b>{title}</b><Chip>{count}</Chip></header>
      <p className="small muted">{hint}</p>
      <div className="kcol-list">{children}</div>
    </section>
  );
}

function PatrolChip({ u }) {
  const { setNodeRef, isOver } = useDroppable({ id: `patrol:${u._id}`, data: { u } });
  return (
    <div ref={setNodeRef} className={`kpatrol${isOver ? ' over' : ''}`} data-patrol={u._id}>
      <UserRound size={15} /><b>{u.name}</b>
      <small>{u.distM != null ? fmtDist(u.distM) : u.seenAt ? 'on duty' : 'position not known'}</small>
    </div>
  );
}

export default function AlertBoard({ alerts, now, canAct, practice, onAsk, onCall, onChanged, notify }) {
  const [closed, setClosed] = useState([]);
  const [patrols, setPatrols] = useState([]);
  const [active, setActive] = useState(null);
  const [watch, setWatch] = useState(false);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 150, tolerance: 8 } }),
    useSensor(KeyboardSensor),
  );
  useEffect(() => {
    const load = () => {
      api(`/api/alerts?status=closed&limit=60${practice ? '&practice=1' : ''}`).then((r) => {
        const start = new Date();
        start.setHours(0, 0, 0, 0);
        setClosed(r.items.filter((a) => +new Date(a.closedAt || a.at) >= +start));
      }).catch(() => {});
      api('/api/patrol/users').then((r) => setPatrols(r.items)).catch(() => {});
    };
    load();
    const t = setInterval(load, 20000);
    return () => clearInterval(t);
  }, [practice, alerts.length]);

  const shown = useMemo(() => alerts.filter((a) => watch || a.severity !== 'WATCH'), [alerts, watch]);
  const by = useMemo(() => {
    const m = { NEW: [], HANDLING: [], PATROL: [], CLOSED: closed };
    for (const a of shown) m[colOf(a)].push(a);
    return m;
  }, [shown, closed]);
  const find = (id) => alerts.find((a) => a._id === id) || closed.find((a) => a._id === id);

  const drop = async ({ active: d, over }) => {
    setActive(null);
    if (!over || !canAct) return;
    const a = find(d.id);
    if (!a) return;
    const from = colOf(a);
    const to = String(over.id);
    try {
      if (to.startsWith('patrol:')) {
        if (a.status === 'OPEN') await api(`/api/alerts/${a._id}/accept`, { method: 'POST', body: {} });
        await api(`/api/alerts/${a._id}/patrol`, { method: 'POST', body: { userId: to.slice(7) } });
        notify?.(`${over.data.current?.u?.name || 'Patrol'} sent to ${a.plate}`);
      } else if (to === 'col:HANDLING' && from === 'NEW') {
        await api(`/api/alerts/${a._id}/accept`, { method: 'POST', body: {} });
        notify?.(`You have taken the alert on ${a.plate}`);
      } else if (to === 'col:PATROL' && from !== 'PATROL' && from !== 'CLOSED') {
        if (a.status === 'OPEN') await api(`/api/alerts/${a._id}/accept`, { method: 'POST', body: {} });
        onAsk('patrol', a);
      } else if (to === 'col:CLOSED' && from !== 'CLOSED') {
        onAsk('close', a);
      } else if (to !== `col:${from}`) {
        notify?.(from === 'CLOSED' ? 'A closed alert stays closed.' : 'An alert moves forward only: New → Being handled → Patrol sent → Closed.', 'warn');
        return;
      } else return;
      onChanged();
    } catch (e) {
      notify?.(e.message, 'error');
    }
  };

  const dragged = active ? find(active) : null;
  return (
    <DndContext sensors={sensors} collisionDetection={(args) => { const p = pointerWithin(args); return p.length ? p : rectIntersection(args); }} onDragStart={(e) => setActive(e.active.id)} onDragEnd={drop} onDragCancel={() => setActive(null)}>
      <div className="kboard">
        <div className="kbar">
          <span className="small muted grow">{canAct ? 'Drag a card by its handle to move it on. Drop it on a patrol person below to send them.' : 'You can see the board; only the control room can move cards.'}</span>
          <label className="small"><input type="checkbox" checked={watch} onChange={(e) => setWatch(e.target.checked)} /> Show watch notices</label>
        </div>
        {canAct ? (
          <div className="kpatrols">
            <span className="small muted">Patrols:</span>
            {patrols.length ? patrols.map((u) => <PatrolChip key={u._id} u={u} />) : <span className="small muted">No patrol staff added yet (Lists and people → People, role Patrol).</span>}
          </div>
        ) : null}
        <div className="kcols">
          {COLS.map(([id, title, hint]) => (
            <Column key={id} id={id} title={title} hint={hint} count={by[id].length}>
              {by[id].map((a) => <AlertCard key={a._id} a={a} now={now} drag={canAct && id !== 'CLOSED'} onCall={canAct ? onCall : null} />)}
              {!by[id].length ? <p className="kempty">Nothing here</p> : null}
            </Column>
          ))}
        </div>
      </div>
      <DragOverlay dropAnimation={null}>{dragged ? <AlertCard a={dragged} now={now} overlay /> : null}</DragOverlay>
    </DndContext>
  );
}
