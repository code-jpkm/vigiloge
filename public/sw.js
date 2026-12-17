/* Vigilode service worker: keeps a copy of the app's frame so it opens on a weak signal, shows alerts
   from the server even when no Vigilode tab is open, and opens the right screen when one is tapped.
   It never keeps a copy of data from /api: numbers must always be fresh. */
const SHELL = 'vgl-shell-v4';
const OFFLINE = '/offline.html';

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll([OFFLINE, '/icon-192.png', '/manifest.webmanifest'])).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== SHELL).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;
  // Built files have their version in the name, so a kept copy is always right.
  if (url.pathname.startsWith('/_next/static/')) {
    e.respondWith(caches.open(SHELL).then(async (c) => {
      const hit = await c.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok) c.put(req, res.clone());
      return res;
    }));
    return;
  }
  // Pages: always ask the server; with no signal, show the offline page.
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).catch(() => caches.match(OFFLINE)));
  }
});

self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { title: 'Vigilode', body: e.data ? e.data.text() : '' }; }
  const critical = d.severity === 'CRITICAL';
  e.waitUntil(self.registration.showNotification(d.title || 'Vigilode alert', {
    body: d.body || '',
    tag: d.tag || undefined,
    renotify: !!d.tag,
    requireInteraction: critical,
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    vibrate: critical ? [300, 120, 300, 120, 600] : [200, 100, 200],
    data: { url: d.url || '/control' },
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || '/control';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((tabs) => {
    const tab = tabs.find((t) => new URL(t.url).origin === self.location.origin);
    if (tab) { tab.postMessage({ type: 'open', url }); return tab.focus(); }
    return self.clients.openWindow(url);
  }));
});
