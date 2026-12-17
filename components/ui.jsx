'use client';
import { isValidElement, useEffect, useState } from 'react';
import { formatPlate } from '@/lib/plates';
import { STATUS } from '@/lib/format';

export function Plate({ value, large }) {
  return (
    <span className={`plate${large ? ' lg' : ''}`} aria-label={`Vehicle ${formatPlate(value)}`}>
      <b>IND</b>
      <span>{formatPlate(value)}</span>
    </span>
  );
}

export const Chip = ({ kind = '', children }) => <span className={`chip ${kind}`}>{children}</span>;

export function StatusChip({ status }) {
  const [label, color] = STATUS[status] || [status, ''];
  return <Chip kind={color}>{label}</Chip>;
}

// A real <label> only around one plain input. Around button groups, photo pickers and other compound
// content it is a <div>, because a click anywhere inside a <label> also presses the first control in it.
export function Field({ label, hint, children }) {
  const simple = isValidElement(children) && ['input', 'select', 'textarea'].includes(children.type);
  const Tag = simple ? 'label' : 'div';
  return (
    <Tag className="field">
      <span>{label}</span>
      {children}
      {hint ? <small>{hint}</small> : null}
    </Tag>
  );
}

export function Modal({ title, onClose, wide, children }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose?.(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="modal-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose?.(); }}>
      <div className={`modal${wide ? ' wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="row" style={{ justifyContent: 'space-between', marginBottom: 12 }}>
          <h2>{title}</h2>
          {onClose ? <button className="btn ghost sm" onClick={onClose}>Close</button> : null}
        </div>
        {children}
      </div>
    </div>
  );
}

export function Seg({ value, onChange, options }) {
  return (
    <div className="seg" role="group">
      {options.map((o) => {
        const [v, label, color] = Array.isArray(o) ? o : [o, o];
        return (
          <button key={String(v)} type="button" className={value === v ? `on ${color || ''}` : ''} onClick={() => onChange(v)}>{label}</button>
        );
      })}
    </div>
  );
}

export function YesNo({ label, value, onChange }) {
  return (
    <div className="field">
      <span>{label}</span>
      <Seg value={value} onChange={onChange} options={[[true, 'Yes', 'green'], [false, 'No', 'red']]} />
    </div>
  );
}

export const ErrorText = ({ children }) => (children ? <p className="err" role="alert">{children}</p> : null);

/** Runs an async action with busy and error state. Returns [run, busy, error, setError]. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const run = async (fn) => {
    setBusy(true);
    setError('');
    try {
      return await fn();
    } catch (e) {
      setError(e.message || 'Something went wrong.');
      return undefined;
    } finally {
      setBusy(false);
    }
  };
  return [run, busy, error, setError];
}

/** Re-renders every `ms` so "12 min ago" style text stays current. */
export function useTicker(ms = 15000) {
  const [, set] = useState(0);
  useEffect(() => {
    const t = setInterval(() => set((n) => n + 1), ms);
    return () => clearInterval(t);
  }, [ms]);
}

/** Page heading in the house style: bold words, then one italic serif word. */
export function PageHead({ title, accent, note, tag, tagKind = '', children }) {
  return (
    <div className="page-head">
      <div>
        {tag || note ? <div className="hero-note">{tag ? <span className={`pilltag ${tagKind}`}><i />{tag}</span> : null}{note ? <span>{note}</span> : null}</div> : null}
        <h1>{title} {accent ? <em>{accent}</em> : null}</h1>
      </div>
      {children ? <div className="row no-print">{children}</div> : null}
    </div>
  );
}

/** A number card: icon and label on top, the big figure, a small chart, and one line under it. */
export function Stat({ icon, label, value, unit, chart, foot, kind = '' }) {
  return (
    <div className={`card lift stat ${kind}`}>
      <div className="top"><span className="ico">{icon}</span>{label}</div>
      <div className="mid"><div className="big">{value}{unit ? <small>{unit}</small> : null}</div>{chart}</div>
      <div className="foot">{foot}</div>
    </div>
  );
}

export const initials = (name) => String(name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
