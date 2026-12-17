'use client';
// Hidden patterns: what no single trip shows, found across all of them and told in plain words. Each card says
// what was seen, how sure we are, the trips behind it and what to do (mark a red area, blacklist, watch).
// Below them, for those who want more: who turns up together, the trained risk model and silent places.
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Brain, Network, RefreshCw, WifiOff, MapPin, Truck, Users, Scale, Radio, Clock, Sparkles, EyeOff, Eye, ChevronDown, ChevronUp, ExternalLink, FileText, BellRing, CircleCheck, Lightbulb } from 'lucide-react';
import { api } from '@/components/api';
import { Chip, Plate, Seg, PageHead, Modal, Field, ErrorText, useAction } from '@/components/ui';
import NetworkGraph, { KIND } from '@/components/NetworkGraph';
import MapView from '@/components/MapView';
import { BlacklistButton } from '@/components/Blacklist';
import { toast } from '@/components/Toaster';
import { dayTime } from '@/lib/format';

const Big = ({ label, value, sub, color }) => (
  <div className="card tight"><small className="muted">{label}</small><div className="num" style={{ fontSize: '1.6rem', fontWeight: 800, color }}>{value}</div>{sub ? <small className="muted">{sub}</small> : null}</div>
);

function People({ days }) {
  const [d, setD] = useState(null);
  const [pick, setPick] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => { setD(null); api(`/api/insight/network?days=${days}`).then(setD).catch((e) => setError(e.message)); }, [days]);
  if (error) return <p className="err">{error}</p>;
  if (!d) return <div className="skel-card" style={{ minHeight: 520 }} />;
  return (
    <div className="col" style={{ gap: 16 }}>
      <div className="grid g3">
        <Big label="Trips looked at" value={d.trips} />
        <Big label="Flagged or short" value={d.bad} color="var(--red)" />
        <Big label="In two or more of them" value={d.nodes.length} />
      </div>
      <div className="card" style={{ padding: 10 }}><NetworkGraph nodes={d.nodes} links={d.links} onPick={setPick} /></div>
      {pick ? <div className="banner blue"><b>{KIND[pick.kind]?.[0]}: {pick.label}</b> · {pick.bad} flagged or short of {pick.trips} trips ({Math.round((pick.bad / Math.max(1, pick.trips)) * 100)}%)</div> : null}
      <div className="card">
        <h2 style={{ marginBottom: 10 }}>Pairs to look at</h2>
        <p className="small muted" style={{ marginBottom: 10 }}>Two different people who keep sharing flagged trips. One pair alone proves nothing; a pair far above the rest is worth a quiet look at their trips.</p>
        {!d.pairs.length ? <p className="muted small">No pair shares two or more flagged trips.</p> : null}
        {d.pairs.map((p, i) => (
          <div key={i} className="listrow">
            <span className="chip" style={{ background: KIND[p.a.kind][1], color: '#fff' }}>{KIND[p.a.kind][0]}</span><b>{p.a.label}</b>
            <span className="muted">+</span>
            <span className="chip" style={{ background: KIND[p.b.kind][1], color: '#fff' }}>{KIND[p.b.kind][0]}</span><b>{p.b.label}</b>
            <span className="grow" /><Chip kind="red">{p.n} flagged together</Chip>
          </div>
        ))}
      </div>
    </div>
  );
}

