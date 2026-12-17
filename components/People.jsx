'use client';
// The people who use Vigilode: add, change, switch off, remove, new passwords, unlock, and the phone and
// two-step security of each one. Used by the People screen and the Lists and people screen.
import { useEffect, useMemo, useState } from 'react';
import { UserPlus, Pencil, KeyRound, ShieldCheck, Trash2, LockOpen, Search } from 'lucide-react';
import { api, useMe } from '@/components/api';
import { Chip, Field, Modal, ErrorText, Seg, useAction, initials } from '@/components/ui';
import { ago, ROLE_NAME } from '@/lib/format';
import { confirmAsk, toast } from '@/components/Toaster';

export const ROLE_HELP = {
  OWNER: 'Everything, including rules and other admins',
  ADMIN: 'Lists, places, trackers, people, rules',
  MANAGER: 'Sees everything, reports, blacklists trucks and drivers, cancels trips',
  SUPERVISOR: 'Runs one or more sites: loading, unloading and that site’s numbers',
  CONTROL: 'Control room (tracking): map, alerts, calls, patrol',
  LOADER: 'Loading point: creates and starts trips',
  RECEIVER: 'Unloading point: receives, inspects, weighs',
  PATROL: 'Goes to a stopped truck and reports from the spot',
  TRANSPORTER: 'Sees only their own trucks and recoveries',
  AUDITOR: 'Can see everything, change nothing',
};

function PasswordChoice({ f, setF }) {
  return (
    <>
      <Field label="Password"><Seg value={f.pwMode} onChange={(pwMode) => setF({ ...f, pwMode })} options={[['temp', 'Make a temporary one'], ['own', 'I will choose it']]} /></Field>
      {f.pwMode === 'own' ? (
        <>
          <Field label="Password" hint="At least 6 characters"><input type="text" value={f.password || ''} onChange={(e) => setF({ ...f, password: e.target.value })} autoComplete="new-password" data-testid="pp-password" /></Field>
          <label className="check"><input type="checkbox" checked={f.mustChange !== false} onChange={(e) => setF({ ...f, mustChange: e.target.checked })} /> Ask them to choose their own password at first sign-in</label>
        </>
      ) : null}
    </>
  );
}

