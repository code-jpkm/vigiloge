'use client';
// Rules: every threshold the watch engine uses, in plain words, plus the state of the outside connections.
import { useEffect, useRef, useState } from 'react';
import { api, shrinkImage, useMe } from '@/components/api';
import { readPlate } from '@/components/plateOcr';
import { Plate, Chip, ErrorText, useAction } from '@/components/ui';
import { ago } from '@/lib/format';
import { BriefingRecorder } from '@/components/Briefing';

function Status({ ok, children }) {
  return <p className="row gap-s small" style={{ flexWrap: 'nowrap', alignItems: 'baseline' }}><span style={{ flex: 'none' }}><Chip kind={ok ? 'green' : ''}>{ok ? 'Connected' : 'Not set up'}</Chip></span><span style={{ flex: 1, minWidth: 0 }}>{children}</span></p>;
}

function PlateTest() {
  const input = useRef(null);
  const [out, setOut] = useState(null);
  const [busy, setBusy] = useState(false);
  const onFile = async (e) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    setBusy(true);
    setOut(null);
    const t0 = Date.now();
    try {
      const { canvas } = await shrinkImage(f, 1600, 0.85);
      const r = await readPlate({ canvas });
      setOut({ ...r, ms: Date.now() - t0 });
    } catch (err) {
      setOut({ error: err.message });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="card col">
      <h3>Try the number-plate reader</h3>
      <p className="small muted">Take or choose a photo of a truck's number plate to see what the on-phone reader makes of it. Nothing is saved.</p>
      <input ref={input} type="file" accept="image/*" className="hide" onChange={onFile} data-testid="plate-test-file" />
      <button className="btn ghost" style={{ alignSelf: 'flex-start' }} disabled={busy} onClick={() => input.current.click()}>{busy ? 'Reading…' : 'Choose a photo'}</button>
      {out?.plate ? <p className="row" data-testid="plate-test-result"><Plate value={out.plate} /><span className="small muted">read in {(out.ms / 1000).toFixed(1)} s</span></p> : null}
      {out && !out.plate && !out.error ? <p className="small" data-testid="plate-test-result">No valid number found. Text seen: <span className="num">{out.raw || '(nothing)'}</span></p> : null}
      {out?.error ? <p className="err small">{out.error}</p> : null}
    </div>
  );
}

// Sends one test message, to see that the WhatsApp and SMS keys in .env work.
function NotifyTest({ myPhone, ready }) {
  const [phone, setPhone] = useState(myPhone || '');
  const [out, setOut] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const send = async () => {
    setBusy(true); setErr(''); setOut(null);
    try { setOut(await api('/api/admin/notify/test', { method: 'POST', body: { phone } })); } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <div className="row" style={{ gap: 8, flexWrap: 'wrap', paddingTop: 6 }}>
      <span className="small">Send a test message to</span>
      <input type="tel" inputMode="numeric" style={{ width: 150, flex: 'none' }} placeholder="10-digit mobile" value={phone} onChange={(e) => setPhone(e.target.value)} />
      <button type="button" className="btn ghost sm" disabled={busy || !ready || phone.replace(/\D/g, '').length < 10} onClick={send}>{busy ? 'Sending…' : 'Send test'}</button>
      {!ready ? <span className="small muted">Put the WhatsApp or SMS keys in .env first, then restart the server.</span> : null}
      {err ? <span className="small err">{err}</span> : null}
      {out ? <div className="col small" style={{ width: '100%' }}>{out.results.map((r) => <span key={r.channel} style={{ color: r.ok ? 'var(--green)' : 'var(--red)' }}>{r.ok ? '✓' : '✕'} {r.channel}{r.ok ? `: sent to ${out.to}` : `: ${r.error}`}</span>)}</div> : null}
    </div>
  );
}

