'use client';
import { useEffect, useState } from 'react';
import { api } from '@/components/api';
import { Chip, ErrorText } from '@/components/ui';
import { dayTime } from '@/lib/format';
import DataTable from '@/components/DataTable';

export default function ActivityLog() {
  const [items, setItems] = useState([]);
  const [more, setMore] = useState(true);
  const [check, setCheck] = useState(null);
  const [error, setError] = useState('');

  const load = async (before) => {
    try {
      const r = await api(`/api/admin/audit?limit=100${before ? `&before=${before}` : ''}`);
      setItems((x) => (before ? [...x, ...r.items] : r.items));
      setMore(r.items.length === 100);
    } catch (e) {
      setError(e.message);
    }
  };
  useEffect(() => { load(); }, []);
  const verify = async () => {
    setCheck({ busy: true });
    try { setCheck(await api('/api/admin/audit/verify')); } catch (e) { setCheck({ ok: false, reason: e.message }); }
  };

  return (
    <main className="page">
      <div className="page-head">
        <div>
          <h1>Activity <em>log</em></h1>
          <p className="muted small">Every sign-in, change, trip step and alert decision. Records are chained together, so an edited or deleted record shows up in the check.</p>
        </div>
        <button className="btn" onClick={verify} disabled={check?.busy}>Check the log has not been tampered with</button>
      </div>
      {check && !check.busy ? (
        <div className={`banner ${check.ok ? 'green' : 'red'}`} style={{ marginBottom: 12 }}>
          {check.ok ? `All ${check.count} records are intact.` : `The log is broken at record ${check.brokenAt ?? '?'}. ${check.reason || ''}`}
        </div>
      ) : null}
      <ErrorText>{error}</ErrorText>
      <DataTable id="audit" csvName="activity-log" rows={items} page={200} empty="Nothing yet." columns={[
        { key: 'seq', label: '#', className: 'num small muted', value: (r) => r.seq },
        { key: 'at', label: 'When', nowrap: true, value: (r) => new Date(r.at), csv: (r) => dayTime(r.at), cell: (r) => <span className="small">{dayTime(r.at)}</span> },
        { key: 'who', label: 'Who', nowrap: true, value: (r) => `${r.userName} ${r.role || ''}`, cell: (r) => <span className="small"><b>{r.userName}</b> <span className="muted">{r.role}</span></span> },
        { key: 'action', label: 'What', value: (r) => String(r.action).replace(/_/g, ' '), cell: (r) => <Chip>{String(r.action).replace(/_/g, ' ')}</Chip> },
        { key: 'summary', label: 'Details', className: 'small' },
        { key: 'ip', label: 'From address', hidden: true, className: 'small num' },
      ]} />
      {more && items.length ? <p style={{ marginTop: 12 }}><button className="btn ghost" onClick={() => load(items[items.length - 1].seq)}>Show older</button></p> : null}
    </main>
  );
}
