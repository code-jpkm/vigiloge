'use client';
// Lists: vehicles, drivers, transporters, materials and the people who use Vigilode.
import { useEffect, useState } from 'react';
import { api, useMe } from '@/components/api';
import { Plate, Chip, Field, Modal, ErrorText, Seg, useAction } from '@/components/ui';
import { kg, dayTime } from '@/lib/format';
import { confirmAsk } from '@/components/Toaster';
import { Users } from '@/components/People';

const SLOTS = [['FRONT', 'Front'], ['BACK', 'Back'], ['LEFT', 'Left side'], ['RIGHT', 'Right side'], ['TOP', 'Top of the load'], ['MARK', 'Marking on the load top'], ['MOUNT', 'Tracker fixed on the truck'], ['SEAL', 'Seal'], ['SLIP', 'Weighbridge slip'], ['DRIVER', 'Driver']];
const LANG = { hi: 'Hindi', bn: 'Bengali', en: 'English' };
const get = (o, key) => key.split('.').reduce((x, k) => x?.[k], o);
const put = (o, key, v) => { const [a, b] = key.split('.'); return b ? { ...o, [a]: { ...(o[a] || {}), [b]: v } } : { ...o, [key]: v }; };
const expired = (r) => Object.values(r.docs || {}).some((d) => d && +new Date(d) < Date.now());


// For each list: the columns shown and the fields on the form. Field: [key, label, kind, extra]
const TABS = {
  vehicles: {
    label: 'Vehicles', blank: { plate: '', transporterId: '', type: '', tareKg: '', capacityKg: '', docs: {}, notes: '', watch: false, watchReason: '', blacklisted: false, blacklistReason: '' },
    cols: [['Vehicle', (r) => <Plate value={r.plate} />], ['Transporter', (r, x) => x.tname(r.transporterId)], ['Usual empty weight', (r) => (r.tareKg ? kg(r.tareKg) : '')], ['Trips', (r) => `${r.stats?.trips || 0}${r.stats?.flagged ? ` · ${r.stats.flagged} flagged` : ''}`], ['Short so far', (r) => (r.stats?.shortKg ? kg(r.stats.shortKg) : '')], ['', (r) => <>{r.blacklisted ? <Chip kind="red">Blacklisted</Chip> : r.watch ? <Chip kind="amber">Watch-list</Chip> : null}{expired(r) ? <Chip kind="amber">Papers expired</Chip> : null}</>]],
    fields: [['plate', 'Vehicle number', 'text'], ['transporterId', 'Transporter', 'transporter'], ['type', 'Type (tipper, trailer …)', 'text'], ['tareKg', 'Usual empty weight (kg)', 'number'], ['capacityKg', 'Registered laden weight (kg): loading above this is warned', 'number'], ['docs.insurance', 'Insurance valid till', 'date'], ['docs.fitness', 'Fitness certificate valid till', 'date'], ['docs.permit', 'Permit valid till', 'date'], ['docs.pollution', 'Pollution certificate valid till', 'date'], ['notes', 'Notes', 'text'], ['watch', 'Watch-list: load it, but with extra photos, a seal and closer watching', 'check'], ['watchReason', 'Reason for watching', 'text', 'watch'], ['blacklisted', 'Blacklisted: never load this truck', 'check'], ['blacklistReason', 'Reason for blacklisting', 'text', 'blacklisted']],
  },
  drivers: {
    label: 'Drivers', blank: { name: '', phone: '', licenseNo: '', transporterId: '', language: 'hi', watch: false, watchReason: '', blacklisted: false, blacklistReason: '' },
    cols: [['Name', (r) => <b>{r.name}</b>], ['Mobile', (r) => <span className="num">{r.phone}</span>], ['Transporter', (r, x) => x.tname(r.transporterId)], ['Trips', (r) => `${r.stats?.trips || 0}${r.stats?.flagged ? ` · ${r.stats.flagged} flagged` : ''}`], ['Language', (r) => LANG[r.language] || ''], ['Consent', (r) => (r.consent?.at ? <span className="small">{r.consent.method?.toLowerCase().replace('_', ' ')} · {dayTime(r.consent.at)} · {r.consent.byName}</span> : <Chip>not yet</Chip>)], ['', (r) => <>{r.photoId ? <a href={`/api/photos/${r.photoId}`} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}><img src={`/api/photos/${r.photoId}`} alt="" style={{ width: 34, height: 34, borderRadius: 10, objectFit: 'cover', verticalAlign: 'middle', marginRight: 6 }} /></a> : null}{r.blacklisted ? <Chip kind="red">Blacklisted</Chip> : r.watch ? <Chip kind="amber">Watch-list</Chip> : null}</>]],
    fields: [['name', 'Name', 'text'], ['phone', 'Mobile number', 'tel'], ['licenseNo', 'Licence number', 'text'], ['transporterId', 'Transporter', 'transporter'], ['language', 'Language for the trip pass and calls', 'lang'], ['watch', 'Watch-list: his trips get extra photos and closer watching', 'check'], ['watchReason', 'Reason for watching', 'text', 'watch'], ['blacklisted', 'Blacklisted: never load a truck he drives', 'check'], ['blacklistReason', 'Reason for blacklisting', 'text', 'blacklisted']],
  },
  transporters: {
    label: 'Transporters', blank: { name: '', contactPerson: '', phone: '', notes: '' },
    cols: [['Name', (r) => <b>{r.name}</b>], ['Contact', (r) => r.contactPerson], ['Phone', (r) => <span className="num">{r.phone}</span>], ['Notes', (r) => r.notes]],
    fields: [['name', 'Name', 'text'], ['contactPerson', 'Contact person', 'text'], ['phone', 'Phone', 'tel'], ['notes', 'Notes', 'text']],
  },
  materials: {
    label: 'Materials', blank: { name: '', tolerancePct: 0.5, ratePerTonne: '', highValue: false, stopLimitMin: '', photoSlots: [] },
    cols: [['Material', (r) => <b>{r.name}</b>], ['Allowed shortage', (r) => `${r.tolerancePct}%`], ['Rate per tonne', (r) => (r.ratePerTonne ? `₹${r.ratePerTonne.toLocaleString('en-IN')}` : '')], ['Stop limit', (r) => (r.stopLimitMin ? `${r.stopLimitMin} min` : 'general rule')], ['Compulsory photos', (r) => (r.photoSlots?.length ? r.photoSlots.length : '')], ['', (r) => (r.highValue ? <Chip kind="amber">High value</Chip> : null)]],
    fields: [['name', 'Name (Coal, Iron ore fines …)', 'text'], ['tolerancePct', 'Allowed shortage in transit (%)', 'number'], ['ratePerTonne', 'Rate per tonne (₹), to value a shortage', 'number'], ['highValue', 'High-value material: raises the risk level of every trip that carries it', 'check'], ['stopLimitMin', 'Stop limit for this material, in minutes (leave empty to use the general rule)', 'number'], ['photoSlots', 'Photos that are compulsory at loading for this material', 'slots']],
  },
};

