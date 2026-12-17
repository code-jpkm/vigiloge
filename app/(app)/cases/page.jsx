'use client';
// Incident cases: each serious event kept as one file, from the first alert to how it ended.
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { api } from '@/components/api';
import { Plate, Chip, PageHead, Seg } from '@/components/ui';
import { dayTime, kg, rupees, CASE_OUTCOME as OUTCOME } from '@/lib/format';

export default function Cases() {
  const [items, setItems] = useState(null);
  const [show, setShow] = useState('open');
  const [error, setError] = useState('');
  useEffect(() => { api(`/api/cases${show === 'open' ? '?status=open' : ''}`).then((r) => setItems(r.items)).catch((e) => setError(e.message)); }, [show]);
  const lost = (items || []).reduce((s, c) => s + (c.lossKg || 0), 0);
  return (
    <main className="page" style={{ maxWidth: 1080 }}>
      <PageHead title="Incident" accent="cases" note="Open a case from a trip sheet when an event is serious enough to follow up, claim or report to the police.">
        <Seg value={show} onChange={setShow} options={[['open', 'Open'], ['all', 'All']]} />
      </PageHead>
      {error ? <p className="err">{error}</p> : null}
      {!items ? <p className="empty">Loading…</p> : null}
      {items && !items.length ? <p className="empty">{show === 'open' ? 'No open cases.' : 'No cases yet.'}</p> : null}
      {items?.length && show === 'all' ? <p className="small muted" style={{ marginBottom: 10 }}>{items.length} cases · {kg(lost)} recorded as lost</p> : null}
      <div className="col">
        {(items || []).map((c) => (
          <Link key={c._id} href={`/cases/${c._id}`} className="card lift col" style={{ gap: 8, textDecoration: 'none', color: 'inherit' }}>
            <div className="row"><Plate value={c.plate} /><b className="num">{c.caseNo}</b><span className="num muted small">{c.tripNo}</span><span className="grow" />{c.status === 'OPEN' ? <Chip kind="amber">Open</Chip> : <Chip kind={OUTCOME[c.outcome]?.[1]}>{OUTCOME[c.outcome]?.[0] || 'Closed'}</Chip>}</div>
            <p style={{ fontWeight: 700 }}>{c.title}</p>
            <p className="small muted">Opened by {c.openedByName} · {dayTime(c.openedAt)} · {c.notes?.length || 0} notes{c.lossKg ? ` · ${kg(c.lossKg)} lost` : ''}{c.lossRs ? ` · ${rupees(c.lossRs)}` : ''}{c.firNo ? ` · police ref ${c.firNo}` : ''}</p>
          </Link>
        ))}
      </div>
    </main>
  );
}
