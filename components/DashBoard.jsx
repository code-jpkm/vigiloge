'use client';
// A dashboard of cards in two columns that each person can arrange: press "Arrange", then drag a card by
// its bar to move it (also between the columns), or hide it. The layout is saved to the person's login,
// so it follows them to any phone or computer.
import { useEffect, useMemo, useRef, useState } from 'react';
import { DndContext, DragOverlay, PointerSensor, TouchSensor, KeyboardSensor, closestCorners, useDroppable, useSensor, useSensors } from '@dnd-kit/core';
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Check, Eye, EyeOff, GripVertical, LayoutGrid, RotateCcw } from 'lucide-react';
import { api } from './api';

function Card({ id, title, editing, onHide, children }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id, disabled: !editing });
  return (
    <div ref={setNodeRef} style={{ transform: CSS.Translate.toString(transform), transition, opacity: isDragging ? 0.35 : 1 }} className={`widget${editing ? ' editing' : ''}`} data-widget={id}>
      {editing ? (
        <div className="widget-bar" {...attributes} {...listeners} data-testid={`grip-${id}`}>
          <GripVertical size={16} /><b>{title}</b><span className="grow" />
          <button type="button" aria-label={`Hide ${title}`} onPointerDown={(e) => e.stopPropagation()} onClick={() => onHide(id)}><EyeOff size={15} /></button>
        </div>
      ) : null}
      <div className="widget-body">{children}</div>
    </div>
  );
}

function Column({ id, items, children }) {
  const { setNodeRef, isOver } = useDroppable({ id });
  return (
    <SortableContext id={id} items={items} strategy={verticalListSortingStrategy}>
      <div ref={setNodeRef} className={`col dash-col${isOver ? ' over' : ''}`} style={{ gap: 18 }}>{children}</div>
    </SortableContext>
  );
}

/**
 * widgets: { id: { title, node, col: 'left' | 'right' } }   head: shown above the left column, never moved.
 * prefKey: where the layout is saved for this person.
 */
export default function DashBoard({ widgets, head, prefKey = 'home', canArrange = true }) {
  const ids = Object.keys(widgets);
  const fresh = () => ({ left: ids.filter((k) => widgets[k].col !== 'right'), right: ids.filter((k) => widgets[k].col === 'right'), hidden: [] });
  const [layout, setLayout] = useState(null);
  const [editing, setEditing] = useState(false);
  const [active, setActive] = useState(null);
  const loaded = useRef(false);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 160, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  useEffect(() => {
    api('/api/me/prefs').then((r) => { const v = r.prefs?.[prefKey]; if (v?.left) setLayout(v); loaded.current = true; }).catch(() => { loaded.current = true; });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A saved layout may lack cards added later, or name cards that are not shown now: mend it.
  const view = useMemo(() => {
    const base = layout || fresh();
    const known = new Set([...base.left, ...base.right, ...base.hidden]);
    const left = base.left.filter((k) => widgets[k]);
    const right = base.right.filter((k) => widgets[k]);
    for (const k of ids) if (!known.has(k)) (widgets[k].col === 'right' ? right : left).push(k);
    return { left, right, hidden: base.hidden.filter((k) => widgets[k]) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layout, ids.join(',')]);

  const save = (next) => {
    setLayout(next);
    api('/api/me/prefs', { method: 'PUT', body: { key: prefKey, value: next } }).catch(() => {});
  };
  const where = (id) => (view.left.includes(id) ? 'left' : view.right.includes(id) ? 'right' : id === 'left' || id === 'right' ? id : null);
  const onOver = ({ active: a, over }) => {
    if (!over) return;
    const from = where(a.id), to = where(over.id);
    if (!from || !to || from === to) return;
    const next = { ...view, [from]: view[from].filter((k) => k !== a.id) };
    const at = view[to].indexOf(over.id);
    next[to] = [...view[to]];
    next[to].splice(at < 0 ? next[to].length : at, 0, a.id);
    setLayout(next);
  };
  const onEnd = ({ active: a, over }) => {
    setActive(null);
    if (!over) return;
    const col = where(a.id);
    const to = where(over.id);
    if (col && col === to && a.id !== over.id) {
      const list = view[col];
      save({ ...view, [col]: arrayMove(list, list.indexOf(a.id), list.indexOf(over.id)) });
    } else save(view);
  };
  const hide = (id) => save({ ...view, left: view.left.filter((k) => k !== id), right: view.right.filter((k) => k !== id), hidden: [...view.hidden, id] });
  const show = (id) => save({ ...view, hidden: view.hidden.filter((k) => k !== id), [widgets[id].col === 'right' ? 'right' : 'left']: [...view[widgets[id].col === 'right' ? 'right' : 'left'], id] });

  const tools = canArrange ? (
    <div className="dash-tools">
      {editing ? (
        <>
          <span className="small muted">Drag a card by its bar. Drop it in either column.</span>
          <button type="button" className="btn ghost sm" onClick={() => save(fresh())}><RotateCcw size={14} />Reset</button>
          <button type="button" className="btn sm" onClick={() => setEditing(false)} data-testid="arrange-done"><Check size={14} />Done</button>
        </>
      ) : <button type="button" className="btn ghost sm" onClick={() => setEditing(true)} data-testid="arrange"><LayoutGrid size={14} />Arrange this screen</button>}
    </div>
  ) : null;

  return (
    <DndContext sensors={sensors} collisionDetection={closestCorners} onDragStart={(e) => setActive(e.active.id)} onDragOver={onOver} onDragEnd={onEnd} onDragCancel={() => setActive(null)}>
      {editing && view.hidden.length ? (
        <div className="dash-hidden"><span className="small muted">Hidden cards:</span>{view.hidden.map((k) => <button key={k} type="button" className="btn ghost sm" onClick={() => show(k)}><Eye size={14} />{widgets[k].title}</button>)}</div>
      ) : null}
      <div className={`dash${editing ? ' arranging' : ''}`}>
        <div className="col reveal" style={{ gap: 18 }}>
          {head}
          {tools}
          <Column id="left" items={view.left}>
            {view.left.map((k) => <Card key={k} id={k} title={widgets[k].title} editing={editing} onHide={hide}>{widgets[k].node}</Card>)}
            {editing && !view.left.length ? <div className="dash-empty">Drop cards here</div> : null}
          </Column>
        </div>
        <Column id="right" items={view.right}>
          {view.right.map((k) => <Card key={k} id={k} title={widgets[k].title} editing={editing} onHide={hide}>{widgets[k].node}</Card>)}
          {editing && !view.right.length ? <div className="dash-empty">Drop cards here</div> : null}
        </Column>
      </div>
      <DragOverlay>{active && widgets[active] ? <div className="widget editing overlay"><div className="widget-bar"><GripVertical size={16} /><b>{widgets[active].title}</b></div></div> : null}</DragOverlay>
    </DndContext>
  );
}
