'use client';
// Gate board: put this on a big screen at the unloading gate. Trucks on the way, nearest first,
// with flagged trucks impossible to miss.
import { useEffect, useState } from 'react';
import { api } from '@/components/api';
import { Plate, Chip, PageHead, useTicker } from '@/components/ui';
import { clock, kg } from '@/lib/format';

export default function Board() {
  const [items, setItems] = useState(null);
  const [error, setError] = useState('');
  useTicker(30000);
  useEffect(() => {
    const load = () => api('/api/trips?scope=incoming&practice=0&site=to&limit=60').then((r) => { setItems(r.items); setError(''); }).catch((e) => setError(e.message));
    load();
    const t = setInterval(load, 15000);
    return () => clearInterval(t);
  }, []);
  const order = { ARRIVED: 0, RECEIVED: 1, RUNNING: 2 };
  const rows = (items || []).slice().sort((a, b) => order[a.status] - order[b.status] || +new Date(a.etaAt || 0) - +new Date(b.etaAt || 0));
  const flagged = rows.filter((t) => t.flagged).length;
  return (
    <main className="page">
      <PageHead title="Trucks coming to" accent="this gate" tag={flagged ? `${flagged} flagged: check deeply` : 'No flagged truck'} tagKind={flagged ? 'red' : 'green'} note="Refreshes by itself every 15 seconds." />
      {error ? <p className="err">{error}</p> : null}
      {items && !rows.length ? <p className="empty">No truck is on the way.</p> : null}
      <div className="col" style={{ gap: 12 }}>
        {rows.map((t) => {
          const mins = t.etaAt ? Math.round((+new Date(t.etaAt) - Date.now()) / 60000) : null;
          return (
            <div key={t._id} className={`board-row ${t.flagged ? 'flag' : ''}`}>
              <Plate value={t.plate} large />
              <div>
                <div style={{ fontWeight: 800, fontSize: '1.15rem' }}>{t.flagged ? 'FLAGGED — do not unload before inspection' : t.materialName}</div>
                <div className="muted">From {t.fromName} · {t.materialName} · <span className="num">{kg(t.weights?.netKg)}</span> · {t.driverName} · tracker {t.deviceCode}</div>
              </div>
              <div style={{ textAlign: 'right' }}>
                {t.status === 'RUNNING' ? <><div className="eta">{mins == null ? '—' : mins > 0 ? `${mins} min` : 'due'}</div><div className="muted small">expected {clock(t.etaAt)}</div></> : null}
                {t.status === 'ARRIVED' ? <><div className="eta">AT GATE</div><div className="muted small">since {clock(t.arrival?.at)}</div></> : null}
                {t.status === 'RECEIVED' ? <><div className="eta">UNLOADING</div><div className="muted small">{t.blockers?.length ? `${t.blockers.length} step${t.blockers.length > 1 ? 's' : ''} left` : 'ready to complete'}</div></> : null}
                {!t.flagged ? <Chip kind={t.status === 'RUNNING' ? 'blue' : 'green'}>{t.status === 'RUNNING' ? 'On the way' : t.status === 'ARRIVED' ? 'Arrived' : 'Unloading'}</Chip> : null}
              </div>
            </div>
          );
        })}
      </div>
    </main>
  );
}
