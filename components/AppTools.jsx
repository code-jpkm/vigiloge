'use client';
// Things every screen shares: the slide-in messages, the installable app (works from the home screen and
// shows alerts even when the browser is closed), keyboard shortcuts, and the shortcut help window.
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { CloudOff, Download, RefreshCw, Trash2, X } from 'lucide-react';
import { startOutbox, list as boxList, flush, drop } from './outbox';
import { api } from './api';
import Toaster, { toast } from './Toaster';
import { Modal } from './ui';

const b64 = (s) => {
  const pad = '='.repeat((4 - (s.length % 4)) % 4);
  const raw = atob((s + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
};

export const pushSupported = () => typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

/** Turns on alerts on this phone or computer. Returns true when it worked. */
export async function pushOn() {
  if (!pushSupported()) { toast('This browser cannot show alerts. On an iPhone, add Vigilode to the home screen first, then open it from there.', 'warn'); return false; }
  const allowed = await Notification.requestPermission();
  if (allowed !== 'granted') { toast('Alerts were not allowed. Allow notifications for this site in the browser settings.', 'warn'); return false; }
  try {
    const reg = await navigator.serviceWorker.register('/sw.js');
    await navigator.serviceWorker.ready;
    const { key } = await api('/api/push/key');
    const sub = (await reg.pushManager.getSubscription()) || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(key) }));
    await api('/api/push/subscribe', { method: 'POST', body: sub.toJSON() });
    await api('/api/push/test', { method: 'POST', body: {} });
    toast('Alerts are on for this device. A test alert is on its way.');
    return true;
  } catch (e) {
    toast(`Could not switch alerts on: ${e.message}`, 'error');
    return false;
  }
}

export async function pushOff() {
  try {
    const reg = await navigator.serviceWorker.getRegistration('/sw.js');
    const sub = await reg?.pushManager.getSubscription();
    if (sub) {
      await api('/api/push/unsubscribe', { method: 'POST', body: { endpoint: sub.endpoint } }).catch(() => {});
      await sub.unsubscribe();
    }
    toast('Alerts are off for this device.');
  } catch (e) { toast(e.message, 'error'); }
}

export const SHORTCUTS = [
  ['Ctrl K  or  /', 'Search trucks, trips, people and screens'],
  ['g  then  h', 'Home'],
  ['g  then  c', 'Control room'],
  ['g  then  b', 'Bird’s-eye 3D'],
  ['g  then  t', 'Trips'],
  ['g  then  r', 'Reports'],
  ['g  then  k', 'Trackers'],
  ['g  then  p', 'Places'],
  ['g  then  i', 'Hidden patterns'],
  ['?', 'This list'],
  ['Esc', 'Close a window'],
];
const GO = { h: '/home', c: '/control', b: '/birdseye', t: '/trips', r: '/reports', k: '/admin/trackers', p: '/admin/places', a: '/approvals', i: '/insights' };