function Model() {
  const [d, setD] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const load = (retrain) => { setBusy(true); api(`/api/insight/risk-model${retrain ? '?retrain=1' : ''}`).then((x) => { setD(x); setError(''); }).catch((e) => setError(e.message)).finally(() => setBusy(false)); };
  useEffect(() => { load(false); }, []);
  if (error) return <p className="err">{error}</p>;
  if (!d) return <div className="skel-card" style={{ minHeight: 360 }} />;
  if (!d.ready) return <div className="card"><h2>Not enough finished trips yet</h2><p className="muted">The model learns from finished trips that include both clean and flagged ones. It has {d.trained} and needs at least {d.need}, with some of each.</p></div>;
  const maxW = Math.max(0.01, ...d.weights.map((w) => Math.abs(w.w)));
  return (
    <div className="col" style={{ gap: 16 }}>
      <div className="grid g3">
        <Big label="Learnt from" value={`${d.trained} trips`} sub={`${Math.round(d.base * 100)}% of them had trouble`} />
        <Big label="Tested on the newest fifth" value={d.auc != null ? `${Math.round(d.auc * 100)}%` : '—'} sub="chance it ranks a troubled trip above a clean one" />
        <div className="card tight row"><div className="grow"><small className="muted">Trained</small><div style={{ fontWeight: 750 }}>{dayTime(d.trainedAt)}</div></div><button type="button" className="btn ghost sm" disabled={busy} onClick={() => load(true)} data-testid="retrain"><RefreshCw size={14} />Train again</button></div>
      </div>
      <div className="grid g2">
        <div className="card">
          <h2 style={{ marginBottom: 10 }}>What raises the risk, in your data</h2>
          {d.weights.map((w) => (
            <div key={w.name} className="row" style={{ marginBottom: 8, flexWrap: 'nowrap' }}>
              <span className="small" style={{ width: 190, fontWeight: 650 }}>{w.name}</span>
              <div className="meter grow"><i style={{ width: `${(Math.abs(w.w) / maxW) * 100}%`, background: w.w > 0 ? 'linear-gradient(90deg,#ff7a2f,#ee3f58)' : 'linear-gradient(90deg,#35d6a4,#10b385)' }} /></div>
              <span className="small num" style={{ width: 70, textAlign: 'right', color: Math.abs(w.w) < 0.05 ? 'var(--muted)' : w.w > 0 ? 'var(--red)' : 'var(--green)' }}>{Math.abs(w.w) < 0.05 ? 'no effect' : w.w > 0 ? 'raises' : 'lowers'}</span>
            </div>
          ))}
        </div>
        <div className="card">
          <h2 style={{ marginBottom: 10 }}>Trucks out now, by chance of trouble</h2>
          {!d.active.length ? <p className="muted small">No truck is out now.</p> : null}
          {d.active.slice(0, 14).map((t) => (
            <Link key={t._id} href={`/trips/${t._id}`} className="listrow" style={{ textDecoration: 'none' }}>
              <Plate value={t.plate} />
              <div className="grow"><div className="small"><b>{t.driverName}</b> → {t.toName}</div><div className="small muted">{t.why.join(' · ') || 'nothing stands out'}</div></div>
              <Chip kind={t.p >= 0.5 ? 'red' : t.p >= 0.25 ? 'amber' : 'green'}>{Math.round(t.p * 100)}%</Chip>
            </Link>
          ))}
        </div>
      </div>
    </div>
  );
}

function Silent({ days }) {
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => { setD(null); api(`/api/insight/silent-spots?days=${days}`).then(setD).catch((e) => setError(e.message)); }, [days]);
  if (error) return <p className="err">{error}</p>;
  if (!d) return <div className="skel-card" style={{ minHeight: 240 }} />;
  return (
    <div className="card">
      <h2 style={{ marginBottom: 6 }}>Places where trackers keep going silent</h2>
      <p className="small muted" style={{ marginBottom: 12 }}>Learnt from where trackers lost signal on three or more different trips. If a place is a real mobile-network gap, mark it as a no-network stretch so silence there is expected. A place with good network where trackers still go quiet points to jamming.</p>
      {!d.items.length ? <p className="muted small">No place repeats yet.</p> : null}
      {d.items.map((s) => (
        <div key={`${s.lat},${s.lon}`} className="listrow">
          <span className="ico" style={{ color: 'var(--violet)' }}><WifiOff size={17} /></span>
          <div className="grow"><b>{s.trips} trips</b> <span className="small muted">· {s.times} times · e.g. {s.sample.join(', ')}</span><div className="small num muted">{s.lat}, {s.lon}</div></div>
          <a className="btn ghost sm" href={`https://www.google.com/maps?q=${s.lat},${s.lon}`} target="_blank" rel="noreferrer">See</a>
          <Link className="btn sm" href={`/admin/places?lat=${s.lat}&lon=${s.lon}&kind=DEADZONE`}>Mark as no-network</Link>
        </div>
      ))}
    </div>
  );
}

const P = (x) => `${Math.round((x || 0) * 100)}%`;
const LEVEL = { high: ['Act now', 'red'], medium: ['Worth a look', 'amber'], low: ['Good to know', 'blue'] };
const LEVEL_COLOR = { high: '#e0412c', medium: '#e7a12f', low: '#4b7bff' };
const GROUP = { place: ['Places', MapPin], truck: ['Trucks, drivers, transporters', Truck], people: ['People together', Users], weighing: ['Weighbridges', Scale], tracker: ['Trackers and routes', Radio], time: ['Time', Clock] };
const inr = (n) => `₹${Math.round(n || 0).toLocaleString('en-IN')}`;

