const CACHE_PREFIX = 'student-life-';
// Bump the shell whenever HTML/CSS/JS changes so clients do not remain on an
// older cached interface after a deployment.
const CACHE = `${CACHE_PREFIX}shell-v35`;
const APP_SHELL = ['./', './index.html', './manifest.json', './css/main.css', './js/app.js', './js/router.js', './js/core/storage.js', './js/core/datetime.js', './js/core/trust-utils.js', './js/core/security-utils.js', './js/services/local-repository.js', './js/services/database-service.js', './js/services/sync-service.js', './js/services/automation-service.js', './js/services/browser-notification-service.js', './js/services/push-service.js', './js/core/push-utils.js', './js/services/auth-service.js', './js/services/auth-factory.js', './js/firebase/firebase-config.js', './js/firebase/firebase-runtime.js', './js/firebase/firebase-auth.js', './js/firebase/firestore-adapter.js', './assets/icons/icon.svg'];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(APP_SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith(CACHE_PREFIX) && key !== CACHE).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET' || new URL(event.request.url).origin !== self.location.origin) return;
  const url = new URL(event.request.url);
  const isAppShell = event.request.mode === 'navigate' || /\.(?:html?|css|js)$/.test(url.pathname);
  const networkResponse = () => fetch(event.request).then(response => {
    if (response.ok) { const copy = response.clone(); event.waitUntil(caches.open(CACHE).then(cache => cache.put(event.request, copy))); }
    return response;
  });
  event.respondWith(isAppShell
    ? networkResponse().catch(() => caches.match(event.request).then(cached => cached || (event.request.mode === 'navigate' ? caches.match('./index.html') : Response.error())))
    : caches.match(event.request).then(cached => cached || networkResponse().catch(() => event.request.mode === 'navigate' ? caches.match('./index.html') : Response.error())));
});

self.addEventListener('push', event => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = { body: event.data ? event.data.text() : '' }; }
  event.waitUntil(self.registration.showNotification(data.title || 'Student Life', {
    body: data.body || 'An assignment is due today.',
    icon: 'assets/icons/icon-192.png',
    badge: 'assets/icons/icon-192.png',
    tag: data.tag || 'student-life-assignment',
    data: { url: data.url || '/#academic' },
  }));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const url = event.notification.data?.url || '/#academic';
  event.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    for (const client of list) { if ('focus' in client) { client.navigate(url).catch(() => {}); return client.focus(); } }
    return clients.openWindow(url);
  }));
});