export default function Rules() {
  const me = useMe();
  const isOwner = me.user.role === 'OWNER';
  const canEdit = ['OWNER', 'ADMIN'].includes(me.user.role);
  const [data, setData] = useState(null);
  const [values, setValues] = useState({});
  const [saved, setSaved] = useState(false);
  const [run, busy, error, setError] = useAction();

  const load = () => api('/api/admin/settings').then((d) => { setData(d); setValues(d.values); }).catch((e) => setError(e.message));
  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);
  if (!data) return <main className="page"><ErrorText>{error}</ErrorText><p className="empty">Loading…</p></main>;

  const groups = {};
  for (const [k, r] of Object.entries(data.rules)) (groups[r.group] = groups[r.group] || []).push([k, r]);
  const dirty = Object.keys(values).some((k) => String(values[k]) !== String(data.values[k]));
  const save = () => run(async () => {
    const patch = {};
    for (const k of Object.keys(values)) if (String(values[k]) !== String(data.values[k])) patch[k] = values[k];
    await api('/api/admin/settings', { method: 'PUT', body: patch });
    await load();
    setSaved(true);
    setTimeout(() => setSaved(false), 2500);
  });
  const it = data.integrations;
  const h = data.health;

  return (
    <main className="page" style={{ maxWidth: 980 }}>
      <div className="page-head">
        <h1>Watch <em>rules</em></h1>
        <div className="row">
          {me?.user?.role === 'OWNER' ? <a className="btn ghost" href="/api/admin/export" title="Everything except photos, raw tracker packets, passwords and keys, as one file. Keep it somewhere safe.">Download all data</a> : null}
          {canEdit ? <>{saved ? <Chip kind="green">Saved</Chip> : null}<button className="btn amber" disabled={busy || !dirty} onClick={save}>Save changes</button></> : null}
        </div>
      </div>
      <ErrorText>{error}</ErrorText>
      <div className="col">
        {Object.entries(groups).map(([group, rows]) => (
          <div className="card" key={group}>
            <h3>{group}</h3>
            <div className="col" style={{ marginTop: 10, gap: 10 }}>
              {rows.map(([k, r]) => {
                const locked = !canEdit || (r.ownerOnly && !isOwner);
                return (
                  <div key={k} className="row" style={{ flexWrap: r.long ? 'wrap' : 'nowrap', alignItems: 'center' }}>
                    <span className="grow">{r.label}{r.ownerOnly ? <span className="muted small"> (owner only)</span> : null}</span>
                    {r.type === 'boolean' ? (
                      <input type="checkbox" style={{ width: 22, height: 22 }} checked={!!values[k]} disabled={locked} onChange={(e) => setValues({ ...values, [k]: e.target.checked })} />
                    ) : k === 'callProvider' ? (
                      <select style={{ width: 150 }} value={values[k]} disabled={locked} onChange={(e) => setValues({ ...values, [k]: e.target.value })}><option value="none">none</option><option value="bolna">bolna</option><option value="webhook">webhook</option></select>
                    ) : r.long ? (
                      <textarea style={{ width: '100%', minHeight: 74 }} value={values[k] ?? ''} maxLength={r.max} disabled={locked} onChange={(e) => setValues({ ...values, [k]: e.target.value })} />
                    ) : ['nightFrom', 'nightTo'].includes(k) ? (
                      <input type="time" style={{ width: 130, flex: 'none' }} value={values[k] ?? ''} disabled={locked} onChange={(e) => setValues({ ...values, [k]: e.target.value })} />
                    ) : (
                      <input type={r.type === 'number' ? 'number' : 'text'} className={r.type === 'number' ? 'num' : ''} style={{ width: r.type === 'number' ? 110 : 240, flex: 'none' }} value={values[k] ?? ''} min={r.min ?? undefined} max={r.max ?? undefined} disabled={locked} onChange={(e) => setValues({ ...values, [k]: e.target.value })} />
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        ))}

        <div className="card col gap-s">
          <h3>Outside connections</h3>
          <p className="small muted">These are switched on with keys in the server's settings file (.env), never from this screen. See the README for each one.</p>
          <Status ok={h.database}>Database</Status>
          <Status ok={h.gateway.listening}>Tracker gateway on TCP port {h.gateway.port || '—'}{h.gateway.lastPacketAt ? ` · last data ${ago(h.gateway.lastPacketAt)}` : ''}</Status>
          <Status ok={!!h.watchdog.lastRunAt || h.watchdog.running}>Watch clock (checks standing trucks, silence and overdue trips every 30 seconds){h.watchdog.lastError ? ` · last error: ${h.watchdog.lastError}` : ''}</Status>
          <Status ok={it.call.bolna}>Automatic voice call to the driver (Bolna). Without it, the control room gets a “call the driver” task on every flagged stop.</Status>
          <Status ok={it.call.webhook}>Call request webhook (your own dialler)</Status>
          <Status ok={it.notify.whatsappKeys}>WhatsApp alerts ({it.notify.whatsappVia === 'meta' ? `Meta WhatsApp Cloud API, template "${it.notify.whatsappTemplate}"` : it.notify.whatsappVia === 'maytapi' ? 'Maytapi' : 'not set up: WHATSAPP_TOKEN and WHATSAPP_PHONE_NUMBER_ID'}){it.notify.whatsappKeys && !values.whatsapp ? ' · keys are present but the switch above is off' : ''}</Status>
          <Status ok={it.notify.sms}>SMS ({it.notify.smsVia === 'fast2sms' ? 'Fast2SMS' : it.notify.smsVia === 'webhook' ? 'your own SMS gateway' : 'not set up: FAST2SMS_API_KEY'}): alerts, the driver's trip pass, messages to transporters</Status>
          {me?.user?.role === 'OWNER' || me?.user?.role === 'ADMIN' ? <NotifyTest myPhone={me?.user?.phone} ready={it.notify.whatsappKeys || it.notify.sms} /> : null}
          <Status ok={it.notify.webhook}>Alert webhook (any automation tool)</Status>
          <Status ok={it.traffic.google}>Live traffic for jam checks (Google Routes). Without it, a jam is recognised only when other tracked trucks are stuck in the same queue.</Status>
          <Status ok={it.plateReader}>Server-side number-plate reader (Plate Recognizer). Without it, plates are read on the phone.</Status>
          <Status ok={it.ingestKey}>Phone-as-tracker and Traccar input (INGEST_KEY)</Status>
        </div>
        <PlateTest />
      </div>
      {['OWNER', 'ADMIN', 'MANAGER'].includes(me?.user?.role) ? <div style={{ marginTop: 18 }}><BriefingRecorder /></div> : null}
    </main>
  );
}