function Bars({ bars }) {
  if (!bars) return null;
  // Most cards compare shares (0 to 1, shown as %); a weighbridge card compares average shortage in % of the load.
  const show = bars.unit === 'pctOfLoad' ? (v) => `${(v || 0).toFixed(2)}%` : P;
  const max = Math.max(bars.unit === 'pctOfLoad' ? 0.01 : 0.05, bars.here[1], bars.usual[1]);
  return (
    <div className="pc-bars">
      <small className="muted">{bars.what}</small>
      {[[bars.here, 'hot'], [bars.usual, '']].map(([[label, v], cls]) => (
        <div key={label} className="pc-bar">
          <span>{label}</span>
          <span className="pc-track"><i className={cls} style={{ width: `${Math.max(2, (v / max) * 100)}%` }} /></span>
          <b className="num">{show(v)}</b>
        </div>
      ))}
    </div>
  );
}

function SpotMap({ spot, n }) {
  const data = useMemo(() => ({
    circles: [{ lat: spot.lat, lon: spot.lon, radius: spot.radiusM, color: '#ff2442', fill: 0.18, dashed: true }],
    markers: [
      ...(spot.points || []).map((p, i) => ({ id: `p${i}`, lat: p[0], lon: p[1], color: '#e0412c', size: 10 })),
      { id: 'c', lat: spot.lat, lon: spot.lon, color: '#2b2c26', text: String(n), size: 24, fit: false },
    ],
  }), [spot, n]);
  return <div className="pc-map"><MapView {...data} fitKey={`${spot.lat},${spot.lon}`} tools={false} style={{ height: '100%' }} /></div>;
}

function PutAside({ item, onClose, onDone }) {
  const [note, setNote] = useState('');
  const [days, setDays] = useState(60);
  const [run, busy, error] = useAction();
  return (
    <Modal title="Put this finding aside" onClose={onClose}>
      <div className="col">
        <p className="small muted">{item.title}</p>
        <Field label="Why it is not a problem" hint="Everyone who opens Hidden patterns can see this note."><textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="The lay-by is a police check point; we spoke to the transporter" data-testid="pa-note" /></Field>
        <Field label="For how long" hint="If it is still true after this, the card comes back."><Seg value={days} onChange={setDays} options={[[30, '1 month'], [60, '2 months'], [90, '3 months'], [180, '6 months']]} /></Field>
        <ErrorText>{error}</ErrorText>
        <button className="btn big" disabled={busy || note.trim().length < 3} onClick={() => run(async () => { await api('/api/insight/patterns/dismiss', { method: 'POST', body: { key: item.key, note, days } }); toast('Put aside.'); onDone(); })} data-testid="pa-save"><EyeOff size={17} />Put aside</button>
      </div>
    </Modal>
  );
}

