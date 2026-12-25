// Keeps the app's own files for quick opening. Accounts, balances and photos (/api) and the admin area are never stored.
const CACHE = 'crestfield-1', KEEP = ['/offline.html', '/icons/icon-192.png', '/icons/badge.png'], MAX = 60;
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(KEEP)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
async function kept(req) {
  const c = await caches.open(CACHE), hit = await c.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) { await c.put(req, res.clone()); const all = await c.keys(); if (all.length > MAX) await c.delete(all.find(k => k.url.includes('/assets/')) ?? all[all.length - 1]); }
  return res;
}
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || /^\/(api|admin)(\/|$)/.test(u.pathname)) return;
  // Pages always come from the network, so a new release shows on the next visit.
  if (e.request.mode === 'navigate') e.respondWith(fetch(e.request).catch(() => caches.match('/offline.html')));
  else if (/^\/(assets|people|icons)\//.test(u.pathname)) e.respondWith(kept(e.request));
});
const tell = async m => { for (const c of await self.clients.matchAll({ type: 'window' })) c.postMessage(m); };
self.addEventListener('push', e => {
  let n = {}; try { n = e.data.json(); } catch { /* an empty push still has to show something */ }
  e.waitUntil(Promise.all([tell({ type: 'news' }), self.registration.showNotification(n.title || 'Crestfield', { body: n.body || 'Open the app to see what changed.', icon: /^\/api\/media\//.test(n.photo || '') ? n.photo : '/icons/icon-192.png', ...(n.money ? { vibrate: [80, 40, 80] } : {}), badge: '/icons/badge.png', timestamp: Date.now(), tag: n.id ? 'n' + n.id : undefined, data: { link: n.link } })]));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const link = /^\/(?!\/)/.test(e.notification.data?.link || '') ? e.notification.data.link : '/';
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then(async cs => { const c = cs.find(c => !new URL(c.url).pathname.startsWith('/admin')); if (c) { await c.focus(); c.postMessage({ type: 'open', link }); } else await self.clients.openWindow(link); }));
});
