'use client';
// The frame around every screen: floating rail, top bar with search, alerts bell and the person's menu.
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { ChevronsRight, LayoutDashboard, Radar, Route, PackagePlus, PackageCheck, MonitorPlay, BarChart3, Siren, Truck, Satellite, MapPinned, Database, SlidersHorizontal, ScrollText, Gamepad2, Search, Bell, LogOut, KeyRound, ShieldCheck, Menu, ScanLine, FolderOpen, UserCheck, Medal, Tv, Smartphone, Earth, BellRing, BellOff, Keyboard, Network, BrainCircuit, Boxes, Ban, Users, PanelLeft, Moon, ChevronsUpDown, Plus } from 'lucide-react';
import { api, MeContext } from '@/components/api';
import AppTools, { pushOn, pushOff, pushSupported } from '@/components/AppTools';
import Translate from '@/components/Translate';
import Motion from '@/components/Motion';
import { LANGS } from '@/lib/i18n';
import { Modal, Field, ErrorText, Plate, Chip, StatusChip, initials } from '@/components/ui';
import { ago, ROLE_NAME } from '@/lib/format';

const ALL = ['OWNER', 'ADMIN', 'MANAGER', 'SUPERVISOR', 'CONTROL', 'AUDITOR'];
const ROOM = ['OWNER', 'ADMIN', 'MANAGER', 'CONTROL', 'AUDITOR'];
// The menu in four groups, as the sidebar shows them.
const SECTIONS = [
  ['Watch', [
    ['/home', 'Home', LayoutDashboard, ALL],
    ['/control', 'Control room', Radar, ROOM],
    ['/birdseye', 'Bird’s-eye 3D', Earth, ROOM],
    ['/brain', 'AI brain', BrainCircuit, ROOM],
    ['/trips', 'Trips', Route, ALL],
  ]],
  ['Gates', [
    ['/load', 'Loading', PackagePlus, ['OWNER', 'ADMIN', 'SUPERVISOR', 'LOADER']],
    ['/receive', 'Unloading', PackageCheck, ['OWNER', 'ADMIN', 'SUPERVISOR', 'RECEIVER']],
    ['/board', 'Gate board', MonitorPlay, ['OWNER', 'ADMIN', 'SUPERVISOR', 'RECEIVER']],
    ['/patrol', 'Patrol', Siren, ['OWNER', 'ADMIN', 'MANAGER', 'CONTROL', 'PATROL']],
    ['/checkpoint', 'Checkpoint scan', ScanLine, ['OWNER', 'ADMIN', 'MANAGER', 'CONTROL', 'SUPERVISOR', 'PATROL']],
    ['/approvals', 'Approvals', UserCheck, ['OWNER', 'ADMIN', 'MANAGER', 'SUPERVISOR', 'AUDITOR']],
  ]],
  ['Office', [
    ['/portal', 'My trucks', Truck, ['TRANSPORTER']],
    ['/cases', 'Cases', FolderOpen, ROOM],
    ['/reports', 'Reports', BarChart3, ['OWNER', 'ADMIN', 'MANAGER', 'AUDITOR']],
    ['/inventory', 'Inventory', Boxes, ['OWNER', 'ADMIN', 'MANAGER', 'AUDITOR', 'SUPERVISOR', 'RECEIVER']],
    ['/blacklist', 'Blacklist', Ban, ['OWNER', 'ADMIN', 'MANAGER', 'AUDITOR', 'CONTROL', 'SUPERVISOR']],
    ['/scorecards', 'Scorecards', Medal, ['OWNER', 'ADMIN', 'MANAGER', 'AUDITOR']],
    ['/insights', 'Hidden patterns', Network, ROOM],
  ]],
  ['Setup', [
    ['/admin/trackers', 'Trackers', Satellite, ['OWNER', 'ADMIN', 'MANAGER', 'AUDITOR']],
    ['/admin/places', 'Places', MapPinned, ['OWNER', 'ADMIN']],
    ['/admin/people', 'People', Users, ['OWNER', 'ADMIN', 'AUDITOR']],
    ['/admin/masters', 'Lists', Database, ['OWNER', 'ADMIN', 'MANAGER']],
    ['/admin/settings', 'Rules', SlidersHorizontal, ['OWNER', 'ADMIN', 'AUDITOR']],
    ['/admin/audit', 'Activity log', ScrollText, ['OWNER', 'ADMIN', 'AUDITOR']],
    ['/admin/practice', 'Practice', Gamepad2, ['OWNER', 'ADMIN']],
  ]],
];
// Which screens get a place in the phone's bottom bar first.
const PHONE_FIRST = ['/home', '/control', '/load', '/receive', '/patrol', '/checkpoint', '/portal', '/trips', '/board', '/brain'];
const greeting = (d) => { const h = d.getHours(); return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'; };

function PasswordForm({ forced, onDone, onClose }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async (e) => {
    e.preventDefault();
    if (next !== again) return setError('The two new passwords are not the same.');
    setBusy(true);
    setError('');
    try {
      await api('/api/auth/password', { method: 'POST', body: { current, next } });
      onDone();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };
  return (
    <Modal title={forced ? 'Choose your own password' : 'Change password'} onClose={forced ? undefined : onClose}>
      <form className="col" onSubmit={save}>
        {forced ? <p className="muted">You signed in with a temporary password. Set your own before you continue.</p> : null}
        <Field label={forced ? 'Temporary password' : 'Current password'}><input type="password" value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" required /></Field>
        <Field label="New password" hint="At least 10 characters, with letters and numbers."><input type="password" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" required /></Field>
        <Field label="New password again"><input type="password" value={again} onChange={(e) => setAgain(e.target.value)} autoComplete="new-password" required /></Field>
        <ErrorText>{error}</ErrorText>
        <button className="btn amber big" disabled={busy}>Save password</button>
      </form>
    </Modal>
  );
}

function TwoStep({ forced, on, onDone, onClose }) {
  const [setup, setSetup] = useState(null);
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const go = async (fn) => { setBusy(true); setError(''); try { await fn(); } catch (e) { setError(e.message); } setBusy(false); };
  return (
    <Modal title="Two-step login" onClose={forced ? undefined : onClose}>
      <div className="col">
        {on ? (
          <>
            <div className="banner green">Two-step login is on. Each sign-in needs your password and a code from your authenticator app.</div>
            <Field label="To switch it off, type your password"><input type="password" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
            <ErrorText>{error}</ErrorText>
            <button className="btn ghost" disabled={busy || !password} onClick={() => go(async () => { await api('/api/auth/2step/off', { method: 'POST', body: { password } }); onDone(); })}>Switch two-step login off</button>
          </>
        ) : !setup ? (
          <>
            <p className="muted">{forced ? 'Your role must use two-step login. Set it up now: it takes a minute.' : 'With two-step login, a stolen password alone cannot sign in. You need a free authenticator app on your phone (Google Authenticator, Microsoft Authenticator or similar).'}</p>
            <ErrorText>{error}</ErrorText>
            <button className="btn amber big" disabled={busy} onClick={() => go(async () => setSetup(await api('/api/auth/2step/begin', { method: 'POST', body: {} })))}>Start the set-up</button>
          </>
        ) : (
          <>
            <p className="small">1. Open the authenticator app on your phone and scan this code.</p>
            <div style={{ width: 190, margin: '0 auto' }} dangerouslySetInnerHTML={{ __html: setup.svg }} />
            <p className="small muted" style={{ textAlign: 'center' }}>Or type this key into the app: <span className="num" style={{ userSelect: 'all' }} data-testid="otp-secret">{setup.secret}</span></p>
            <Field label="2. Type the 6-digit code the app shows now"><input type="text" className="num" inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} data-testid="otp-confirm" /></Field>
            <ErrorText>{error}</ErrorText>
            <button className="btn amber big" disabled={busy || code.length !== 6} onClick={() => go(async () => { await api('/api/auth/2step/confirm', { method: 'POST', body: { code } }); onDone(); })}>Switch two-step login on</button>
          </>
        )}
      </div>
    </Modal>
  );
}

function Palette({ onClose }) {
  const [q, setQ] = useState('');
  const [res, setRes] = useState(null);
  const input = useRef(null);
  useEffect(() => { input.current?.focus(); }, []);
  useEffect(() => {
    if (q.trim().length < 2) { setRes(null); return undefined; }
    const t = setTimeout(() => api(`/api/search?q=${encodeURIComponent(q)}`).then(setRes).catch(() => setRes({ trips: [], vehicles: [], drivers: [] })), 220);
    return () => clearTimeout(t);
  }, [q]);
  const none = res && !res.trips.length && !res.vehicles.length && !res.drivers.length;
  return (
    <div className="modal-bg" style={{ alignItems: 'flex-start' }} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="palette" role="dialog" aria-label="Search">
        <input ref={input} type="search" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && onClose()} placeholder="Vehicle number, trip number or driver" />
        <div className="res">
          {!res ? <p className="muted small" style={{ padding: 14 }}>Type at least two characters.</p> : null}
          {none ? <p className="muted small" style={{ padding: 14 }}>Nothing found.</p> : null}
          {(res?.trips || []).map((t) => (
            <Link key={t._id} href={`/trips/${t._id}`} onClick={onClose}>
              <Plate value={t.plate} /><span className="grow"><b className="num">{t.tripNo}</b> <span className="muted small">to {t.toName} · {t.driverName}</span></span><StatusChip status={t.status} />{t.flagged ? <Chip kind="red">Flagged</Chip> : null}
            </Link>
          ))}
          {(res?.vehicles || []).map((v) => (
            <Link key={v._id} href="/admin/masters" onClick={onClose}>
              <Plate value={v.plate} /><span className="grow muted small">Truck · {v.stats?.trips || 0} trips</span>{v.blacklisted ? <Chip kind="red">Blacklisted</Chip> : <Chip kind={v.risk === 'HIGH' ? 'red' : v.risk === 'MEDIUM' ? 'amber' : 'green'}>{v.risk} risk</Chip>}
            </Link>
          ))}
          {(res?.drivers || []).map((d) => (
            <Link key={d._id} href="/admin/masters" onClick={onClose}>
              <span className="avatar">{initials(d.name)}</span><span className="grow"><b>{d.name}</b> <span className="muted small num">{d.phone}</span></span>{d.blacklisted ? <Chip kind="red">Blacklisted</Chip> : null}
            </Link>
          ))}
        </div>
      </div>
    </div>
  );
}

