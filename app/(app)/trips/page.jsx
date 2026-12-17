'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api } from '@/components/api';
import { Plate, Chip, StatusChip, Seg } from '@/components/ui';
import { dayTime, kg } from '@/lib/format';
import DataTable from '@/components/DataTable';

export default function Trips() {
  const router = useRouter();
  const [scope, setScope] = useState('active');
  const [flagged, setFlagged] = useState(false);
  const [q, setQ] = useState('');
  const [items, setItems] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const t = setTimeout(() => {
      api(`/api/trips?scope=${scope}${flagged ? '&flagged=1' : ''}&q=${encodeURIComponent(q)}&limit=200`).then((r) => { setItems(r.items); setError(''); }).catch((e) => setError(e.message));
    }, 250);
    return () => clearTimeout(t);
  }, [scope, flagged, q]);

  return (
    <main className="page">
      <div className="page-head">
        <h1>Every <em>trip</em></h1>
        <div className="row">
          <Seg value={scope} onChange={setScope} options={[['active', 'Running'], ['done', 'Finished'], ['all', 'All']]} />
          <label className="check" style={{ padding: '8px 12px' }}><input type="checkbox" checked={flagged} onChange={(e) => setFlagged(e.target.checked)} /> Flagged only</label>
          <input type="search" placeholder="Vehicle or trip number" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 220 }} />
        </div>
      </div>
      {error ? <p className="err">{error}</p> : null}
      <DataTable id="trips" csvName="trips" rows={items} loading={!items && !error} onRow={(t) => router.push(`/trips/${t._id}`)} empty="No trips match." rowClass={(t) => (t.flagged ? 'row-flag' : '')} columns={[
        { key: 'tripNo', label: 'Trip', nowrap: true, className: 'num' },
        { key: 'plate', label: 'Vehicle', cell: (t) => <Plate value={t.plate} /> },
        { key: 'status', label: 'Status', nowrap: true, value: (t) => `${t.status}${t.flagged ? ' flagged' : ''}`, cell: (t) => <><StatusChip status={t.status} /> {t.flagged ? <Chip kind="red">Flagged</Chip> : null} {t.sim ? <Chip>practice</Chip> : null}</> },
        { key: 'route', label: 'From → To', value: (t) => `${t.fromName} → ${t.toName}` },
        { key: 'materialName', label: 'Material' },
        { key: 'transporterName', label: 'Transporter', hidden: true },
        { key: 'driverName', label: 'Driver', hidden: true },
        { key: 'loaded', label: 'Loaded', right: true, nowrap: true, value: (t) => t.weights?.netKg ?? null, cell: (t) => kg(t.weights?.netKg) },
        { key: 'short', label: 'Short', right: true, nowrap: true, value: (t) => (t.unload?.at ? t.unload.shortKg : null), csv: (t) => (t.unload?.at ? t.unload.shortKg : ''), cell: (t) => (t.unload?.at ? <span style={{ color: t.unload?.withinTolerance === false ? 'var(--red)' : undefined }}>{kg(t.unload.shortKg)} ({t.unload.shortPct}%)</span> : '') },
        { key: 'startedAt', label: 'Started', nowrap: true, value: (t) => (t.startedAt ? new Date(t.startedAt) : null), csv: (t) => (t.startedAt ? dayTime(t.startedAt) : ''), cell: (t) => dayTime(t.startedAt) },
        { key: 'stops', label: 'Stops', right: true, value: (t) => t.counts?.stops || 0 },
      ]} />
    </main>
  );
}
