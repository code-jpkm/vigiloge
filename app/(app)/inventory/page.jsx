'use client';
// What material has come in, what is on the way, what went out, and what is left, site by site.
import { useEffect, useState } from 'react';
import { Boxes, Download, PackagePlus, Truck } from 'lucide-react';
import { api, useMe } from '@/components/api';
import { Field, Modal, ErrorText, Seg, useAction } from '@/components/ui';
import { toast } from '@/components/Toaster';
import { dayTime } from '@/lib/format';

const t = (kg) => `${(Math.round((kg || 0) / 100) / 10).toLocaleString('en-IN')} t`;

function Entry({ sites, materials, onClose, onSaved }) {
  const [f, setF] = useState({ kind: 'ISSUED', siteId: sites[0]?.siteId || '', materialId: materials[0]?._id || '', tonnes: '', note: '' });
  const [run, busy, error] = useAction();
  return (
    <Modal title="Stock entry" onClose={onClose}>
      <div className="col">
        <Seg value={f.kind} onChange={(kind) => setF({ ...f, kind })} options={[['ISSUED', 'Issued or used'], ['OPENING', 'Opening stock'], ['ADJUST', 'Correction (+ or -)']]} />
        <div className="grid g2">
          <Field label="Site"><select value={f.siteId} onChange={(e) => setF({ ...f, siteId: e.target.value })}>{sites.map((s) => <option key={s.siteId} value={s.siteId}>{s.name}</option>)}</select></Field>
          <Field label="Material"><select value={f.materialId} onChange={(e) => setF({ ...f, materialId: e.target.value })}>{materials.map((m) => <option key={m._id} value={m._id}>{m.name}</option>)}</select></Field>
        </div>
        <Field label="Tonnes"><input type="number" className="num" value={f.tonnes} onChange={(e) => setF({ ...f, tonnes: e.target.value })} data-testid="stock-tonnes" /></Field>
        <Field label="Note" hint="For example: issued to kiln 2, physical count on 1 December"><input type="text" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
        <ErrorText>{error}</ErrorText>
        <button className="btn amber" disabled={busy || !f.tonnes} onClick={() => run(async () => { await api('/api/inventory/move', { method: 'POST', body: f }); toast('Stock entry saved.'); onSaved(); })} data-testid="stock-save">Save</button>
      </div>
    </Modal>
  );
}

export default function Inventory() {
  const me = useMe();
  const [d, setD] = useState(null);
  const [entry, setEntry] = useState(false);
  const [error, setError] = useState('');
  const load = () => api('/api/inventory').then(setD).catch((e) => setError(e.message));
  useEffect(() => { load(); }, []);
  const canEnter = ['OWNER', 'ADMIN', 'MANAGER', 'SUPERVISOR'].includes(me.user.role);
  const maxDay = Math.max(1, ...(d?.daily || []).map((x) => x.kg));
  return (
    <main className="page">
      <div className="page-head row"><div className="grow"><h1><Boxes size={28} style={{ verticalAlign: -4, color: 'var(--primary)' }} /> Inventory</h1><p className="muted small">Received comes from completed trips (weighed at your gate); sent from trips that left; issued, opening stock and corrections are typed here.</p></div>{canEnter ? <button className="btn amber" onClick={() => setEntry(true)} data-testid="stock-entry"><PackagePlus size={16} />Stock entry</button> : null}</div>
      {error ? <p className="err">{error}</p> : null}
      {!d ? <div className="skel-card" style={{ minHeight: 300 }} /> : (
        <div className="col" style={{ gap: 18 }}>
          {d.daily?.length ? (
            <div className="card">
              <h2 style={{ marginBottom: 10 }}>Received per day, last 30 days</h2>
              <div className="bars">{d.daily.map((x) => <div key={x._id} title={`${x._id}: ${t(x.kg)} in ${x.n} trucks`}><i style={{ height: `${(x.kg / maxDay) * 100}%` }} /><small>{x._id.slice(8)}</small></div>)}</div>
            </div>
          ) : null}
          {d.sites.map((s) => (
            <div key={s.siteId} className="card col gap-s">
              <div className="row"><h2 className="grow">{s.name}</h2><a className="btn ghost sm" href={`/api/inventory/ledger.csv?siteId=${s.siteId}&days=90`}><Download size={14} />Stock ledger (Excel)</a></div>
              {!s.materials.length ? <p className="muted small">No material in or out yet.</p> : (
                <div className="scroll-x">
                  <table className="t">
                    <thead><tr><th>Material</th><th className="right">In stock now</th><th className="right">Received</th><th className="right">On the way here</th><th className="right">Sent out</th><th className="right">Issued / used</th><th className="right">Opening</th><th className="right">Lost on the way</th><th>Last receipt</th></tr></thead>
                    <tbody>{s.materials.map((m) => (
                      <tr key={m.materialId}>
                        <td><b>{m.material}</b></td>
                        <td className="right num">{!m.opening && !m.receivedKg ? <span className="small muted">enter opening stock</span> : <b style={{ fontSize: '1.05rem', color: m.balanceKg < 0 ? 'var(--red)' : undefined }}>{t(m.balanceKg)}</b>}</td>
                        <td className="right num">{t(m.receivedKg)}<div className="small muted">{m.receivedTrips} trucks</div></td>
                        <td className="right num">{m.transitTrucks ? <>{t(m.transitKg)}<div className="small muted"><Truck size={12} style={{ verticalAlign: -2 }} /> {m.transitTrucks}</div></> : '—'}</td>
                        <td className="right num">{m.sentKg ? t(m.sentKg) : '—'}</td>
                        <td className="right num">{m.issuedKg ? t(m.issuedKg) : '—'}</td>
                        <td className="right num">{m.opening ? t(m.opening) : '—'}</td>
                        <td className="right num" style={{ color: m.shortKg ? 'var(--red)' : undefined }}>{m.shortKg ? t(m.shortKg) : '—'}</td>
                        <td className="small">{m.lastReceipt ? dayTime(m.lastReceipt) : '—'}</td>
                      </tr>
                    ))}</tbody>
                  </table>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      {entry && d ? <Entry sites={d.sites} materials={d.materials} onClose={() => setEntry(false)} onSaved={() => { setEntry(false); load(); }} /> : null}
    </main>
  );
}