export default function Shell({ children }) {
  const path = usePathname();
  const router = useRouter();
  const [me, setMe] = useState(null);
  const [pw, setPw] = useState(false);
  const [two, setTwo] = useState(false);
  const [waiting, setWaiting] = useState(0);
  const [menu, setMenu] = useState(false); // false, 'top' or 'side': where the account menu opened
  const [more, setMore] = useState(false);
  const [bell, setBell] = useState(false);
  const [palette, setPalette] = useState(false);
  const [help, setHelp] = useState(false);
  const [lang, setLang] = useState('en');
  useEffect(() => { try { const v = window.localStorage.getItem('vgl_lang'); if (v) setLang(v); } catch { /* ignore */ } }, []);
  const pickLang = (v) => { setLang(v); try { window.localStorage.setItem('vgl_lang', v); } catch { /* ignore */ } api('/api/me/prefs', { method: 'PUT', body: { key: 'lang', value: v } }).catch(() => {}); };
  const [alerts, setAlerts] = useState([]);
  const [now, setNow] = useState(null);
  const [open, setOpen] = useState(true);
  const [sum, setSum] = useState(null);
  const [glass, setGlass] = useState(true);
  useEffect(() => { try { if (window.localStorage.getItem('vgl_menu') === 'small') setOpen(false); } catch { /* storage not available */ } }, []);
  useEffect(() => { setGlass(document.documentElement.classList.contains('glass')); }, []);
  // Inside the Vigilode Android app the app has its own menu, so the page shows only its content.
  const [inApp, setInApp] = useState(false);
  useEffect(() => {
    let on = false;
    try {
      on = new URLSearchParams(window.location.search).get('app') === '1' || /VigilodeApp/.test(navigator.userAgent) || window.sessionStorage.getItem('vgl_app') === '1';
      if (on) window.sessionStorage.setItem('vgl_app', '1');
    } catch { /* storage not available */ }
    if (on) { document.documentElement.classList.add('in-app'); setInApp(true); }
  }, []);
  const toggle = () => setOpen((v) => { try { window.localStorage.setItem('vgl_menu', v ? 'small' : 'wide'); } catch { /* ignore */ } return !v; });
  // Dark glass or the light look: kept on this device and with the person, so a new phone opens the same way.
  const applyTheme = (on) => { document.documentElement.classList.toggle('glass', on); setGlass(on); };
  const setTheme = (on) => {
    applyTheme(on);
    try { window.localStorage.setItem('vgl_theme', on ? 'glass' : 'light'); } catch { /* ignore */ }
    api('/api/me/prefs', { method: 'PUT', body: { key: 'theme', value: on ? 'glass' : 'light' } }).catch(() => {});
  };

  const load = () => api('/api/auth/me').then(setMe).catch(() => {});
  useEffect(() => { load(); }, []);
  useEffect(() => {
    const t = me?.config?.theme;
    if (!t) return;
    let local = null;
    try { local = window.localStorage.getItem('vgl_theme'); } catch { /* ignore */ }
    if (!local) applyTheme(t !== 'light');
  }, [me?.config?.theme]);
  useEffect(() => {
    setNow(new Date());
    const t = setInterval(() => setNow(new Date()), 20000);
    return () => clearInterval(t);
  }, []);

  const role = me?.user?.role;
  const room = ROOM.includes(role);
  const canSearch = room || role === 'SUPERVISOR';
  const canLoad = ['OWNER', 'ADMIN', 'SUPERVISOR', 'LOADER'].includes(role);
  const blocked = me?.user?.mustChangePassword || me?.user?.mustSetTwoStep;
  useEffect(() => {
    if (!room || blocked) return undefined;
    const poll = () => api('/api/alerts?status=open&min=ALERT&limit=100').then((r) => setAlerts(r.items.filter((a) => a.status === 'OPEN'))).catch(() => {});
    const card = () => api('/api/live/summary').then(setSum).catch(() => {});
    poll();
    card();
    const t = setInterval(poll, 20000);
    const t2 = setInterval(card, 30000);
    return () => { clearInterval(t); clearInterval(t2); };
  }, [room, blocked]);
  const mayApprove = ['OWNER', 'ADMIN', 'MANAGER', 'SUPERVISOR', 'AUDITOR'].includes(role);
  useEffect(() => {
    if (!mayApprove || blocked) return undefined;
    const poll = () => api('/api/approvals').then((r) => setWaiting(r.trips.length + r.corrections.length + r.disputes.length + r.phones.length + r.tips)).catch(() => {});
    poll();
    const t = setInterval(poll, 30000);
    return () => clearInterval(t);
  }, [mayApprove, blocked]);
  useEffect(() => {
    if (!canSearch) return undefined;
    const onKey = (e) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPalette(true); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [canSearch]);
  useEffect(() => { setMenu(false); setBell(false); setMore(false); }, [path]);
  useEffect(() => { if (typeof window !== 'undefined' && window.location.search.includes('alerts=1')) setMenu('top'); }, [path]);

  // The orange pill behind the open screen slides to the next one, stretching over the gap as it goes.
  const railRef = useRef(null);
  const navRef = useRef(null);
  const indRef = useRef(null);
  const lastInd = useRef(null);
  useLayoutEffect(() => {
    const rail = navRef.current;
    const ind = indRef.current;
    if (!rail || !ind) return undefined;
    const place = (animate) => {
      const el = rail.querySelector('a.item.on');
      if (!el || window.innerWidth < 900) { ind.style.opacity = '0'; lastInd.current = null; return; }
      const next = { top: el.offsetTop, left: el.offsetLeft, w: el.offsetWidth, h: el.offsetHeight };
      const prev = lastInd.current;
      Object.assign(ind.style, { opacity: '1', left: `${next.left}px`, width: `${next.w}px`, top: `${next.top}px`, height: `${next.h}px` });
      const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (animate && prev && prev.top !== next.top && prev.left === next.left && !still && ind.animate) {
        const a = Math.min(prev.top, next.top);
        const b = Math.max(prev.top + prev.h, next.top + next.h);
        ind.animate([
          { top: `${prev.top}px`, height: `${prev.h}px`, easing: 'cubic-bezier(0.55, 0, 0.35, 1)' },
          { top: `${a}px`, height: `${b - a}px`, offset: 0.42, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' },
          { top: `${next.top}px`, height: `${next.h}px` },
        ], { duration: 620 });
      }
      lastInd.current = next;
    };
    place(true);
    const onResize = () => place(false);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [path, open, role, alerts.length, waiting, !!sum]);

  if (!me) return <div className="empty">Loading…</div>;
  const logout = async () => {
    await api('/api/auth/logout', { method: 'POST', body: {} }).catch(() => {});
    window.location.href = '/login';
  };
  const sections = SECTIONS.map(([name, list]) => [name, list.filter((l) => l[3].includes(role))]).filter(([, list]) => list.length);
  const real = sections.flatMap(([, list]) => list);
  const here = real.find(([href]) => path === href || path.startsWith(`${href}/`));
  const isOn = (href) => path === href || path.startsWith(`${href}/`);
  const phone = [...real].sort((a, b) => (PHONE_FIRST.indexOf(a[0]) + 1 || 99) - (PHONE_FIRST.indexOf(b[0]) + 1 || 99)).slice(0, real.length > 5 ? 4 : 5);
  const first = me.user.name.split(' ')[0];
  const where = me.user.siteName || me.config?.companyName || '';

  const accountMenu = (at) => (
    <div className={`menu ${at === 'side' ? 'up' : ''}`}>
      <div className="menu-who"><span className="avatar">{initials(me.user.name)}</span><div><b>{me.user.name}</b><small>{ROLE_NAME[role] || role}{where ? ` · ${where}` : ''}</small></div></div>
      <button onClick={() => { setMenu(false); setPw(true); }}><KeyRound size={17} />Change password</button>
      <button onClick={() => { setMenu(false); setTwo(true); }}><Smartphone size={17} />Two-step login{me.user.twoStep ? ' (on)' : ''}</button>
      <div className="menu-langs" data-no-translate>{LANGS.map(([k, l]) => <button key={k} type="button" className={lang === k ? 'on' : ''} onClick={() => pickLang(k)}>{l}</button>)}</div>
      <button type="button" onClick={() => setTheme(!glass)} data-testid="theme-menu"><Moon size={17} /><span className="grow">Dark glass</span><span className={`switch sm ${glass ? 'on' : ''}`} aria-hidden="true" /></button>
      <button onClick={() => { setMenu(false); pushOn(); }} data-testid="push-on"><BellRing size={17} />Alerts on this device</button>
      {pushSupported() ? <button onClick={() => { setMenu(false); pushOff(); }}><BellOff size={17} />Stop alerts on this device</button> : null}
      <button onClick={() => { setMenu(false); setHelp(true); }}><Keyboard size={17} />Keyboard shortcuts</button>
      {room ? <Link href="/wall"><Tv size={17} />Big-screen wallboard</Link> : null}
      <button onClick={async () => { await api('/api/auth/sign-out-everywhere', { method: 'POST', body: {} }).catch(() => {}); window.location.href = '/login'; }}><LogOut size={17} />Sign out on every device</button>
      <button onClick={logout}><LogOut size={17} />Sign out</button>
    </div>
  );

  return (
    <MeContext.Provider value={me}>
      <div className={`frame ${open ? 'open' : ''} ${inApp ? 'in-app' : ''}`}>
      <nav className="rail has-ind no-print" aria-label="Main" ref={railRef}>
        <div className="rail-brand">
          <Link href="/" className="logo" aria-label="Vigilode home">
            <span className="logo-tile"><ShieldCheck size={19} strokeWidth={2.3} /></span>
            <span className="lbl"><b>Vigilode</b><small>Theft control</small></span>
          </Link>
          <button type="button" className="rail-fold desk" onClick={toggle} title={open ? 'Show icons only' : 'Show names'} aria-label={open ? 'Show icons only' : 'Show names'}><PanelLeft size={16} /></button>
        </div>
        <div className="rail-nav" ref={navRef}>
        <span className="nav-ind" ref={indRef} aria-hidden="true" />
        {sections.map(([name, list]) => (
          <Fragment key={name}>
            <span className="rail-sec">{name}</span>
            {list.map(([href, label, Icon]) => {
              const onPhone = phone.some((m) => m[0] === href);
              return (
                <Link key={href} href={href} className={`item ${isOn(href) ? 'on' : ''} ${onPhone ? '' : 'desk'}`} data-tip={label} title={label} aria-label={label}>
                  <Icon size={19} strokeWidth={1.9} />
                  <span className="lbl">{label}</span>
                  {href === '/control' && alerts.length ? <span className="badge">{alerts.length}</span> : null}
                  {href === '/approvals' && waiting ? <span className="badge soft">{waiting}</span> : null}
                </Link>
              );
            })}
          </Fragment>
        ))}
        {real.length > phone.length ? <button className="item mob" onClick={() => setMore(true)} aria-label="More screens"><Menu size={20} /><span className="lbl">More</span></button> : null}
        </div>
        <div className="rail-foot desk">
        {room && sum ? (
          <Link href="/control" className="rail-sum desk" data-testid="rail-summary">
            <small>On the road now</small>
            <b>{sum.onRoad} truck{sum.onRoad === 1 ? '' : 's'} · {sum.tonnes} t</b>
            <span><i className={sum.flagged ? 'red' : ''} />{sum.flagged ? `${sum.flagged} flagged` : 'none flagged'} · {sum.loading} loading · {sum.atGate} at the gate</span>
          </Link>
        ) : null}
        <div className="rail-theme desk">
          <Moon size={17} />
          <span className="lbl">Dark glass</span>
          <button type="button" role="switch" aria-checked={glass} aria-label="Dark glass" className={`switch ${glass ? 'on' : ''}`} onClick={() => setTheme(!glass)} data-testid="theme-switch" />
        </div>
        <div className="rail-user-wrap desk">
          <button type="button" className="rail-user" onClick={() => setMenu((v) => (v === 'side' ? false : 'side'))} aria-label="Your account">
            <span className="avatar">{initials(me.user.name)}</span>
            <span className="lbl grow"><b>{me.user.name}</b><small>{ROLE_NAME[role] || role}</small></span>
            <ChevronsUpDown size={15} className="lbl" />
          </button>
          {menu === 'side' ? accountMenu('side') : null}
        </div>
        {!open ? <button className="item desk" data-tip="Show names" title="Show names" onClick={toggle}><ChevronsRight size={19} /><span className="lbl">Show names</span></button> : null}
        </div>
      </nav>

      <div className="shell">
        <header className="topbar no-print">
          <div className="crumb">
            {now ? <span className="hello">{greeting(now)}, {first}</span> : null}
            <i>/</i>
            <b>{here ? here[1] : 'Vigilode'}</b>
            {now ? <span className="clock"><i />{now.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false })}</span> : null}
          </div>
          <span className="grow" />
          {canSearch ? <button className="searchpill" onClick={() => setPalette(true)} aria-label="Search"><Search size={17} /><span>Search trucks, trips, drivers…</span><kbd>Ctrl K</kbd></button> : null}
          <span className="grow" />
          {room ? (
            <div style={{ position: 'relative' }}>
              <button className="iconbtn" onClick={() => setBell((v) => !v)} aria-label={`${alerts.length} alerts waiting`}><Bell size={18} />{alerts.length ? <span className="badge">{alerts.length}</span> : null}</button>
              {bell ? (
                <div className="menu" style={{ minWidth: 330 }}>
                  {!alerts.length ? <p className="muted small" style={{ padding: 12 }}>No alert is waiting for a decision.</p> : null}
                  {alerts.slice(0, 6).map((a) => (
                    <Link key={a._id} href="/control" style={{ alignItems: 'flex-start' }}>
                      <Chip kind={a.severity}>{a.severity}</Chip>
                      <span className="grow"><b className="num">{a.plate}</b><br /><span className="small muted">{a.title} · {ago(a.createdAt)}</span></span>
                    </Link>
                  ))}
                  {alerts.length ? <Link href="/control"><b>Open the control room</b></Link> : null}
                </div>
              ) : null}
            </div>
          ) : null}
          {canLoad ? <Link className="btn amber newbtn" href="/load?new=1" data-testid="top-new"><Plus size={17} /><span>New trip</span></Link> : null}
          <div style={{ position: 'relative' }}>
            <button className="avatar-btn" onClick={() => setMenu((v) => (v === 'top' ? false : 'top'))} aria-label="Your account" data-testid="account">
              <span className="avatar">{initials(me.user.name)}</span>
            </button>
            {menu === 'top' ? accountMenu('top') : null}
          </div>
        </header>
        {me.user.mustChangePassword ? <PasswordForm forced onDone={load} /> : me.user.mustSetTwoStep ? <TwoStep forced onDone={load} /> : children}
      </div>

      </div>
      {pw ? <PasswordForm onDone={() => { setPw(false); load(); }} onClose={() => setPw(false)} /> : null}
      {two ? <TwoStep on={me.user.twoStep} onDone={() => { setTwo(false); load(); }} onClose={() => setTwo(false)} /> : null}
      {palette ? <Palette onClose={() => setPalette(false)} /> : null}
      <AppTools canSearch={canSearch} openPalette={() => setPalette(true)} help={help} setHelp={setHelp} />
      <Translate lang={lang} />
      <Motion />
      {more ? (
        <Modal title="All screens" onClose={() => setMore(false)}>
          <div className="grid g3">
            {real.map(([href, label, Icon]) => (
              <button key={href} className={`btn ${isOn(href) ? 'amber' : 'ghost'}`} style={{ justifyContent: 'flex-start', borderRadius: 16 }} onClick={() => { setMore(false); router.push(href); }}><Icon size={18} />{label}</button>
            ))}
          </div>
        </Modal>
      ) : null}
    </MeContext.Provider>
  );
}