function Card({ item, n, can, onChanged }) {
  const [open, setOpen] = useState(false);
  const [aside, setAside] = useState(false);
  const [run, busy] = useAction();
  const [label, color] = LEVEL[item.level];
  const [gName, GIcon] = GROUP[item.group] || GROUP.place;
  const watch = (a) => run(async () => { await api('/api/insight/patterns/watch', { method: 'POST', body: { kind: a.kind, key: a.key, reason: a.reason } }); toast('On the watch list. Its next trips are checked closely at both gates.'); onChanged(); });
  return (
    <article className={`pcard lv-${item.level}`} id={`p-${n}`} data-testid="pattern-card">
      <header className="pc-top">
        <span className="pc-n" style={{ background: LEVEL_COLOR[item.level] }}>{n}</span>
        <Chip kind={color}>{label}</Chip>
        <span className="pc-group"><GIcon size={14} />{gName}</span>
        <span className="grow" />
        {item.luck ? <span className="pc-luck" title="How likely it is that this happened by luck alone">{item.luck.sure} · chance it is luck: {item.luck.text.toLowerCase()}</span> : null}
      </header>
      <h3 className="pc-title">{item.title}</h3>
      <div className={`pc-body${item.spot ? ' with-map' : ''}`}>
        <div className="col" style={{ gap: 10 }}>
          <Bars bars={item.bars} />
          <p className="pc-story">{item.story}</p>
          {item.meaning ? <div className="pc-mean"><Lightbulb size={16} /><span>{item.meaning}</span></div> : null}
        </div>
        {item.spot ? <SpotMap spot={item.spot} n={n} /> : null}
      </div>
      {item.facts?.length ? <dl className="pc-facts">{item.facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl> : null}
      <div className="pc-actions">
        {item.actions.map((a, i) => {
          if (a.done) return <Chip key={i} kind="ink"><CircleCheck size={13} /> {a.done}</Chip>;
          if (a.type === 'link') return <Link key={i} className={`btn sm ${a.primary ? '' : 'ghost'}`} href={a.href}>{a.primary ? <MapPin size={15} /> : null}{a.label}</Link>;
          if (a.type === 'out') return <a key={i} className="btn ghost sm" href={a.href} target="_blank" rel="noreferrer"><ExternalLink size={14} />{a.label}</a>;
          if (a.type === 'report') return <Link key={i} className="btn ghost sm" href={a.href}><FileText size={14} />{a.label}</Link>;
          if (a.type === 'watch') return can.blacklist ? <button key={i} type="button" className="btn ghost sm" disabled={busy} onClick={() => watch(a)}><BellRing size={14} />{a.label}</button> : null;
          if (a.type === 'blacklist') return <BlacklistButton key={i} kind={a.kind} preset={a.preset} label={a.label} />;
          return null;
        })}
        <span className="grow" />
        <button type="button" className="btn ghost sm" onClick={() => setOpen(!open)} data-testid="pc-trips">{open ? <ChevronUp size={14} /> : <ChevronDown size={14} />}{item.trips.length} trips</button>
        {can.decide ? <button type="button" className="btn ghost sm" onClick={() => setAside(true)} title="Not a problem: hide it for a while"><EyeOff size={14} />Not a problem</button> : null}
      </div>
      {open ? (
        <div className="pc-trips">
          {item.trips.map((t) => (
            <Link key={t._id} href={`/trips/${t._id}`} className="pc-trip">
              <span className="num small">{t.tripNo}</span><Plate value={t.plate} /><span className="small grow">{t.driverName}{t.minutes ? ` · ${t.minutes} min on the road` : ''}</span>
              <span className="small muted">{dayTime(t.at)}</span>
              {t.short ? <Chip kind="red">short {Math.round(t.shortKg).toLocaleString('en-IN')} kg</Chip> : <Chip kind="green">{t.shortKg != null ? `${Math.round(t.shortKg)} kg, within limit` : 'within limit'}</Chip>}
            </Link>
          ))}
        </div>
      ) : null}
      {aside ? <PutAside item={item} onClose={() => setAside(false)} onDone={() => { setAside(false); onChanged(); }} /> : null}
    </article>
  );
}

function Found({ days }) {
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const [group, setGroup] = useState('all');
  const [showAside, setShowAside] = useState(false);
  const [busy, setBusy] = useState(false);
  const load = (fresh) => { setBusy(true); api(`/api/insight/patterns?days=${days}${fresh ? '&fresh=1' : ''}`).then((x) => { setD(x); setError(''); }).catch((e) => setError(e.message)).finally(() => setBusy(false)); };
  useEffect(() => { setD(null); load(false); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [days]);
  const pinsMap = useMemo(() => {
    if (!d?.pins?.length) return null;
    return {
      circles: d.pins.map((p) => ({ lat: p.lat, lon: p.lon, radius: p.radiusM, color: LEVEL_COLOR[p.level], fill: 0.15, fit: false })),
      markers: d.pins.map((p) => ({ id: p.key, lat: p.lat, lon: p.lon, color: LEVEL_COLOR[p.level], text: String(p.n), size: 26, label: d.items[p.n - 1]?.title, onClick: () => document.getElementById(`p-${p.n}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }) })),
    };
  }, [d]);
  if (error) return <p className="err">{error}</p>;
  if (!d) return <div className="col" style={{ gap: 14 }}><div className="skel-card" style={{ minHeight: 160 }} /><div className="skel-card" style={{ minHeight: 320 }} /></div>;
  if (d.note) return <div className="card"><h2>Not enough to go on yet</h2><p className="muted">{d.note}</p></div>;
  const can = { decide: d.canDecide, blacklist: d.canBlacklist };
  const groups = [...new Set(d.items.map((c) => c.group))];
  const shown = d.items.map((c, i) => ({ c, n: i + 1 })).filter(({ c }) => group === 'all' || c.group === group);
  return (
    <div className="col" style={{ gap: 16 }}>
      <div className={`pat-top${pinsMap ? '' : ' no-map'}`}>
        <div className="card pat-sum">
          <p className="muted small">Looked at {d.done.toLocaleString('en-IN')} finished trips in the last {d.days} days. Usually {P(d.base)} of them come in short beyond the limit; these are the places, trucks and people where it happens far more often than that.</p>
          <div className="pat-nums">
            <div><b>{d.items.length}</b><small>things found</small></div>
            <div className="red"><b>{d.counts.high}</b><small>need action now</small></div>
            <div><b>{inr(d.stake.rs)}</b><small>material lost on the {d.stake.trips} short trips behind them ({d.stake.kg.toLocaleString('en-IN')} kg)</small></div>
          </div>
          <p className="small muted" style={{ marginTop: 10 }}><Sparkles size={13} /> Each card says what was seen, how likely it is to be only luck, and what to do. A card points to where to look; it does not prove anyone guilty.</p>
          <div className="row" style={{ gap: 6, marginTop: 10, flexWrap: 'wrap' }}>
            <button type="button" className={`chipbtn ${group === 'all' ? 'on' : ''}`} onClick={() => setGroup('all')}>All ({d.items.length})</button>
            {groups.map((g) => { const [name, I] = GROUP[g]; return <button key={g} type="button" className={`chipbtn ${group === g ? 'on' : ''}`} onClick={() => setGroup(g)}><I size={13} />{name} ({d.items.filter((c) => c.group === g).length})</button>; })}
            <span className="grow" />
            <button type="button" className="btn ghost sm" disabled={busy} onClick={() => load(true)}><RefreshCw size={14} />Look again</button>
          </div>
        </div>
        {pinsMap ? <div className="card pat-map"><MapView {...pinsMap} fitKey={`pins${d.pins.length}`} tools={false} style={{ height: '100%' }} /><span className="pat-map-note small">Numbers match the cards below. Tap one to jump to it.</span></div> : null}
      </div>
      {!d.items.length ? <div className="card"><h2>Nothing stands out</h2><p className="muted">No place, truck, driver or weighbridge is clearly worse than the rest in this period. That is good news.</p></div> : null}
      <div className="pat-grid">{shown.map(({ c, n }) => <Card key={c.key} item={c} n={n} can={can} onChanged={() => load(true)} />)}</div>
      {d.dismissed.length ? (
        <div className="card">
          <button type="button" className="btn ghost sm" onClick={() => setShowAside(!showAside)}>{showAside ? <ChevronUp size={14} /> : <ChevronDown size={14} />}Put aside ({d.dismissed.length})</button>
          {showAside ? d.dismissed.map((c) => (
            <div key={c.key} className="listrow">
              <EyeOff size={16} className="muted" />
              <div className="grow"><div className="small"><b>{c.title}</b></div><div className="small muted">{c.ack.byName}: “{c.ack.note}” · until {new Date(c.ack.until).toLocaleDateString('en-IN')}</div></div>
              {can.decide ? <button type="button" className="btn ghost sm" onClick={() => api('/api/insight/patterns/restore', { method: 'POST', body: { key: c.key } }).then(() => load(true))}><Eye size={14} />Bring back</button> : null}
            </div>
          )) : null}
        </div>
      ) : null}
    </div>
  );
}

const TABS = [
  ['found', 'What we found', Sparkles, ''],
  ['people', 'Who turns up together', Network, 'Each dot is a driver, truck, transporter, gate person or place; a line joins two that share short or flagged trips. Big dots with many red lines are the ones to look at first.'],
  ['model', 'Risk model', Brain, 'A model that learns from your own finished trips which things come before trouble, and gives every truck on the road now a chance of trouble.'],
  ['silent', 'Silent places', WifiOff, 'Places where trackers lose signal again and again. Real network gaps should be marked as no-network areas; a place with good network where trackers go quiet is a warning.'],
];

export default function Insights() {
  const [tab, setTab] = useState('found');
  const [days, setDays] = useState(90);
  const help = TABS.find((t) => t[0] === tab)?.[3];
  return (
    <main className="page">
      <PageHead title="Hidden" accent="patterns" note="What no single trip shows, found across all of them, in plain words.">
        {tab !== 'model' ? <Seg value={days} onChange={setDays} options={[[30, '30 days'], [90, '90 days'], [180, '6 months'], [365, 'A year']]} /> : null}
      </PageHead>
      <div className="seg" style={{ marginBottom: 16, maxWidth: 820 }}>
        {TABS.map(([k, l, I]) => <button key={k} type="button" className={tab === k ? 'on' : ''} onClick={() => setTab(k)} data-testid={`insight-tab-${k}`}><I size={15} /> {l}</button>)}
      </div>
      {help ? <p className="small muted" style={{ margin: '-6px 0 14px', maxWidth: 820 }}>{help}</p> : null}
      {tab === 'found' ? <Found days={days} /> : tab === 'people' ? <People days={days} /> : tab === 'model' ? <Model /> : <Silent days={days} />}
    </main>
  );
}