// The vehicle registration (RC) or driving licence, as the government record has it, through your provider.
function RecordCheck({ init, onClose }) {
  const [f, setF] = useState(init);
  const [r, setR] = useState(null);
  const [run, busy, error] = useAction();
  return (
    <Modal title="Check with the government record" onClose={onClose}>
      <div className="col">
        <Seg value={f.type} onChange={(type) => { setF({ ...f, type }); setR(null); }} options={[['RC', 'Vehicle (RC)'], ['DL', 'Driving licence']]} />
        <Field label={f.type === 'DL' ? 'Licence number' : 'Vehicle number'}><input type="text" value={f.number} onChange={(e) => setF({ ...f, number: e.target.value.toUpperCase() })} /></Field>
        <ErrorText>{error}</ErrorText>
        <button className="btn amber" disabled={busy || f.number.trim().length < 6} onClick={() => run(async () => setR(await api('/api/admin/verify', { method: 'POST', body: f })))}>Check</button>
        {r ? (
          <div className={`card tight ${r.valid === false || r.blacklisted ? 'flag' : 'ok'}`}>
            <p><b>{r.valid === false ? 'Not valid' : r.blacklisted ? 'Blacklisted' : 'Valid'}</b>{r.owner ? ` · ${r.owner}` : ''}</p>
            {r.fitnessUpto ? <p className="small">Fitness up to {r.fitnessUpto}</p> : null}
            {r.insuranceUpto ? <p className="small">Insurance up to {r.insuranceUpto}</p> : null}
            {r.permitUpto ? <p className="small">Permit up to {r.permitUpto}</p> : null}
            {r.licenceUpto ? <p className="small">Licence valid up to {r.licenceUpto}</p> : null}
          </div>
        ) : null}
      </div>
    </Modal>
  );
}