export function Users({ sites, transporters }) {
  const me = useMe();
  const [items, setItems] = useState(null);
  const [form, setForm] = useState(null);
  const [temp, setTemp] = useState(null);
  const [resetFor, setResetFor] = useState(null);
  const [extra, setExtra] = useState(null);
  const [q, setQ] = useState('');
  const [roleF, setRoleF] = useState('');
  const [run, busy, error, setError] = useAction();
  const load = () => api('/api/admin/users').then((r) => setItems(r.items)).catch((e) => setError(e.message));
  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);
  const mayEdit = ['OWNER', 'ADMIN'].includes(me.user.role);
  const roles = Object.keys(ROLE_HELP).filter((r) => me.user.role === 'OWNER' || !['OWNER', 'ADMIN'].includes(r));
  const needsSites = ['LOADER', 'RECEIVER', 'SUPERVISOR'].includes(form?.role);
  const counts = useMemo(() => (items || []).reduce((m, u) => ({ ...m, [u.role]: (m[u.role] || 0) + 1 }), {}), [items]);
  const shown = (items || []).filter((u) => (!roleF || u.role === roleF) && (!q || `${u.name} ${u.username} ${u.phone || ''}`.toLowerCase().includes(q.toLowerCase())));
  const place = (u) => (u.role === 'TRANSPORTER' ? transporters.find((t) => t._id === u.transporterId)?.name || 'a removed transporter' : ['LOADER', 'RECEIVER', 'SUPERVISOR'].includes(u.role) ? (u.siteIds?.length ? u.siteIds.map((s) => sites.find((x) => x._id === s)?.name || 'a removed place').join(', ') : 'every site') : '');

  const save = () => run(async () => {
    const body = { ...form };
    if (!form._id && form.pwMode !== 'own') delete body.password;
    const r = await api(`/api/admin/users${form._id ? `/${form._id}` : ''}`, { method: form._id ? 'PUT' : 'POST', body });
    if (r.tempPassword && form.pwMode !== 'own') setTemp({ username: r.item.username, password: r.tempPassword });
    else toast(form._id ? 'Saved.' : `${r.item.name} added. They sign in as ${r.item.username}.`);
    setForm(null);
    await load();
  });
  const remove = (u) => run(async () => {
    if (!(await confirmAsk(`Remove ${u.name} (${u.username}) for good? They cannot sign in any more. Their name stays on the trips and records they made. To stop them only for a while, switch the account off instead.`, 'Remove', true))) return;
    await api(`/api/admin/users/${u._id}`, { method: 'DELETE' });
    toast(`${u.name} removed.`);
    await load();
  });
  const unlock = (u) => run(async () => { await api(`/api/admin/users/${u._id}/unlock`, { method: 'POST', body: {} }); toast(`${u.name} can sign in again.`); await load(); });
  const act = (path, body, ask) => run(async () => {
    if (ask && !(await confirmAsk(ask, 'Yes, go ahead', true))) return;
    await api(`/api/admin/users/${extra._id}/${path}`, { method: 'POST', body: body || {} });
    setExtra(null);
    await load();
  });

  return (
    <>
      <div className="row people-tools" style={{ marginBottom: 12, gap: 10, flexWrap: 'wrap' }}>
        <div className="searchbox"><Search size={16} /><input type="search" placeholder="Name, username or phone" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <div className="seg sm">
          <button type="button" className={!roleF ? 'on' : ''} onClick={() => setRoleF('')}>Everyone ({(items || []).length})</button>
          {Object.keys(ROLE_HELP).filter((r) => counts[r]).map((r) => <button key={r} type="button" className={roleF === r ? 'on' : ''} onClick={() => setRoleF(r)}>{ROLE_NAME[r] || r} ({counts[r]})</button>)}
        </div>
        <span className="grow" />
        {mayEdit ? <button className="btn amber" onClick={() => setForm({ name: '', username: '', role: 'LOADER', phone: '', siteIds: [], notify: true, pwMode: 'temp', mustChange: true })} data-testid="pp-add"><UserPlus size={17} />Add a person</button> : null}
      </div>
      <ErrorText>{error}</ErrorText>
      <div className="card scroll-x" style={{ padding: 0 }}>
        <table className="t">
          <thead><tr><th>Person</th><th>Role</th><th>Works at</th><th>Phone</th><th>Last sign-in</th><th /></tr></thead>
          <tbody>
            {shown.map((u) => (
              <tr key={u._id} style={{ opacity: u.active ? 1 : 0.55 }} data-testid="pp-row">
                <td>
                  <div className="row" style={{ gap: 10, flexWrap: 'nowrap' }}>
                    <span className="avatar sm">{initials(u.name)}</span>
                    <div><b>{u.name}</b><div className="muted small num">{u.username}</div></div>
                  </div>
                </td>
                <td><Chip kind="ink">{ROLE_NAME[u.role] || u.role}</Chip></td>
                <td className="small">{place(u)}</td>
                <td className="num small">{u.phone}</td>
                <td className="small">
                  {u.lastLoginAt ? ago(u.lastLoginAt) : 'never'}
                  <div className="row" style={{ gap: 4, marginTop: 3 }}>
                    {!u.active ? <Chip>switched off</Chip> : null}
                    {u.locked ? <Chip kind="red">locked</Chip> : null}
                    {u.mustChangePassword ? <Chip kind="amber">temporary password</Chip> : null}
                    {u.twoStep ? <Chip kind="green">two-step</Chip> : null}
                    {u.phoneBound ? <Chip kind="ink">phone tied</Chip> : null}
                  </div>
                </td>
                <td className="right nowrap">
                  {mayEdit ? (
                    <>
                      {u.locked ? <button className="btn ghost sm" disabled={busy} onClick={() => unlock(u)} title="Unlock"><LockOpen size={15} />Unlock</button> : null}
                      <button className="btn ghost sm" onClick={() => setForm({ ...u, pwMode: 'temp' })} title="Change" data-testid="pp-edit"><Pencil size={15} />Edit</button>
                      <button className="btn ghost sm" onClick={() => setResetFor({ user: u, pwMode: 'temp', mustChange: true })} title="New password"><KeyRound size={15} /></button>
                      <button className="btn ghost sm" onClick={() => setExtra(u)} title="Sign-out, phone and two-step"><ShieldCheck size={15} /></button>
                      {String(u._id) !== String(me.user.id || me.user._id) ? <button className="btn ghost sm" disabled={busy} onClick={() => remove(u)} title="Remove" data-testid="pp-remove"><Trash2 size={15} /></button> : null}
                    </>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {items && !shown.length ? <p className="muted" style={{ padding: 16 }}>Nobody matches.</p> : null}
      </div>

      {form ? (
        <Modal title={form._id ? `Change ${form.name}` : 'Add a person'} onClose={() => setForm(null)}>
          <div className="col">
            <div className="grid g2">
              <Field label="Name"><input type="text" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} data-testid="pp-name" /></Field>
              <Field label="Username (for signing in)" hint="An e-mail address works too"><input type="text" value={form.username} autoCapitalize="none" onChange={(e) => setForm({ ...form, username: e.target.value.toLowerCase() })} data-testid="pp-username" /></Field>
            </div>
            <Field label="Role" hint={ROLE_HELP[form.role]}>
              <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })} data-testid="pp-role">{roles.map((r) => <option key={r} value={r}>{ROLE_NAME[r] || r}: {ROLE_HELP[r]}</option>)}</select>
            </Field>
            {needsSites ? (
              <div className="field">
                <span>Works at (leave all unticked for every site)</span>
                {sites.filter((s) => (form.role === 'LOADER' ? s.kind !== 'UNLOADING' : form.role === 'RECEIVER' ? s.kind !== 'LOADING' : true)).map((s) => (
                  <label key={s._id} className="check"><input type="checkbox" checked={(form.siteIds || []).includes(s._id)} onChange={(e) => setForm({ ...form, siteIds: e.target.checked ? [...(form.siteIds || []), s._id] : (form.siteIds || []).filter((x) => x !== s._id) })} /> {s.name}</label>
                ))}
              </div>
            ) : null}
            {form.role === 'TRANSPORTER' ? (
              <Field label="Which transporter">
                <select value={form.transporterId || ''} onChange={(e) => setForm({ ...form, transporterId: e.target.value })}><option value="">Choose…</option>{transporters.map((t) => <option key={t._id} value={t._id}>{t.name}</option>)}</select>
              </Field>
            ) : null}
            <Field label="Mobile (for WhatsApp and SMS alerts)"><input type="tel" className="num" value={form.phone || ''} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></Field>
            {!form._id ? <PasswordChoice f={form} setF={setForm} /> : null}
            <label className="check"><input type="checkbox" checked={form.notify !== false} onChange={(e) => setForm({ ...form, notify: e.target.checked })} /> Send alerts to this person</label>
            {form._id ? <label className="check"><input type="checkbox" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} /> Account is on (untick to stop them signing in, without removing them)</label> : null}
            <ErrorText>{error}</ErrorText>
            <button className="btn amber big" disabled={busy || !form.name || !form.username || (form.pwMode === 'own' && !form._id && (form.password || '').length < 6)} onClick={save} data-testid="pp-save">{form._id ? 'Save' : 'Add the person'}</button>
          </div>
        </Modal>
      ) : null}

      {resetFor ? (
        <Modal title={`New password for ${resetFor.user.name}`} onClose={() => setResetFor(null)}>
          <div className="col">
            <p className="muted">The current password stops working and they are signed out everywhere.</p>
            <PasswordChoice f={resetFor} setF={setResetFor} />
            <ErrorText>{error}</ErrorText>
            <button className="btn amber" disabled={busy || (resetFor.pwMode === 'own' && (resetFor.password || '').length < 6)} onClick={() => run(async () => {
              const r = await api(`/api/admin/users/${resetFor.user._id}/reset-password`, { method: 'POST', body: resetFor.pwMode === 'own' ? { password: resetFor.password, mustChange: resetFor.mustChange } : {} });
              if (resetFor.pwMode === 'own') toast('Password set.');
              else setTemp({ username: resetFor.user.username, password: r.tempPassword });
              setResetFor(null);
              await load();
            })}>Set the new password</button>
          </div>
        </Modal>
      ) : null}

      {extra ? (
        <Modal title={`${extra.name} · security`} onClose={() => setExtra(null)}>
          <div className="col">
            <button className="btn" disabled={busy} onClick={() => act('sign-out', {}, `Sign ${extra.name} out on every phone and computer now?`)}>Sign out everywhere (lost or stolen phone)</button>
            {extra.twoStep ? <button className="btn ghost" disabled={busy} onClick={() => act('reset-2step', {}, `Switch off two-step login for ${extra.name}? Use this only when they have lost the phone with the authenticator app.`)}>Switch off two-step login</button> : null}
            {extra.phoneAsk ? <div className="row"><button className="btn green grow" disabled={busy} onClick={() => act('phone', { action: 'approve' })}>Allow the new phone</button><button className="btn ghost grow" disabled={busy} onClick={() => act('phone', { action: 'reject' })}>Refuse it</button></div> : null}
            {extra.phoneBound ? <button className="btn ghost" disabled={busy} onClick={() => act('phone', { action: 'forget' }, `Forget the phone ${extra.name} is tied to? The next phone they sign in on becomes their phone.`)}>Forget the tied phone</button> : null}
            <ErrorText>{error}</ErrorText>
          </div>
        </Modal>
      ) : null}

      {temp ? (
        <Modal title="Temporary password" onClose={() => setTemp(null)}>
          <div className="col">
            <p>Give this to the person now. It is shown only once, and they must choose their own password at first sign-in.</p>
            <div className="card" style={{ textAlign: 'center' }}>
              <p className="muted small">Username</p><p className="num" style={{ fontSize: '1.2rem', fontWeight: 600 }}>{temp.username}</p>
              <p className="muted small" style={{ marginTop: 8 }}>Temporary password</p><p className="num" style={{ fontSize: '1.4rem', fontWeight: 600 }} data-testid="pp-temp">{temp.password}</p>
            </div>
            <button className="btn" onClick={() => setTemp(null)}>Done</button>
          </div>
        </Modal>
      ) : null}
    </>
  );
}

export function PeopleLoader() {
  const [sites, setSites] = useState([]);
  const [transporters, setTransporters] = useState([]);
  useEffect(() => {
    api('/api/admin/sites').then((r) => setSites(r.items || [])).catch(() => {});
    api('/api/admin/transporters').then((r) => setTransporters(r.items || [])).catch(() => {});
  }, []);
  return <Users sites={sites} transporters={transporters} />;
}