function Outbox({ onClose }) {
  const [items, setItems] = useState(null);
  const load = () => boxList().then(setItems).catch(() => setItems([]));
  useEffect(() => { load(); const on = () => load(); window.addEventListener('vgl-outbox', on); return () => window.removeEventListener('vgl-outbox', on); }, []);
  return (
    <Modal title="Waiting on this phone" onClose={onClose}>
      <p className="small muted" style={{ marginBottom: 10 }}>These were saved while there was no signal. They are sent by themselves, in order, when the signal is back.</p>
      {!items ? <p className="empty">Loading…</p> : !items.length ? <p className="empty">Nothing is waiting.</p> : (
        <div className="col gap-s">
          {items.map((x) => (
            <div key={x.id} className="listrow small">
              <b>{x.label}</b><span className="muted">{new Date(x.at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}</span>
              <span className="grow" style={{ color: x.error ? 'var(--red)' : undefined }}>{x.error ? `Not accepted: ${x.error}` : 'waiting for signal'}</span>
              {x.error ? <button type="button" className="iconbtn" aria-label="Remove" onClick={() => drop(x.id).then(load)}><Trash2 size={15} /></button> : null}
            </div>
          ))}
        </div>
      )}
      <div className="row" style={{ marginTop: 14 }}><button type="button" className="btn" onClick={() => flush().then(load)}><RefreshCw size={15} />Send now</button></div>
    </Modal>
  );
}

export default function AppTools({ canSearch, openPalette, help, setHelp }) {
  const router = useRouter();
  const [box, setBox] = useState({ count: 0, failed: 0 });
  const [online, setOnline] = useState(true);
  const [showBox, setShowBox] = useState(false);
  useEffect(() => {
    startOutbox();
    const on = (e) => setBox(e.detail || { count: 0, failed: 0 });
    const up = () => setOnline(true), down = () => setOnline(false);
    setOnline(navigator.onLine !== false);
    window.addEventListener('vgl-outbox', on);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => { window.removeEventListener('vgl-outbox', on); window.removeEventListener('online', up); window.removeEventListener('offline', down); };
  }, []);
  const [install, setInstall] = useState(null);
  const [hideInstall, setHideInstall] = useState(true);

  useEffect(() => {
    // Keep the offline shell and the alert handler up to date.
    if ('serviceWorker' in navigator && window.isSecureContext) navigator.serviceWorker.register('/sw.js').catch(() => {});
    try { setHideInstall(window.localStorage.getItem('vgl_noinstall') === '1'); } catch { /* ignore */ }
    const onPrompt = (e) => { e.preventDefault(); setInstall(e); };
    window.addEventListener('beforeinstallprompt', onPrompt);
    const onMsg = (e) => { if (e.data?.type === 'open' && e.data.url) router.push(e.data.url); };
    navigator.serviceWorker?.addEventListener('message', onMsg);
    return () => { window.removeEventListener('beforeinstallprompt', onPrompt); navigator.serviceWorker?.removeEventListener('message', onMsg); };
  }, [router]);

  useEffect(() => {
    let g = 0;
    const typing = (el) => el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName));
    const onKey = (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey || typing(e.target)) return;
      if (e.key === '?') { e.preventDefault(); setHelp(true); return; }
      if (e.key === '/' && canSearch) { e.preventDefault(); openPalette(); return; }
      if (e.key === 'g') { g = Date.now(); return; }
      if (g && Date.now() - g < 1200 && GO[e.key]) { e.preventDefault(); g = 0; router.push(GO[e.key]); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [canSearch, openPalette, router, setHelp]);

  return (
    <>
      <Toaster />
      {!online || box.count || box.failed ? (
        <button type="button" className={`netpill no-print${box.failed ? ' bad' : ''}`} onClick={() => setShowBox(true)} data-testid="outbox">
          <CloudOff size={15} />{!online ? 'No signal' : 'Signal back'}{box.count ? ` · ${box.count} waiting to send` : ''}{box.failed ? ` · ${box.failed} not accepted` : ''}
        </button>
      ) : null}
      {showBox ? <Outbox onClose={() => setShowBox(false)} /> : null}
      {install && !hideInstall ? (
        <div className="install-bar no-print">
          <Download size={18} />
          <span className="grow"><b>Install Vigilode</b> on this device: opens like an app and shows alerts even when the browser is closed.</span>
          <button type="button" className="btn sm amber" onClick={async () => { install.prompt(); await install.userChoice.catch(() => {}); setInstall(null); }}>Install</button>
          <button type="button" className="iconbtn" aria-label="Not now" onClick={() => { setHideInstall(true); try { window.localStorage.setItem('vgl_noinstall', '1'); } catch { /* ignore */ } }}><X size={16} /></button>
        </div>
      ) : null}
      {help ? (
        <Modal title="Keyboard shortcuts" onClose={() => setHelp(false)}>
          <div className="keys">
            {SHORTCUTS.map(([k, what]) => <div key={k} className="row"><kbd>{k}</kbd><span>{what}</span></div>)}
          </div>
          <p className="small muted" style={{ marginTop: 12 }}>On the alert board and the trackers board you can also pick a card with Tab, lift it with Space, move it with the arrow keys and drop it with Space.</p>
        </Modal>
      ) : null}
    </>
  );
}