export default function Lists() {
  const me = useMe();
  const manager = me.user.role === 'MANAGER';
  const [tab, setTab] = useState('vehicles');
  const [items, setItems] = useState(null);
  const [transporters, setTransporters] = useState([]);
  const [sites, setSites] = useState([]);
  const [form, setForm] = useState(null);
  const [check, setCheck] = useState(null);
  const [run, busy, error, setError] = useAction();
  const def = TABS[tab];

  const load = async () => {
    if (!def) return;
    setItems(null);
    const r = await api(`/api/admin/${tab}`);
    setItems(r.items);
  };
  useEffect(() => {
    api('/api/admin/transporters').then((r) => setTransporters(r.items)).catch(() => {});
    api('/api/admin/sites').then((r) => setSites(r.items)).catch(() => {});
  }, []);
  useEffect(() => { setError(''); load().catch((e) => setError(e.message)); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [tab]);

  const helpers = { tname: (id) => transporters.find((t) => t._id === id)?.name || '' };
  const save = () => run(async () => {
    await api(`/api/admin/${tab}${form._id ? `/${form._id}` : ''}`, { method: form._id ? 'PUT' : 'POST', body: form });
    setForm(null);
    await load();
    if (tab === 'transporters') api('/api/admin/transporters').then((r) => setTransporters(r.items));
  });
  const remove = () => run(async () => {
    if (!(await confirmAsk('Remove this from the list? Past trips keep their records.', 'Remove', true))) return;
    await api(`/api/admin/${tab}/${form._id}`, { method: 'DELETE', body: {} });
    setForm(null);
    await load();
  });

  return (
    <main className="page">
      <div className="page-head"><h1>Lists and <em>people</em></h1>{me.config.adapters?.verify ? <button type="button" className="btn ghost" onClick={() => setCheck({ type: tab === 'drivers' ? 'DL' : 'RC', number: '' })}>Check with the government record</button> : null}</div>
      {check ? <RecordCheck init={check} onClose={() => setCheck(null)} /> : null}
      <div className="tabs">
        {Object.entries(TABS).filter(([k]) => !manager || ['vehicles', 'drivers'].includes(k)).map(([k, v]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{v.label}</button>)}
        {!manager ? <button className={tab === 'users' ? 'on' : ''} onClick={() => setTab('users')}>People</button> : null}
      </div>
      {tab === 'users' ? <Users sites={sites} transporters={transporters} /> : (
        <>
          <div className="row" style={{ marginBottom: 10 }}>
            <p className="muted small grow">{tab === 'vehicles' ? 'Trucks are added by themselves the first time they are scanned at loading. Use this list to blacklist a truck or fix its details.' : tab === 'drivers' ? 'Drivers are added by themselves from the loading screen. Use this list to blacklist a driver.' : ''}</p>
            {!manager ? <button className="btn amber" onClick={() => { setError(''); setForm({ ...def.blank }); }}>+ Add</button> : null}
          </div>
          {!form ? <ErrorText>{error}</ErrorText> : null}
          <div className="card scroll-x" style={{ padding: 0 }}>
            <table className="t">
              <thead><tr>{def.cols.map(([h]) => <th key={h}>{h}</th>)}</tr></thead>
              <tbody>{(items || []).map((r) => <tr key={r._id} className="click" onClick={() => { setError(''); setForm({ ...def.blank, ...r }); }}>{def.cols.map(([h, fn]) => <td key={h}>{fn(r, helpers)}</td>)}</tr>)}</tbody>
            </table>
            {items && !items.length ? <p className="empty">Nothing here yet.</p> : null}
            {!items ? <p className="empty">Loading…</p> : null}
          </div>
        </>
      )}
      {form && def ? (
        <Modal title={`${form._id ? 'Change' : 'Add'}: ${def.label}`} onClose={() => setForm(null)}>
          <div className="col">
            {def.fields.filter(([, , , onlyIf]) => !onlyIf || form[onlyIf]).map(([key, label, kind]) => {
              if (kind === 'check') return <label key={key} className="check"><input type="checkbox" checked={!!form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.checked })} /> {label}</label>;
              if (kind === 'date') return <Field key={key} label={label}><input type="date" value={String(get(form, key) || '').slice(0, 10)} onChange={(e) => setForm(put(form, key, e.target.value))} /></Field>;
              if (kind === 'lang') return <Field key={key} label={label}><select value={form[key] || 'hi'} onChange={(e) => setForm({ ...form, [key]: e.target.value })}>{Object.entries(LANG).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>;
              if (kind === 'slots') return <div key={key} className="field"><span>{label}</span><div className="row gap-s">{SLOTS.map(([k, l]) => { const on = (form[key] || []).includes(k); return <button key={k} type="button" className={`btn sm ${on ? '' : 'ghost'}`} onClick={() => setForm({ ...form, [key]: on ? form[key].filter((x) => x !== k) : [...(form[key] || []), k] })}>{l}</button>; })}</div></div>;
              if (kind === 'transporter') return <Field key={key} label={label}><select value={form[key] || ''} onChange={(e) => setForm({ ...form, [key]: e.target.value })}><option value="">Not set</option>{transporters.map((t) => <option key={t._id} value={t._id}>{t.name}</option>)}</select></Field>;
              return <Field key={key} label={label}><input type={kind === 'number' ? 'number' : kind} className={kind === 'text' ? '' : 'num'} value={form[key] ?? ''} onChange={(e) => setForm({ ...form, [key]: e.target.value })} /></Field>;
            })}
            <ErrorText>{error}</ErrorText>
            <div className="row">
              <button className="btn grow" disabled={busy} onClick={save}>Save</button>
              {form._id ? <button className="btn ghost" style={{ color: 'var(--red)' }} disabled={busy} onClick={remove}>Remove</button> : null}
            </div>
          </div>
        </Modal>
      ) : null}
    </main>
  );
}
