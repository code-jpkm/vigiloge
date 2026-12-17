'use client';
// The AI brain: what it sees right now, what it decided and why, the health of the whole system, and its
// inspection of every finished trip for the owner.
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Activity, BrainCircuit, CheckCircle2, ClipboardCheck, Gauge, ShieldAlert, TriangleAlert } from 'lucide-react';
import { api, useMe } from '@/components/api';
import { Chip, Plate, Seg } from '@/components/ui';
import { clock, dayTime, ago, rupees } from '@/lib/format';

const LEVEL_KIND = { CRITICAL: 'red', HIGH: 'orange', ELEVATED: 'amber', LOW: 'green', SUSPICIOUS: 'red', REVIEW: 'amber', CLEAN: 'green' };
const left = (m) => (m == null ? '' : m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`);

function RiskBar({ score }) {
  const c = score >= 75 ? 'var(--red)' : score >= 55 ? 'var(--orange)' : score >= 30 ? 'var(--amber)' : 'var(--green)';
  return <div className="riskbar" title={`${score}/100`}><i style={{ width: `${score}%`, background: c }} /><b>{score}</b></div>;
}

function Live() {
  const [d, setD] = useState(null);
  useEffect(() => {
    const load = () => api('/api/brain/live').then(setD).catch(() => {});
    load();
    const t = setInterval(load, 20000);
    return () => clearInterval(t);
  }, []);
  if (!d) return <div className="skel-card" style={{ minHeight: 400 }} />;
  return (
    <div className="card" style={{ padding: 0 }}>
      <table className="t">
        <thead><tr><th>Truck</th><th>Risk</th><th>Why</th><th>Arrives</th><th>Brain did</th></tr></thead>
        <tbody>
          {d.items.map((t) => (
            <tr key={t._id}>
              <td><Link href={`/trips/${t._id}`}><Plate value={t.plate} /></Link><div className="small muted">{t.fromName} → {t.toName}</div></td>
              <td style={{ minWidth: 150 }}><RiskBar score={t.liveRisk?.score || 0} /><Chip kind={LEVEL_KIND[t.liveRisk?.level || 'LOW']}>{(t.liveRisk?.level || 'LOW').toLowerCase()}</Chip></td>
              <td className="small">{(t.liveRisk?.reasons || []).join(' · ') || 'Nothing stands out'}</td>
              <td className="small nowrap">{t.eta?.minutesLeft != null ? <><b>{left(t.eta.minutesLeft)}</b> left<div className="muted">{clock(t.eta.at)} · {t.eta.remainingKm} km{t.eta.learnt ? ' · learnt' : ''}</div></> : t.status === 'RECEIVED' ? 'at the gate' : t.status.toLowerCase()}</td>
              <td className="small muted">{['call', 'msg', 'mail', 'owner'].filter((k) => t.brain?.[k]).map((k) => `${{ call: 'called', msg: 'messaged', mail: 'e-mailed', owner: 'woke owner' }[k]} ${ago(t.brain[k])}`).join(' · ') || '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {!d.items.length ? <p className="empty">No truck is on a trip now.</p> : null}
    </div>
  );
}

function Log() {
  const [d, setD] = useState(null);
  useEffect(() => { api('/api/brain/log?limit=200').then(setD).catch(() => {}); }, []);
  if (!d) return <div className="skel-card" style={{ minHeight: 300 }} />;
  return (
    <div className="card col gap-s">
      {!d.items.length ? <p className="empty">No decisions yet.</p> : null}
      {d.items.map((x) => (
        <div key={x._id} className="logrow">
          <span className="small muted nowrap">{dayTime(x.at)}</span>
          {x.plate ? <Plate value={x.plate} /> : <Chip>System</Chip>}
          {x.level ? <Chip kind={LEVEL_KIND[x.level]}>{x.level.toLowerCase()}{x.score != null && x.kind !== 'HEALTH' ? ` ${x.score}` : ''}</Chip> : null}
          <span className="grow small">{x.reasons?.join(' · ')}</span>
          <b className="small">{x.actions?.join(', ') || 'watched'}</b>
        </div>
      ))}
    </div>
  );
}

function Health() {
  const [d, setD] = useState(null);
  useEffect(() => { api('/api/brain/health').then(setD).catch(() => {}); }, []);
  if (!d) return <div className="skel-card" style={{ minHeight: 300 }} />;
  if (!d.checks?.length) return <p className="empty">The first system check runs within five minutes of starting.</p>;
  return (
    <div className="grid g2">
      {d.checks.map((c) => (
        <div key={c.key} className={`card tight row ${c.ok ? 'ok' : 'flag'}`} style={{ flexWrap: 'nowrap' }}>
          {c.ok ? <CheckCircle2 size={22} style={{ color: 'var(--green)', flex: 'none' }} /> : <TriangleAlert size={22} style={{ color: 'var(--red)', flex: 'none' }} />}
          <span>{c.text}</span>
        </div>
      ))}
      <p className="small muted">Checked {ago(d.at)}. A new problem is sent to the admins and the control room at once.</p>
    </div>
  );
}

function OwnerDesk() {
  const me = useMe();
  const [days, setDays] = useState(1);
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => { setD(null); api(`/api/brain/owner?days=${days}${me?.config?.ai ? '&narrate=1' : ''}`).then(setD).catch((e) => setError(e.message)); }, [days, me?.config?.ai]);
  if (error) return <p className="err">{error}</p>;
  return (
    <div className="col" style={{ gap: 16 }}>
      <div className="row"><Seg value={days} onChange={setDays} options={[[1, 'Last 24 hours'], [7, '7 days'], [30, '30 days']]} /></div>
      {!d ? <div className="skel-card" style={{ minHeight: 360 }} /> : (
        <>
          <div className="grid g4">
            <div className="card tight"><small className="muted">Trips the AI inspected</small><div className="bignum">{d.inspected}<small> of {d.total}</small></div></div>
            <div className={`card tight ${d.by.SUSPICIOUS + d.by.REVIEW ? 'flag' : 'ok'}`}><small className="muted">Need you</small><div className="bignum" style={{ color: d.by.SUSPICIOUS + d.by.REVIEW ? 'var(--red)' : undefined }}>{d.by.SUSPICIOUS + d.by.REVIEW}</div><small className="muted">{d.by.SUSPICIOUS} suspicious · {d.by.REVIEW} to look at</small></div>
            <div className="card tight"><small className="muted">Lost over the limit</small><div className="bignum">{(d.lossKg / 1000).toFixed(1)} t</div><small className="muted">{d.lossRs ? `about ${rupees(d.lossRs)}` : 'set material prices to see money'}</small></div>
            <div className="card tight"><small className="muted">Procedure followed</small><div className="bignum">{d.sopPct ?? '—'}%</div><small className="muted">of the gate steps, on average</small></div>
          </div>
          {d.narrative ? <div className="banner blue" style={{ whiteSpace: 'pre-line' }}><b>Briefing:</b> {d.narrative}</div> : null}
          <div className="card col gap-s">
            <h2>Trips that need you</h2>
            {!d.needYou.length ? <p className="muted">Every trip in this period looks clean. Nothing needs you.</p> : null}
            {d.needYou.map((t) => (
              <Link key={t._id} href={`/trips/${t._id}`} className="listrow" style={{ textDecoration: 'none', alignItems: 'flex-start' }}>
                <Chip kind={LEVEL_KIND[t.verdict]}>{t.verdict.toLowerCase()}</Chip>
                <Plate value={t.plate} />
                <div className="grow"><div className="small"><b>{t.transporterName}</b> · {t.driverName} · {t.route}</div><div className="small">{t.summary}</div></div>
                <span className="small muted nowrap">{dayTime(t.completedAt)}</span>
              </Link>
            ))}
          </div>
          {d.transporters.length ? (
            <div className="card">
              <h2 style={{ marginBottom: 8 }}>Transporters by share of trips needing a look</h2>
              {d.transporters.map((x) => <div key={x.name} className="row" style={{ flexWrap: 'nowrap', marginBottom: 6 }}><span style={{ width: 200 }} className="small"><b>{x.name}</b></span><div className="meter grow"><i style={{ width: `${x.pct}%`, background: x.pct >= 30 ? 'var(--red)' : 'var(--amber)' }} /></div><span className="small num" style={{ width: 90, textAlign: 'right' }}>{x.bad} of {x.trips}</span></div>)}
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}

export default function Brain() {
  const me = useMe();
  const owner = ['OWNER', 'ADMIN', 'MANAGER', 'AUDITOR'].includes(me.user.role);
  const [tab, setTab] = useState(owner ? 'owner' : 'live');
  const tabs = [...(owner ? [['owner', 'Owner’s desk', ClipboardCheck]] : []), ['live', 'Live risk', Gauge], ['log', 'Decisions', Activity], ['health', 'System check', ShieldAlert]];
  return (
    <main className="page">
      <div className="page-head"><h1><BrainCircuit size={30} style={{ verticalAlign: -5, color: 'var(--primary)' }} /> AI brain</h1><p className="muted small">Watches every truck and the whole system, scores the risk, acts on it, and inspects every finished trip. {me.config.ai ? 'AI writing is on.' : 'Add ANTHROPIC_API_KEY for written briefings; the scoring and actions work without it.'}</p></div>
      <div className="seg" style={{ marginBottom: 16, maxWidth: 720 }}>{tabs.map(([k, l, I]) => <button key={k} type="button" className={tab === k ? 'on' : ''} onClick={() => setTab(k)} data-testid={`brain-${k}`}><I size={15} />{l}</button>)}</div>
      {tab === 'owner' ? <OwnerDesk /> : tab === 'live' ? <Live /> : tab === 'log' ? <Log /> : <Health />}
    </main>
  );
}
