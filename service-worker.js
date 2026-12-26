const CACHE_PREFIX = 'student-life-';
// Bump the shell whenever HTML/CSS/JS changes so clients do not remain on an
// older cached interface after a deployment.
const CACHE = `${CACHE_PREFIX}shell-v43`;
const APP_SHELL = ['./', './index.html', './manifest.json', './css/main.css', './js/app.js', './js/router.js', './js/core/storage.js', './js/core/datetime.js', './js/core/trust-utils.js', './js/core/security-utils.js', './js/services/local-repository.js', './js/services/database-service.js', './js/services/sync-service.js', './js/services/automation-service.js', './js/services/browser-notification-service.js', './js/services/push-service.js', './js/core/push-utils.js', './js/core/install-utils.js', './js/services/auth-service.js', './js/services/auth-factory.js', './js/firebase/firebase-config.js', './js/firebase/firebase-runtime.js', './js/firebase/firebase-auth.js', './js/firebase/firestore-adapter.js', './js/vendor/firebase/firebase-app.js', './js/vendor/firebase/firebase-auth.js', './js/vendor/firebase/firebase-firestore.js', './assets/icons/icon.svg'];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(APP_SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith(CACHE_PREFIX) && key !== CACHE).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET' || new URL(event.request.url).origin !== self.location.origin) return;
  const url = new URL(event.request.url);
  // API calls must never be cached: cache-first would serve a stale
  // push-config public key after a VAPID rotation.
  if (url.pathname.startsWith('/.netlify/')) return;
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
  try { data = event.data ? event.data.json() : {}; } catch { data = {}; }
  if (!data || typeof data !== 'object') data = {};
  const title = typeof data.title === 'string' && data.title ? data.title : 'Student Life';
  const body = typeof data.body === 'string' && data.body ? data.body : 'Assignment due date ရောက်ပါပြီ။';
  const url = typeof data.url === 'string' && data.url.startsWith('/') ? data.url : '/#academic';
  event.waitUntil(self.registration.showNotification(title, {
    body,
    icon: 'assets/icons/icon-192.png',
    badge: 'assets/icons/icon-192.png',
    tag: typeof data.tag === 'string' && data.tag ? data.tag : 'student-life-assignment',
    renotify: true,
    data: { url },
  }));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const url = event.notification.data?.url || '/#academic';
  event.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    for (const client of list) {
      if ('focus' in client) {
        if ('navigate' in client) client.navigate(url).catch(() => {});
        return client.focus();
      }
    }
    return clients.openWindow(url);
  }));
});

// Browser rotated/expired the subscription: resubscribe with the same key,
// then tell open pages to re-save it on the server (heal on next open also
// covers the closed-app case).
self.addEventListener('pushsubscriptionchange', event => {
  const key = event.oldSubscription?.options?.applicationServerKey;
  event.waitUntil((async () => {
    try {
      await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    } catch { /* next app open heals */ }
    const list = await clients.matchAll({ type: 'window', includeUncontrolled: true }).catch(() => []);
    for (const client of list) client.postMessage({ type: 'push-subscription-changed' });
  })());
});
