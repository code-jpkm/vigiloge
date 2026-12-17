'use client';
// Short messages that slide in at the corner and go away by themselves ("Saved", "Patrol sent"),
// and a tidy question box that replaces the browser's grey prompt window.
// Call toast('Saved') or ask({ title, label, min }) from anywhere; <Toaster /> sits once in the layout.
import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, AlertTriangle, XCircle } from 'lucide-react';

export function toast(text, kind = 'ok') {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('vgl-toast', { detail: { text: String(text || ''), kind } }));
}

/** Asks for a short text. Resolves to the text, or null when the person cancels. */
export function ask({ title, label = '', hint = '', min = 0, okText = 'OK', initial = '', danger = false } = {}) {
  return new Promise((resolve) => {
    window.dispatchEvent(new CustomEvent('vgl-ask', { detail: { title, label, hint, min, okText, initial, danger, resolve } }));
  });
}

/** Asks yes or no. */
export const confirmAsk = (title, okText = 'Yes', danger = false) => ask({ title, okText, min: -1, danger }).then((v) => v !== null);

export default function Toaster() {
  const [items, setItems] = useState([]);
  const [q, setQ] = useState(null);
  const [text, setText] = useState('');
  const box = useRef(null);
  useEffect(() => {
    const onToast = (e) => {
      const id = Math.random().toString(36).slice(2);
      setItems((x) => [...x.slice(-3), { id, ...e.detail }]);
      setTimeout(() => setItems((x) => x.filter((y) => y.id !== id)), e.detail.kind === 'error' ? 6500 : 3800);
    };
    const onAsk = (e) => { setText(e.detail.initial || ''); setQ(e.detail); };
    window.addEventListener('vgl-toast', onToast);
    window.addEventListener('vgl-ask', onAsk);
    return () => { window.removeEventListener('vgl-toast', onToast); window.removeEventListener('vgl-ask', onAsk); };
  }, []);
  useEffect(() => { if (q) setTimeout(() => box.current?.focus(), 30); }, [q]);
  const done = (v) => { q?.resolve(v); setQ(null); };
  const yesNo = q?.min === -1;
  const ok = yesNo || text.trim().length >= (q?.min || 0);
  return (
    <>
      <div className="toasts" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`}>
            {t.kind === 'error' ? <XCircle size={18} /> : t.kind === 'warn' ? <AlertTriangle size={18} /> : <CheckCircle2 size={18} />}
            <span>{t.text}</span>
          </div>
        ))}
      </div>
      {q ? (
        <div className="modal-bg" onMouseDown={(e) => { if (e.target === e.currentTarget) done(null); }}>
          <form className="modal ask" onSubmit={(e) => { e.preventDefault(); if (ok) done(yesNo ? 'yes' : text.trim()); }} onKeyDown={(e) => { if (e.key === 'Escape') done(null); }}>
            <h2>{q.title}</h2>
            {!yesNo ? (
              <label className="field">
                {q.label ? <span>{q.label}</span> : null}
                <textarea ref={box} value={text} onChange={(e) => setText(e.target.value)} rows={3} data-testid="ask-text" />
                <small className="muted">{q.hint || (q.min > 0 ? `At least ${q.min} characters.` : '')}</small>
              </label>
            ) : null}
            <div className="row">
              <button type="button" className="btn ghost grow" onClick={() => done(null)}>Cancel</button>
              <button ref={yesNo ? box : undefined} type="submit" className={`btn grow ${q.danger ? 'red' : 'amber'}`} disabled={!ok} data-testid="ask-ok">{q.okText}</button>
            </div>
          </form>
        </div>
      ) : null}
    </>
  );
}
